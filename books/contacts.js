// Customers and suppliers, with what each has bought and owes.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db;
  var KINDS = { customer: "Customer", supplier: "Supplier", both: "Customer and supplier" };
  var totals = {};
  var editing = null;

  var dialog = B.sheet("contact-dialog", "Person",
    '<label>Name<input id="ct-name" type="text" maxlength="120" required></label>' +
    '<div class="two"><label>Phone<input id="ct-phone" type="text" inputmode="tel" maxlength="40"></label>' +
    '<label>Email<input id="ct-email" type="email" maxlength="160"></label></div>' +
    '<label>Type<select id="ct-kind">' + B.options(KINDS) + "</select></label>" +
    '<label>Notes<textarea id="ct-notes" rows="2" placeholder="e.g. prefers WhatsApp, buys in bulk"></textarea></label>' +
    '<div id="ct-history"></div>',
    '<button class="btn btn--danger-line" type="button" id="ct-delete">Delete</button><span class="spacer"></span>' +
    '<button class="btn btn--line" type="button" data-cancel>Cancel</button><button class="btn" id="ct-save" type="submit">Save</button>', "small");

  function load() {
    return must(db.from("books_sales_list").select("contact_id, total, balance, is_void").not("contact_id", "is", null)).then(function (sales) {
      return must(db.from("books_debts_list").select("contact_id, direction, balance").not("contact_id", "is", null)).then(function (debts) {
        totals = {};
        var t = function (id) { return totals[id] || (totals[id] = { bought: 0, count: 0, owes: 0, owed: 0 }); };
        sales.forEach(function (s) {
          if (s.is_void) return;
          var x = t(s.contact_id);
          x.bought += Number(s.total);
          x.count += 1;
          x.owes += Math.max(0, Number(s.balance));
        });
        debts.forEach(function (d) {
          var x = t(d.contact_id);
          if (d.direction === "owed_to_me") x.owes += Math.max(0, Number(d.balance));
          else x.owed += Math.max(0, Number(d.balance));
        });
        render();
      });
    });
  }

  function render() {
    var q = $("contact-search").value.trim().toLowerCase();
    var kind = $("contact-kind").value;
    var list = B.data.contacts.filter(function (c) {
      if (kind && c.kind !== kind && c.kind !== "both") return false;
      return !q || (c.name + " " + c.phone + " " + c.email).toLowerCase().indexOf(q) > -1;
    });
    $("contact-count").textContent = list.length + (list.length === 1 ? " person" : " people");
    $("contact-rows").innerHTML = list.length ? list.map(function (c) {
      var x = totals[c.id] || { bought: 0, count: 0, owes: 0, owed: 0 };
      var tags = [B.tag(KINDS[c.kind])];
      if (x.owes > 0) tags.push(B.tag("Owes you " + B.money(x.owes), "hot"));
      if (x.owed > 0) tags.push(B.tag("You owe " + B.money(x.owed)));
      return '<div class="row row--plain">' +
        '<div class="row__main"><button class="row__name" type="button" data-contact="' + c.id + '">' + esc(c.name) + "</button>" +
        '<div class="row__sub">' + esc([c.phone, c.email].filter(Boolean).join(" · ") || "No contact details") + "</div>" +
        '<div class="row__tags">' + tags.join("") + "</div></div>" +
        '<div class="row__price">' + (x.count ? B.money(x.bought) + '<span class="muted small block">' + x.count + (x.count === 1 ? " sale" : " sales") + "</span>" : '<span class="muted small">No sales yet</span>') + "</div>" +
        "</div>";
    }).join("") : '<p class="empty">' + (B.data.contacts.length ? "No one matches. Try a different search." : "No customers yet. They're added when you record a sale, or with Add person.") + "</p>";
  }

  $("contact-search").addEventListener("input", render);
  $("contact-kind").addEventListener("change", render);
  $("contact-rows").addEventListener("click", function (e) {
    var b = e.target.closest("[data-contact]");
    if (b) openContact(b.dataset.contact);
  });

  function openContact(id) {
    editing = id ? B.data.contacts.find(function (c) { return c.id === id; }) : null;
    var c = editing || { name: "", phone: "", email: "", kind: "customer", notes: "" };
    $("ct-name").value = c.name;
    $("ct-phone").value = c.phone;
    $("ct-email").value = c.email;
    $("ct-kind").value = c.kind;
    $("ct-notes").value = c.notes;
    $("ct-delete").hidden = !editing;
    $("ct-history").innerHTML = "";
    B.open(dialog, editing ? c.name : "Add person");
    if (editing) history(editing.id);
  }

  function history(id) {
    Promise.all([
      must(db.from("books_sales_list").select("id, number, sold_on, total, balance, is_void").eq("contact_id", id).order("sold_on", { ascending: false }).limit(20)),
      must(db.from("books_debts_list").select("id, direction, amount, balance, reason, incurred_on").eq("contact_id", id).order("incurred_on", { ascending: false }).limit(20))
    ]).then(function (r) {
      if (!editing || editing.id !== id) return;
      var rows = r[0].map(function (s) {
        var state = s.is_void ? B.tag("Voided", "off") : Number(s.balance) > 0 ? B.tag("Owes " + B.money(s.balance), "hot") : B.tag("Paid", "ok");
        return '<button class="mini" type="button" data-open-sale="' + s.id + '"><span>Sale #' + s.number + " · " + B.date(s.sold_on) + "</span>" + state + "<b>" + B.money(s.total) + "</b></button>";
      }).concat(r[1].map(function (d) {
        var label = (d.direction === "i_owe" ? "You owe" : "Owes you") + (d.reason ? ": " + d.reason : "");
        var state = Number(d.balance) > 0 ? B.tag(B.money(d.balance) + " left", d.direction === "i_owe" ? "" : "hot") : B.tag("Settled", "ok");
        return '<div class="mini"><span>' + esc(label) + " · " + B.date(d.incurred_on) + "</span>" + state + "<b>" + B.money(d.amount) + "</b></div>";
      }));
      $("ct-history").innerHTML = rows.length ? '<fieldset><legend>History</legend><div class="minis">' + rows.join("") + "</div></fieldset>" : "";
    }).catch(function () { /* the history is a nice-to-have */ });
  }

  $("ct-history").addEventListener("click", function (e) {
    var b = e.target.closest("[data-open-sale]");
    if (!b) return;
    dialog.close();
    B.actions["open-sale"](b.dataset.openSale);
  });

  dialog.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    B.save(dialog, $("ct-save"), function () {
      var row = {
        name: $("ct-name").value.trim(),
        phone: $("ct-phone").value.trim(),
        email: $("ct-email").value.trim(),
        kind: $("ct-kind").value,
        notes: $("ct-notes").value.trim()
      };
      if (!row.name) throw new Error("Please enter a name.");
      var clash = B.data.contacts.find(function (c) { return c.name.toLowerCase() === row.name.toLowerCase() && (!editing || c.id !== editing.id); });
      if (clash && (!row.phone || clash.phone === row.phone)) throw new Error(row.name + " is already in your list. Add their phone number to tell them apart.");
      return editing ? must(db.from("books_contacts").update(row).eq("id", editing.id)) : must(db.from("books_contacts").insert(row));
    }, editing ? "Saved." : "Added.");
  });

  $("ct-delete").addEventListener("click", function () {
    var c = editing;
    B.ask("Delete " + c.name + "?", "Their sales and debts stay in the books, without their name linked.", "Delete").then(function (yes) {
      if (!yes) return;
      dialog.close();
      B.apply(function () { return must(db.from("books_contacts").delete().eq("id", c.id)); }, "Deleted.");
    });
  });

  B.actions["new-contact"] = function () { openContact(null); };
  B.actions["open-contact"] = function (id) { openContact(id); };
  B.register("contacts", { load: load });
})(window.Books);
