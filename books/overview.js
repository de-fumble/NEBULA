// Overview: how the shop is doing, and what needs attention.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db, money = B.money;
  var SLOW_DAYS = 45;

  $("ov-period-wrap").innerHTML = B.periodSelect("ov-period", "month");

  function load() {
    var key = $("ov-period").value;
    var p = B.period(key);
    var label = $("ov-period").selectedOptions[0].textContent.toLowerCase();
    $("ov-today").textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    return Promise.all([
      must(db.rpc("books_summary", { from_date: p.from, to_date: p.to })),
      must(db.from("books_sales_list").select("id, number, customer, sold_on, total, balance, paid, is_void, due_on").order("number", { ascending: false }).limit(window.innerWidth >= 1180 ? 9 : 5)),
      must(db.from("books_sales_list").select("id").eq("is_void", false).gt("balance", 0).lt("due_on", B.today())),
      must(db.rpc("books_pool")).catch(function () { return null; }),
      must(db.from("books_debts_list").select("id, person_name, balance, due_on").eq("direction", "i_owe").gt("balance", 0).not("due_on", "is", null).lte("due_on", B.iso(new Date(Date.now() + 7 * 864e5))).order("due_on").limit(5))
    ]).then(function (r) {
      render(r[0], label, r[3]);
      renderSales(r[1]);
      renderAlerts(r[2].length, r[4]);
    });
  }

  function render(s, label, pool) {
    var gross = s.sales - s.cost;
    var net = gross - s.expenses;
    var margin = s.sales ? Math.round(gross / s.sales * 100) : 0;
    $("ov-profit").innerHTML =
      '<p class="hero__label">Revenue · ' + esc(label) + "</p>" +
      '<p class="hero__value">' + money(s.sales) + "</p>" +
      '<div class="hero__row">' +
        "<div><span>Gross profit</span><b>" + money(gross) + "</b><small>" + (s.sales ? margin + "% of revenue · " : "") + s.sales_count + (s.sales_count === 1 ? " sale" : " sales") + "</small></div>" +
        "<div><span>Expenses</span><b>" + money(s.expenses) + "</b><small>" + categoryCount(s.expense_categories) + "</small></div>" +
        '<div><span>' + (net < 0 ? "Net loss" : "Net profit") + '</span><b class="' + (net < 0 ? "is-bad" : "") + '">' + money(net) + "</b><small>After expenses</small></div>" +
      "</div>" + poolLine(pool);
    var methods = Object.keys(s.by_method || {}).sort(function (a, b) { return s.by_method[b] - s.by_method[a]; })
      .map(function (m) { return B.METHODS[m] + " " + money(s.by_method[m]); }).join(" · ");
    $("ov-money").innerHTML =
      '<div title="' + esc(methods + (s.traded_in ? " · plus " + money(s.traded_in) + " in trade-ins" : "")) + '"><b>' + money(s.received) + "</b><span>Money received</span></div>" +
      B.stat(money(s.owed_to_me), "Owed to you", s.owed_to_me ? "warn" : "") +
      B.stat(money(s.i_owe), "You owe") +
      B.stat(money(s.stock_value), s.phones_in_stock + (s.phones_in_stock === 1 ? " phone" : " phones") + " + accessories in stock");

    var best = s.best_sellers || [];
    $("ov-best-note").textContent = "By revenue, " + label;
    $("ov-best").innerHTML = best.length ? bars(best.map(function (b) { return { name: b.name, value: b.revenue, note: b.quantity + " sold" }; })) : '<p class="muted small">No sales yet ' + esc(label) + ".</p>";
    var cats = s.expense_categories || [];
    $("ov-spend-note").textContent = "Expenses by category, " + label;
    $("ov-spend").innerHTML = cats.length ? bars(cats.map(function (c) { return { name: c.category, value: c.total }; })) : '<p class="muted small">No expenses ' + esc(label) + ".</p>";
  }

  // The account pool, all time, under the period's figures.
  function poolLine(p) {
    if (!p) return "";
    var capital = Number(p.capital) || 0, net = Number(p.net) || 0;
    if (!capital) return '<button class="hero__pool" type="button" data-go="settings"><span>Set your starting capital to see what the business is worth</span><i>›</i></button>';
    var change = Math.abs(net) / capital * 100;
    change = change >= 10 ? Math.round(change) : Math.round(change * 10) / 10;
    return '<button class="hero__pool" type="button" data-go="settings"><span>Account pool</span><b>' + money(p.pool) + "</b>" +
      '<em class="' + (net < 0 ? "is-down" : "") + '">' + (net < 0 ? "▼ " : "▲ ") + change + "% on capital</em>" +
      '<span class="hero__cash">Cash <b>' + money(p.cash) + "</b></span><i>›</i></button>";
  }

  function categoryCount(list) {
    var n = (list || []).length;
    return n ? n + (n === 1 ? " category" : " categories") : "None yet";
  }

  // A ranked list with a bar for each value, scaled to the largest.
  function bars(list) {
    var max = Math.max.apply(null, list.map(function (x) { return Number(x.value); })) || 1;
    return '<ol class="bars">' + list.map(function (x) {
      return '<li><div class="bars__label"><span>' + esc(x.name) + "</span><b>" + money(x.value) + "</b></div>" +
        '<div class="bars__track"><span style="width:' + Math.max(2, Number(x.value) / max * 100).toFixed(1) + '%"></span></div>' +
        (x.note ? '<span class="muted small">' + esc(x.note) + "</span>" : "") + "</li>";
    }).join("") + "</ol>";
  }

  function renderSales(list) {
    $("ov-sales").innerHTML = list.length ? list.map(function (s) {
      var st = B.sales.state(s);
      return '<button class="mini" type="button" data-open-sale="' + s.id + '"><span>#' + s.number + " · " + esc(s.customer) + '<span class="muted small block">' + B.date(s.sold_on) + "</span></span>" +
        B.tag(st.label, st.tone) + "<b>" + money(s.total) + "</b></button>";
    }).join("") : '<p class="muted small">No sales yet. Record your first with New sale.</p>';
  }

  function renderAlerts(overdueSales, dueSoon) {
    var items = [];
    var low = B.data.items.filter(B.stock.isLow);
    var out = low.filter(function (i) { return i.on_hand === 0; });
    if (out.length) items.push(alert("stock-items", out.length + (out.length === 1 ? " accessory is" : " accessories are") + " out of stock", out.slice(0, 3).map(function (i) { return i.name; }).join(", ")));
    if (low.length > out.length) items.push(alert("stock-items", (low.length - out.length) + " running low", low.filter(function (i) { return i.on_hand > 0; }).slice(0, 3).map(function (i) { return i.name + " (" + i.on_hand + ")"; }).join(", ")));
    if (overdueSales) items.push(alert("debts", overdueSales + (overdueSales === 1 ? " sale is" : " sales are") + " past their payment date", "Follow up under Debts"));
    dueSoon.forEach(function (d) { items.push(alert("debts", "Pay " + d.person_name + " " + money(d.balance), d.due_on < B.today() ? "Overdue since " + B.date(d.due_on) : "Due " + B.date(d.due_on))); });
    var unpriced = B.data.units.filter(function (u) { return !u.asking_price; });
    if (unpriced.length) items.push(alert("stock", unpriced.length + (unpriced.length === 1 ? " phone has" : " phones have") + " no selling price", unpriced.slice(0, 2).map(B.unitName).join(", ")));
    var cutoff = B.iso(new Date(Date.now() - SLOW_DAYS * 864e5));
    var slow = B.data.units.filter(function (u) { return u.acquired_on < cutoff; });
    if (slow.length) items.push(alert("stock", slow.length + (slow.length === 1 ? " phone has" : " phones have") + " been in stock over " + SLOW_DAYS + " days", money(slow.reduce(function (s, u) { return s + Number(u.cost_price); }, 0)) + " tied up"));
    $("ov-alerts").innerHTML = items.length ? items.join("") : '<p class="muted small">Nothing needs attention. Nice.</p>';
  }

  function alert(go, title, note) {
    return '<button class="mini" type="button" data-go="' + go + '"><span>' + esc(title) + (note ? '<span class="muted small block">' + esc(note) + "</span>" : "") + "</span><i></i><b>›</b></button>";
  }

  $("ov-period").addEventListener("change", function () { load().catch(function (e) { B.toast(B.explain(e), true); }); });
  $("ov-sales").addEventListener("click", function (e) {
    var b = e.target.closest("[data-open-sale]");
    if (b) B.actions["open-sale"](b.dataset.openSale);
  });

  B.register("overview", { load: load });
})(window.Books);
