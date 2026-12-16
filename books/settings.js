// Settings: what the books hold, a backup download, and the reset that puts everything back to zero.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db;
  var LABELS = [["sales", "Sales", "sale"], ["payments", "Payments", "payment"], ["expenses", "Expenses", "expense"], ["debts", "Debts", "debt"],
    ["phones", "Phones", "phone"], ["accessories", "Accessories", "accessory"], ["restocks", "Deliveries", "delivery"],
    ["contacts", "Customers & suppliers", "customer or supplier"], ["capital", "Capital entries", "capital entry"]];
  var TABLES = ["books_capital", "books_contacts", "books_items", "books_restocks", "books_units", "books_sales", "books_sale_lines", "books_payments", "books_debts", "books_expenses"];
  var counts = {};
  var backedUp = false;

  function load() {
    return Promise.all([loadCounts(), B.pool.load(), B.auditLog.recent()]);
  }

  function loadCounts() {
    return must(db.rpc("books_counts")).then(function (c) {
      counts = c || {};
      $("set-counts").innerHTML = LABELS.map(function (l) {
        return "<div><b>" + Number(counts[l[0]] || 0).toLocaleString("en-NG") + "</b><span>" + esc(l[1]) + "</span></div>";
      }).join("");
    });
  }

  /* ---------- Backup ---------- */

  // Reads a whole table, a page at a time, since Supabase returns at most 1,000 rows per request.
  function readAll(table) {
    var rows = [];
    var size = 1000;
    function page(from) {
      return must(db.from(table).select("*").order("id").range(from, from + size - 1)).then(function (got) {
        rows = rows.concat(got);
        return got.length === size ? page(from + size) : rows;
      });
    }
    return page(0);
  }

  function backup(button) {
    if (button) B.busy(button, true, "Preparing…");
    var out = { app: "Nebula Books", made_at: new Date().toISOString(), made_by: B.user ? B.user.email : "", tables: {} };
    return TABLES.reduce(function (chain, t) {
      return chain.then(function () { return readAll(t).then(function (rows) { out.tables[t] = rows; }); });
    }, Promise.resolve()).then(function () {
      var blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "nebula-books-backup-" + B.today() + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      backedUp = true;
      B.audit("security", "downloaded backup", "Downloaded a backup of the books");
      B.toast("Backup downloaded.");
    }).catch(function (e) {
      B.toast(B.explain(e), true);
    }).finally(function () {
      if (button) B.busy(button, false, "Preparing…");
    });
  }

  $("set-backup").addEventListener("click", function () { backup($("set-backup")); });

  /* ---------- Reset ---------- */

  var dialog = B.sheet("reset-dialog", "Reset the books",
    '<div class="danger-note"><b>This deletes everything in Nebula Books.</b><span id="rs-summary"></span></div>' +
    '<button class="btn btn--line" type="button" id="rs-backup">Download a backup first</button>' +
    '<label class="check"><input id="rs-keep" type="checkbox"> Keep my list of customers and suppliers</label>' +
    '<label class="check"><input id="rs-ack" type="checkbox"> I have a backup, or I don\'t need one</label>' +
    '<label><span>Type <b class="code">RESET</b> to confirm</span><input id="rs-word" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>' +
    '<label>Your password<input id="rs-password" type="password" autocomplete="current-password"></label>',
    '<span class="spacer"></span><button class="btn btn--line" type="button" data-cancel>Cancel</button>' +
    '<button class="btn btn--danger" id="rs-go" type="submit" disabled>Reset the books</button>', "small");

  function ready() {
    $("rs-go").disabled = !($("rs-ack").checked && $("rs-word").value.trim() === "RESET" && $("rs-password").value);
  }
  ["rs-ack", "rs-word", "rs-password"].forEach(function (id) {
    $(id).addEventListener("input", ready);
    $(id).addEventListener("change", ready);
  });
  $("rs-backup").addEventListener("click", function () {
    backup($("rs-backup")).then(function () {
      if (backedUp) { $("rs-ack").checked = true; ready(); }
    });
  });
  $("rs-keep").addEventListener("change", summary);

  function summary() {
    var parts = LABELS.filter(function (l) { return counts[l[0]] && !(l[0] === "contacts" && $("rs-keep").checked); })
      .map(function (l) { var n = Number(counts[l[0]]); return n.toLocaleString("en-NG") + " " + (n === 1 ? l[2] : l[1].toLowerCase()); });
    $("rs-summary").textContent = parts.length ? "That's " + parts.join(", ") + ". Sale numbers start again from #1." : "The books are already empty.";
  }

  $("set-reset").addEventListener("click", function () {
    loadCounts().catch(function () {}).then(function () {
      $("rs-keep").checked = false;
      $("rs-ack").checked = backedUp;
      $("rs-word").value = "";
      $("rs-password").value = "";
      summary();
      ready();
      B.open(dialog);
      $("rs-word").focus();
    });
  });

  dialog.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    if ($("rs-go").disabled) return;
    var keep = $("rs-keep").checked;
    B.save(dialog, $("rs-go"), function () {
      if ($("rs-word").value.trim() !== "RESET") throw new Error("Type RESET in capitals to confirm.");
      // Checking the password again makes sure it's really you at this screen.
      return B.verifyPassword($("rs-password").value, "reset the books").then(function () {
        return must(db.rpc("books_reset", { confirm: "RESET", keep_contacts: keep }));
      });
    }, "The books have been reset. Everything is back to zero.").then(function () {
      if (dialog.open) return;
      backedUp = false;
      document.querySelector('.side__nav [data-view="overview"]').click();
    });
  });

  B.actions.backup = function () { backup(null); };
  B.register("settings", { load: load });
})(window.Books);
