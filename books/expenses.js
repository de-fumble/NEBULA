// Expenses: what the shop spends that isn't stock.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db, money = B.money;
  var PAY_METHODS = { transfer: "Transfer", cash: "Cash", pos: "POS", other: "Other" };
  var SUGGESTED = ["Rent", "Salaries", "Delivery and dispatch", "Data and airtime", "Power and fuel", "Repairs and parts", "Marketing", "Bank charges", "Packaging", "Transport", "Taxes and levies", "Other"];
  var expenses = [];
  var editing = null;

  $("exp-period-wrap").innerHTML = B.periodSelect("exp-period", "month");

  var cats = document.createElement("datalist");
  cats.id = "exp-categories";
  document.body.appendChild(cats);

  var dialog = B.sheet("expense-dialog", "Expense",
    '<div class="two"><label>Amount<span class="opt-price"><span>₦</span><input id="ex-amount" type="text" inputmode="decimal" placeholder="e.g. 15000 or 15k" required></span></label>' +
    '<label>Date<input id="ex-date" type="date"></label></div>' +
    '<label>Category<input id="ex-category" type="text" list="exp-categories" maxlength="60" placeholder="e.g. Rent, Delivery"></label>' +
    '<label>What was it for <span class="muted">(optional)</span><input id="ex-desc" type="text" maxlength="200" placeholder="e.g. Dispatch rider to Lekki"></label>' +
    '<div class="two"><label>Paid by<select id="ex-method">' + B.options(PAY_METHODS) + "</select></label>" +
    '<label>Paid to <span class="muted">(optional)</span><input id="ex-contact" type="text" list="contacts-list" maxlength="120"></label></div>' +
    '<p class="muted small">Buying phones or accessories to resell? Add them under Stock instead, so their cost counts when they sell.</p>',
    '<button class="btn btn--danger-line" type="button" id="ex-delete">Delete</button><span class="spacer"></span>' +
    '<button class="btn btn--line" type="button" data-cancel>Cancel</button><button class="btn" id="ex-save" type="submit">Save</button>', "small");

  function load() {
    var p = B.period($("exp-period").value);
    return Promise.all([
      must(db.from("books_expenses").select("*").gte("spent_on", p.from).lte("spent_on", p.to).order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(2000)),
      must(db.from("books_expenses").select("category").order("spent_on", { ascending: false }).limit(1000))
    ]).then(function (r) {
      expenses = r[0];
      var seen = {}, names = [];
      r[1].map(function (x) { return x.category; }).concat(SUGGESTED).forEach(function (c) {
        if (!seen[c.toLowerCase()]) { seen[c.toLowerCase()] = true; names.push(c); }
      });
      cats.innerHTML = names.map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join("");
      var chosen = $("exp-category").value;
      var used = {};
      expenses.forEach(function (e) { used[e.category] = true; });
      $("exp-category").innerHTML = '<option value="">All categories</option>' + Object.keys(used).sort().map(function (c) {
        return '<option value="' + esc(c) + '"' + (c === chosen ? " selected" : "") + ">" + esc(c) + "</option>";
      }).join("");
      render();
    });
  }

  function render() {
    var q = $("exp-search").value.trim().toLowerCase();
    var cat = $("exp-category").value;
    var list = expenses.filter(function (e) {
      if (cat && e.category !== cat) return false;
      return !q || (e.category + " " + e.description).toLowerCase().indexOf(q) > -1;
    });
    var total = list.reduce(function (s, e) { return s + Number(e.amount); }, 0);
    var byCat = {};
    list.forEach(function (e) { byCat[e.category] = (byCat[e.category] || 0) + Number(e.amount); });
    var top = Object.keys(byCat).sort(function (a, b) { return byCat[b] - byCat[a]; })[0];
    var days = {};
    list.forEach(function (e) { days[e.spent_on] = true; });
    $("exp-stats").innerHTML = B.stat(money(total), "Spent") + B.stat(list.length, list.length === 1 ? "Expense" : "Expenses") +
      B.stat(top ? esc(top) : "—", top ? "Biggest: " + money(byCat[top]) : "Biggest category") +
      B.stat(money(Object.keys(days).length ? total / Object.keys(days).length : 0), "Per day with spending");
    $("exp-rows").innerHTML = list.length ? list.map(function (e) {
      var who = e.contact_id && B.data.contacts.find(function (c) { return c.id === e.contact_id; });
      var sub = [B.date(e.spent_on), PAY_METHODS[e.method], who ? "to " + who.name : ""].filter(Boolean).join(" · ");
      return '<div class="row row--plain">' +
        '<div class="row__main"><button class="row__name" type="button" data-expense="' + e.id + '">' + esc(e.description || e.category) + "</button>" +
        '<div class="row__sub">' + esc(sub) + "</div>" +
        (e.description ? '<div class="row__tags">' + B.tag(e.category) + "</div>" : "") + "</div>" +
        '<div class="row__price">' + money(e.amount) + "</div></div>";
    }).join("") : '<p class="empty">' + (expenses.length ? "No expenses match." : "No expenses in this period.") + "</p>";
  }

  $("exp-search").addEventListener("input", render);
  $("exp-category").addEventListener("change", render);
  $("exp-period").addEventListener("change", function () { load().catch(function (e) { B.toast(B.explain(e), true); }); });
  $("exp-rows").addEventListener("click", function (e) {
    var b = e.target.closest("[data-expense]");
    if (b) openExpense(expenses.find(function (x) { return x.id === b.dataset.expense; }));
  });

  function openExpense(x) {
    editing = x || null;
    var v = x || { amount: "", spent_on: B.today(), category: "", description: "", method: "transfer", contact_id: null };
    $("ex-amount").value = v.amount === "" ? "" : Number(v.amount);
    $("ex-date").value = v.spent_on;
    $("ex-category").value = v.category;
    $("ex-desc").value = v.description;
    $("ex-method").value = v.method;
    var who = v.contact_id && B.data.contacts.find(function (c) { return c.id === v.contact_id; });
    $("ex-contact").value = who ? B.contactLabel(who) : "";
    $("ex-delete").hidden = !x;
    B.open(dialog, x ? "Edit expense" : "Add expense");
  }

  dialog.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    B.save(dialog, $("ex-save"), function () {
      var amount = B.readAmount($("ex-amount"), "the amount", { positive: true });
      var category = $("ex-category").value.trim();
      if (!category) throw new Error("Choose or type a category, such as Rent or Delivery.");
      var match = SUGGESTED.find(function (c) { return c.toLowerCase() === category.toLowerCase(); });
      return B.ensureContact($("ex-contact").value, "", "supplier").then(function (who) {
        var row = {
          amount: amount, spent_on: $("ex-date").value || B.today(), category: match || category,
          description: $("ex-desc").value.trim(), method: $("ex-method").value, contact_id: who ? who.id : null
        };
        return editing ? must(db.from("books_expenses").update(row).eq("id", editing.id)) : must(db.from("books_expenses").insert(row));
      });
    }, editing ? "Saved." : "Expense added.");
  });

  $("ex-delete").addEventListener("click", function () {
    var x = editing;
    B.ask("Delete this expense?", money(x.amount) + " for " + (x.description || x.category) + " will be removed from the books.", "Delete").then(function (yes) {
      if (!yes) return;
      dialog.close();
      B.apply(function () { return must(db.from("books_expenses").delete().eq("id", x.id)); }, "Deleted.");
    });
  });

  B.actions["new-expense"] = function () { openExpense(null); };
  B.register("expenses", { load: load });
})(window.Books);
