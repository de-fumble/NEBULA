// Shared helpers for Nebula Books: the database, money and dates, feedback, sheets, and the data every view uses.
window.Books = (function () {
  "use strict";

  var config = window.NEBULA.config;
  var esc = window.NebulaArt.esc;
  var db = window.supabase.createClient(config.supabaseUrl, config.supabaseKey);
  var CUR = config.currency || "₦";
  var $ = function (id) { return document.getElementById(id); };

  var BUSINESS = "Nebula Technologies";
  var CONDITIONS = { new: "New", uk_used: "UK Used", used: "Used", refurbished: "Refurbished" };
  var METHODS = { transfer: "Transfer", cash: "Cash", pos: "POS", other: "Other", swap: "Trade-in" };
  var UNIT_STATUS = { in_stock: "In stock", reserved: "Reserved", sold: "Sold", written_off: "Written off" };

  /* ---------- Money and dates ---------- */

  function money(n) {
    var v = Number(n) || 0;
    return (v < 0 ? "-" : "") + CUR + Math.abs(v).toLocaleString("en-NG", { maximumFractionDigits: 2 });
  }

  // Reads "1,200,000", "₦850000", "1.2m" or "850k". NaN when it isn't an amount.
  function amount(text) {
    var t = String(text == null ? "" : text).trim().toLowerCase().replace(/[₦,\s]/g, "");
    var m = /^(\d+(?:\.\d+)?|\.\d+)([km]?)$/.exec(t);
    if (!m) return NaN;
    var v = parseFloat(m[1]) * (m[2] === "m" ? 1e6 : m[2] === "k" ? 1e3 : 1);
    return Math.round(v * 100) / 100;
  }

  // An amount field: empty is allowed when optional, otherwise it must be a number at least min.
  function readAmount(input, label, opts) {
    opts = opts || {};
    var raw = input.value.trim();
    if (!raw) {
      if (opts.optional) return null;
      throw new Error("Please enter " + label + ".");
    }
    var v = amount(raw);
    var min = opts.min === undefined ? 0 : opts.min;
    if (!isFinite(v) || v < min || (opts.positive && v <= 0)) throw new Error("Please enter a valid amount for " + label + ", such as 250000 or 250k.");
    return v;
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function today() { return iso(new Date()); }

  function date(s) {
    if (!s) return "";
    var p = String(s).slice(0, 10).split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }

  var PERIODS = [["today", "Today"], ["week", "This week"], ["month", "This month"], ["last-month", "Last month"], ["year", "This year"], ["all", "All time"]];

  function period(key) {
    var now = new Date(), y = now.getFullYear(), m = now.getMonth();
    if (key === "today") return { from: today(), to: today() };
    if (key === "week") {
      var d = new Date(y, m, now.getDate() - ((now.getDay() + 6) % 7));
      return { from: iso(d), to: today() };
    }
    if (key === "last-month") return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    if (key === "year") return { from: y + "-01-01", to: today() };
    if (key === "all") return { from: "2000-01-01", to: "2999-12-31" };
    return { from: iso(new Date(y, m, 1)), to: today() };
  }

  function periodSelect(id, chosen) {
    return '<label class="sr" for="' + id + '">Period</label><select id="' + id + '">' + PERIODS.map(function (p) {
      return '<option value="' + p[0] + '"' + (p[0] === (chosen || "month") ? " selected" : "") + ">" + p[1] + "</option>";
    }).join("") + "</select>";
  }

  function options(map, chosen, skip) {
    return Object.keys(map).filter(function (k) { return !skip || skip.indexOf(k) < 0; }).map(function (k) {
      return '<option value="' + k + '"' + (k === chosen ? " selected" : "") + ">" + esc(map[k]) + "</option>";
    }).join("");
  }

  /* ---------- Feedback ---------- */

  var toastTimer;
  function toast(message, isError) {
    var el = $("toast");
    el.textContent = message;
    el.classList.toggle("is-error", !!isError);
    el.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("is-on"); }, isError ? 6000 : 2600);
  }

  // Turns a database error into something the person can act on.
  function explain(error) {
    var code = error && error.code;
    var text = (error && error.message) || "";
    if (code === "P0001") return text;
    if (code === "23503") return "This is still used by a sale or a delivery, so it can't be deleted. Hide it instead.";
    if (code === "23505") return /imei/i.test(text) ? "A phone with that IMEI is already in stock." : /sku/i.test(text) ? "Another accessory already uses that SKU." : "That already exists.";
    if (code === "23514") return /imei/i.test(text) ? "An IMEI is 15 digits. Dial *#06# on the phone to see it." : "One of the values isn't allowed. Check the amounts and try again.";
    if (code === "42501") return "Your login isn't allowed to make this change.";
    if (code === "42P01" || code === "PGRST205" || code === "PGRST202") return "Books isn't set up yet. Run supabase/books.sql in Supabase > SQL Editor.";
    if (/jwt|token/i.test(text)) return "You've been signed out. Please sign in again.";
    if (/fetch|network/i.test(text)) return "Couldn't reach the server. Check your connection and try again.";
    return text || "Something went wrong. Please try again.";
  }

  // Supabase resolves with { data, error }. This makes failures throw, so callers can use one catch.
  function must(result) {
    return result.then(function (r) {
      if (r.error) throw r.error;
      return r.data;
    });
  }

  function busy(button, on, label) {
    button.disabled = on;
    if (!label) return;
    if (on) button.dataset.label = button.textContent;
    button.textContent = on ? label : button.dataset.label;
  }

  var answerAsk = null;
  function ask(title, text, yes) {
    $("confirm-title").textContent = title;
    $("confirm-text").textContent = text;
    $("confirm-yes").textContent = yes;
    $("confirm-dialog").showModal();
    $("confirm-no").focus();
    return new Promise(function (resolve) { answerAsk = resolve; });
  }
  function finishAsk(answer) {
    if ($("confirm-dialog").open) $("confirm-dialog").close();
    if (answerAsk) answerAsk(answer);
    answerAsk = null;
  }
  $("confirm-yes").addEventListener("click", function () { finishAsk(true); });
  $("confirm-no").addEventListener("click", function () { finishAsk(false); });
  $("confirm-dialog").addEventListener("close", function () { finishAsk(false); });

  /* ---------- Sheets ---------- */

  // Builds a sheet dialog. Closing with unsaved changes asks first.
  function sheet(id, title, body, foot, size) {
    var d = document.createElement("dialog");
    d.className = "sheet" + (size ? " sheet--" + size : "");
    d.id = id;
    d.setAttribute("aria-labelledby", id + "-title");
    d.innerHTML = '<form novalidate><header class="sheet__head"><h2 id="' + id + '-title"></h2>' +
      '<button class="x" type="button" data-cancel aria-label="Close">&times;</button></header>' +
      '<div class="sheet__body pe-fields">' + body + '<p class="error" data-error role="alert" hidden></p></div>' +
      '<footer class="sheet__foot">' + foot + "</footer></form>";
    d.querySelector("h2").textContent = title;
    document.body.appendChild(d);
    var close = function () {
      if (d.dataset.snap === undefined || formState(d) === d.dataset.snap) return d.close();
      ask("Discard your changes?", "What you've entered here won't be saved.", "Discard changes").then(function (yes) {
        if (yes) d.close();
      });
    };
    d.addEventListener("cancel", function (e) { e.preventDefault(); close(); });
    d.addEventListener("click", function (e) { if (e.target.closest("[data-cancel]")) close(); });
    d.addEventListener("close", function () { delete d.dataset.snap; });
    return d;
  }

  function formState(d) {
    return JSON.stringify(Array.prototype.map.call(d.querySelectorAll("input, select, textarea"), function (el) {
      return el.type === "checkbox" ? el.checked : el.value;
    }));
  }

  // Opens a sheet and remembers what it held, so closing knows whether anything changed.
  function open(d, title) {
    if (title) d.querySelector(".sheet__head h2").textContent = title;
    hideError(d);
    d.showModal();
    d.querySelector(".sheet__body").scrollTop = 0;
    d.dataset.snap = formState(d);
    var first = d.querySelector(".sheet__body input:not([type=checkbox]):not([readonly]), .sheet__body select");
    if (first && window.matchMedia("(min-width: 821px)").matches) first.focus();
  }

  function snap(d) { d.dataset.snap = formState(d); }

  function showError(d, message) {
    var el = d.querySelector("[data-error]");
    el.textContent = message;
    el.hidden = false;
    el.scrollIntoView({ block: "nearest" });
  }
  function hideError(d) { d.querySelector("[data-error]").hidden = true; }

  // Runs a save from a sheet: shows problems inside the sheet, closes and refreshes on success.
  function save(d, button, work, message) {
    hideError(d);
    var result;
    try { result = work(); } catch (e) { showError(d, e.message); return Promise.resolve(); }
    busy(button, true, "Saving…");
    return Promise.resolve(result).then(function () {
      d.close();
      if (message) toast(message);
      return reload();
    }).catch(function (error) {
      showError(d, explain(error));
    }).finally(function () {
      busy(button, false, "Saving…");
    });
  }

  /* ---------- Audit log ---------- */

  // "Chrome on iPhone", "Safari on Mac": enough to recognise a device in the log.
  function device() {
    var ua = navigator.userAgent;
    var browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" :
      /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
    var os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" :
      /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "another device";
    return browser + " on " + os;
  }

  var lastView = {};
  // Records a sign-in, sign-out, view or security event. Never blocks or breaks the app if it fails.
  function audit(kind, action, summary, details) {
    if (kind === "view") {
      var key = action + "|" + summary, now = Date.now();
      if (lastView[key] && now - lastView[key] < 5 * 60 * 1000) return Promise.resolve();
      lastView[key] = now;
    }
    return Promise.resolve(db.rpc("books_audit_log", { kind: kind, action: action, summary: summary || "", details: details || {}, device: device() }))
      .catch(function () { /* the log is best-effort from the browser; changes are logged by the database */ });
  }

  /* ---------- Password checks ---------- */

  // Signs in again with the current email, to be sure it's really the account owner at the screen.
  function verifyPassword(password, context) {
    var user = window.Books.user;
    if (!password) return Promise.reject(new Error("Enter your password."));
    return db.auth.signInWithPassword({ email: user.email, password: password }).then(function (r) {
      if (r.error) {
        if (/invalid login/i.test(r.error.message)) {
          audit("security", "wrong password", "Entered a wrong password" + (context ? " while trying to " + context : ""));
          throw new Error("That password is incorrect.");
        }
        throw new Error(explain(r.error));
      }
    });
  }

  var pwSheet = null;
  var pwJob = null;

  // Asks for the password, then runs job.run(). Shows problems in the sheet; closes and refreshes on success.
  function askPassword(job) {
    if (!pwSheet) {
      pwSheet = sheet("pw-dialog", "Confirm it's you",
        '<p class="muted" id="pw-text"></p><label>Your password<input id="pw-input" type="password" autocomplete="current-password"></label>',
        '<span class="spacer"></span><button class="btn btn--line" type="button" data-cancel>Cancel</button><button class="btn" id="pw-go" type="submit">Confirm</button>', "small");
      pwSheet.querySelector("form").addEventListener("submit", function (e) {
        e.preventDefault();
        var j = pwJob;
        save(pwSheet, $("pw-go"), function () {
          return verifyPassword($("pw-input").value, j.context).then(j.run);
        }, j.done);
      });
    }
    pwJob = job;
    $("pw-text").textContent = job.text || "";
    $("pw-input").value = "";
    $("pw-go").textContent = job.yes || "Confirm";
    $("pw-go").className = "btn" + (job.danger ? " btn--danger" : "");
    open(pwSheet, job.title || "Confirm it's you");
    $("pw-input").focus();
  }

  var ICONS = {
    edit: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 00-3-3L5 17z"/><path d="M14.5 7.5l3 3"/>',
    remove: '<path d="M6 6l12 12M18 6L6 18"/>',
    add: '<path d="M12 5v14M5 12h14"/>',
    box: '<path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5L12 12l8.5-4.5M12 12v9"/>',
    pay: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>'
  };
  function iconButton(icon, label, attrs) {
    return '<button class="icon" type="button" ' + attrs + ' aria-label="' + esc(label) + '" title="' + esc(label) + '">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[icon] + "</svg></button>";
  }

  function stat(value, label, tone) {
    return '<div' + (tone ? ' class="is-' + tone + '"' : "") + "><b>" + value + "</b><span>" + esc(label) + "</span></div>";
  }

  function tag(text, tone) { return '<span class="tag' + (tone ? " tag--" + tone : "") + '">' + esc(text) + "</span>"; }

  /* ---------- Shared data ---------- */

  var data = { contacts: [], items: [], units: [], products: [], models: [] };

  function loadData() {
    return Promise.all([
      must(db.from("books_contacts").select("*").order("name")),
      must(db.from("books_items").select("*").order("name")),
      must(db.from("books_units").select("*").in("status", ["in_stock", "reserved"]).order("acquired_on", { ascending: false })),
      must(db.from("products").select("id, name, category_id, options").order("sort_order")),
      must(db.from("swap_models").select("name").order("sort_order")).catch(function () { return []; })
    ]).then(function (r) {
      data.contacts = r[0];
      data.items = r[1];
      data.units = r[2];
      data.products = r[3];
      var seen = {};
      data.models = r[3].map(function (p) { return p.name.replace(/^UK Used\s+/i, ""); })
        .concat(r[4].map(function (m) { return m.name; }))
        .concat(r[2].map(function (u) { return u.model; }))
        .filter(function (n) { var k = n.toLowerCase(); if (seen[k]) return false; seen[k] = true; return true; });
      fillLists();
    });
  }

  function fillLists() {
    $("contacts-list").innerHTML = data.contacts.map(function (c) { return '<option value="' + esc(contactLabel(c)) + '"></option>'; }).join("");
    $("models-list").innerHTML = data.models.map(function (m) { return '<option value="' + esc(m) + '"></option>'; }).join("");
  }

  function contactLabel(c) { return c.name + (c.phone ? " · " + c.phone : ""); }

  function findContact(text) {
    var t = String(text || "").trim().toLowerCase();
    if (!t) return null;
    return data.contacts.find(function (c) { return contactLabel(c).toLowerCase() === t; }) ||
      data.contacts.find(function (c) { return c.name.toLowerCase() === t; }) || null;
  }

  // The contact named in a field, added first when they're new. Resolves null when the field is empty.
  function ensureContact(text, phone, kind) {
    var name = String(text || "").trim();
    if (!name) return Promise.resolve(null);
    var found = findContact(name);
    if (found) {
      var wants = kind === "supplier" ? "supplier" : "customer";
      if (found.kind !== wants && found.kind !== "both") {
        return must(db.from("books_contacts").update({ kind: "both" }).eq("id", found.id)).then(function () { found.kind = "both"; return found; });
      }
      return Promise.resolve(found);
    }
    return must(db.from("books_contacts").insert({ name: name.slice(0, 120), phone: String(phone || "").trim().slice(0, 40), kind: kind || "customer" }).select().single())
      .then(function (c) { data.contacts.push(c); return c; });
  }

  function unitName(u) { return [u.model, u.storage, u.colour].filter(Boolean).join(" "); }

  function productName(id) {
    var p = data.products.find(function (x) { return x.id === id; });
    return p ? p.name : "";
  }

  /* ---------- Views ---------- */

  var views = {};
  var current = "overview";

  function register(name, view) { views[name] = view; }

  function show(name) {
    current = name;
    document.querySelectorAll(".side__nav button").forEach(function (b) { b.classList.toggle("is-on", b.dataset.view === name); });
    Object.keys(views).forEach(function (v) { $("view-" + v).hidden = v !== name; });
    audit("view", "viewed page", "Viewed " + ({ contacts: "Customers", audit: "Audit log" }[name] || name.charAt(0).toUpperCase() + name.slice(1)));
    return views[name].load();
  }

  // Refreshes the shared lists and whatever is on screen.
  function reload() {
    return loadData().then(function () { return views[current].load(); }).catch(function (error) { toast(explain(error), true); });
  }

  // Runs a change that isn't in a sheet, then refreshes and reports the outcome.
  function apply(change, message) {
    return Promise.resolve().then(change).then(function () {
      if (message) toast(message);
      return reload();
    }).catch(function (error) {
      toast(explain(error), true);
    });
  }

  return {
    config: config, db: db, $: $, esc: esc, BUSINESS: BUSINESS,
    CONDITIONS: CONDITIONS, METHODS: METHODS, UNIT_STATUS: UNIT_STATUS,
    money: money, amount: amount, readAmount: readAmount, today: today, date: date, iso: iso,
    period: period, periodSelect: periodSelect, options: options,
    toast: toast, explain: explain, must: must, busy: busy, ask: ask,
    sheet: sheet, open: open, snap: snap, save: save, audit: audit, device: device, verifyPassword: verifyPassword, askPassword: askPassword, showError: showError, iconButton: iconButton, stat: stat, tag: tag,
    data: data, loadData: loadData, contactLabel: contactLabel, findContact: findContact, ensureContact: ensureContact,
    unitName: unitName, productName: productName,
    register: register, show: show, reload: reload, apply: apply, actions: {},
    current: function () { return current; }
  };
})();
