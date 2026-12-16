// Account pool: the capital put into the business, grown or shrunk by everything the books record.
//   pool = capital + gross profit (sales minus what the stock cost) - expenses - phones written off
//   and it sits in: cash + stock + money owed to you - money you owe.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db, money = B.money;
  var KINDS = { initial: "Starting capital", top_up: "Capital added", withdrawal: "Money taken out" };
  var pool = null;
  var entries = [];
  var moves = [];

  function pct(part, whole) {
    if (!whole) return "—";
    var v = part / whole * 100;
    return (Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10) + "%";
  }
  function signed(n) { return (n > 0 ? "+" : "") + money(n); }
  function minus(n) { return n ? "-" + money(n) : money(0); }
  function plus(n) { return n ? "+" + money(n) : money(0); }
  function monthName(ym) {
    var p = ym.split("-");
    return new Date(+p[0], +p[1] - 1, 1).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  }

  function load() {
    return Promise.all([
      must(db.rpc("books_pool")),
      must(db.from("books_capital").select("*").order("entered_on", { ascending: false }).order("created_at", { ascending: false })),
      must(db.rpc("books_cashbook", { max_rows: 40 })).catch(function () { return []; })
    ]).then(function (r) {
      pool = r[0];
      entries = r[1];
      moves = r[2] || [];
      render();
      return pool;
    });
  }

  /* ---------- Display ---------- */

  function render() {
    var p = pool;
    if (!entries.length) {
      $("pool-body").innerHTML = '<div class="pool__empty"><p><b>Start with the money you raised.</b> Enter the total capital used to start the business. ' +
        "From then on, every sale, expense, trade-in and write-off moves the pool, so you always know what the business is worth.</p>" +
        '<button class="btn" type="button" data-pool-start>Set starting capital</button></div>';
      return;
    }
    var n = function (k) { return Number(p[k]) || 0; };
    var growth = n("capital") ? n("net") / n("capital") : 0;

    var ofSales = function (k) { return n("revenue") ? pct(n(k), n("revenue")) + " of sales" : ""; };
    var statement = [
      ["Capital put in", money(n("capital")), "", ""],
      ["Sales", plus(n("revenue")), n("sales_count") + (n("sales_count") === 1 ? " sale" : " sales"), ""],
      ["Cost of the stock sold", minus(n("cost")), "", ""],
      ["Gross profit", signed(n("gross")), ofSales("gross"), "sub"],
      ["Expenses", minus(n("expenses")), ofSales("expenses"), ""],
      ["Phones written off", minus(n("writeoffs")), "", n("writeoffs") ? "" : "dim"],
      [n("net") < 0 ? "Net loss" : "Net profit", signed(n("net")), ofSales("net"), "sub"],
      ["Account pool now", money(n("pool")), "", "total"]
    ];

    var parts = [["cash", "Cash and bank", "Estimated from everything recorded"], ["stock", "Stock", "Phones and accessories, at cost"], ["receivable", "Owed to you", "Unpaid sales and IOUs"]];
    var positive = parts.reduce(function (a, x) { return a + Math.max(0, n(x[0])); }, 0) || 1;

    $("pool-body").innerHTML =
      '<div class="pool__top">' +
        '<div><p class="pool__label">Account pool now</p><p class="pool__value">' + money(n("pool")) + "</p>" +
        '<p class="pool__sub">' + money(n("capital")) + " capital " + (n("net") < 0 ? "− " + money(-n("net")) + " lost" : "+ " + money(n("net")) + " earned") +
        (p.started_on ? " since " + B.date(p.started_on) : "") + "</p></div>" +
        '<div class="pool__side"><span class="pool__chip' + (growth < 0 ? " is-down" : "") + '">' + (growth >= 0 ? "▲ " : "▼ ") + pct(Math.abs(n("net")), n("capital")) + "<small>on capital</small></span>" +
        '<div class="pool__cash"><span>Cash available</span><b' + (n("cash") < 0 ? ' class="neg"' : "") + ">" + money(n("cash")) + "</b><small>Moves with every payment, debt and purchase</small></div></div>" +
      "</div>" +

      '<div class="pool__grid">' +
        '<div class="pool__card"><h3>How the pool is made up</h3><ul class="statement">' + statement.map(function (r) {
          return '<li class="' + r[3] + '"><span>' + esc(r[0]) + (r[2] ? "<small>" + esc(r[2]) + "</small>" : "") + "</span><b>" + r[1] + "</b></li>";
        }).join("") + "</ul></div>" +

        '<div class="pool__card"><h3>Where the money is now</h3>' +
          '<div class="mixbar" aria-hidden="true">' + parts.map(function (x) {
            var w = Math.max(0, n(x[0])) / positive * 100;
            return w ? '<span class="mix--' + x[0] + '" style="width:' + w.toFixed(2) + '%"></span>' : "";
          }).join("") + "</div>" +
          '<ul class="statement">' + parts.map(function (x) {
            return '<li><span><i class="dot mix--' + x[0] + '"></i>' + x[1] + "<small>" + x[2] + " · " + pct(n(x[0]), n("pool")) + " of the pool</small></span><b" + (n(x[0]) < 0 ? ' class="neg"' : "") + ">" + money(n(x[0])) + "</b></li>";
          }).join("") +
          '<li><span><i class="dot mix--payable"></i>You owe<small>Suppliers and lenders</small></span><b>-' + money(n("payable")) + "</b></li>" +
          '<li class="total"><span>Account pool</span><b>' + money(n("pool")) + "</b></li></ul>" +
        "</div>" +
      "</div>" +

      '<div class="counts pool__ratios">' +
        ratio(pct(n("net"), n("capital")), "Return on capital") +
        ratio(pct(n("gross"), n("revenue")), "Gross margin") +
        ratio(pct(n("net"), n("revenue")), "Net margin") +
        ratio(pct(n("expenses"), n("revenue")), "Expenses to sales") +
        ratio(money(n("revenue")), "Gross revenue, all time") +
        ratio(money(n("traded_in")), "Taken in trade-ins") +
        ratio(pct(n("receivable"), n("pool")), "Of the pool owed to you") +
        ratio(pct(n("stock"), n("pool")), "Of the pool in stock") +
      "</div>" +

      '<div class="pool__card"><h3>What the numbers say</h3><ul class="insights">' + insights(p).map(function (i) {
        return '<li class="is-' + i[0] + '">' + esc(i[1]) + "</li>";
      }).join("") + "</ul></div>" +

      cashbook() +
      months(p.months || []) +
      history();
  }

  function ratio(value, label) { return "<div><b>" + value + "</b><span>" + esc(label) + "</span></div>"; }

  function insights(p) {
    var n = function (k) { return Number(p[k]) || 0; };
    var out = [];
    var gm = n("revenue") ? n("gross") / n("revenue") : 0;
    var er = n("revenue") ? n("expenses") / n("revenue") : 0;
    if (n("net") >= 0) out.push(["good", "The business has grown " + pct(n("net"), n("capital")) + " on the capital put in, adding " + money(n("net")) + (p.started_on ? " since " + B.date(p.started_on) : "") + "."]);
    else out.push(["bad", "The business is down " + pct(-n("net"), n("capital")) + " on its capital: " + money(-n("net")) + " lost so far."]);
    if (n("revenue")) {
      out.push(["info", "For every ₦100 of sales, you keep ₦" + Math.round(gm * 100) + " after paying for the stock, and spend ₦" + Math.round(er * 100) + " on expenses."]);
      if (er > gm) out.push(["bad", "Expenses are bigger than the profit made on sales. Raise prices, sell more, or cut costs to stop the pool shrinking."]);
    } else {
      out.push(["info", "No sales yet. The pool will start moving once you record one."]);
    }
    if (n("pool") > 0 && n("stock") / n("pool") > 0.7) out.push(["warn", pct(n("stock"), n("pool")) + " of the pool is sitting in stock. Selling slow phones would free up cash."]);
    else if (n("stock")) out.push(["info", pct(n("stock"), n("pool")) + " of the pool is in stock (" + money(n("stock")) + " at cost)."]);
    if (n("receivable")) out.push([n("pool") > 0 && n("receivable") / n("pool") > 0.25 ? "warn" : "info", "Customers owe you " + money(n("receivable")) + ", " + pct(n("receivable"), n("pool")) + " of the pool. Collecting it turns it into cash."]);
    if (n("payable")) out.push(["info", "You owe " + money(n("payable")) + " to suppliers and lenders. It's already counted, so paying it won't change the pool, only the cash."]);
    if (n("writeoffs")) out.push(["warn", "Phones written off have cost " + money(n("writeoffs")) + "."]);
    if (n("cash") < 0) out.push(["bad", "Estimated cash is below zero. That usually means some capital, or stock bought before you started using Books, hasn't been entered."]);

    // The pace is measured over the last 3 months, counting only months since the books started.
    var all = p.months || [];
    var start = all.findIndex(function (m) { return Number(m.revenue) || Number(m.expenses) || Number(m.capital) || Number(m.writeoffs); });
    var months = start < 0 ? [] : all.slice(Math.max(start, all.length - 3));
    var active = months.filter(function (m) { return Number(m.revenue) || Number(m.expenses); });
    if (active.length) {
      var avg = months.reduce(function (a, m) { return a + Number(m.net); }, 0) / months.length;
      var span = months.length === 1 ? "this month's" : "the last " + months.length + " months'";
      if (avg > 0) out.push(["good", "At " + span + " pace (" + money(Math.round(avg)) + " a month), the pool would reach " + money(Math.round(n("pool") + avg * 12)) + " in a year."]);
      else if (avg < 0) out.push(["bad", (months.length === 1 ? "This month" : "Over the last " + months.length + " months") + ", the pool has shrunk by about " + money(Math.round(-avg)) + " a month."]);
      var best = (p.months || []).reduce(function (b, m) { return !b || Number(m.net) > Number(b.net) ? m : b; }, null);
      if (best && Number(best.net) > 0) out.push(["info", "Best month so far: " + monthName(best.month) + ", with " + money(best.net) + " net profit."]);
    }
    return out;
  }

  function months(list) {
    var first = list.findIndex(function (m) { return Number(m.revenue) || Number(m.expenses) || Number(m.capital) || Number(m.writeoffs); });
    if (first < 0) return "";
    var rows = list.slice(first).reverse();
    return '<div class="pool__card"><h3>Month by month</h3><div class="mtable" role="table">' +
      '<div class="mtable__row mtable__head" role="row"><span role="columnheader">Month</span><span role="columnheader">Sales</span><span role="columnheader">Net profit</span><span role="columnheader">Capital in or out</span><span role="columnheader">Pool at month end</span></div>' +
      rows.map(function (m) {
        return '<div class="mtable__row" role="row"><span role="cell">' + monthName(m.month) + '</span><span role="cell">' + money(m.revenue) +
          '</span><span role="cell" class="' + (Number(m.net) < 0 ? "neg" : Number(m.net) > 0 ? "pos" : "") + '">' + signed(Number(m.net)) +
          '</span><span role="cell">' + (Number(m.capital) ? signed(Number(m.capital)) : "—") + '</span><span role="cell"><b>' + money(m.pool) + "</b></span></div>";
      }).join("") + "</div></div>";
  }

  // Every movement of cash: what came in and what went out, and why.
  var KIND_LABEL = { capital: "Capital", sale: "Sale", debt: "Debt", debt_payment: "Debt", expense: "Expense", stock: "Stock", cost: "Sale cost" };
  function cashbook() {
    if (!moves.length) return "";
    return '<div class="pool__card"><h3>Money in and out</h3><p class="muted small cash-note">Lending money or being owed takes cash out until it\'s paid back. Borrowing adds cash until you repay it. ' +
      "Neither changes what the business is worth: only profit and loss do.</p><div class=\"cashbook\">" + moves.map(function (m) {
        var a = Number(m.amount);
        return '<div class="cashbook__row"><span class="cashbook__date">' + B.date(m.on) + '</span><span class="cashbook__label">' + esc(m.label) +
          "<small>" + esc(KIND_LABEL[m.kind] || "") + "</small></span><b class=\"" + (a < 0 ? "neg" : "pos") + "\">" + (a < 0 ? "−" : "+") + money(Math.abs(a)) + "</b></div>";
      }).join("") + "</div></div>";
  }

  function history() {
    return '<div class="pool__card"><h3>Capital history</h3><div class="minis">' + entries.map(function (e) {
      return '<div class="mini"><span>' + esc(KINDS[e.kind]) + '<span class="muted small block">' + B.date(e.entered_on) + (e.note ? " · " + esc(e.note) : "") + "</span></span>" +
        "<i></i><b" + (Number(e.amount) < 0 ? ' class="neg"' : "") + ">" + signed(Number(e.amount)) + "</b>" +
        B.iconButton("remove", "Remove this entry", 'data-capital-del="' + e.id + '"') + "</div>";
    }).join("") + "</div></div>";
  }

  /* ---------- Changing capital (always needs the password) ---------- */

  var dialog = B.sheet("capital-dialog", "Change capital",
    '<label>What happened<select id="cap-kind"></select></label>' +
    '<div class="two"><label>Amount<span class="opt-price"><span>₦</span><input id="cap-amount" type="text" inputmode="decimal" placeholder="e.g. 5m or 5000000"></span></label>' +
    '<label>Date<input id="cap-date" type="date"></label></div>' +
    '<label>Note <span class="muted">(optional)</span><input id="cap-note" type="text" maxlength="200" placeholder="e.g. Savings, loan from family, investor"></label>' +
    '<p class="sa-formula" id="cap-preview"></p>' +
    '<label>Your password<input id="cap-password" type="password" autocomplete="current-password"></label>' +
    '<p class="muted small">Changes to capital always need your password.</p>',
    '<span class="spacer"></span><button class="btn btn--line" type="button" data-cancel>Cancel</button><button class="btn" id="cap-save" type="submit">Save</button>', "small");

  function startingEntry() {
    return entries.filter(function (e) { return e.kind === "initial"; })
      .reduce(function (a, e) { return { amount: a.amount + Number(e.amount), entered_on: a.entered_on || e.entered_on }; }, { amount: 0, entered_on: "" });
  }

  function openCapital() {
    var first = !entries.length;
    var start = startingEntry();
    $("cap-kind").innerHTML = first ? '<option value="initial">Starting capital: the money raised to start the business</option>' :
      '<option value="top_up">Add capital: more money put into the business</option>' +
      '<option value="withdrawal">Take money out: paid back or withdrawn by the owner</option>' +
      '<option value="initial">Correct the starting capital' + (start.amount ? " (replaces " + money(start.amount) + ")" : "") + "</option>";
    $("cap-amount").value = "";
    $("cap-date").value = B.today();
    $("cap-note").value = "";
    $("cap-password").value = "";
    preview();
    B.open(dialog, first ? "Set starting capital" : "Change capital");
  }

  // A correction replaces the starting capital, so the pool moves by the difference.
  function preview() {
    var a = B.amount($("cap-amount").value);
    var kind = $("cap-kind").value;
    var now = pool ? Number(pool.pool) : 0;
    var start = startingEntry();
    var after = kind === "withdrawal" ? now - a : kind === "initial" ? now - start.amount + a : now + a;
    $("cap-preview").textContent = isFinite(a) && a > 0 ?
      (kind === "initial" && start.amount ? "Starting capital changes from " + money(start.amount) + " to " + money(a) + ". " : "") +
      "The pool goes from " + money(now) + " to " + money(after) + "." :
      kind === "initial" && start.amount ? "Enter the correct starting capital. It replaces " + money(start.amount) + "; it isn't added to it." :
      "Enter an amount, such as 5m for ₦5,000,000.";
  }
  $("cap-kind").addEventListener("change", function () {
    var start = startingEntry();
    if ($("cap-kind").value === "initial" && start.entered_on) $("cap-date").value = String(start.entered_on).slice(0, 10);
    else $("cap-date").value = B.today();
  });
  $("cap-amount").addEventListener("input", preview);
  $("cap-kind").addEventListener("change", preview);

  dialog.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    var kind = $("cap-kind").value;
    B.save(dialog, $("cap-save"), function () {
      var a = B.readAmount($("cap-amount"), "the amount", { positive: true });
      return B.verifyPassword($("cap-password").value, kind === "withdrawal" ? "take money out of the pool" : kind === "initial" ? "set the starting capital" : "add capital").then(function () {
        if (kind === "initial") {
          return must(db.rpc("books_set_starting_capital", { amount: a, entered_on: $("cap-date").value || B.today(), note: $("cap-note").value.trim() }));
        }
        return must(db.from("books_capital").insert({
          kind: kind, amount: kind === "withdrawal" ? -a : a, entered_on: $("cap-date").value || B.today(), note: $("cap-note").value.trim()
        }));
      });
    }, kind === "withdrawal" ? "Withdrawal recorded. The pool is updated." : kind === "initial" ? "Starting capital set. The pool is updated." : "Capital added. The pool is updated.");
  });

  $("pool-change").addEventListener("click", openCapital);
  $("pool-body").addEventListener("click", function (e) {
    if (e.target.closest("[data-pool-start]")) return openCapital();
    var del = e.target.closest("[data-capital-del]");
    if (!del) return;
    var entry = entries.find(function (x) { return x.id === del.dataset.capitalDel; });
    B.askPassword({
      title: "Remove this capital entry?",
      text: KINDS[entry.kind] + " of " + money(Math.abs(entry.amount)) + " on " + B.date(entry.entered_on) + " will be removed, and the pool recalculated. Enter your password to confirm.",
      yes: "Remove", danger: true, context: "remove a capital entry",
      run: function () { return must(db.from("books_capital").delete().eq("id", entry.id)); },
      done: "Capital entry removed."
    });
  });

  B.pool = { load: load, get: function () { return pool; } };
})(window.Books);
