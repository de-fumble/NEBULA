// Debts: what customers owe (unpaid sales and IOUs) and what the shop owes (suppliers, loans).
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db, money = B.money;
  var PAY_METHODS = { transfer: "Transfer", cash: "Cash", pos: "POS", other: "Other" };
  var tab = "owed_to_me";
  var debts = [];
  var unpaidSales = [];
  var editing = null;
  var payments = [];
  var cash = null;

  var EFFECT = {
    owed_to_me: "Money you've lent or given. It comes out of your cash now and goes back in as they pay. For a phone taken on credit, record a sale and leave the balance unpaid instead.",
    i_owe: "Money you've borrowed, or stock bought on credit. Borrowed cash adds to your cash now and comes out as you repay."
  };
  function effect() { $("db-effect").textContent = EFFECT[$("db-direction").value]; }

  var dialog = B.sheet("debt-dialog", "Debt",
    '<label>Who owes who<select id="db-direction"><option value="owed_to_me">They owe me</option><option value="i_owe">I owe them</option></select>' +
    '<span class="muted small" id="db-effect"></span></label>' +
    '<div class="two"><label>Name<input id="db-person" type="text" list="contacts-list" maxlength="120" required></label>' +
    '<label>Phone <span class="muted">(new people)</span><input id="db-phone" type="text" inputmode="tel" maxlength="40"></label></div>' +
    '<div class="two"><label>Amount<span class="opt-price"><span>₦</span><input id="db-amount" type="text" inputmode="decimal" required></span></label>' +
    '<label>Date<input id="db-date" type="date"></label></div>' +
    '<div class="two"><label>What for<input id="db-reason" type="text" maxlength="200" placeholder="e.g. 5 × iPhone 13 from Ade"></label>' +
    '<label>Due by <span class="muted">(optional)</span><input id="db-due" type="date"></label></div>' +
    '<div id="db-pays"></div>',
    '<button class="btn btn--danger-line" type="button" id="db-delete">Delete</button><span class="spacer"></span>' +
    '<button class="btn btn--line" type="button" data-cancel>Close</button><button class="btn" id="db-save" type="submit">Save</button>', "small");

  function load() {
    return Promise.all([
      must(db.from("books_debts_list").select("*").order("incurred_on", { ascending: false }).limit(2000)),
      must(db.from("books_sales_list").select("id, number, customer, customer_phone, contact_id, sold_on, due_on, total, paid, balance").eq("is_void", false).gt("balance", 0).order("sold_on", { ascending: false }).limit(2000)),
      must(db.rpc("books_pool")).catch(function () { return null; })
    ]).then(function (r) {
      debts = r[0];
      unpaidSales = r[1];
      cash = r[2] ? Number(r[2].cash) : null;
      render();
    });
  }

  function overdue(due) { return due && due < B.today(); }

  function render() {
    var owedSales = unpaidSales.reduce(function (s, x) { return s + Number(x.balance); }, 0);
    var open = debts.filter(function (d) { return Number(d.balance) > 0; });
    var sum = function (dir) { return open.filter(function (d) { return d.direction === dir; }).reduce(function (s, d) { return s + Number(d.balance); }, 0); };
    var late = unpaidSales.filter(function (s) { return overdue(s.due_on); }).reduce(function (a, s) { return a + Number(s.balance); }, 0) +
      open.filter(function (d) { return d.direction === "owed_to_me" && overdue(d.due_on); }).reduce(function (a, d) { return a + Number(d.balance); }, 0);
    $("debt-stats").innerHTML = B.stat(money(owedSales + sum("owed_to_me")), "Owed to you") + B.stat(money(sum("i_owe")), "You owe") +
      B.stat(money(late), "Owed to you and overdue", late ? "warn" : "") +
      (cash === null ? "" : B.stat(money(cash), "Cash available", cash < 0 ? "bad" : ""));

    var q = $("debt-search").value.trim().toLowerCase();
    var settled = $("debt-settled").checked;
    var match = function (text) { return !q || text.toLowerCase().indexOf(q) > -1; };
    var rows = [];
    if (tab === "owed_to_me") {
      unpaidSales.forEach(function (s) {
        if (!match(s.customer + " " + s.customer_phone + " sale " + s.number)) return;
        rows.push({ when: s.sold_on, html: row({
          attr: 'data-open-sale="' + s.id + '"', name: s.customer, sub: "Sale #" + s.number + " · " + B.date(s.sold_on) + (s.due_on ? " · due " + B.date(s.due_on) : ""),
          balance: s.balance, amount: s.total, paid: s.paid, due: s.due_on, tag: "Sale"
        }) });
      });
    }
    debts.forEach(function (d) {
      if (d.direction !== tab) return;
      if (!settled && Number(d.balance) <= 0) return;
      if (!match(d.person_name + " " + d.reason)) return;
      rows.push({ when: d.incurred_on, html: row({
        attr: 'data-debt="' + d.id + '"', name: d.person_name, sub: [d.reason, B.date(d.incurred_on), d.due_on ? "due " + B.date(d.due_on) : ""].filter(Boolean).join(" · "),
        balance: d.balance, amount: d.amount, paid: d.paid, due: d.due_on
      }) });
    });
    rows.sort(function (a, b) { return a.when < b.when ? 1 : a.when > b.when ? -1 : 0; });
    $("debt-rows").innerHTML = rows.length ? rows.map(function (r) { return r.html; }).join("") :
      '<p class="empty">' + (tab === "owed_to_me" ? "No one owes you anything right now." : "You don't owe anyone right now.") + "</p>";
  }

  function row(r) {
    var tags = [];
    if (r.tag) tags.push(B.tag(r.tag));
    if (Number(r.balance) <= 0) tags.push(B.tag("Settled", "ok"));
    else if (overdue(r.due)) tags.push(B.tag("Overdue", "hot"));
    if (Number(r.paid) > 0 && Number(r.balance) > 0) tags.push(B.tag("Part paid"));
    return '<div class="row row--plain">' +
      '<div class="row__main"><button class="row__name" type="button" ' + r.attr + ">" + esc(r.name) + "</button>" +
      '<div class="row__sub">' + esc(r.sub) + "</div>" +
      (tags.length ? '<div class="row__tags">' + tags.join("") + "</div>" : "") + "</div>" +
      '<div class="row__price">' + money(Math.max(0, r.balance)) + (Number(r.paid) > 0 ? '<span class="muted small block">of ' + money(r.amount) + "</span>" : "") + "</div></div>";
  }

  function setTab(name) {
    tab = name;
    $("db-direction").addEventListener("change", effect);
  document.querySelectorAll("[data-debt-tab]").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.debtTab === name)); });
    render();
  }
  document.querySelectorAll("[data-debt-tab]").forEach(function (b) {
    b.addEventListener("click", function () { setTab(b.dataset.debtTab); });
  });
  $("debt-search").addEventListener("input", render);
  $("debt-settled").addEventListener("change", render);
  $("debt-rows").addEventListener("click", function (e) {
    var s = e.target.closest("[data-open-sale]");
    var d = e.target.closest("[data-debt]");
    if (s) B.actions["open-sale"](s.dataset.openSale);
    if (d) openDebt(debts.find(function (x) { return x.id === d.dataset.debt; }));
  });

  function openDebt(d, direction) {
    editing = d || null;
    var v = d || { direction: direction || tab, person_name: "", amount: "", incurred_on: B.today(), reason: "", due_on: "" };
    $("db-direction").value = v.direction;
    $("db-person").value = v.person_name;
    $("db-phone").value = "";
    $("db-amount").value = v.amount === "" ? "" : Number(v.amount);
    $("db-date").value = v.incurred_on;
    $("db-reason").value = v.reason;
    $("db-due").value = v.due_on || "";
    effect();
    $("db-delete").hidden = !d;
    $("db-pays").innerHTML = "";
    B.open(dialog, d ? (d.direction === "i_owe" ? "You owe " : "") + d.person_name + (d.direction === "i_owe" ? "" : " owes you") : "Add debt");
    if (d) loadPayments();
  }

  function loadPayments() {
    var id = editing.id;
    return must(db.from("books_payments").select("*").eq("debt_id", id).order("paid_on").order("created_at")).then(function (rows) {
      if (!editing || editing.id !== id) return;
      payments = rows;
      var paid = rows.reduce(function (s, p) { return s + Number(p.amount); }, 0);
      var left = Number(editing.amount) - paid;
      var verb = editing.direction === "i_owe" ? "Payment made" : "Payment received";
      $("db-pays").innerHTML = '<fieldset><legend>Payments · ' + money(Math.max(0, left)) + " left</legend>" +
        (rows.length ? '<div class="minis">' + rows.map(function (p) {
          return '<div class="mini"><span>' + esc(B.METHODS[p.method]) + " · " + B.date(p.paid_on) + "</span><b>" + money(p.amount) + "</b>" +
            B.iconButton("remove", "Remove this payment", 'data-pay-del="' + p.id + '"') + "</div>";
        }).join("") + "</div>" : '<p class="muted small">Nothing paid yet.</p>') +
        (left > 0 ? '<div class="opt-row pay pay--new"><span class="opt-price"><span>₦</span><input id="dp-amount" type="text" inputmode="decimal" aria-label="' + verb + '" placeholder="' + left + '"></span>' +
          '<select id="dp-method" aria-label="Paid by">' + B.options(PAY_METHODS) + "</select>" +
          '<input id="dp-date" type="date" aria-label="Date" value="' + B.today() + '">' +
          '<button class="btn btn--small" type="button" id="dp-save">Record</button></div>' : "") +
        "</fieldset>";
      B.snap(dialog);
    }).catch(function (e) { B.showError(dialog, B.explain(e)); });
  }

  // After a payment, the list behind refreshes too and the sheet shows the new balance.
  function afterPayment(message) {
    B.toast(message);
    return B.reload().then(function () {
      editing = debts.find(function (x) { return x.id === editing.id; }) || editing;
      return loadPayments();
    });
  }

  $("db-pays").addEventListener("click", function (e) {
    var del = e.target.closest("[data-pay-del]");
    if (del) {
      B.ask("Remove this payment?", "The amount goes back onto what's owed.", "Remove").then(function (yes) {
        if (!yes) return;
        must(db.from("books_payments").delete().eq("id", del.dataset.payDel)).then(function () { return afterPayment("Payment removed."); })
          .catch(function (err) { B.showError(dialog, B.explain(err)); });
      });
    }
    if (e.target.id === "dp-save") {
      var button = e.target;
      var paid = payments.reduce(function (s, p) { return s + Number(p.amount); }, 0);
      var a;
      try {
        a = $("dp-amount").value.trim() ? B.readAmount($("dp-amount"), "the payment", { positive: true }) : Number(editing.amount) - paid;
      } catch (err) { return B.showError(dialog, err.message); }
      B.busy(button, true, "Saving…");
      must(db.from("books_payments").insert({ debt_id: editing.id, amount: a, method: $("dp-method").value, paid_on: $("dp-date").value || B.today() }))
        .then(function () {
          var dir = editing.direction === "owed_to_me" ? " collected from " + editing.person_name + ": added to your cash." : " paid to " + editing.person_name + ": taken from your cash.";
          return afterPayment(money(a) + dir + (a >= Number(editing.amount) - paid ? " Debt settled." : ""));
        })
        .catch(function (err) { B.busy(button, false, "Saving…"); B.showError(dialog, B.explain(err)); });
    }
  });

  dialog.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    B.save(dialog, $("db-save"), function () {
      var person = $("db-person").value.trim();
      if (!person) throw new Error("Please enter who the debt is with.");
      var amount = B.readAmount($("db-amount"), "the amount", { positive: true });
      var direction = $("db-direction").value;
      return B.ensureContact(person, $("db-phone").value, direction === "i_owe" ? "supplier" : "customer").then(function (c) {
        var row = {
          direction: direction, contact_id: c.id, person_name: c.name, amount: amount,
          reason: $("db-reason").value.trim(), incurred_on: $("db-date").value || B.today(), due_on: $("db-due").value || null
        };
        return (editing ? must(db.from("books_debts").update(row).eq("id", editing.id)) : must(db.from("books_debts").insert(row)))
          .then(function () { setTab(direction); }); // show the debt where it now lives
      });
    }, editing ? "Saved." : $("db-direction").value === "owed_to_me" ?
      "Debt added. " + money(B.amount($("db-amount").value)) + " has come out of your cash until it's paid back." :
      "Debt added. You owe " + money(B.amount($("db-amount").value)) + "; any cash you received is now in your cash.");
  });

  $("db-delete").addEventListener("click", function () {
    var d = editing;
    B.ask("Delete this debt?", "It and its " + (payments.length ? payments.length + " payment" + (payments.length === 1 ? "" : "s") : "payments") + " will be removed. To mark it paid, record a payment instead.", "Delete").then(function (yes) {
      if (!yes) return;
      dialog.close();
      B.apply(function () { return must(db.from("books_debts").delete().eq("id", d.id)); }, "Deleted.");
    });
  });

  B.actions["new-debt"] = function () { openDebt(null); };
  B.debts = { setTab: setTab };
  B.register("debts", { load: load });
})(window.Books);
