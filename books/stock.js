// Stock: phones one by one (by IMEI), and accessories by count.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db;
  var tab = "phones";
  var phones = [];
  var editingUnit = null;
  var editingItem = null;
  var restocking = null;

  $("stock-condition").innerHTML += B.options(B.CONDITIONS);

  /* ---------- Sheets ---------- */

  var phoneDialog = B.sheet("phone-dialog", "Phone",
    '<label>Shop product <span class="muted">(optional)</span><select id="ph-product"></select></label>' +
    '<label>Model<input id="ph-model" type="text" list="models-list" maxlength="120" placeholder="e.g. iPhone 15 Pro Max" required></label>' +
    '<div class="two"><label>Storage<input id="ph-storage" type="text" list="storage-list" maxlength="20" placeholder="256GB"></label>' +
    '<label>Colour<input id="ph-colour" type="text" maxlength="40" placeholder="Natural Titanium"></label></div>' +
    '<div class="two"><label>Condition<select id="ph-condition">' + B.options(B.CONDITIONS) + "</select></label>" +
    '<label>Battery health<span class="opt-unit"><input id="ph-battery" type="number" min="1" max="100" step="1" inputmode="numeric"><span>%</span></span></label></div>' +
    '<label><span id="ph-imei-label">IMEI</span><textarea id="ph-imei" rows="1" inputmode="numeric" placeholder="15 digits. Dial *#06# to see it"></textarea>' +
    '<span class="muted small" id="ph-imei-help">Adding several of the same phone? Put one IMEI on each line.</span></label>' +
    '<label>Serial number <span class="muted">(optional)</span><input id="ph-serial" type="text" maxlength="40"></label>' +
    '<div class="two"><label>Cost price <span class="muted" id="ph-cost-each"></span><span class="opt-price"><span>₦</span><input id="ph-cost" type="text" inputmode="decimal" placeholder="850000"></span></label>' +
    '<label>Selling price<span class="opt-price"><span>₦</span><input id="ph-asking" type="text" inputmode="decimal" placeholder="Optional"></span></label></div>' +
    '<div class="two"><label>Bought from<input id="ph-supplier" type="text" list="contacts-list" maxlength="120" placeholder="Supplier or person"></label>' +
    '<label>Date in<input id="ph-date" type="date"></label></div>' +
    '<label id="ph-status-wrap">Status<select id="ph-status">' + B.options(B.UNIT_STATUS, "", ["sold"]) + "</select>" +
    '<span class="muted small" id="ph-status-note"></span></label>' +
    '<label class="check" id="ph-owe-wrap"><input id="ph-owe" type="checkbox"> I haven\'t paid the supplier yet (adds it to Debts)</label>' +
    '<label>Notes<textarea id="ph-notes" rows="2" placeholder="e.g. small scratch on the frame, box included"></textarea></label>',
    '<button class="btn btn--danger-line" type="button" id="ph-delete">Delete</button><span class="spacer"></span>' +
    '<button class="btn btn--line" type="button" data-cancel>Cancel</button><button class="btn" id="ph-save" type="submit">Save</button>', "small");

  var itemDialog = B.sheet("item-dialog", "Accessory",
    '<label>Name<input id="it-name" type="text" maxlength="120" placeholder="e.g. Clear MagSafe case, iPhone 16 Pro" required></label>' +
    '<div class="two"><label>SKU or code <span class="muted">(optional)</span><input id="it-sku" type="text" maxlength="40"></label>' +
    '<label>Selling price<span class="opt-price"><span>₦</span><input id="it-sell" type="text" inputmode="decimal"></span></label></div>' +
    '<label>Shop product <span class="muted">(optional)</span><select id="it-product"></select></label>' +
    '<div class="two" id="it-opening"><label>Quantity in stock now<input id="it-qty" type="number" min="0" step="1" inputmode="numeric" value="0"></label>' +
    '<label>Cost of each<span class="opt-price"><span>₦</span><input id="it-cost" type="text" inputmode="decimal"></span></label></div>' +
    '<div class="two" id="it-counts"><label>Count in stock<input id="it-onhand" type="number" min="0" step="1" inputmode="numeric"></label>' +
    '<label>Average cost<span class="opt-price"><span>₦</span><input id="it-avg" type="text" inputmode="decimal"></span></label>' +
    '<span class="muted small span-2">Use Restock for new deliveries. Change the count here only to correct it after a stock check.</span></div>' +
    '<label>Warn me when stock falls to<input id="it-reorder" type="number" min="0" step="1" inputmode="numeric" value="2"></label>' +
    '<label class="check" id="it-active-wrap"><input id="it-active" type="checkbox"> Still selling this</label>',
    '<button class="btn btn--danger-line" type="button" id="it-delete">Delete</button><span class="spacer"></span>' +
    '<button class="btn btn--line" type="button" data-cancel>Cancel</button><button class="btn" id="it-save" type="submit">Save</button>', "small");

  var restockDialog = B.sheet("restock-dialog", "Restock",
    '<div class="two"><label>Quantity received<input id="rs-qty" type="number" min="1" step="1" inputmode="numeric" required></label>' +
    '<label>Cost of each<span class="opt-price"><span>₦</span><input id="rs-cost" type="text" inputmode="decimal"></span></label></div>' +
    '<div class="two"><label>Bought from<input id="rs-supplier" type="text" list="contacts-list" maxlength="120"></label>' +
    '<label>Date received<input id="rs-date" type="date"></label></div>' +
    '<label class="check"><input id="rs-owe" type="checkbox"> I haven\'t paid the supplier yet (adds it to Debts)</label>' +
    '<label>Notes<input id="rs-notes" type="text" maxlength="200"></label>' +
    '<p class="sa-formula" id="rs-total"></p>',
    '<span class="spacer"></span><button class="btn btn--line" type="button" data-cancel>Cancel</button><button class="btn" id="rs-save" type="submit">Add to stock</button>', "small");

  function productOptions(chosen) {
    return '<option value="">Not linked</option>' + B.data.products.map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (p.id === chosen ? " selected" : "") + ">" + esc(p.name) + "</option>";
    }).join("");
  }

  /* ---------- Loading and lists ---------- */

  function load() {
    renderStats();
    if (tab === "items") return Promise.resolve(renderItems());
    return must(db.from("books_units").select("*").in("status", $("stock-status").value.split(","))
      .order("acquired_on", { ascending: false }).order("created_at", { ascending: false }).limit(1000)).then(function (rows) {
      phones = rows;
      renderPhones();
    });
  }

  function renderStats() {
    if (tab === "phones") {
      var units = B.data.units;
      var cost = units.reduce(function (s, u) { return s + Number(u.cost_price); }, 0);
      var asking = units.reduce(function (s, u) { return s + Number(u.asking_price || 0); }, 0);
      var reserved = units.filter(function (u) { return u.status === "reserved"; }).length;
      $("stock-stats").innerHTML = B.stat(units.length, units.length === 1 ? "Phone in stock" : "Phones in stock") +
        B.stat(B.money(cost), "Paid for them") + B.stat(B.money(asking), "Priced to sell at") + B.stat(reserved, "Reserved");
    } else {
      var items = B.data.items.filter(function (i) { return i.is_active; });
      var count = items.reduce(function (s, i) { return s + i.on_hand; }, 0);
      var value = items.reduce(function (s, i) { return s + i.on_hand * Number(i.cost_price); }, 0);
      var low = items.filter(isLow).length;
      $("stock-stats").innerHTML = B.stat(items.length, "Accessories") + B.stat(count, "Pieces in stock") +
        B.stat(B.money(value), "Stock value") + B.stat(low, "Running low", low ? "warn" : "");
    }
  }

  function isLow(i) { return i.is_active && i.on_hand <= i.reorder_level; }

  function renderPhones() {
    var q = $("stock-search").value.trim().toLowerCase();
    var cond = $("stock-condition").value;
    var list = phones.filter(function (u) {
      if (cond && u.condition !== cond) return false;
      return !q || (B.unitName(u) + " " + (u.imei || "") + " " + u.serial + " " + u.notes).toLowerCase().indexOf(q) > -1;
    });
    $("stock-rows").innerHTML = list.length ? list.map(function (u) {
      var sub = [u.imei ? "IMEI " + u.imei : "No IMEI", B.CONDITIONS[u.condition], u.battery_health ? "Battery " + u.battery_health + "%" : "", "In " + B.date(u.acquired_on)];
      var tags = [];
      if (u.status !== "in_stock") tags.push(B.tag(B.UNIT_STATUS[u.status], u.status === "reserved" ? "hot" : "off"));
      if (u.source === "swap") tags.push(B.tag("Trade-in"));
      if (!u.asking_price && u.status !== "sold") tags.push(B.tag("No price set", "hot"));
      return '<div class="row row--plain row--act">' +
        '<div class="row__main"><button class="row__name" type="button" data-unit="' + u.id + '">' + esc(B.unitName(u)) + "</button>" +
        '<div class="row__sub">' + esc(sub.filter(Boolean).join(" · ")) + "</div>" +
        (tags.length ? '<div class="row__tags">' + tags.join("") + "</div>" : "") + "</div>" +
        '<div class="row__price">' + (u.asking_price ? B.money(u.asking_price) : "—") + '<span class="muted small block">Cost ' + B.money(u.cost_price) + "</span></div>" +
        '<div class="row__actions">' + B.iconButton("edit", "Edit " + B.unitName(u), 'data-unit="' + u.id + '"') + "</div></div>";
    }).join("") : '<p class="empty">' + (phones.length ? "No phones match. Try a different search." : "No phones here yet. Use Add phone when stock comes in.") + "</p>";
  }

  function renderItems() {
    var q = $("item-search").value.trim().toLowerCase();
    var hidden = $("item-hidden").checked;
    var list = B.data.items.filter(function (i) {
      if (!hidden && !i.is_active) return false;
      return !q || (i.name + " " + (i.sku || "")).toLowerCase().indexOf(q) > -1;
    });
    $("stock-rows").innerHTML = list.length ? list.map(function (i) {
      var tags = [];
      if (!i.is_active) tags.push(B.tag("Hidden", "off"));
      else if (i.on_hand === 0) tags.push(B.tag("Out of stock", "hot"));
      else if (isLow(i)) tags.push(B.tag("Running low", "hot"));
      var sub = [i.sku, i.product_id ? "Shop: " + B.productName(i.product_id) : "", "Cost " + B.money(i.cost_price)];
      return '<div class="row row--plain row--act' + (i.is_active ? "" : " is-hidden") + '">' +
        '<div class="row__main"><button class="row__name" type="button" data-item="' + i.id + '">' + esc(i.name) + "</button>" +
        '<div class="row__sub">' + esc(sub.filter(Boolean).join(" · ")) + "</div>" +
        (tags.length ? '<div class="row__tags">' + tags.join("") + "</div>" : "") + "</div>" +
        '<div class="row__price">' + i.on_hand + ' <span class="muted small">in stock</span><span class="muted small block">Sells at ' + B.money(i.sell_price) + "</span></div>" +
        '<div class="row__actions">' + B.iconButton("box", "Restock " + i.name, 'data-restock="' + i.id + '"') + B.iconButton("edit", "Edit " + i.name, 'data-item="' + i.id + '"') + "</div></div>";
    }).join("") : '<p class="empty">' + (B.data.items.length ? "No accessories match." : "No accessories yet. Use Add accessory to start counting cases, chargers and the rest.") + "</p>";
  }

  function setTab(name) {
    tab = name;
    document.querySelectorAll("[data-stock-tab]").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.stockTab === name)); });
    $("stock-phone-tools").hidden = name !== "phones";
    $("stock-item-tools").hidden = name !== "items";
    $("stock-rows").innerHTML = "";
    return load();
  }

  document.querySelectorAll("[data-stock-tab]").forEach(function (b) {
    b.addEventListener("click", function () { setTab(b.dataset.stockTab).catch(function (e) { B.toast(B.explain(e), true); }); });
  });
  $("stock-search").addEventListener("input", renderPhones);
  $("stock-condition").addEventListener("change", renderPhones);
  $("stock-status").addEventListener("change", function () { load().catch(function (e) { B.toast(B.explain(e), true); }); });
  $("item-search").addEventListener("input", renderItems);
  $("item-hidden").addEventListener("change", renderItems);

  $("stock-rows").addEventListener("click", function (e) {
    var u = e.target.closest("[data-unit]");
    var i = e.target.closest("[data-item]");
    var r = e.target.closest("[data-restock]");
    if (u) openPhone(phones.find(function (x) { return x.id === u.dataset.unit; }));
    else if (i) openItem(B.data.items.find(function (x) { return x.id === i.dataset.item; }));
    else if (r) openRestock(B.data.items.find(function (x) { return x.id === r.dataset.restock; }));
  });

  /* ---------- Phones ---------- */

  function openPhone(u) {
    editingUnit = u || null;
    var v = u || { product_id: "", model: "", storage: "", colour: "", condition: "uk_used", battery_health: "", imei: "", serial: "",
      cost_price: "", asking_price: "", status: "in_stock", acquired_on: B.today(), notes: "", supplier_id: null };
    $("ph-product").innerHTML = productOptions(v.product_id);
    $("ph-model").value = v.model;
    $("ph-storage").value = v.storage;
    $("ph-colour").value = v.colour;
    $("ph-condition").value = v.condition;
    $("ph-battery").value = v.battery_health || "";
    $("ph-imei").value = v.imei || "";
    $("ph-imei").rows = 1;
    $("ph-imei-help").hidden = !!u;
    $("ph-serial").value = v.serial;
    $("ph-cost").value = v.cost_price === "" ? "" : Number(v.cost_price);
    $("ph-asking").value = v.asking_price == null || v.asking_price === "" ? "" : Number(v.asking_price);
    var sup = v.supplier_id && B.data.contacts.find(function (c) { return c.id === v.supplier_id; });
    $("ph-supplier").value = sup ? B.contactLabel(sup) : "";
    $("ph-date").value = v.acquired_on;
    $("ph-notes").value = v.notes;
    var sold = u && u.status === "sold";
    $("ph-status-wrap").hidden = !u;
    $("ph-status").disabled = !!sold;
    $("ph-cost").disabled = !!sold;
    if (sold) $("ph-status").innerHTML = '<option value="sold">Sold</option>';
    else $("ph-status").innerHTML = B.options(B.UNIT_STATUS, v.status, ["sold"]);
    $("ph-status-note").textContent = sold ? "Sold phones go back into stock when their sale is voided. To change what it cost, edit its sale." : "Reserved phones still show as stock, and can still be sold.";
    $("ph-owe-wrap").hidden = !!u;
    $("ph-owe").checked = false;
    $("ph-delete").hidden = !u || sold;
    costEach();
    B.open(phoneDialog, u ? B.unitName(u) : "Add phone to stock");
  }

  function imeis() {
    return $("ph-imei").value.split(/[\n,;]+/).map(function (s) { return s.replace(/\D/g, ""); }).filter(Boolean);
  }

  function costEach() {
    var n = imeis().length;
    $("ph-cost-each").textContent = !editingUnit && n > 1 ? "(each, for " + n + " phones)" : "";
    $("ph-imei").rows = Math.min(Math.max(1, $("ph-imei").value.split("\n").length), 8);
  }
  $("ph-imei").addEventListener("input", costEach);

  // Picking a shop product fills in the model and condition.
  $("ph-product").addEventListener("change", function () {
    var p = B.data.products.find(function (x) { return x.id === $("ph-product").value; });
    if (!p) return;
    var used = /used/i.test(p.name) || p.category_id === "used";
    $("ph-model").value = p.name.replace(/^UK Used\s+/i, "");
    $("ph-condition").value = used ? "uk_used" : "new";
    if (p.options && p.options.length === 1 && !$("ph-asking").value) $("ph-asking").value = p.options[0].price;
    if (p.options && p.options.length > 1 && !$("ph-storage").value) $("ph-storage").placeholder = p.options.map(function (o) { return o.label; }).join(" / ");
  });
  $("ph-storage").addEventListener("change", function () {
    var p = B.data.products.find(function (x) { return x.id === $("ph-product").value; });
    var o = p && p.options.find(function (x) { return x.label.toLowerCase() === $("ph-storage").value.trim().toLowerCase(); });
    if (o && !$("ph-asking").value) $("ph-asking").value = o.price;
  });

  phoneDialog.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    B.save(phoneDialog, $("ph-save"), function () {
      var model = $("ph-model").value.trim();
      if (!model) throw new Error("Please enter the model, such as iPhone 15 Pro.");
      var list = imeis();
      list.forEach(function (n) { if (n.length !== 15) throw new Error(n + " isn't an IMEI. An IMEI is 15 digits: dial *#06# on the phone to see it."); });
      if (list.length !== new Set(list).size) throw new Error("The same IMEI is listed twice.");
      if (editingUnit && list.length > 1) throw new Error("A phone has one IMEI. Add other phones separately.");
      var battery = $("ph-battery").value.trim();
      if (battery && !(Number(battery) >= 1 && Number(battery) <= 100)) throw new Error("Battery health is a percentage from 1 to 100.");
      var cost = B.readAmount($("ph-cost"), "the cost price");
      var asking = B.readAmount($("ph-asking"), "the selling price", { optional: true });
      var owe = !editingUnit && $("ph-owe").checked;
      if (owe && !$("ph-supplier").value.trim()) throw new Error("Enter who you bought it from, so the debt has a name.");
      if (owe && cost <= 0) throw new Error("Enter what the phone cost, so the debt has an amount.");

      return B.ensureContact($("ph-supplier").value, "", "supplier").then(function (supplier) {
        var row = {
          product_id: $("ph-product").value || null,
          model: model,
          storage: $("ph-storage").value.trim(),
          colour: $("ph-colour").value.trim(),
          condition: $("ph-condition").value,
          battery_health: battery ? Math.round(Number(battery)) : null,
          serial: $("ph-serial").value.trim(),
          cost_price: cost,
          asking_price: asking,
          supplier_id: supplier ? supplier.id : null,
          acquired_on: $("ph-date").value || B.today(),
          notes: $("ph-notes").value.trim()
        };
        if (editingUnit) {
          row.imei = list[0] || null;
          if (editingUnit.status !== "sold") row.status = $("ph-status").value;
          return must(db.from("books_units").update(row).eq("id", editingUnit.id));
        }
        var rows = (list.length ? list : [null]).map(function (imei) { return Object.assign({}, row, { imei: imei }); });
        return must(db.from("books_units").insert(rows)).then(function () {
          if (!owe) return;
          return must(db.from("books_debts").insert({
            direction: "i_owe", contact_id: supplier.id, person_name: supplier.name, amount: cost * rows.length,
            reason: (rows.length > 1 ? rows.length + " × " : "") + B.unitName(row), incurred_on: row.acquired_on
          }));
        });
      });
    }, editingUnit ? "Saved." : imeis().length > 1 ? imeis().length + " phones added to stock." : "Added to stock.");
  });

  $("ph-delete").addEventListener("click", function () {
    var u = editingUnit;
    B.ask("Delete " + B.unitName(u) + "?", "Only delete a phone added by mistake. If it was lost or damaged, set its status to Written off instead.", "Delete").then(function (yes) {
      if (!yes) return;
      phoneDialog.close();
      B.apply(function () { return must(db.from("books_units").delete().eq("id", u.id)); }, "Deleted.");
    });
  });

  /* ---------- Accessories ---------- */

  function openItem(i) {
    editingItem = i || null;
    var v = i || { name: "", sku: "", sell_price: "", product_id: "", reorder_level: 2, is_active: true, on_hand: 0, cost_price: "" };
    $("it-name").value = v.name;
    $("it-sku").value = v.sku || "";
    $("it-sell").value = v.sell_price === "" ? "" : Number(v.sell_price);
    $("it-product").innerHTML = productOptions(v.product_id);
    $("it-reorder").value = v.reorder_level;
    $("it-active").checked = v.is_active;
    $("it-opening").hidden = !!i;
    $("it-counts").hidden = !i;
    $("it-qty").value = 0;
    $("it-cost").value = "";
    $("it-onhand").value = v.on_hand;
    $("it-avg").value = i ? Number(v.cost_price) : "";
    $("it-active-wrap").hidden = !i;
    $("it-delete").hidden = !i;
    B.open(itemDialog, i ? i.name : "Add accessory");
  }

  $("it-product").addEventListener("change", function () {
    var p = B.data.products.find(function (x) { return x.id === $("it-product").value; });
    if (!p) return;
    if (!$("it-name").value.trim()) $("it-name").value = p.name;
    if (!$("it-sell").value && p.options && p.options.length) $("it-sell").value = p.options[0].price;
  });

  function wholeNumber(input, label) {
    var v = input.value.trim();
    if (!/^\d+$/.test(v)) throw new Error("Please enter a whole number for " + label + ".");
    return Number(v);
  }

  itemDialog.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    B.save(itemDialog, $("it-save"), function () {
      var row = {
        name: $("it-name").value.trim(),
        sku: $("it-sku").value.trim() || null,
        sell_price: B.readAmount($("it-sell"), "the selling price"),
        product_id: $("it-product").value || null,
        reorder_level: wholeNumber($("it-reorder"), "the warning level")
      };
      if (!row.name) throw new Error("Please enter a name.");
      if (editingItem) {
        row.on_hand = wholeNumber($("it-onhand"), "the count in stock");
        row.cost_price = B.readAmount($("it-avg"), "the average cost");
        row.is_active = $("it-active").checked;
        return must(db.from("books_items").update(row).eq("id", editingItem.id));
      }
      var qty = wholeNumber($("it-qty"), "the quantity");
      var cost = qty > 0 ? B.readAmount($("it-cost"), "the cost of each") : 0;
      if (qty === 0) row.cost_price = B.readAmount($("it-cost"), "the cost of each", { optional: true }) || 0;
      return must(db.from("books_items").insert(row).select("id").single()).then(function (item) {
        if (qty > 0) return must(db.from("books_restocks").insert({ item_id: item.id, quantity: qty, unit_cost: cost, notes: "Opening stock" }));
      });
    }, editingItem ? "Saved." : "Added.");
  });

  $("it-delete").addEventListener("click", function () {
    var i = editingItem;
    B.ask("Delete " + i.name + "?", "If it has ever been sold or restocked it can't be deleted. Untick Still selling this to hide it instead.", "Delete").then(function (yes) {
      if (!yes) return;
      itemDialog.close();
      B.apply(function () { return must(db.from("books_items").delete().eq("id", i.id)); }, "Deleted.");
    });
  });

  function openRestock(i) {
    restocking = i;
    $("rs-qty").value = "";
    $("rs-cost").value = Number(i.cost_price) || "";
    $("rs-supplier").value = "";
    $("rs-date").value = B.today();
    $("rs-owe").checked = false;
    $("rs-notes").value = "";
    restockTotal();
    B.open(restockDialog, "Restock " + i.name);
  }

  function restockTotal() {
    var q = Number($("rs-qty").value), c = B.amount($("rs-cost").value);
    $("rs-total").textContent = q > 0 && isFinite(c) ? q + " × " + B.money(c) + " = " + B.money(q * c) + ". You'll have " + (restocking.on_hand + q) + " in stock." : "Enter how many arrived and what each cost.";
  }
  $("rs-qty").addEventListener("input", restockTotal);
  $("rs-cost").addEventListener("input", restockTotal);

  restockDialog.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    B.save(restockDialog, $("rs-save"), function () {
      var qty = wholeNumber($("rs-qty"), "the quantity");
      if (qty < 1) throw new Error("Enter how many arrived.");
      var cost = B.readAmount($("rs-cost"), "the cost of each");
      var owe = $("rs-owe").checked;
      if (owe && !$("rs-supplier").value.trim()) throw new Error("Enter who you bought them from, so the debt has a name.");
      if (owe && cost <= 0) throw new Error("Enter what each cost, so the debt has an amount.");
      return B.ensureContact($("rs-supplier").value, "", "supplier").then(function (supplier) {
        var on = $("rs-date").value || B.today();
        return must(db.from("books_restocks").insert({
          item_id: restocking.id, quantity: qty, unit_cost: cost, supplier_id: supplier ? supplier.id : null,
          received_on: on, notes: $("rs-notes").value.trim()
        })).then(function () {
          if (!owe) return;
          return must(db.from("books_debts").insert({
            direction: "i_owe", contact_id: supplier.id, person_name: supplier.name, amount: qty * cost,
            reason: qty + " × " + restocking.name, incurred_on: on
          }));
        });
      });
    }, "Stock updated.");
  });

  B.actions["new-phone"] = function () { openPhone(null); };
  B.actions["open-phone"] = function (u) { openPhone(u); };
  B.actions["new-item"] = function () { openItem(null); };
  B.stock = { setTab: setTab, isLow: isLow };
  B.register("stock", { load: load });
})(window.Books);
