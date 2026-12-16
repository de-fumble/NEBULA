// The command bar (⌘K / Ctrl+K) and keyboard shortcuts: search sales, phones and people, or run any action.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db, money = B.money;
  var MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  var VIEWS = ["overview", "sales", "stock", "expenses", "debts", "contacts"];
  var VIEW_NAMES = { overview: "Overview", sales: "Sales", stock: "Stock", expenses: "Expenses", debts: "Debts", contacts: "Customers" };
  var sales = [];
  var results = [];
  var active = 0;

  document.querySelectorAll(".kbd-mod").forEach(function (k) { k.textContent = MAC ? "⌘K" : "Ctrl K"; });

  var ICON = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    go: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    sale: '<path d="M6 2.5h12v19l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 5.5h3"/>',
    person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0114 0"/>',
    eye: '<path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/>'
  };

  var ACTIONS = [
    { label: "New sale", key: "N", icon: "plus", run: function () { B.actions["new-sale"](); } },
    { label: "Add expense", key: "E", icon: "plus", run: function () { B.actions["new-expense"](); } },
    { label: "Add phone to stock", key: "P", icon: "plus", run: function () { B.actions["new-phone"](); } },
    { label: "Add accessory", icon: "plus", run: function () { B.actions["new-item"](); } },
    { label: "Add debt", key: "D", icon: "plus", run: function () { B.actions["new-debt"](); } },
    { label: "Add customer or supplier", icon: "plus", run: function () { B.actions["new-contact"](); } }
  ].concat(VIEWS.map(function (v, i) {
    return { label: "Go to " + VIEW_NAMES[v], key: String(i + 1), icon: "go", run: function () { go(v); } };
  })).concat([
    { label: "Hide or show figures", key: "H", icon: "eye", run: function () { B.privacy.toggle(); } },
    { label: "Go to Settings", icon: "go", run: function () { document.getElementById("settings-btn").click(); } },
    { label: "Go to Audit log", icon: "go", run: function () { var b = document.createElement("button"); b.dataset.go = "audit"; b.hidden = true; document.body.appendChild(b); b.click(); b.remove(); } },
    { label: "Download a backup", icon: "go", run: function () { B.actions.backup(); } }
  ]);

  function go(view) {
    var b = document.querySelector('.side__nav [data-view="' + view + '"]');
    if (b) b.click();
  }

  var d = document.createElement("dialog");
  d.className = "palette";
  d.id = "palette";
  d.setAttribute("aria-label", "Search and commands");
  d.innerHTML =
    '<div class="palette__search">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>' +
      '<input id="pal-q" type="text" placeholder="Search sales, phones, IMEIs, people, or type a command" autocomplete="off" spellcheck="false" role="combobox" aria-controls="pal-list" aria-expanded="true">' +
      "<kbd>esc</kbd>" +
    "</div>" +
    '<div class="palette__list" id="pal-list" role="listbox"></div>' +
    '<div class="palette__foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span class="spacer"></span><span><kbd>N</kbd> new sale · <kbd>H</kbd> hide figures · <kbd>/</kbd> search page · <kbd>1</kbd>–<kbd>6</kbd> pages</span></div>';
  document.body.appendChild(d);

  function open() {
    if (d.open) return;
    $("pal-q").value = "";
    active = 0;
    render();
    d.showModal();
    $("pal-q").focus();
    // Recent sales, so a sale can be found by number or customer.
    must(db.from("books_sales_list").select("id, number, customer, customer_phone, total, balance, sold_on, is_void").order("number", { ascending: false }).limit(300))
      .then(function (rows) { sales = rows; if (d.open) render(); })
      .catch(function () { /* searching sales is optional */ });
  }

  function close() { if (d.open) d.close(); }

  function match(text, q) { return String(text || "").toLowerCase().indexOf(q) > -1; }

  function search(q) {
    var out = [];
    var acts = ACTIONS.filter(function (a) { return !q || match(a.label, q); });
    if (acts.length) out.push({ group: q ? "Commands" : "Quick actions" });
    acts.forEach(function (a) { out.push({ icon: a.icon, title: a.label, key: a.key, run: a.run }); });
    if (!q) return out;

    var digits = q.replace(/^#|^nt-0*/, "");
    var foundSales = sales.filter(function (s) { return String(s.number) === digits || match(s.customer, q) || match(s.customer_phone, q); }).slice(0, 6);
    if (foundSales.length) out.push({ group: "Sales" });
    foundSales.forEach(function (s) {
      var note = s.is_void ? "Voided" : Number(s.balance) > 0 ? "Owes " + money(s.balance) : "Paid";
      out.push({ icon: "sale", title: "#" + s.number + " · " + s.customer, sub: B.date(s.sold_on) + " · " + money(s.total), note: note, run: function () { B.actions["open-sale"](s.id); } });
    });

    var phones = B.data.units.filter(function (u) { return match(B.unitName(u), q) || match(u.imei, q.replace(/\D/g, "") || "\u0000"); }).slice(0, 6);
    if (phones.length) out.push({ group: "Phones in stock" });
    phones.forEach(function (u) {
      out.push({ icon: "phone", title: B.unitName(u), sub: u.imei ? "IMEI " + u.imei : "No IMEI", note: u.asking_price ? money(u.asking_price) : "", run: function () { B.actions["open-phone"](u); } });
    });

    var people = B.data.contacts.filter(function (c) { return match(c.name, q) || match(c.phone, q) || match(c.email, q); }).slice(0, 5);
    if (people.length) out.push({ group: "People" });
    people.forEach(function (c) {
      out.push({ icon: "person", title: c.name, sub: c.phone || c.email || "", run: function () { B.actions["open-contact"](c.id); } });
    });
    return out;
  }

  function render() {
    var q = $("pal-q").value.trim().toLowerCase();
    var rows = search(q);
    results = rows.filter(function (r) { return r.run; });
    if (active >= results.length) active = Math.max(0, results.length - 1);
    var n = -1;
    $("pal-list").innerHTML = results.length ? rows.map(function (r) {
      if (r.group) return '<p class="palette__group">' + esc(r.group) + "</p>";
      n++;
      return '<button type="button" class="palette__item' + (n === active ? " is-active" : "") + '" role="option" aria-selected="' + (n === active) + '" data-i="' + n + '">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[r.icon] + "</svg>" +
        "<span>" + esc(r.title) + (r.sub ? "<small>" + esc(r.sub) + "</small>" : "") + "</span>" +
        (r.note ? "<em>" + esc(r.note) + "</em>" : r.key ? "<kbd>" + esc(r.key) + "</kbd>" : "<i></i>") + "</button>";
    }).join("") : '<p class="palette__empty">Nothing matches “' + esc(q) + "”.</p>";
    var el = $("pal-list").querySelector(".is-active");
    if (el) el.scrollIntoView({ block: "nearest" });
  }

  function run(i) {
    var r = results[i];
    if (!r) return;
    close();
    r.run();
  }

  $("pal-q").addEventListener("input", function () { active = 0; render(); });
  $("pal-q").addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!results.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(active);
    }
  });
  $("pal-list").addEventListener("click", function (e) {
    var b = e.target.closest("[data-i]");
    if (b) run(Number(b.dataset.i));
  });
  $("pal-list").addEventListener("mousemove", function (e) {
    var b = e.target.closest("[data-i]");
    if (!b || Number(b.dataset.i) === active) return;
    active = Number(b.dataset.i);
    $("pal-list").querySelectorAll(".palette__item").forEach(function (x) {
      var on = Number(x.dataset.i) === active;
      x.classList.toggle("is-active", on);
      x.setAttribute("aria-selected", String(on));
    });
  });
  // Clicking outside the box closes it.
  d.addEventListener("click", function (e) { if (e.target === d) close(); });

  /* ---------- Keyboard shortcuts ---------- */

  function typing(el) {
    return el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  document.addEventListener("keydown", function (e) {
    if ($("app-view").hidden) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (d.open) close(); else if (!document.querySelector("dialog[open]")) open();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector("dialog[open]")) return;
    var k = e.key.toLowerCase();
    if (k >= "1" && k <= "6") { e.preventDefault(); go(VIEWS[Number(k) - 1]); return; }
    var a = ACTIONS.find(function (x) { return x.key && x.key.toLowerCase() === k && x.icon === "plus"; });
    if (a) { e.preventDefault(); a.run(); return; }
    if (k === "h") { e.preventDefault(); B.privacy.toggle(); return; }
    if (k === "/") {
      var input = document.querySelector('.main section:not([hidden]) .tools:not([hidden]) input[type="search"]');
      if (input) { e.preventDefault(); input.focus(); input.select(); }
    }
  });

  B.actions.palette = open;
})(window.Books);
