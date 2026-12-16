// Sales: recording a sale (with trade-ins and split payments), taking later payments, invoices and voiding.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db, money = B.money;
  var PAY_METHODS = { transfer: "Transfer", cash: "Cash", pos: "POS", other: "Other" };
  var sales = [];
  var lineText = {};
  var phoneChoices = {};
  var viewing = null;
  var editing = null; // the sale being changed, when the form is in edit mode
  var expanded = null; // the sale opened up in the list
  var details = {};    // its full details, once loaded

  function saleNo(n) { return "NT-" + String(n).padStart(5, "0"); }

  function state(s) {
    if (s.is_void) return { label: "Voided", tone: "off" };
    if (Number(s.balance) <= 0) return { label: "Paid", tone: "ok" };
    var overdue = s.due_on && s.due_on < B.today();
    if (Number(s.paid) > 0) return { label: overdue ? "Part paid · overdue" : "Part paid", tone: "hot" };
    return { label: overdue ? "Unpaid · overdue" : "Unpaid", tone: "hot" };
  }

  /* ---------- List ---------- */

  $("sales-period-wrap").innerHTML = B.periodSelect("sales-period", "month");

  function load() {
    details = {};
    var p = B.period($("sales-period").value);
    return Promise.all([
      must(db.from("books_sales_list").select("*").gte("sold_on", p.from).lte("sold_on", p.to).order("number", { ascending: false }).limit(1000)),
      must(db.from("books_sale_lines").select("sale_id, description, books_units(imei), books_sales!inner(sold_on)")
        .gte("books_sales.sold_on", p.from).lte("books_sales.sold_on", p.to).order("position").limit(5000))
    ]).then(function (r) {
      sales = r[0];
      lineText = {};
      r[1].forEach(function (l) {
        var t = lineText[l.sale_id] || (lineText[l.sale_id] = { names: [], search: "" });
        t.names.push(l.description);
        t.search += " " + l.description + " " + (l.books_units && l.books_units.imei ? l.books_units.imei : "");
      });
      render();
    });
  }

  function render() {
    var q = $("sales-search").value.trim().toLowerCase().replace(/^#|^nt-0*/, "");
    var status = $("sales-status").value;
    var live = sales.filter(function (s) { return !s.is_void; });
    var total = live.reduce(function (a, s) { return a + Number(s.total); }, 0);
    var profit = live.reduce(function (a, s) { return a + Number(s.total) - Number(s.cost_total); }, 0);
    var unpaid = live.filter(function (s) { return Number(s.balance) > 0; });
    $("sales-stats").innerHTML = B.stat(money(total), live.length + (live.length === 1 ? " sale" : " sales")) +
      B.stat(money(profit), "Gross profit") +
      B.stat(money(unpaid.reduce(function (a, s) { return a + Number(s.balance); }, 0)), unpaid.length + " not fully paid", unpaid.length ? "warn" : "") +
      B.stat(money(live.length ? total / live.length : 0), "Average sale");

    var list = sales.filter(function (s) {
      if (status === "void" ? !s.is_void : s.is_void && status !== "") return false;
      if (status === "unpaid" && !(Number(s.balance) > 0)) return false;
      if (status === "paid" && Number(s.balance) > 0) return false;
      if (!q) return true;
      var t = lineText[s.id];
      return (String(s.number) === q) || (s.customer + " " + s.customer_phone + " " + s.notes + (t ? t.search : "")).toLowerCase().indexOf(q) > -1;
    });
    if (expanded && !list.some(function (s) { return s.id === expanded; })) expanded = null;
    $("sales-rows").innerHTML = list.length ? list.map(row).join("") : '<p class="empty">' + (sales.length ? "No sales match." : "No sales in this period yet. Use New sale to record one.") + "</p>";
    if (expanded) ensureDetails(expanded);
  }

  function itemsSummary(id) {
    var t = lineText[id];
    if (!t || !t.names.length) return "";
    return t.names.slice(0, 2).join(", ") + (t.names.length > 2 ? " and " + (t.names.length - 2) + " more" : "");
  }

  function row(s) {
    var st = state(s);
    var open = expanded === s.id;
    return '<div class="row row--plain row--sale' + (s.is_void ? " is-hidden" : "") + (open ? " is-open" : "") + '" data-toggle-sale="' + s.id + '" role="button" tabindex="0" aria-expanded="' + open + '">' +
      '<div class="row__main"><span class="row__name">#' + s.number + " · " + esc(s.customer) + "</span>" +
      '<div class="row__sub">' + esc(B.date(s.sold_on) + (itemsSummary(s.id) ? " · " + itemsSummary(s.id) : "")) + "</div>" +
      '<div class="row__tags">' + B.tag(st.label, st.tone) + "</div></div>" +
      '<div class="row__price">' + money(s.total) + (!s.is_void && Number(s.balance) > 0 ? '<span class="small block warn-text">Owes ' + money(s.balance) + "</span>" : "") + "</div>" +
      '<svg class="row__chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></div>' +
      (open ? '<div class="sale-more" data-more="' + s.id + '">' + (details[s.id] ? more(details[s.id]) : '<p class="muted small">Loading the full sale…</p>') + "</div>" : "");
  }

  // Everything about one sale, shown under its row.
  function more(v) {
    var s = v.sale, st = state(s);
    var profit = Number(s.total) - Number(s.cost_total);
    var items = v.lines.map(function (l) {
      var u = l.books_units;
      var sub = [u && u.imei ? "IMEI " + u.imei : "", u && u.condition ? B.CONDITIONS[u.condition] : "", l.item_id ? "Accessory from stock" : "", !l.unit_id && !l.item_id ? "Not from stock" : ""].filter(Boolean).join(" · ");
      var lineProfit = l.quantity * (Number(l.unit_price) - Number(l.unit_cost));
      return "<tr><td>" + esc(l.description) + (sub ? '<span class="muted small block">' + esc(sub) + "</span>" : "") + "</td>" +
        '<td class="num">' + l.quantity + '</td><td class="num">' + money(l.unit_price) + '</td><td class="num">' + money(l.quantity * l.unit_price) + "</td>" +
        '<td class="num muted">' + money(l.quantity * l.unit_cost) + '</td><td class="num ' + (lineProfit < 0 ? "neg" : "pos") + '">' + money(lineProfit) + "</td></tr>";
    }).join("");
    var pays = v.payments.map(function (p) {
      var u = p.books_units;
      var what = p.method === "swap" && u ?
        "Trade-in: " + B.unitName(u) + (u.imei ? " · IMEI " + u.imei : "") + (u.battery_health ? " · battery " + u.battery_health + "%" : "") + " · now " + (B.UNIT_STATUS[u.status] || u.status).toLowerCase() :
        B.METHODS[p.method] + (p.note ? " · " + p.note : "");
      return '<li><span>' + esc(what) + '<small>' + B.date(p.paid_on) + "</small></span><b>" + money(p.amount) + "</b></li>";
    }).join("");
    return '<div class="facts">' +
        "<div><span>Customer</span><b>" + esc(s.customer) + (s.customer_phone ? '<span class="muted small block">' + esc(s.customer_phone) + "</span>" : "") + "</b></div>" +
        "<div><span>Invoice</span><b>" + saleNo(s.number) + '<span class="muted small block">' + B.date(s.sold_on) + "</span></b></div>" +
        "<div><span>Status</span><b>" + B.tag(st.label, st.tone) + (s.due_on && Number(s.balance) > 0 ? '<span class="muted small block">Due ' + B.date(s.due_on) + "</span>" : "") + "</b></div>" +
        "<div><span>Recorded</span><b>" + B.date(s.created_at) + (s.updated_at && String(s.updated_at).slice(0, 16) !== String(s.created_at).slice(0, 16) ? '<span class="muted small block">Changed ' + B.date(s.updated_at) + "</span>" : "") + "</b></div>" +
      "</div>" +
      '<div class="sale-more__grid">' +
        '<div class="sale-more__items"><table class="lines"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th><th class="num">Cost</th><th class="num">Profit</th></tr></thead><tbody>' + items + "</tbody></table></div>" +
        '<div class="sale-more__side">' +
          '<ul class="statement">' +
            (Number(s.discount) ? "<li><span>Subtotal</span><b>" + money(s.subtotal) + "</b></li><li><span>Discount</span><b>-" + money(s.discount) + "</b></li>" : "") +
            '<li class="sub"><span>Total</span><b>' + money(s.total) + "</b></li>" +
            "<li><span>Paid</span><b>" + money(s.paid) + "</b></li>" +
            '<li class="' + (Number(s.balance) > 0 ? "owed" : "") + '"><span>Balance</span><b>' + money(s.balance) + "</b></li>" +
            "<li><span>Cost of goods</span><b>" + money(s.cost_total) + "</b></li>" +
            '<li class="sub"><span>Gross profit<small>' + (Number(s.total) ? Math.round(profit / Number(s.total) * 100) + "% margin" : "") + "</small></span><b" + (profit < 0 ? ' class="neg"' : "") + ">" + money(profit) + "</b></li>" +
          "</ul>" +
        "</div>" +
      "</div>" +
      dealResult(v) +
      '<div class="sale-more__pays"><h4>Payments</h4>' + (pays ? '<ul class="statement">' + pays + "</ul>" : '<p class="muted small">Nothing paid yet.</p>') + "</div>" +
      (s.notes ? '<p class="sale-more__notes"><b>Notes</b> ' + esc(s.notes) + "</p>" : "") +
      (s.is_void ? '<p class="error">Voided on ' + B.date(s.voided_at) + ". Its stock went back on the shelf and its payments were removed.</p>" : "") +
      '<div class="sale-more__actions">' +
        (!s.is_void ? '<button class="btn btn--small" type="button" data-more-act="open">' + (Number(s.balance) > 0 ? "Record payment or void" : "Open sale") + "</button>" +
          '<button class="btn btn--line btn--small" type="button" data-more-act="edit">Edit sale</button>' : '<button class="btn btn--line btn--small" type="button" data-more-act="open">Open sale</button>') +
        '<button class="btn btn--line btn--small" type="button" data-more-act="print">Print or save PDF</button>' +
        '<a class="btn btn--line btn--small" data-more-act="whatsapp" target="_blank" rel="noopener" href="' + esc(whatsappFor(v)) + '">Send on WhatsApp</a>' +
      "</div>";
  }

  function ensureDetails(id) {
    if (details[id]) return;
    fetchSale(id).then(function (v) {
      details[id] = v;
      B.audit("view", "viewed sale", "Viewed sale #" + v.sale.number + " · " + v.sale.customer, { sale_id: v.sale.id });
      var box = document.querySelector('[data-more="' + id + '"]');
      if (box) box.innerHTML = more(v);
    }).catch(function (e) { B.toast(B.explain(e), true); });
  }

  function toggle(id) {
    expanded = expanded === id ? null : id;
    render();
    if (expanded) {
      ensureDetails(expanded);
      var el = document.querySelector('[data-toggle-sale="' + expanded + '"]');
      if (el) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  $("sales-rows").addEventListener("click", function (e) {
    var act = e.target.closest("[data-more-act]");
    if (act) {
      var v = details[expanded];
      if (!v) return;
      if (act.dataset.moreAct === "open") openSale(v.sale.id);
      if (act.dataset.moreAct === "edit") openEdit(v);
      if (act.dataset.moreAct === "print") { viewing = v; printInvoice(); }
      if (act.dataset.moreAct === "whatsapp") B.audit("view", "sent on whatsapp", "Sent sale #" + v.sale.number + " on WhatsApp · " + v.sale.customer, { sale_id: v.sale.id });
      return;
    }
    if (e.target.closest(".sale-more")) return;
    var r = e.target.closest("[data-toggle-sale]");
    if (r) toggle(r.dataset.toggleSale);
  });
  $("sales-rows").addEventListener("keydown", function (e) {
    var r = e.target.closest("[data-toggle-sale]");
    if (!r || e.target !== r || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    toggle(r.dataset.toggleSale);
  });

  /* ---------- New sale ---------- */

  var form = B.sheet("sale-dialog", "New sale",
    '<div class="st-grid"><div class="pe-fields">' +
      '<div class="two"><label>Customer<input id="sl-customer" type="text" list="contacts-list" maxlength="120" placeholder="Leave empty for a walk-in"></label>' +
      '<label>Phone number<input id="sl-phone" type="text" inputmode="tel" maxlength="40"></label></div>' +
      '<div class="two"><label>Date of sale<input id="sl-date" type="date"></label>' +
      '<label>Balance due by <span class="muted">(optional)</span><input id="sl-due" type="date"></label></div>' +
      '<fieldset><legend>Items</legend>' +
        '<div id="sl-lines"></div>' +
        '<div class="adder">' +
          '<label class="sr" for="sl-find-phone">Add a phone from stock</label>' +
          '<input id="sl-find-phone" type="search" list="sl-phones" placeholder="Add a phone: type its model or IMEI">' +
          '<label class="sr" for="sl-find-item">Add an accessory</label><select id="sl-find-item"></select>' +
        "</div>" +
        '<button class="link" type="button" id="sl-add-other">Add something else, like a repair or an item not in stock</button>' +
      "</fieldset>" +
      '<fieldset><legend>Trade-in</legend>' +
        '<label class="check"><input id="sl-swap" type="checkbox"> The customer is trading in a phone</label>' +
        '<div class="pe-fields" id="sl-swap-fields" hidden>' +
          '<label>Model<input id="sw-model" type="text" list="models-list" maxlength="120" placeholder="e.g. iPhone 13 Pro"></label>' +
          '<div class="two"><label>Storage<input id="sw-storage" type="text" list="storage-list" maxlength="20"></label>' +
          '<label>Colour<input id="sw-colour" type="text" maxlength="40"></label></div>' +
          '<div class="two"><label>IMEI<input id="sw-imei" type="text" inputmode="numeric" maxlength="20" placeholder="15 digits"></label>' +
          '<label>Battery health<span class="opt-unit"><input id="sw-battery" type="number" min="1" max="100" inputmode="numeric"><span>%</span></span></label></div>' +
          '<div class="two"><label>Condition<select id="sw-condition">' + B.options(B.CONDITIONS, "used") + "</select></label>" +
          '<label>Value given<span class="opt-price"><span>₦</span><input id="sw-value" type="text" inputmode="decimal" placeholder="e.g. 350k"></span></label></div>' +
          '<label>You plan to sell it for <span class="muted">(optional)</span><span class="opt-price"><span>₦</span><input id="sw-asking" type="text" inputmode="decimal" placeholder="e.g. 700k"></span></label>' +
          '<label>Notes on its condition<input id="sw-notes" type="text" maxlength="200" placeholder="e.g. cracked back, Face ID works"></label>' +
          '<p class="muted small" id="sw-note">It goes into stock as a trade-in, with its value as the cost.</p>' +
        "</div>" +
      "</fieldset>" +
      '<fieldset><legend>Payment</legend>' +
        '<div id="sl-pays"></div>' +
        '<button class="link" type="button" id="sl-pay-add">Split the payment across another method</button>' +
      "</fieldset>" +
      '<label>Notes<textarea id="sl-notes" rows="2" placeholder="Shown on the invoice, e.g. 6 months warranty"></textarea></label>' +
    "</div>" +
    '<aside class="st-output">' +
      '<p class="st-result" id="sl-total">₦0</p>' +
      '<ul class="st-lines" id="sl-sum"></ul>' +
      '<label class="disc">Discount<span class="opt-price"><span>₦</span><input id="sl-discount" type="text" inputmode="decimal" placeholder="0"></span></label>' +
      '<button class="btn btn--line btn--small full" type="button" id="sl-paid-all">Customer paid the rest</button>' +
    "</aside></div>",
    '<span class="spacer"></span><button class="btn btn--line" type="button" data-cancel>Cancel</button><button class="btn" id="sl-save" type="submit">Record sale</button>');

  var phoneList = document.createElement("datalist");
  phoneList.id = "sl-phones";
  document.body.appendChild(phoneList);

  function unitLabel(u) {
    return B.unitName(u) + " · " + (u.imei ? u.imei : "no IMEI " + u.id.slice(0, 4)) + (u.asking_price ? " · " + money(u.asking_price) : "");
  }

  function chosenUnits() {
    return Array.prototype.map.call(document.querySelectorAll("#sl-lines [data-unit]"), function (r) { return r.dataset.unit; });
  }

  // In edit mode, the accessories already on this sale count as available.
  function available(i) {
    return i.on_hand + (editing && editing.items[i.id] || 0);
  }

  function fillPickers() {
    var taken = chosenUnits();
    phoneChoices = {};
    phoneList.innerHTML = B.data.units.filter(function (u) { return taken.indexOf(u.id) < 0; }).map(function (u) {
      var label = unitLabel(u);
      phoneChoices[label] = u;
      return '<option value="' + esc(label) + '"></option>';
    }).join("");
    var items = B.data.items.filter(function (i) { return i.is_active; });
    $("sl-find-item").innerHTML = '<option value="">Add an accessory…</option>' + items.map(function (i) {
      var n = available(i);
      return '<option value="' + i.id + '"' + (n ? "" : " disabled") + ">" + esc(i.name) + " · " + (n ? n + " left · " + money(i.sell_price) : "out of stock") + "</option>";
    }).join("");
  }

  function lineRow(kind, opts) {
    var r = document.createElement("div");
    r.className = "line";
    if (kind === "unit") r.dataset.unit = opts.id;
    if (kind === "item") r.dataset.item = opts.id;
    r.innerHTML = '<div class="line__desc"><input type="text" maxlength="200" aria-label="Description" placeholder="What was sold">' +
      (opts.note ? '<span class="muted small">' + esc(opts.note) + "</span>" : "") + "</div>" +
      '<input class="line__qty" type="number" min="1" step="1" inputmode="numeric" aria-label="Quantity"' + (kind === "unit" ? " readonly" : "") + ">" +
      '<span class="opt-price"><span>₦</span><input class="line__price" type="text" inputmode="decimal" aria-label="Price each" placeholder="Price"></span>' +
      '<button class="x" type="button" data-line-remove aria-label="Remove this item">&times;</button>' +
      '<div class="line__cost"><label><span>Your cost each</span><span class="opt-price"><span>₦</span><input class="line__costin" type="text" inputmode="decimal" aria-label="What this cost you, each" placeholder="' +
      (kind === "other" ? "What you paid" : "0") + '"></span></label><span class="line__profit"></span></div>';
    r.querySelector(".line__desc input").value = opts.description || "";
    r.querySelector(".line__costin").value = opts.cost === undefined || opts.cost === null || opts.cost === "" ? "" : Number(opts.cost);
    r.querySelector(".line__qty").value = opts.quantity || 1;
    r.querySelector(".line__price").value = opts.price ? Number(opts.price) : "";
    if (opts.max) r.querySelector(".line__qty").max = opts.max;
    $("sl-lines").appendChild(r);
    fillPickers();
    summary();
    return r;
  }

  function payRow(amount, method, paidOn) {
    var r = document.createElement("div");
    r.className = "opt-row pay";
    r.innerHTML = '<span class="opt-price"><span>₦</span><input type="text" inputmode="decimal" aria-label="Amount paid" placeholder="Amount paid now"></span>' +
      '<select aria-label="Paid by">' + B.options(PAY_METHODS, method || "transfer") + "</select>" +
      '<button class="x" type="button" data-pay-remove aria-label="Remove this payment">&times;</button>';
    r.querySelector("input").value = amount || "";
    // Payments keep their own date. New ones default to the sale date, or today when editing.
    r.dataset.paidOn = paidOn || (editing ? B.today() : "");
    $("sl-pays").appendChild(r);
    return r;
  }

  function resetForm() {
    $("sl-customer").value = "";
    $("sl-phone").value = "";
    $("sl-date").value = B.today();
    $("sl-due").value = "";
    $("sl-lines").innerHTML = "";
    $("sl-pays").innerHTML = "";
    $("sl-notes").value = "";
    $("sl-discount").value = "";
    $("sl-swap").checked = false;
    $("sl-swap-fields").hidden = true;
    ["sw-model", "sw-storage", "sw-colour", "sw-imei", "sw-battery", "sw-value", "sw-asking", "sw-notes"].forEach(function (id) { $(id).value = ""; });
    $("sw-condition").value = "used";
    lockTrade(false);
    $("sl-find-phone").value = "";
  }

  // A trade-in that has since been resold can't be changed or removed.
  function lockTrade(locked) {
    $("sl-swap").disabled = locked;
    $("sl-swap-fields").querySelectorAll("input, select").forEach(function (el) { el.disabled = locked; });
    $("sw-note").textContent = locked ? "This phone has since been sold again, so this trade-in can't be changed." :
      editing && editing.trade ? "Changes here update the phone in stock." : "It goes into stock as a trade-in, with its value as the cost.";
  }

  function openNew(prefill) {
    editing = null;
    resetForm();
    payRow("", "transfer");
    fillPickers();
    if (prefill && prefill.unit) addUnit(prefill.unit);
    summary();
    $("sl-save").textContent = "Record sale";
    B.open(form, "New sale");
  }

  function openEdit(v) {
    var s = v.sale;
    var trades = v.payments.filter(function (p) { return p.method === "swap"; });
    editing = { id: s.id, number: s.number, items: {}, trade: null, others: [] };
    v.lines.forEach(function (l) { if (l.item_id) editing.items[l.item_id] = (editing.items[l.item_id] || 0) + l.quantity; });
    resetForm();

    var contact = s.contact_id && B.data.contacts.find(function (c) { return c.id === s.contact_id; });
    $("sl-customer").value = contact ? contact.name : s.customer_name;
    $("sl-phone").value = s.customer_phone;
    $("sl-date").value = String(s.sold_on).slice(0, 10);
    $("sl-due").value = s.due_on ? String(s.due_on).slice(0, 10) : "";
    $("sl-notes").value = s.notes;
    $("sl-discount").value = Number(s.discount) || "";

    v.lines.forEach(function (l) {
      if (l.unit_id) {
        var u = l.books_units || {};
        lineRow("unit", { id: l.unit_id, description: l.description, price: l.unit_price, cost: l.unit_cost, note: (u.imei ? "IMEI " + u.imei : "No IMEI") + (u.condition ? " · " + B.CONDITIONS[u.condition] : "") });
      } else if (l.item_id) {
        var i = B.data.items.find(function (x) { return x.id === l.item_id; });
        lineRow("item", { id: l.item_id, description: l.description, price: l.unit_price, cost: l.unit_cost, quantity: l.quantity, max: i ? available(i) : l.quantity, note: i ? available(i) + " available" : "" });
      } else {
        lineRow("other", { description: l.description, price: l.unit_price, cost: Number(l.unit_cost) ? l.unit_cost : "", quantity: l.quantity });
      }
    });

    // The form edits one trade-in. Any others on the sale are kept as they are.
    trades.forEach(function (p, n) {
      var u = p.books_units || {};
      var kept = { unit_id: p.unit_id, model: u.model || "Trade-in", storage: u.storage || "", colour: u.colour || "", imei: u.imei || "",
        battery_health: u.battery_health || "", condition: u.condition || "used", value: Number(p.amount),
        asking_price: u.asking_price == null ? "" : Number(u.asking_price) };
      if (n > 0) { editing.others.push(kept); return; }
      editing.trade = { id: p.unit_id, locked: u.status !== "in_stock" && u.status !== "reserved" };
      $("sl-swap").checked = true;
      $("sl-swap-fields").hidden = false;
      $("sw-model").value = kept.model;
      $("sw-storage").value = kept.storage;
      $("sw-colour").value = kept.colour;
      $("sw-imei").value = kept.imei;
      $("sw-battery").value = kept.battery_health;
      $("sw-condition").value = kept.condition;
      $("sw-value").value = kept.value;
      $("sw-asking").value = kept.asking_price;
      lockTrade(editing.trade.locked);
    });

    var pays = v.payments.filter(function (p) { return p.method !== "swap"; });
    pays.forEach(function (p) { payRow(Number(p.amount), p.method, String(p.paid_on).slice(0, 10)); });
    if (!pays.length) payRow("", "transfer");
    fillPickers();
    summary();
    $("sl-save").textContent = "Save changes";
    B.open(form, "Edit sale #" + s.number);
  }

  function addUnit(u) {
    lineRow("unit", { id: u.id, description: B.unitName(u), price: u.asking_price, cost: u.cost_price, note: (u.imei ? "IMEI " + u.imei : "No IMEI") + " · " + B.CONDITIONS[u.condition] });
  }

  $("sl-find-phone").addEventListener("input", function () {
    var u = phoneChoices[$("sl-find-phone").value];
    if (!u) return;
    $("sl-find-phone").value = "";
    addUnit(u);
  });
  // Typing or scanning a full IMEI and pressing Enter adds that phone.
  $("sl-find-phone").addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    var v = $("sl-find-phone").value.replace(/\D/g, "");
    var u = v.length === 15 && B.data.units.find(function (x) { return x.imei === v && chosenUnits().indexOf(x.id) < 0; });
    if (u) { $("sl-find-phone").value = ""; addUnit(u); }
    else B.toast(v.length === 15 ? "No phone in stock has that IMEI." : "Pick a phone from the list, or type its full 15-digit IMEI.", true);
  });

  $("sl-find-item").addEventListener("change", function () {
    var i = B.data.items.find(function (x) { return x.id === $("sl-find-item").value; });
    $("sl-find-item").value = "";
    if (!i) return;
    var existing = document.querySelector('#sl-lines [data-item="' + i.id + '"] .line__qty');
    if (existing) { existing.value = Math.min(Number(existing.value) + 1, available(i)); summary(); return; }
    lineRow("item", { id: i.id, description: i.name, price: i.sell_price, cost: i.cost_price, max: available(i), note: available(i) + (editing ? " available" : " in stock") });
  });

  $("sl-add-other").addEventListener("click", function () {
    lineRow("other", {}).querySelector(".line__desc input").focus();
  });

  $("sl-lines").addEventListener("click", function (e) {
    var b = e.target.closest("[data-line-remove]");
    if (!b) return;
    b.closest(".line").remove();
    fillPickers();
    summary();
  });
  $("sl-pays").addEventListener("click", function (e) {
    var b = e.target.closest("[data-pay-remove]");
    if (!b) return;
    b.closest(".pay").remove();
    if (!$("sl-pays").children.length) payRow("", "transfer");
    summary();
  });
  $("sl-pay-add").addEventListener("click", function () {
    payRow("", "cash").querySelector("input").focus();
  });
  $("sl-swap").addEventListener("change", function () {
    $("sl-swap-fields").hidden = !$("sl-swap").checked;
    if ($("sl-swap").checked) $("sw-model").focus();
    summary();
  });
  form.addEventListener("input", summary);
  form.addEventListener("change", summary);

  function num(v) { var n = B.amount(v); return isFinite(n) ? n : 0; }

  function figures() {
    var sub = 0, cost = 0, missing = 0;
    document.querySelectorAll("#sl-lines .line").forEach(function (r) {
      var qty = Math.max(1, Math.round(Number(r.querySelector(".line__qty").value) || 1));
      var price = num(r.querySelector(".line__price").value);
      var raw = r.querySelector(".line__costin").value.trim();
      var each = num(raw);
      sub += qty * price;
      cost += qty * each;
      if (!raw) missing++;
      // Each line shows its own profit as you type.
      var out = r.querySelector(".line__profit");
      var p = qty * (price - each);
      out.textContent = !raw ? "No cost entered: the whole price counts as profit" : (p < 0 ? "Loss " : "Profit ") + money(Math.abs(p)) + (price ? " · " + Math.round(p / (qty * price) * 100) + "%" : "");
      out.className = "line__profit" + (!raw ? " is-missing" : p < 0 ? " is-loss" : "");
    });
    var discount = num($("sl-discount").value);
    var trade = ($("sl-swap").checked ? num($("sw-value").value) : 0) +
      (editing ? editing.others.reduce(function (a, t) { return a + t.value; }, 0) : 0);
    var paid = 0;
    document.querySelectorAll("#sl-pays .pay input").forEach(function (i) { paid += num(i.value); });
    var total = sub - discount;
    return { sub: sub, discount: discount, total: total, trade: trade, paid: paid, balance: total - trade - paid, cost: cost, profit: total - cost, missing: missing };
  }

  function summary() {
    var f = figures();
    var li = function (k, v, cls) { return "<li" + (cls ? ' class="' + cls + '"' : "") + "><span>" + k + "</span><b>" + v + "</b></li>"; };
    $("sl-total").textContent = money(f.total);
    $("sl-sum").innerHTML = li("Items", money(f.sub)) +
      (f.discount ? li("Discount", "-" + money(f.discount)) : "") +
      (f.trade ? li("Trade-in", "-" + money(f.trade)) : "") +
      li(editing ? "Paid" : "Paid now", money(f.paid)) +
      li(f.balance < 0 ? "Too much paid" : "Still owed", money(Math.abs(f.balance)), f.balance > 0 ? "is-owed" : f.balance < 0 ? "is-over" : "") +
      '<li class="sum-gap"><span>Your cost</span><b>' + money(f.cost) + "</b></li>" +
      li(f.profit < 0 ? "Loss on this sale" : "Profit on this sale", money(Math.abs(f.profit)) + (f.total ? " · " + Math.round(f.profit / f.total * 100) + "%" : ""), f.profit < 0 ? "is-over" : "is-profit") +
      deal(f) +
      (f.missing ? '<li class="sum-note"><span>' + f.missing + (f.missing === 1 ? " item has" : " items have") + " no cost entered</span></li>" : "");
    $("sl-due").closest("label").classList.toggle("is-dim", f.balance <= 0);
  }

  // What a swap means for the shop: the trade-in is held as stock at its value, and its profit
  // only comes when it's resold. Until then the shop can be out of pocket on the deal.
  function deal(f) {
    if (!f.trade) return "";
    var phone = $("sw-model").value.trim() || "the trade-in";
    var cash = f.total - f.trade;
    var asking = num($("sw-asking").value);
    var gap = f.cost - cash;
    var out = '<li class="deal"><div><h4>Swap deal</h4><ul>' +
      "<li><span>Money the customer pays</span><b>" + money(cash) + "</b></li>" +
      "<li><span>" + esc(phone) + " goes into stock at</span><b>" + money(f.trade) + "</b></li>" +
      "<li><span>Profit on what you sold</span><b>" + money(f.profit) + "</b></li>";
    if (f.cost) out += gap > 0 ?
      '<li class="deal__note">Until ' + esc(phone) + " sells, you're <b>" + money(gap) + "</b> out of pocket: you paid " + money(f.cost) + " and collect " + money(cash) + ".</li>" :
      '<li class="deal__note">You collect ' + money(-gap) + " more than you paid, before " + esc(phone) + " even sells.</li>";
    out += '<li class="deal__note">Sell ' + esc(phone) + " for more than <b>" + money(f.trade) + "</b> to profit on it." +
      (asking ? " At " + money(asking) + ", the whole deal makes <b>" + money(f.profit + asking - f.trade) + "</b>." : "") + "</li>";
    return out + "</ul></div></li>";
  }

  $("sl-paid-all").addEventListener("click", function () {
    var f = figures();
    var rows = document.querySelectorAll("#sl-pays .pay input");
    var first = rows[0];
    var rest = f.balance + num(first.value);
    first.value = rest > 0 ? rest : "";
    summary();
  });

  function readSale() {
    var lines = Array.prototype.map.call(document.querySelectorAll("#sl-lines .line"), function (r, n) {
      var desc = r.querySelector(".line__desc input").value.trim();
      var qty = r.querySelector(".line__qty").value.trim();
      if (!desc) throw new Error("Item " + (n + 1) + " needs a description.");
      if (!/^\d+$/.test(qty) || Number(qty) < 1) throw new Error("The quantity for " + desc + " must be a whole number.");
      if (r.dataset.item) {
        var i = B.data.items.find(function (x) { return x.id === r.dataset.item; });
        if (i && Number(qty) > available(i)) throw new Error("Only " + available(i) + " of " + i.name + " in stock.");
      }
      return {
        unit_id: r.dataset.unit || null,
        item_id: r.dataset.item || null,
        description: desc,
        quantity: Number(qty),
        unit_price: B.readAmount(r.querySelector(".line__price"), "the price of " + desc),
        unit_cost: B.readAmount(r.querySelector(".line__costin"), "the cost of " + desc, { optional: true })
      };
    });
    if (!lines.length) throw new Error("Add at least one item: a phone from stock, an accessory, or something else.");
    var f = figures();
    var discount = B.readAmount($("sl-discount"), "the discount", { optional: true }) || 0;
    if (discount > f.sub) throw new Error("The discount is more than the items cost.");

    var trades = [];
    if ($("sl-swap").checked) {
      var imei = $("sw-imei").value.replace(/\D/g, "");
      if (!$("sw-model").value.trim()) throw new Error("Enter the model of the phone being traded in.");
      if (imei && imei.length !== 15) throw new Error("The trade-in's IMEI should be 15 digits. Leave it empty if you don't have it.");
      var battery = $("sw-battery").value.trim();
      if (battery && !(Number(battery) >= 1 && Number(battery) <= 100)) throw new Error("Battery health is a percentage from 1 to 100.");
      trades.push({
        unit_id: editing && editing.trade ? editing.trade.id : "",
        model: $("sw-model").value.trim(), storage: $("sw-storage").value.trim(), colour: $("sw-colour").value.trim(),
        imei: imei, battery_health: battery ? Math.round(Number(battery)) : "", condition: $("sw-condition").value,
        value: B.readAmount($("sw-value"), "the trade-in value", { positive: true }), notes: $("sw-notes").value.trim(),
        asking_price: B.readAmount($("sw-asking"), "the price you plan to sell it for", { optional: true })
      });
    }
    if (editing) trades = trades.concat(editing.others);

    var pays = [];
    document.querySelectorAll("#sl-pays .pay").forEach(function (r) {
      var a = B.readAmount(r.querySelector("input"), "the payment", { optional: true });
      if (a) pays.push({ amount: a, method: r.querySelector("select").value, paid_on: r.dataset.paidOn });
    });
    if (f.balance < -0.004) throw new Error("The payments" + (f.trade ? " and trade-in" : "") + " come to " + money(-f.balance) + " more than the total. If you gave the customer change, enter only what you kept.");
    if (f.balance > 0.004 && !$("sl-customer").value.trim()) throw new Error("This sale isn't fully paid. Add the customer's name so you can follow up the " + money(f.balance) + ".");

    return {
      lines: lines, trade_ins: trades, payments: pays, discount: discount,
      sold_on: $("sl-date").value || B.today(), due_on: f.balance > 0 ? $("sl-due").value : "",
      notes: $("sl-notes").value.trim()
    };
  }

  form.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    var saved = null;
    var changing = editing;
    B.save(form, $("sl-save"), function () {
      var sale = readSale();
      return B.ensureContact($("sl-customer").value, $("sl-phone").value, "customer").then(function (c) {
        sale.contact_id = c ? c.id : "";
        sale.customer_name = c ? c.name : "";
        sale.customer_phone = $("sl-phone").value.trim() || (c ? c.phone : "");
        if (changing) return must(db.rpc("books_update_sale", { sale_id: changing.id, sale: sale })).then(function () { return changing.id; });
        return must(db.rpc("books_record_sale", { sale: sale }));
      }).then(function (id) { saved = id; });
    }, changing ? "Sale #" + changing.number + " updated." : "Sale recorded.").then(function () {
      if (saved) openSale(saved);
    });
  });

  // Choosing a known customer fills in their phone number.
  $("sl-customer").addEventListener("change", function () {
    var c = B.findContact($("sl-customer").value);
    if (c) {
      $("sl-customer").value = c.name;
      if (c.phone) $("sl-phone").value = c.phone;
    }
  });

  /* ---------- One sale ---------- */

  var view = B.sheet("sale-view", "Sale", '<div id="sv-body"></div>',
    '<button class="btn btn--danger-line" type="button" id="sv-void">Void sale</button>' +
    '<button class="btn btn--line" type="button" id="sv-edit">Edit sale</button><span class="spacer"></span>' +
    '<a class="btn btn--line" id="sv-whatsapp" target="_blank" rel="noopener">Send on WhatsApp</a>' +
    '<button class="btn" type="button" id="sv-print">Print or save PDF</button>', "mid");

  function fetchSale(id) {
    return Promise.all([
      must(db.from("books_sales_list").select("*").eq("id", id).single()),
      must(db.from("books_sale_lines").select("*, books_units(imei, condition)").eq("sale_id", id).order("position")),
      must(db.from("books_payments").select("*, books_units(model, storage, colour, imei, status, condition, battery_health, asking_price)").eq("sale_id", id).order("paid_on").order("created_at"))
    ]).then(function (r) {
      var v = { sale: r[0], lines: r[1], payments: r[2], resales: [] };
      var trades = v.payments.filter(function (p) { return p.unit_id; }).map(function (p) { return p.unit_id; });
      if (!trades.length) return v;
      // Where each trade-in phone was sold on, if it has been.
      return must(db.from("books_sale_lines").select("unit_id, unit_price, unit_cost, books_sales!inner(id, number, sold_on, is_void)")
        .in("unit_id", trades).eq("books_sales.is_void", false)).then(function (rows) { v.resales = rows; return v; });
    });
  }

  // The full result of a swap: profit on this sale plus what each trade-in made (or will make) when resold.
  function dealResult(v) {
    var trades = v.payments.filter(function (p) { return p.method === "swap" && p.books_units; });
    if (!trades.length || v.sale.is_void) return "";
    var s = v.sale;
    var here = Number(s.total) - Number(s.cost_total);
    var realised = here, pending = 0, open = 0;
    var rows = trades.map(function (p) {
      var u = p.books_units, value = Number(p.amount);
      var sold = (v.resales || []).find(function (r) { return r.unit_id === p.unit_id; });
      if (sold) {
        var gain = Number(sold.unit_price) - value;
        realised += gain;
        return "<li><span>" + esc(B.unitName(u)) + " resold on sale #" + sold.books_sales.number + " for " + money(sold.unit_price) +
          "<small>Taken in at " + money(value) + " · " + B.date(sold.books_sales.sold_on) + "</small></span><b class=\"" + (gain < 0 ? "neg" : "pos") + "\">" + (gain < 0 ? "-" : "+") + money(Math.abs(gain)) + "</b></li>";
      }
      if (u.status === "written_off") {
        realised -= value;
        return "<li><span>" + esc(B.unitName(u)) + " written off<small>Taken in at " + money(value) + "</small></span><b class=\"neg\">-" + money(value) + "</b></li>";
      }
      open++;
      var ask = Number(u.asking_price) || 0;
      if (ask) pending += ask - value;
      return "<li><span>" + esc(B.unitName(u)) + " still in stock<small>Break-even at " + money(value) + (ask ? " · priced at " + money(ask) : " · no selling price set yet") +
        "</small></span><b>" + (ask ? "+" + money(ask - value) + " if sold" : "—") + "</b></li>";
    }).join("");
    return '<div class="deal deal--result"><h4>Swap deal result</h4><ul class="statement">' +
      "<li><span>Profit on what was sold here</span><b>" + money(here) + "</b></li>" + rows +
      '<li class="total"><span>' + (open ? "Deal profit so far" : "Whole deal profit") + "</span><b" + (realised < 0 ? ' class="neg"' : "") + ">" + money(realised) + "</b></li>" +
      (open && pending ? '<li><span>When the trade-in sells at its price</span><b>' + money(realised + pending) + "</b></li>" : "") +
      "</ul></div>";
  }

  function openSale(id) {
    return fetchSale(id).then(function (v) {
      viewing = v;
      B.audit("view", "viewed sale", "Viewed sale #" + v.sale.number + " · " + v.sale.customer, { sale_id: v.sale.id });
      renderSale();
      if (!view.open) B.open(view, "Sale #" + viewing.sale.number);
      else B.snap(view);
    }).catch(function (e) { B.toast(B.explain(e), true); });
  }

  function renderSale() {
    var s = viewing.sale, st = state(s);
    var lines = viewing.lines.map(function (l) {
      var sub = l.books_units ? (l.books_units.imei ? "IMEI " + l.books_units.imei : "") : "";
      return "<tr><td>" + esc(l.description) + (sub ? '<span class="muted small block">' + esc(sub) + "</span>" : "") + "</td>" +
        '<td class="num">' + l.quantity + '</td><td class="num">' + money(l.unit_price) + '</td><td class="num">' + money(l.quantity * l.unit_price) + "</td></tr>";
    }).join("");
    var pays = viewing.payments.map(function (p) {
      var what = p.method === "swap" && p.books_units ? "Trade-in: " + B.unitName(p.books_units) + (p.books_units.imei ? " (IMEI " + p.books_units.imei + ")" : "") : B.METHODS[p.method];
      return '<div class="mini"><span>' + esc(what) + " · " + B.date(p.paid_on) + "</span><b>" + money(p.amount) + "</b>" +
        (p.method !== "swap" && !s.is_void ? B.iconButton("remove", "Remove this payment", 'data-pay-del="' + p.id + '"') : "<i></i>") + "</div>";
    }).join("");
    var profit = Number(s.total) - Number(s.cost_total);
    $("sv-body").innerHTML =
      '<div class="facts">' +
        "<div><span>Customer</span><b>" + esc(s.customer) + (s.customer_phone ? '<span class="muted small block">' + esc(s.customer_phone) + "</span>" : "") + "</b></div>" +
        "<div><span>Date</span><b>" + B.date(s.sold_on) + "</b></div>" +
        "<div><span>Invoice</span><b>" + saleNo(s.number) + "</b></div>" +
        "<div><span>Status</span><b>" + B.tag(st.label, st.tone) + "</b></div>" +
      "</div>" +
      '<table class="lines"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>' + lines + "</tbody></table>" +
      '<ul class="st-lines totals">' +
        (Number(s.discount) ? "<li><span>Subtotal</span><b>" + money(s.subtotal) + "</b></li><li><span>Discount</span><b>-" + money(s.discount) + "</b></li>" : "") +
        "<li><span>Total</span><b>" + money(s.total) + "</b></li>" +
        "<li><span>Paid</span><b>" + money(s.paid) + "</b></li>" +
        "<li" + (Number(s.balance) > 0 ? ' class="is-owed"' : "") + "><span>Balance</span><b>" + money(s.balance) + "</b></li>" +
      "</ul>" +
      '<p class="muted small">Cost of goods ' + money(s.cost_total) + " · Gross profit " + money(profit) + (Number(s.total) ? " (" + Math.round(profit / Number(s.total) * 100) + "%)" : "") + "</p>" +
      (s.is_void ? '<p class="error">Voided on ' + B.date(s.voided_at) + ". Its stock went back on the shelf and its payments were removed.</p>" : "") +
      dealResult(viewing) +
      '<fieldset><legend>Payments</legend>' + (pays ? '<div class="minis">' + pays + "</div>" : '<p class="muted small">Nothing paid yet.</p>') +
        (!s.is_void && Number(s.balance) > 0 ?
          '<div class="opt-row pay pay--new"><span class="opt-price"><span>₦</span><input id="sv-amount" type="text" inputmode="decimal" aria-label="Amount received" placeholder="' + esc(String(Number(s.balance))) + '"></span>' +
          '<select id="sv-method" aria-label="Paid by">' + B.options(PAY_METHODS) + "</select>" +
          '<input id="sv-date" type="date" aria-label="Date paid" value="' + B.today() + '">' +
          '<button class="btn btn--small" type="button" id="sv-pay">Record payment</button></div>' : "") +
      "</fieldset>" +
      (s.notes ? '<p class="muted small">Notes: ' + esc(s.notes) + "</p>" : "") +
      (s.due_on && Number(s.balance) > 0 ? '<p class="muted small">Balance due by ' + B.date(s.due_on) + ".</p>" : "");
    $("sv-void").hidden = s.is_void;
    $("sv-edit").hidden = s.is_void;
    $("sv-whatsapp").href = whatsapp();
  }

  view.addEventListener("click", function (e) {
    var del = e.target.closest("[data-pay-del]");
    if (del) {
      B.ask("Remove this payment?", "The amount goes back onto what's owed.", "Remove").then(function (yes) {
        if (!yes) return;
        must(db.from("books_payments").delete().eq("id", del.dataset.payDel)).then(function () {
          B.toast("Payment removed.");
          return refresh();
        }).catch(function (err) { B.toast(B.explain(err), true); });
      });
    }
    if (e.target.id === "sv-pay") takePayment(e.target);
  });

  function takePayment(button) {
    var s = viewing.sale;
    var a;
    try {
      a = $("sv-amount").value.trim() ? B.readAmount($("sv-amount"), "the payment", { positive: true }) : Number(s.balance);
    } catch (err) { return B.showError(view, err.message); }
    B.busy(button, true, "Saving…");
    must(db.from("books_payments").insert({ sale_id: s.id, amount: a, method: $("sv-method").value, paid_on: $("sv-date").value || B.today() })).then(function () {
      B.toast(a >= Number(s.balance) ? "Paid in full." : money(a) + " recorded.");
      return refresh();
    }).catch(function (err) {
      B.busy(button, false, "Saving…");
      B.showError(view, B.explain(err));
    });
  }

  function refresh() {
    var id = viewing.sale.id;
    return openSale(id).then(B.reload);
  }

  $("sv-edit").addEventListener("click", function () {
    var v = viewing;
    view.close();
    openEdit(v);
  });

  $("sv-void").addEventListener("click", function () {
    var s = viewing.sale;
    B.ask("Void sale #" + s.number + "?", "Its phones and accessories go back into stock, and its payments" + (viewing.payments.some(function (p) { return p.method === "swap"; }) ? " and trade-in phone are" : " are") + " removed. This can't be undone.", "Void sale").then(function (yes) {
      if (!yes) return;
      must(db.rpc("books_void_sale", { sale_id: s.id })).then(function () {
        B.toast("Sale voided.");
        return refresh();
      }).catch(function (err) { B.toast(B.explain(err), true); });
    });
  });

  /* ---------- Invoice ---------- */

  function invoiceHtml() {
    var s = viewing.sale, c = B.config;
    var paid = Number(s.balance) <= 0 && !s.is_void;
    var lines = viewing.lines.map(function (l) {
      var imei = l.books_units && l.books_units.imei ? '<small>IMEI ' + esc(l.books_units.imei) + "</small>" : "";
      return "<tr><td>" + esc(l.description) + imei + '</td><td class="num">' + l.quantity + '</td><td class="num">' + money(l.unit_price) + '</td><td class="num">' + money(l.quantity * l.unit_price) + "</td></tr>";
    }).join("");
    var pays = viewing.payments.map(function (p) {
      var what = p.method === "swap" && p.books_units ? "Trade-in: " + B.unitName(p.books_units) : B.METHODS[p.method];
      return "<tr><td>" + esc(what) + "</td><td>" + B.date(p.paid_on) + '</td><td class="num">' + money(p.amount) + "</td></tr>";
    }).join("");
    var contact = [c.address, c.phone, c.email].filter(Boolean).map(esc).join("<br>");
    return '<article class="inv">' +
      '<header class="inv__head"><div><img src="../assets/logo/logo-full.png" alt="" width="90"><p><b>' + B.BUSINESS + "</b>" + (contact ? "<br>" + contact : "") + "</p></div>" +
      '<div class="inv__title"><h1>' + (s.is_void ? "Voided" : paid ? "Receipt" : "Invoice") + "</h1><p>" + saleNo(s.number) + "<br>" + B.date(s.sold_on) + "</p></div></header>" +
      '<section class="inv__to"><span>Billed to</span><b>' + esc(s.customer) + "</b>" + (s.customer_phone ? "<br>" + esc(s.customer_phone) : "") + "</section>" +
      '<table class="inv__lines"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>' + lines + "</tbody></table>" +
      '<table class="inv__totals">' +
        (Number(s.discount) ? "<tr><td>Subtotal</td><td>" + money(s.subtotal) + "</td></tr><tr><td>Discount</td><td>-" + money(s.discount) + "</td></tr>" : "") +
        "<tr><td>Total</td><td>" + money(s.total) + "</td></tr><tr><td>Paid</td><td>" + money(s.paid) + "</td></tr>" +
        '<tr class="inv__due"><td>' + (paid ? "Balance" : "Balance due") + "</td><td>" + money(s.balance) + "</td></tr></table>" +
      (pays ? '<h2>Payments</h2><table class="inv__lines inv__pays"><tbody>' + pays + "</tbody></table>" : "") +
      (s.notes ? '<p class="inv__notes">' + esc(s.notes) + "</p>" : "") +
      (!paid && s.due_on ? '<p class="inv__notes">Please pay the balance by ' + B.date(s.due_on) + ".</p>" : "") +
      '<footer class="inv__foot">Thank you for shopping with ' + B.BUSINESS + ".</footer></article>";
  }

  // Prints from a hidden frame holding only the invoice, so the open sheet can't print on top of it.
  // The frame's title becomes the file name when saving as PDF.
  $("sv-print").addEventListener("click", function () { printInvoice(); });
  $("sv-whatsapp").addEventListener("click", function () {
    B.audit("view", "sent on whatsapp", "Sent sale #" + viewing.sale.number + " on WhatsApp · " + viewing.sale.customer, { sale_id: viewing.sale.id });
  });

  function printInvoice() {
    var s = viewing.sale;
    B.audit("view", "printed invoice", "Printed or saved invoice " + saleNo(s.number) + " · " + s.customer, { sale_id: s.id });
    var old = document.getElementById("print-frame");
    if (old) old.remove();
    var frame = document.createElement("iframe");
    frame.id = "print-frame";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    document.body.appendChild(frame);
    var title = (Number(s.balance) <= 0 && !s.is_void ? "Receipt " : "Invoice ") + saleNo(s.number) + " - " + s.customer;
    frame.onload = function () {
      frame.onload = null;
      frame.contentWindow.focus();
      frame.contentWindow.print();
    };
    var doc = frame.contentDocument;
    doc.open();
    doc.write('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><base href="' + esc(location.href) + '">' +
      '<link rel="stylesheet" href="books.css"></head><body><div class="print" id="print-area">' + invoiceHtml() + "</div></body></html>");
    doc.close();
  }

  function waNumber(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (/^0\d{10}$/.test(d)) return "234" + d.slice(1);
    return d.length >= 10 ? d : "";
  }

  function whatsapp() { return whatsappFor(viewing); }

  function whatsappFor(v) {
    var s = v.sale;
    var paid = Number(s.balance) <= 0;
    var text = B.BUSINESS + " · " + (paid ? "Receipt" : "Invoice") + " " + saleNo(s.number) + " · " + B.date(s.sold_on) + "\n\n" +
      v.lines.map(function (l) {
        return (l.quantity > 1 ? l.quantity + " × " : "") + l.description + (l.books_units && l.books_units.imei ? " (IMEI " + l.books_units.imei + ")" : "") + ": " + money(l.quantity * l.unit_price);
      }).join("\n") + "\n\n" +
      (Number(s.discount) ? "Discount: -" + money(s.discount) + "\n" : "") +
      "Total: " + money(s.total) + "\nPaid: " + money(s.paid) + "\n" +
      (paid ? "Fully paid. Thank you!" : "Balance due: " + money(s.balance) + (s.due_on ? " by " + B.date(s.due_on) : ""));
    return "https://wa.me/" + waNumber(s.customer_phone) + "?text=" + encodeURIComponent(text);
  }

  B.actions["new-sale"] = function (prefill) { openNew(prefill); };
  B.actions["open-sale"] = openSale;
  B.sales = { saleNo: saleNo, state: state };
  B.register("sales", { load: load });
})(window.Books);
