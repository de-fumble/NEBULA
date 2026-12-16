(function () {
  "use strict";

  var config = window.NEBULA.config;
  var Art = window.NebulaArt;
  var esc = Art.esc;
  var db = window.supabase.createClient(config.supabaseUrl, config.supabaseKey);
  var BUCKET = "product-images";
  var SECTION_LIMIT = 4;
  var MAX_PHOTO = 5 * 1024 * 1024;

  var products = [];
  var categories = [];
  var iphoneModels = [];
  var canLinkModels = false; // true once supabase/link-products.sql has been run
  var $ = function (id) { return document.getElementById(id); };
  var money = function (n) { return config.currency + Math.round(n).toLocaleString("en-NG"); };
  var lowest = function (p) { return Math.min.apply(null, p.options.map(function (o) { return o.price; })); };
  var categoryLabel = function (id) {
    var c = categories.find(function (x) { return x.id === id; });
    return c ? c.label : id;
  };
  var inSection = function (key) {
    return products.filter(function (p) { return p[key] !== null; })
      .sort(function (a, b) { return a[key] - b[key]; });
  };

  var ICONS = {
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    hide: '<path d="M3 3l18 18M10.6 5.2A9.8 9.8 0 0112 5c6 0 9.5 7 9.5 7a16 16 0 01-3 3.8M6.2 7.3A15.6 15.6 0 002.5 12S6 19 12 19a9.6 9.6 0 004.4-1.1M9.9 9.9a3 3 0 004.2 4.2"/>',
    show: '<path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/>',
    copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6a2.5 2.5 0 00-2.5-2.5H6A2.5 2.5 0 003.5 6v7A2.5 2.5 0 006 15.5h2.5"/>',
    edit: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 00-3-3L5 17z"/><path d="M14.5 7.5l3 3"/>',
    remove: '<path d="M6 6l12 12M18 6L6 18"/>',
    add: '<path d="M12 5v14M5 12h14"/>'
  };

  function iconButton(icon, label, attrs, disabled) {
    return '<button class="icon" type="button" ' + attrs + ' aria-label="' + label + '" title="' + label + '"' + (disabled ? " disabled" : "") + ">" +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[icon] + "</svg></button>";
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

  // Turns a Supabase error into something the shop owner can act on.
  function explain(error) {
    var code = error && error.code;
    var text = (error && error.message) || "";
    if (code === "23503") return "This category still has products. Move or delete them first.";
    if (code === "42501") return "Your login isn't allowed to make this change.";
    if (code === "23505") return "Only one product can be the hero at a time. Refresh and try again.";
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

  // Asks before something that can't be undone. Resolves true if the person confirms.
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
  $("confirm-dialog").addEventListener("close", function () { finishAsk(false); }); // Esc

  /* ---------- Sign in ---------- */

  function showLogin(message) {
    $("boot").hidden = true;
    $("app-view").hidden = true;
    $("login-view").hidden = false;
    $("login-error").hidden = !message;
    $("login-error").textContent = message || "";
  }

  function signInError(error) {
    if (error && /invalid login/i.test(error.message)) return "That email or password is incorrect.";
    return explain(error);
  }

  function enter(session) {
    return must(db.from("admins").select("user_id").eq("user_id", session.user.id).maybeSingle()).then(function (row) {
      if (!row) {
        return db.auth.signOut().then(function () {
          showLogin("This login isn't an admin. Add it with supabase/make-admin.sql.");
        });
      }
      $("who").textContent = session.user.email;
      $("who").title = session.user.email;
      $("avatar").textContent = (session.user.email || "?").charAt(0);
      return Promise.all([loadAll(), swapAdmin.load(), imagesAdmin.load()]).then(function () {
        $("boot").hidden = true;
        $("login-view").hidden = true;
        $("app-view").hidden = false;
      });
    }).catch(function (error) {
      showLogin(explain(error));
    });
  }

  $("login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var button = $("login-submit");
    busy(button, true, "Signing in…");
    $("login-error").hidden = true;
    db.auth.signInWithPassword({
      email: $("login-email").value.trim(),
      password: $("login-password").value
    }).then(function (r) {
      if (r.error) return showLogin(signInError(r.error));
      $("login-password").value = "";
      return enter(r.data.session);
    }).finally(function () {
      busy(button, false, "Sign in");
    });
  });

  $("sign-out").addEventListener("click", function () {
    db.auth.signOut().then(function () { showLogin(); });
  });

  /* ---------- Data ---------- */

  function loadAll() {
    return Promise.all([
      must(db.from("categories").select("*").order("sort_order")),
      must(db.from("products").select("*").order("sort_order")),
      must(db.from("iphone_models").select("id, model_name").order("sort_order")).catch(function () { return []; })
    ]).then(function (rows) {
      categories = rows[0];
      products = rows[1];
      iphoneModels = rows[2];
      canLinkModels = products.length > 0 && "iphone_model_id" in products[0] && iphoneModels.length > 0;
      renderAll();
    });
  }

  function renderStats() {
    var live = products.filter(function (p) { return p.is_active; }).length;
    var featured = products.filter(function (p) { return p.is_hero || p.trending_order !== null || p.pick_order !== null; }).length;
    var stat = function (n, label) { return "<div><b>" + n + "</b><span>" + label + "</span></div>"; };
    $("stats").innerHTML = stat(live, "Live in shop") + stat(products.length - live, "Hidden") +
      stat(featured, "On the homepage") + stat(categories.length, categories.length === 1 ? "Category" : "Categories");
  }

  function renderAll() {
    renderStats();
    renderCategoryFilter();
    renderProducts();
    renderSections();
    renderCategories();
  }

  // Runs a change, reloads what the shop now shows, and reports the outcome.
  function apply(change, message) {
    return change().then(loadAll).then(function () {
      if (message) toast(message);
    }).catch(function (error) {
      toast(explain(error), true);
      return loadAll().catch(function () { /* the error above is already showing */ });
    });
  }

  /* ---------- Views ---------- */

  document.querySelector(".side__nav").addEventListener("click", function (e) {
    var b = e.target.closest("[data-view]");
    if (!b) return;
    document.querySelectorAll(".side__nav button").forEach(function (x) { x.classList.toggle("is-on", x === b); });
    b.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    ["products", "sections", "categories", "swap", "images"].forEach(function (v) {
      $("view-" + v).hidden = v !== b.dataset.view;
    });
  });

  /* ---------- Products list ---------- */

  function renderCategoryFilter() {
    var el = $("product-category");
    var value = el.value;
    el.innerHTML = '<option value="">All categories</option>' + categories.map(function (c) {
      return '<option value="' + esc(c.id) + '">' + esc(c.label) + "</option>";
    }).join("");
    if (categories.some(function (c) { return c.id === value; })) el.value = value;
  }

  function visibleProducts() {
    var q = $("product-search").value.trim().toLowerCase();
    var cat = $("product-category").value;
    return products.filter(function (p) {
      return (!cat || p.category_id === cat) && (!q || p.name.toLowerCase().indexOf(q) > -1);
    });
  }

  function productTags(p) {
    var tags = [];
    if (!p.is_active) tags.push('<span class="tag tag--off">Hidden</span>');
    if (p.is_hero) tags.push('<span class="tag">Hero</span>');
    if (p.trending_order !== null) tags.push('<span class="tag tag--hot">Hot</span>');
    if (p.pick_order !== null) tags.push('<span class="tag">Accessory pick</span>');
    return tags.length ? '<div class="row__tags">' + tags.join("") + "</div>" : "";
  }

  function renderProducts() {
    var list = visibleProducts();
    var searching = !!$("product-search").value.trim();
    $("product-count").textContent = list.length + (list.length === 1 ? " product" : " products");
    $("product-rows").innerHTML = list.length ? list.map(function (p, i) {
      var name = esc(p.name);
      var id = esc(p.id);
      return '<div class="row' + (p.is_active ? "" : " is-hidden") + '">' +
        '<div class="row__thumb">' + Art.productArt(p) + "</div>" +
        '<div class="row__main"><button class="row__name" type="button" data-edit="' + id + '">' + name + "</button>" +
        '<div class="row__sub">' + esc(categoryLabel(p.category_id)) + " · " + p.options.length + (p.options.length === 1 ? " option" : " options") + "</div>" +
        productTags(p) + "</div>" +
        '<div class="row__price">' + (p.options.length > 1 ? '<span class="muted small">From</span> ' : "") + money(lowest(p)) + "</div>" +
        '<div class="row__actions">' +
        iconButton("up", "Move " + name + " up", 'data-move="' + id + '" data-dir="-1"', i === 0 || searching) +
        iconButton("down", "Move " + name + " down", 'data-move="' + id + '" data-dir="1"', i === list.length - 1 || searching) +
        iconButton(p.is_active ? "hide" : "show", (p.is_active ? "Hide " : "Show ") + name, 'data-toggle="' + id + '"') +
        iconButton("copy", "Copy " + name, 'data-copy="' + id + '"') +
        iconButton("edit", "Edit " + name, 'data-edit="' + id + '"') +
        "</div></div>";
    }).join("") : '<p class="empty">No products match. Try a different search or category.</p>';
  }

  $("product-search").addEventListener("input", renderProducts);
  $("product-category").addEventListener("change", renderProducts);

  // Swaps two rows' stored positions. Both must succeed for the order to change.
  function swapOrder(table, a, b, key) {
    var first = a[key], second = b[key];
    return must(db.from(table).update(obj(key, second)).eq("id", a.id)).then(function () {
      return must(db.from(table).update(obj(key, first)).eq("id", b.id));
    });
  }

  function obj(key, value) {
    var o = {};
    o[key] = value;
    return o;
  }

  $("product-rows").addEventListener("click", function (e) {
    var t = e.target.closest("button");
    if (!t) return;
    var d = t.dataset;
    if (d.edit) return openProduct(products.find(function (p) { return p.id === d.edit; }));
    if (d.move) {
      var list = visibleProducts();
      var at = list.findIndex(function (p) { return p.id === d.move; });
      var other = list[at + Number(d.dir)];
      if (other) apply(function () { return swapOrder("products", list[at], other, "sort_order"); });
      return;
    }
    if (d.toggle) {
      var p = products.find(function (x) { return x.id === d.toggle; });
      apply(function () {
        return must(db.from("products").update({ is_active: !p.is_active }).eq("id", p.id));
      }, p.name + (p.is_active ? " hidden from the shop" : " is now visible"));
      return;
    }
    if (d.copy) {
      var src = products.find(function (x) { return x.id === d.copy; });
      apply(function () {
        return must(db.from("products").insert({
          name: (src.name + " (copy)").slice(0, 120),
          category_id: src.category_id,
          blurb: src.blurb,
          specs: src.specs,
          art: src.art,
          tint: src.tint,
          image_url: src.image_url,
          options: src.options,
          sort_order: nextOrder(products, "sort_order"),
          is_active: false,
          ...(canLinkModels ? { iphone_model_id: src.iphone_model_id } : {})
        }));
      }, "Copied. The copy is hidden until you're ready to show it.");
    }
  });

  function nextOrder(rows, key) {
    return rows.reduce(function (max, r) { return Math.max(max, r[key] || 0); }, 0) + 10;
  }

  /* ---------- Homepage sections ---------- */

  function renderSections() {
    var hero = $("hero-select");
    var current = products.find(function (p) { return p.is_hero; });
    hero.innerHTML = '<option value="">First iPhone in the list (automatic)</option>' + products.filter(function (p) { return p.is_active; }).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>";
    }).join("");
    hero.value = current && current.is_active ? current.id : "";
    renderSectionPanel($("trending-panel"), "trending_order", "Trending now", 'Shown near the top of the homepage. These products also get the "Hot" badge.');
    renderSectionPanel($("picks-panel"), "pick_order", "Special Accessories picks", "Shown in the Special Accessories section.");
  }

  function renderSectionPanel(panel, key, title, intro) {
    var chosen = inSection(key);
    var rest = products.filter(function (p) { return p[key] === null && p.is_active; });
    var full = chosen.length >= SECTION_LIMIT;
    var rows = chosen.length ? chosen.map(function (p, i) {
      var name = esc(p.name), id = esc(p.id);
      return '<div class="row">' +
        '<div class="row__thumb">' + Art.productArt(p) + "</div>" +
        '<div class="row__main"><span class="row__name">' + name + '</span><div class="row__sub">' + money(lowest(p)) + (p.is_active ? "" : " · Hidden, so it won't show") + "</div></div>" +
        '<span></span><div class="row__actions">' +
        iconButton("up", "Move " + name + " up", 'data-s-move="' + id + '" data-dir="-1"', i === 0) +
        iconButton("down", "Move " + name + " down", 'data-s-move="' + id + '" data-dir="1"', i === chosen.length - 1) +
        iconButton("remove", "Remove " + name + " from this section", 'data-s-remove="' + id + '"') +
        "</div></div>";
    }).join("") : '<p class="empty">Nothing here yet, so this part of the homepage is hidden.</p>';
    panel.dataset.key = key;
    panel.innerHTML = "<h2>" + esc(title) + '</h2><p class="muted">' + esc(intro) + " Up to " + SECTION_LIMIT + " products.</p>" +
      '<div class="rows">' + rows + "</div>" +
      (full
        ? '<p class="muted small">This section is full. Remove a product to add another.</p>'
        : '<div class="panel__add"><select aria-label="Product to add to ' + esc(title) + '">' +
          rest.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>"; }).join("") +
          '</select><button class="btn btn--line" type="button" data-s-add>Add</button></div>');
  }

  function onSectionClick(e) {
    var t = e.target.closest("button");
    if (!t) return;
    var panel = e.currentTarget;
    var key = panel.dataset.key;
    var d = t.dataset;
    if (d.sMove) {
      var chosen = inSection(key);
      var at = chosen.findIndex(function (p) { return p.id === d.sMove; });
      var other = chosen[at + Number(d.dir)];
      if (other) apply(function () { return swapOrder("products", chosen[at], other, key); });
    }
    if (d.sRemove) {
      apply(function () { return must(db.from("products").update(obj(key, null)).eq("id", d.sRemove)); }, "Removed from the section");
    }
    if (t.hasAttribute("data-s-add")) {
      var id = panel.querySelector("select").value;
      if (!id) return;
      apply(function () {
        return must(db.from("products").update(obj(key, nextOrder(inSection(key), key))).eq("id", id));
      }, "Added to the section");
    }
  }

  $("trending-panel").addEventListener("click", onSectionClick);
  $("picks-panel").addEventListener("click", onSectionClick);

  $("hero-select").addEventListener("change", function (e) {
    var id = e.target.value || null;
    apply(function () { return must(db.rpc("set_hero", { product_id: id })); }, "Hero product updated");
  });

  /* ---------- Product editor ---------- */

  var editing = null;      // the product being edited, or null when adding
  var photoFile = null;    // a new photo waiting to be uploaded on Save
  var photoUrl = null;     // the photo kept on the product
  var previewUrl = null;   // object URL for the waiting photo
  var snapshot = "";       // the form as opened, to spot unsaved changes

  var ART_LABELS = {
    pro: "iPhone: Pro (wide camera bar)", air: "iPhone: Air (slim camera bar)", pill: "iPhone: dual camera (vertical)",
    square3: "iPhone: triple camera (square)", square2: "iPhone: dual camera (square)", "case": "Case", glass: "Screen guard",
    lens: "Lens guard", charger: "Charger", stand: "Charging stand", bank: "Power bank", cable: "Cable",
    buds: "Earbuds", strap: "Strap", wallet: "Wallet", tag: "Tracker tag"
  };

  function fillSelect(el, names) {
    el.innerHTML = names.map(function (n) { return '<option value="' + esc(n) + '">' + esc(ART_LABELS[n] || n) + "</option>"; }).join("");
  }

  function optionRow(label, price) {
    var row = document.createElement("div");
    row.className = "opt-row";
    row.innerHTML = '<input type="text" maxlength="40" placeholder="e.g. 256GB or Standard" aria-label="Option name">' +
      '<span class="opt-price"><span>' + esc(config.currency) + '</span><input type="number" min="0" step="1" inputmode="numeric" placeholder="Price" aria-label="Price"></span>' +
      '<button class="x" type="button" data-opt-remove aria-label="Remove this option">&times;</button>';
    row.querySelector('input[type="text"]').value = label || "";
    row.querySelector('input[type="number"]').value = price === undefined ? "" : price;
    return row;
  }

  function readOptions() {
    return Array.prototype.map.call(document.querySelectorAll("#pe-options .opt-row"), function (row) {
      return {
        label: row.querySelector('input[type="text"]').value.trim(),
        price: row.querySelector('input[type="number"]').value.trim()
      };
    });
  }

  function formState() {
    return JSON.stringify({
      name: $("pe-name").value, category: $("pe-category").value, blurb: $("pe-blurb").value, specs: $("pe-specs").value,
      art: $("pe-art").value, tint: $("pe-tint").value, options: readOptions(), active: $("pe-active").checked,
      trending: $("pe-trending").checked, pick: $("pe-pick").checked, hero: $("pe-hero").checked,
      photo: photoUrl, file: !!photoFile, model: $("pe-model").value
    });
  }

  function renderPreview() {
    var el = $("pe-preview");
    el.innerHTML = "";
    if (photoFile || photoUrl) {
      var img = document.createElement("img");
      img.alt = "Product photo";
      img.src = photoFile ? previewUrl : photoUrl;
      el.appendChild(img);
    } else {
      el.innerHTML = Art.art($("pe-art").value, $("pe-tint").value);
    }
    var hasPhoto = !!(photoFile || photoUrl);
    $("pe-photo-remove").hidden = !hasPhoto;
    $("pe-art-fields").hidden = hasPhoto;
    $("pe-photo-label").textContent = hasPhoto ? "Replace photo" : "Upload photo";
  }

  function clearPhotoFile() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    photoFile = null;
    previewUrl = null;
    $("pe-photo").value = "";
  }

  function openProduct(p) {
    editing = p || null;
    clearPhotoFile();
    photoUrl = p ? p.image_url : null;
    $("pe-title").textContent = p ? "Edit product" : "Add product";
    $("pe-delete").hidden = !p;
    $("pe-error").hidden = true;
    $("pe-category").innerHTML = categories.map(function (c) {
      return '<option value="' + esc(c.id) + '">' + esc(c.label) + "</option>";
    }).join("");
    $("pe-name").value = p ? p.name : "";
    $("pe-category").value = p ? p.category_id : ($("product-category").value || (categories[0] && categories[0].id) || "");
    $("pe-model-wrap").hidden = !canLinkModels;
    $("pe-model").innerHTML = '<option value="">Not linked</option>' + iphoneModels.map(function (m) {
      return '<option value="' + esc(m.id) + '">' + esc(m.model_name) + "</option>";
    }).join("");
    $("pe-model").value = (p && p.iphone_model_id) || "";
    $("pe-blurb").value = p ? p.blurb : "";
    $("pe-specs").value = p ? p.specs.join("\n") : "";
    $("pe-art").value = p ? p.art : "pro";
    $("pe-tint").value = p ? p.tint : "#d8d6d0";
    $("pe-active").checked = p ? p.is_active : true;
    $("pe-trending").checked = !!p && p.trending_order !== null;
    $("pe-pick").checked = !!p && p.pick_order !== null;
    $("pe-hero").checked = !!p && p.is_hero;
    var host = $("pe-options");
    host.innerHTML = "";
    (p ? p.options : [{ label: "", price: undefined }]).forEach(function (o) {
      host.appendChild(optionRow(o.label, o.price));
    });
    renderPreview();
    snapshot = formState();
    $("product-dialog").showModal();
    $("pe-name").focus();
  }

  $("product-new").addEventListener("click", function () {
    if (!categories.length) return toast("Add a category first.", true);
    openProduct(null);
  });

  $("pe-option-add").addEventListener("click", function () {
    var row = optionRow();
    $("pe-options").appendChild(row);
    row.querySelector("input").focus();
  });

  $("pe-options").addEventListener("click", function (e) {
    if (!e.target.closest("[data-opt-remove]")) return;
    if ($("pe-options").children.length === 1) return formError("pe-error", "A product needs at least one option and price.");
    e.target.closest(".opt-row").remove();
  });

  $("pe-art").addEventListener("change", renderPreview);
  $("pe-tint").addEventListener("input", renderPreview);

  $("pe-photo").addEventListener("change", function (e) {
    var file = e.target.files[0];
    if (!file) return;
    if (["image/jpeg", "image/png", "image/webp"].indexOf(file.type) < 0) {
      e.target.value = "";
      return formError("pe-error", "Please choose a JPEG, PNG or WebP photo.");
    }
    if (file.size > MAX_PHOTO) {
      e.target.value = "";
      return formError("pe-error", "That photo is over 5MB. Please choose a smaller one.");
    }
    $("pe-error").hidden = true;
    clearPhotoFile();
    photoFile = file;
    previewUrl = URL.createObjectURL(file);
    renderPreview();
  });

  $("pe-photo-remove").addEventListener("click", function () {
    clearPhotoFile();
    photoUrl = null;
    renderPreview();
  });

  function formError(id, message) {
    $(id).textContent = message;
    $(id).hidden = false;
    $(id).scrollIntoView({ block: "nearest" });
  }

  function validateProduct() {
    if (!$("pe-name").value.trim()) return "Please enter a product name.";
    if (!$("pe-category").value) return "Please choose a category.";
    var options = readOptions();
    var seen = {};
    for (var i = 0; i < options.length; i++) {
      var o = options[i];
      var single = options.length === 1;
      if (!o.label && !single) return "Every option needs a name, such as 256GB.";
      if (o.price === "" || !isFinite(o.price) || Number(o.price) < 0) return "Please enter a valid price for " + (o.label || "this product") + ".";
      var key = o.label.toLowerCase();
      if (seen[key]) return 'You have two options called "' + o.label + '". Option names must be different.';
      seen[key] = true;
    }
    var others = function (key) { return inSection(key).filter(function (p) { return !editing || p.id !== editing.id; }).length; };
    if ($("pe-trending").checked && others("trending_order") >= SECTION_LIMIT) return "Trending now is full (" + SECTION_LIMIT + " products). Remove one under Homepage sections first.";
    if ($("pe-pick").checked && others("pick_order") >= SECTION_LIMIT) return "Special Accessories picks is full (" + SECTION_LIMIT + " products). Remove one under Homepage sections first.";
    return null;
  }

  function uploadPhoto(file) {
    var ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.type];
    var path = "products/" + crypto.randomUUID() + "." + ext;
    return must(db.storage.from(BUCKET).upload(path, file, { contentType: file.type, cacheControl: "31536000" })).then(function () {
      return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    });
  }

  // Best effort: a leftover file costs a little storage but breaks nothing.
  function removeStoredPhoto(url) {
    var marker = "/object/public/" + BUCKET + "/";
    var at = url ? url.indexOf(marker) : -1;
    if (at < 0) return Promise.resolve();
    // A copied product shares its photo, so keep the file while anything still uses it.
    var inUse = products.some(function (p) { return p.image_url === url && (!editing || p.id !== editing.id); });
    if (inUse) return Promise.resolve();
    return Promise.resolve(db.storage.from(BUCKET).remove([decodeURIComponent(url.slice(at + marker.length))])).catch(function () {});
  }

  $("product-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var problem = validateProduct();
    if (problem) return formError("pe-error", problem);
    $("pe-error").hidden = true;

    var button = $("pe-save");
    busy(button, true, "Saving…");
    var oldPhoto = editing ? editing.image_url : null;
    var wantTrending = $("pe-trending").checked;
    var wantPick = $("pe-pick").checked;
    var wantHero = $("pe-hero").checked;

    (photoFile ? uploadPhoto(photoFile) : Promise.resolve(photoUrl)).then(function (imageUrl) {
      var options = readOptions();
      var row = {
        name: $("pe-name").value.trim(),
        category_id: $("pe-category").value,
        blurb: $("pe-blurb").value.trim(),
        specs: $("pe-specs").value.split("\n").map(function (s) { return s.trim(); }).filter(Boolean),
        art: $("pe-art").value,
        tint: $("pe-tint").value,
        image_url: imageUrl,
        options: options.map(function (o) { return { label: o.label || "Standard", price: Math.round(Number(o.price)) }; }),
        is_active: $("pe-active").checked,
        trending_order: wantTrending ? (editing && editing.trending_order !== null ? editing.trending_order : nextOrder(inSection("trending_order"), "trending_order")) : null,
        pick_order: wantPick ? (editing && editing.pick_order !== null ? editing.pick_order : nextOrder(inSection("pick_order"), "pick_order")) : null
      };
      if (canLinkModels) row.iphone_model_id = $("pe-model").value || null;
      var save = editing
        ? db.from("products").update(row).eq("id", editing.id).select().single()
        : db.from("products").insert(Object.assign(row, { sort_order: nextOrder(products, "sort_order") })).select().single();
      return must(save).then(function (saved) {
        var wasHero = !!editing && editing.is_hero;
        if (wantHero !== wasHero) {
          return must(db.rpc("set_hero", { product_id: wantHero ? saved.id : null }));
        }
      }).then(function () {
        if (oldPhoto && oldPhoto !== imageUrl) return removeStoredPhoto(oldPhoto);
      });
    }).then(function () {
      snapshot = formState();
      $("product-dialog").close();
      toast("Saved. The shop is up to date.");
      return loadAll();
    }).catch(function (error) {
      formError("pe-error", explain(error));
    }).finally(function () {
      busy(button, false, "Save");
    });
  });

  $("pe-delete").addEventListener("click", function () {
    var p = editing;
    ask('Delete "' + p.name + '"?', "This can't be undone. To take it off the shop for now, use Hide instead.", "Delete product").then(function (yes) {
      if (!yes) return;
      var button = $("pe-delete");
      busy(button, true);
      return must(db.from("products").delete().eq("id", p.id)).then(function () {
        return removeStoredPhoto(p.image_url);
      }).then(function () {
        snapshot = formState();
        $("product-dialog").close();
        toast(p.name + " deleted");
        return loadAll();
      }).catch(function (error) {
        formError("pe-error", explain(error));
      }).finally(function () {
        busy(button, false);
      });
    });
  });

  /* ---------- Categories ---------- */

  function renderCategories() {
    $("category-rows").innerHTML = categories.length ? categories.map(function (c, i) {
      var count = products.filter(function (p) { return p.category_id === c.id; }).length;
      var id = esc(c.id), label = esc(c.label);
      return '<div class="row' + (c.is_active ? "" : " is-hidden") + '">' +
        '<div class="row__thumb">' + Art.art(c.art, "#ffffff") + "</div>" +
        '<div class="row__main"><button class="row__name" type="button" data-edit="' + id + '">' + label + "</button>" +
        '<div class="row__sub">' + (c.kind === "iphone" ? "iPhones" : "Accessories") + " · " + count + (count === 1 ? " product" : " products") + "</div>" +
        (c.is_active ? "" : '<div class="row__tags"><span class="tag tag--off">Hidden</span></div>') + "</div>" +
        '<span></span><div class="row__actions">' +
        iconButton("up", "Move " + label + " up", 'data-move="' + id + '" data-dir="-1"', i === 0) +
        iconButton("down", "Move " + label + " down", 'data-move="' + id + '" data-dir="1"', i === categories.length - 1) +
        iconButton("edit", "Edit " + label, 'data-edit="' + id + '"') +
        "</div></div>";
    }).join("") : '<p class="empty">No categories yet. Add one to start listing products.</p>';
  }

  var editingCategory = null;
  var categorySnapshot = "";

  function categoryState() {
    return JSON.stringify([$("ce-label").value, $("ce-tag").value, $("ce-kind").value, $("ce-art").value, $("ce-active").checked]);
  }

  function openCategory(c) {
    editingCategory = c || null;
    $("ce-title").textContent = c ? "Edit category" : "Add category";
    $("ce-delete").hidden = !c;
    $("ce-error").hidden = true;
    $("ce-label").value = c ? c.label : "";
    $("ce-tag").value = c ? c.tag : "Accessory";
    $("ce-kind").value = c ? c.kind : "accessory";
    $("ce-art").value = c ? c.art : "case";
    $("ce-active").checked = c ? c.is_active : true;
    categorySnapshot = categoryState();
    $("category-dialog").showModal();
    $("ce-label").focus();
  }

  function slug(text) {
    var base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "category";
    var id = base, n = 2;
    while (categories.some(function (c) { return c.id === id; })) id = base + "-" + n++;
    return id;
  }

  $("category-new").addEventListener("click", function () { openCategory(null); });

  $("category-rows").addEventListener("click", function (e) {
    var t = e.target.closest("button");
    if (!t) return;
    var d = t.dataset;
    if (d.edit) openCategory(categories.find(function (c) { return c.id === d.edit; }));
    if (d.move) {
      var at = categories.findIndex(function (c) { return c.id === d.move; });
      var other = categories[at + Number(d.dir)];
      if (other) apply(function () { return swapOrder("categories", categories[at], other, "sort_order"); });
    }
  });

  $("category-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var label = $("ce-label").value.trim();
    var tag = $("ce-tag").value.trim();
    if (!label) return formError("ce-error", "Please enter a category name.");
    if (!tag) return formError("ce-error", "Please enter a label for product cards.");
    var row = { label: label, tag: tag, kind: $("ce-kind").value, art: $("ce-art").value, is_active: $("ce-active").checked };
    var button = $("ce-save");
    busy(button, true, "Saving…");
    var save = editingCategory
      ? db.from("categories").update(row).eq("id", editingCategory.id)
      : db.from("categories").insert(Object.assign(row, { id: slug(label), sort_order: nextOrder(categories, "sort_order") }));
    must(save).then(function () {
      categorySnapshot = categoryState();
      $("category-dialog").close();
      toast("Category saved");
      return loadAll();
    }).catch(function (error) {
      formError("ce-error", explain(error));
    }).finally(function () {
      busy(button, false, "Save");
    });
  });

  $("ce-delete").addEventListener("click", function () {
    var c = editingCategory;
    var count = products.filter(function (p) { return p.category_id === c.id; }).length;
    if (count) {
      return formError("ce-error", 'This category still has ' + count + (count === 1 ? " product" : " products") + ". Move or delete them first, or untick Visible to hide the whole category.");
    }
    ask('Delete "' + c.label + '"?', "This category will be removed from the shop. This can't be undone.", "Delete category").then(function (yes) {
      if (!yes) return;
      return must(db.from("categories").delete().eq("id", c.id)).then(function () {
        categorySnapshot = categoryState();
        $("category-dialog").close();
        toast("Category deleted");
        return loadAll();
      }).catch(function (error) {
        formError("ce-error", explain(error));
      });
    });
  });

  /* ---------- Closing dialogs without losing work ---------- */

  function guardDialog(dialog, isDirty) {
    var close = function () {
      if (!isDirty()) return dialog.close();
      ask("Discard your changes?", "The edits you've made here won't be saved.", "Discard changes").then(function (yes) {
        if (yes) dialog.close();
      });
    };
    dialog.addEventListener("cancel", function (e) {
      e.preventDefault();
      close();
    });
    dialog.addEventListener("click", function (e) {
      if (e.target.closest("[data-cancel]")) close();
    });
  }

  guardDialog($("product-dialog"), function () { return formState() !== snapshot; });
  guardDialog($("category-dialog"), function () { return categoryState() !== categorySnapshot; });

  /* ---------- Swap estimator ---------- */

  var swapAdmin = window.NebulaSwapAdmin({
    db: db, $: $, esc: esc, money: money, must: must, toast: toast, explain: explain, busy: busy,
    ask: ask, iconButton: iconButton, formError: formError, guardDialog: guardDialog
  });

  var imagesAdmin = window.NebulaImagesAdmin({
    db: db, $: $, esc: esc, must: must, toast: toast, explain: explain, busy: busy,
    ask: ask, formError: formError, guardDialog: guardDialog
  });

  /* ---------- Light is the default. Dark is a choice this browser remembers. ---------- */

  function showTheme() {
    var dark = document.documentElement.dataset.theme === "dark";
    var button = $("theme-toggle");
    button.setAttribute("aria-pressed", String(dark));
    button.title = dark ? "Light mode" : "Dark mode";
  }

  $("theme-toggle").addEventListener("click", function () {
    var dark = document.documentElement.dataset.theme !== "dark";
    if (dark) document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("nebula-admin-theme", dark ? "dark" : "light"); } catch (e) {}
    showTheme();
  });
  showTheme();

  /* ---------- Start ---------- */

  $("login-knot").innerHTML = Art.knot();
  fillSelect($("pe-art"), Art.names);
  fillSelect($("ce-art"), Art.names);

  db.auth.getSession().then(function (r) {
    if (r.data.session) return enter(r.data.session);
    showLogin();
  }).catch(function () {
    showLogin();
  });

  // Another tab signed out, or the session could not be renewed.
  db.auth.onAuthStateChange(function (event) {
    if (event === "SIGNED_OUT") showLogin();
  });
})();
