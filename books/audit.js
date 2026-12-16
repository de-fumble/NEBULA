// The audit log: sign-ins and sign-outs, pages and records viewed, security events, and every change.
(function (B) {
  "use strict";

  var $ = B.$, esc = B.esc, must = B.must, db = B.db;
  var rows = [];
  var openId = null;

  $("audit-period-wrap").innerHTML = B.periodSelect("audit-period", "week");

  var KIND = { session: "Sign-in or sign-out", change: "Change", view: "Viewed", security: "Security" };
  var ICON = {
    session: '<path d="M14 4h4a2 2 0 012 2v12a2 2 0 01-2 2h-4M10 16l4-4-4-4M14 12H4"/>',
    change: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 00-3-3L5 17z"/>',
    view: '<path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/>',
    security: '<path d="M12 3l7.5 3v5.5c0 4.5-3.2 8.3-7.5 9.5-4.3-1.2-7.5-5-7.5-9.5V6z"/><path d="M12 9v4M12 16.5v.01"/>'
  };
  var FIELD = {
    cost_price: "Cost price", asking_price: "Selling price", sell_price: "Selling price", on_hand: "Count in stock", reorder_level: "Low-stock warning",
    is_active: "Still selling", battery_health: "Battery health", acquired_on: "Date in", supplier_id: "Supplier", product_id: "Shop product",
    contact_id: "Person", person_name: "Name", due_on: "Due date", incurred_on: "Date", spent_on: "Date", paid_on: "Date paid", received_on: "Date received",
    customer_name: "Customer", customer_phone: "Customer phone", notes: "Notes", note: "Note", status: "Status", condition: "Condition", imei: "IMEI",
    serial: "Serial", model: "Model", storage: "Storage", colour: "Colour", name: "Name", sku: "SKU", phone: "Phone", email: "Email", kind: "Type",
    amount: "Amount", category: "Category", description: "Description", method: "Paid by", direction: "Direction", reason: "What for",
    quantity: "Quantity", unit_cost: "Cost each", entered_on: "Date", source: "Source"
  };
  var MONEY = { cost_price: 1, asking_price: 1, sell_price: 1, amount: 1, unit_cost: 1 };
  var VALUE = Object.assign({}, B.UNIT_STATUS, B.CONDITIONS, B.METHODS, { owed_to_me: "They owe me", i_owe: "I owe them", initial: "Starting capital", top_up: "Capital added", withdrawal: "Money taken out", purchase: "Bought", swap: "Trade-in" });
  var SKIP = { id: 1, created_by: 1, sale_id: 1, debt_id: 1, unit_id: 1, item_id: 1 };

  function fmt(field, v) {
    if (v === null || v === undefined || v === "") return "empty";
    if (MONEY[field]) return B.money(v);
    if (typeof v === "boolean") return v ? "yes" : "no";
    if (/_id$/.test(field)) return "a linked record";
    if (/_on$/.test(field)) return B.date(v);
    return VALUE[v] || String(v);
  }
  function label(field) { return FIELD[field] || field.replace(/_/g, " ").replace(/^./, function (c) { return c.toUpperCase(); }); }
  function clock(at) { return new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); }
  function day(at) {
    var d = new Date(at), t = new Date();
    var same = function (a, b) { return a.toDateString() === b.toDateString(); };
    var y = new Date(); y.setDate(t.getDate() - 1);
    var long = d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
    return same(d, t) ? "Today · " + long : same(d, y) ? "Yesterday · " + long : long;
  }
  function ago(at) {
    var m = Math.round((Date.now() - new Date(at).getTime()) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    if (m < 60 * 24) return Math.round(m / 60) + " h ago";
    return B.date(at);
  }

  /* ---------- Loading ---------- */

  function load() {
    var p = B.period($("audit-period").value);
    var from = new Date(p.from + "T00:00:00").toISOString(), to = new Date(p.to + "T23:59:59.999").toISOString();
    return must(db.from("books_audit").select("*").gte("at", from).lte("at", to).order("at", { ascending: false }).limit(3000)).then(function (r) {
      rows = r;
      var chosen = $("audit-user").value;
      var people = rows.map(function (x) { return x.email; }).filter(function (e, i, a) { return e && a.indexOf(e) === i; }).sort();
      $("audit-user").innerHTML = '<option value="">Everyone</option>' + people.map(function (e) {
        return '<option value="' + esc(e) + '"' + (e === chosen ? " selected" : "") + ">" + esc(e) + "</option>";
      }).join("");
      render();
    });
  }

  function visible() {
    var q = $("audit-search").value.trim().toLowerCase();
    var kind = $("audit-kind").value, who = $("audit-user").value;
    return rows.filter(function (r) {
      if (kind && r.kind !== kind) return false;
      if (who && r.email !== who) return false;
      return !q || (r.summary + " " + r.email + " " + r.action + " " + r.device).toLowerCase().indexOf(q) > -1;
    });
  }

  function render() {
    var list = visible();
    var count = function (f) { return list.filter(f).length; };
    var wrong = count(function (r) { return r.kind === "security" && (r.action === "wrong password" || r.action === "refused"); });
    $("audit-stats").innerHTML =
      B.stat(count(function (r) { return r.action === "signed in"; }), "Sign-ins") +
      B.stat(count(function (r) { return r.kind === "change"; }), "Changes made") +
      B.stat(list.map(function (r) { return r.email; }).filter(function (e, i, a) { return e && a.indexOf(e) === i; }).length, "People active") +
      B.stat(wrong, wrong === 1 ? "Wrong password or refused login" : "Wrong passwords or refused logins", wrong ? "warn" : "");

    if (!list.length) {
      $("audit-rows").innerHTML = '<p class="empty rows">' + (rows.length ? "Nothing matches. Try a different search or filter." : "Nothing logged in this period yet.") + "</p>";
      return;
    }
    var html = "", current = "";
    list.forEach(function (r) {
      var d = day(r.at);
      if (d !== current) {
        if (current) html += "</div></div>";
        html += '<div class="audit-day"><h3>' + esc(d) + '</h3><div class="rows">';
        current = d;
      }
      html += row(r);
    });
    $("audit-rows").innerHTML = html + "</div></div>";
  }

  function row(r) {
    var changes = r.details && r.details.changes ? Object.keys(r.details.changes) : [];
    var snapshot = r.details && r.details.row ? r.details.row : null;
    var more = changes.length || snapshot || (r.details && (r.details.items || r.details.before));
    var open = openId === r.id;
    return '<div class="audit-row' + (more ? " has-more" : "") + (open ? " is-open" : "") + ' audit-row--' + r.kind + '"' + (more ? ' data-audit="' + r.id + '" role="button" tabindex="0" aria-expanded="' + open + '"' : "") + ">" +
      '<span class="audit-time">' + clock(r.at) + "</span>" +
      '<span class="audit-icon" title="' + esc(KIND[r.kind]) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[r.kind] + "</svg></span>" +
      '<div class="audit-main"><b>' + esc(r.summary || r.action) + "</b>" +
        "<small>" + esc([r.email || "Unknown", r.device].filter(Boolean).join(" · ")) + (changes.length ? " · " + changes.length + (changes.length === 1 ? " field changed" : " fields changed") : "") + "</small></div>" +
      (more ? '<svg class="row__chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>' : "<i></i>") +
      "</div>" + (open ? '<div class="audit-more">' + detail(r) + "</div>" : "");
  }

  function detail(r) {
    var d = r.details || {};
    var out = "";
    if (d.changes && Object.keys(d.changes).length) {
      out += '<ul class="audit-changes">' + Object.keys(d.changes).map(function (k) {
        var pair = d.changes[k];
        return "<li><span>" + esc(label(k)) + "</span><b><s>" + esc(fmt(k, pair[0])) + "</s> → " + esc(fmt(k, pair[1])) + "</b></li>";
      }).join("") + "</ul>";
    }
    if (d.row) {
      out += '<ul class="audit-changes">' + Object.keys(d.row).filter(function (k) {
        return !SKIP[k] && d.row[k] !== null && d.row[k] !== "" && !(typeof d.row[k] === "boolean" && d.row[k]);
      }).slice(0, 14).map(function (k) {
        return "<li><span>" + esc(label(k)) + "</span><b>" + esc(fmt(k, d.row[k])) + "</b></li>";
      }).join("") + "</ul>";
    }
    if (d.items) out += '<p class="muted small">Items: ' + esc(d.items.join(", ")) + (d.trade_ins ? " · " + d.trade_ins + " trade-in" + (d.trade_ins === 1 ? "" : "s") : "") + (d.paid !== undefined ? " · paid " + B.money(d.paid) : "") + "</p>";
    if (d.before && d.after) {
      out += '<ul class="audit-changes">' + ["total", "cost", "customer"].filter(function (k) { return String(d.before[k]) !== String(d.after[k]); }).map(function (k) {
        var m = k === "customer" ? function (v) { return v || "walk-in customer"; } : B.money;
        return "<li><span>" + { total: "Total", cost: "Cost", customer: "Customer" }[k] + "</span><b><s>" + esc(m(d.before[k])) + "</s> → " + esc(m(d.after[k])) + "</b></li>";
      }).join("") + "</ul>";
    }
    return out + '<p class="muted small">' + esc(new Date(r.at).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "medium" })) + "</p>";
  }

  ["audit-search", "audit-kind", "audit-user"].forEach(function (id) { $(id).addEventListener(id === "audit-search" ? "input" : "change", render); });
  $("audit-period").addEventListener("change", function () { load().catch(function (e) { B.toast(B.explain(e), true); }); });

  function toggle(el) {
    var id = Number(el.dataset.audit);
    openId = openId === id ? null : id;
    render();
  }
  $("audit-rows").addEventListener("click", function (e) {
    var r = e.target.closest("[data-audit]");
    if (r) toggle(r);
  });
  $("audit-rows").addEventListener("keydown", function (e) {
    var r = e.target.closest("[data-audit]");
    if (r && e.target === r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggle(r); }
  });

  /* ---------- Export ---------- */

  $("audit-export").addEventListener("click", function () {
    var list = visible();
    var cell = function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [["Date", "Time", "Person", "Device", "Type", "What happened", "Changes"].join(",")].concat(list.map(function (r) {
      var d = new Date(r.at);
      var changes = r.details && r.details.changes ? Object.keys(r.details.changes).map(function (k) {
        return label(k) + ": " + fmt(k, r.details.changes[k][0]) + " → " + fmt(k, r.details.changes[k][1]);
      }).join("; ") : "";
      return [d.toLocaleDateString("en-GB"), d.toLocaleTimeString("en-GB"), r.email, r.device, KIND[r.kind], r.summary, changes].map(cell).join(",");
    }));
    var blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "nebula-books-audit-" + B.today() + ".csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    B.audit("security", "exported audit log", "Exported the audit log (" + list.length + " entries)");
  });

  /* ---------- The latest few, for Settings ---------- */

  function recent() {
    return must(db.from("books_audit").select("*").order("at", { ascending: false }).limit(6)).then(function (r) {
      $("security-recent").innerHTML = r.length ? r.map(function (x) {
        return '<div class="mini"><span>' + esc(x.summary || x.action) + '<span class="muted small block">' + esc((x.email || "Unknown") + " · " + ago(x.at) + (x.device ? " · " + x.device : "")) + "</span></span><i></i><b></b></div>";
      }).join("") : '<p class="muted small">Nothing logged yet.</p>';
    }).catch(function () {
      $("security-recent").innerHTML = '<p class="muted small">The audit log isn\'t set up yet. Run supabase/books.sql again.</p>';
    });
  }

  B.auditLog = { recent: recent };
  B.register("audit", { load: load });
})(window.Books);
