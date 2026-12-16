(function () {
  "use strict";

  var data = window.NEBULA;
  var config = data.config;
  var Art = window.NebulaArt;
  var esc = Art.esc;
  var products = [];
  var categories = [];
  var CART_KEY = "nebula-cart-v2";
  var CATALOG_KEY = "nebula-catalog-v1";

  var $ = function (id) { return document.getElementById(id); };
  var money = function (n) { return config.currency + Math.round(n).toLocaleString("en-NG"); };
  var byId = function (id) { return products.find(function (p) { return p.id === id; }); };
  var categoryOf = function (p) { return categories.find(function (c) { return c.id === p.category_id; }); };
  var lowest = function (p) { return Math.min.apply(null, p.options.map(function (o) { return o.price; })); };
  var isPhone = function (p) { return categoryOf(p).kind === "iphone"; };
  var inOrder = function (key) {
    return products.filter(function (p) { return p[key] !== null; })
      .sort(function (a, b) { return a[key] - b[key]; })
      .slice(0, 4);
  };

  function waUrl(text) {
    return "https://wa.me/" + config.whatsapp + "?text=" + encodeURIComponent(text);
  }

  /* ---------- Loading products from Supabase ---------- */

  function fetchTable(table) {
    var url = config.supabaseUrl + "/rest/v1/" + table + "?select=*&order=sort_order";
    return fetch(url, { headers: { apikey: config.supabaseKey } }).then(function (res) {
      if (!res.ok) throw new Error(table + " returned " + res.status);
      return res.json();
    });
  }

  // The iPhone catalogue is a bonus: if it can't load, the shop just shows its drawings.
  function loadPhotoCatalogue() {
    return Promise.all([fetchTable("iphone_models"), fetchTable("iphone_variants"), fetchTable("iphone_variant_images")]).catch(function () {
      return [[], [], []];
    });
  }

  function loadCatalog() {
    return Promise.all([fetchTable("categories"), fetchTable("products"), loadPhotoCatalogue()]).then(function (rows) {
      try { localStorage.setItem(CATALOG_KEY, JSON.stringify(rows)); } catch (e) { /* private mode */ }
      return rows;
    }).catch(function () {
      // Offline or Supabase is down: show the last catalogue this browser saw, if any.
      var saved = null;
      try { saved = JSON.parse(localStorage.getItem(CATALOG_KEY)); } catch (e) { /* unreadable */ }
      return saved;
    });
  }

  function useCatalog(rows) {
    categories = rows[0];
    var known = {};
    categories.forEach(function (c) { known[c.id] = true; });
    products = rows[1].filter(function (p) { return known[p.category_id]; });
    linkPhotos(rows[2] || [[], [], []]);
  }

  // Gives each linked product its model's colours, and its first photo for cards.
  function linkPhotos(photoRows) {
    var models = photoRows[0], variants = photoRows[1], images = photoRows[2];
    products.forEach(function (p) {
      if (!p.iphone_model_id) return;
      var model = models.find(function (m) { return m.id === p.iphone_model_id; });
      if (!model) return;
      p.catalogue_slug = model.model_slug;
      p.colours = variants.filter(function (v) { return v.model_id === model.id; }).map(function (v) {
        var own = images.filter(function (i) { return i.variant_id === v.id; }).sort(function (a, b) {
          return (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0);
        });
        return { name: v.colour_name, image: own[0] || null };
      });
      var first = p.colours.find(function (c) { return c.image; });
      if (first) p.catalogue_image = first.image.public_image_url;
    });
    renderCredits();
  }

  function creditLine(host, image) {
    host.textContent = image.attribution || image.license_name;
    if (image.source_url) {
      var link = document.createElement("a");
      link.href = image.source_url;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = " Source";
      host.appendChild(link);
    }
  }

  // The licences on some photos require a credit, so list every one the shop can show.
  function renderCredits() {
    var seen = {};
    var list = $("photo-credits-list");
    list.textContent = "";
    products.forEach(function (p) {
      (p.colours || []).forEach(function (c) {
        if (!c.image || !c.image.attribution_required || seen[c.image.id]) return;
        seen[c.image.id] = true;
        var li = document.createElement("li");
        creditLine(li, c.image);
        list.appendChild(li);
      });
    });
    $("photo-credits").hidden = !list.children.length;
  }

  /* ---------- Product cards ---------- */

  function card(p) {
    var multi = p.options.length > 1;
    var choose = multi || (p.colours && p.colours.length > 1);
    var price = (multi ? "<small>From</small> " : "") + money(lowest(p));
    var id = esc(p.id);
    var name = esc(p.name);
    return '<article class="card">' +
      (p.trending_order !== null ? '<span class="badge">Hot</span>' : "") +
      '<button class="card__art" type="button" data-open="' + id + '" aria-label="View ' + name + '">' + Art.productArt(p) + "</button>" +
      '<div class="card__body">' +
      '<span class="card__cond">' + esc(categoryOf(p).tag) + "</span>" +
      '<h3><button type="button" data-open="' + id + '">' + name + "</button></h3>" +
      '<p class="card__price">' + price + "</p>" +
      (choose
        ? '<button class="btn btn--line btn--small" type="button" data-open="' + id + '">Select options</button>'
        : '<button class="btn btn--small" type="button" data-add="' + id + '">Add to cart</button>') +
      "</div></article>";
  }

  /* ---------- Catalogue filter, search, sort ---------- */

  var state = { filter: "all", query: "", sort: "featured" };

  function renderChips() {
    var groups = [{ id: "all", label: "All" }].concat(categories);
    $("chips").innerHTML = groups.map(function (g) {
      var on = g.id === state.filter;
      return '<button type="button" class="chip' + (on ? " is-on" : "") + '" aria-pressed="' + on + '" data-chip="' + esc(g.id) + '">' + esc(g.label) + "</button>";
    }).join("");
  }

  function renderCatalog() {
    var q = state.query.trim().toLowerCase();
    var list = products.filter(function (p) {
      var inGroup = state.filter === "all" || p.category_id === state.filter;
      var text = (p.name + " " + p.blurb + " " + categoryOf(p).label).toLowerCase();
      return inGroup && (!q || q.split(/\s+/).every(function (w) { return text.indexOf(w) > -1; }));
    });
    if (state.sort === "low") list.sort(function (a, b) { return lowest(a) - lowest(b); });
    if (state.sort === "high") list.sort(function (a, b) { return lowest(b) - lowest(a); });

    $("catalog").innerHTML = list.map(card).join("");
    var label = list.length + (list.length === 1 ? " product" : " products");
    $("results").textContent = q ? label + ' for "' + state.query.trim() + '"' : label;
    if (!list.length) {
      var ask = document.createElement("p");
      ask.className = "empty";
      ask.textContent = "Nothing matches that yet. Ask us on WhatsApp and we'll check our stock.";
      $("catalog").appendChild(ask);
    }
    renderChips();
  }

  function setFilter(id) {
    var exists = categories.some(function (c) { return c.id === id; });
    state.filter = exists ? id : "all";
    state.query = "";
    $("search").value = "";
    renderCatalog();
  }

  /* ---------- Sections driven by the catalogue ---------- */

  function renderCategoryLinks() {
    var link = function (c) { return '<a href="#shop" data-filter="' + esc(c.id) + '">' + esc(c.label) + "</a>"; };
    var ofKind = function (kind) { return categories.filter(function (c) { return c.kind === kind; }); };
    $("nav-cats").innerHTML = categories.map(link).join("");
    $("footer-iphones").innerHTML = ofKind("iphone").map(link).join("");
    $("footer-accessories").innerHTML = ofKind("accessory").map(link).join("");
    $("acc-cats").innerHTML = ofKind("accessory").map(function (c) {
      return '<a class="cat" href="#shop" data-filter="' + esc(c.id) + '"><span class="cat__art">' + Art.art(c.art, "#ffffff") + "</span><b>" + esc(c.label) + "</b></a>";
    }).join("");
    document.querySelectorAll("[data-tile]").forEach(function (tile) {
      var c = categories.find(function (x) { return x.id === tile.dataset.tile; });
      tile.hidden = !c;
      if (c) tile.querySelector("b").textContent = c.label;
    });
  }

  function renderSections() {
    var hero = products.find(function (p) { return p.is_hero; }) || products.find(isPhone);
    $("hero-feature").hidden = !hero;
    if (hero) {
      $("hero-art").innerHTML = Art.productArt(hero);
      $("hero-name").textContent = hero.name;
      $("hero-price").textContent = "From " + money(lowest(hero));
      $("hero-feature").setAttribute("aria-label", "View " + hero.name);
      $("hero-feature").dataset.open = hero.id;
    }
    var trending = inOrder("trending_order");
    $("trending-section").hidden = !trending.length;
    $("trending").innerHTML = trending.map(card).join("");
    $("acc-picks").innerHTML = inOrder("pick_order").map(card).join("");
  }

  /* ---------- Product modal ---------- */

  var modal = $("product-modal");
  var current = null;
  var currentOption = null;
  var currentColour = null;

  // For a colour with no photo: never show a photo of a different colour in its place.
  function artWithoutColourPhoto(p) {
    return Art.productArt(Object.assign({}, p, { catalogue_image: null }));
  }

  function renderProductPhoto() {
    var colour = currentColour;
    var credit = $("pm-credit");
    credit.textContent = "";
    if (colour && colour.image) {
      var img = document.createElement("img");
      img.src = colour.image.public_image_url;
      img.alt = current.name + " in " + colour.name;
      $("pm-art").textContent = "";
      $("pm-art").appendChild(img);
      if (colour.image.attribution_required) creditLine(credit, colour.image);
      return;
    }
    $("pm-art").innerHTML = colour ? artWithoutColourPhoto(current) : Art.productArt(current);
    if (colour) credit.textContent = "Photo of this colour coming soon. Illustration shown.";
  }

  function renderProductColours() {
    var colours = current.colours || [];
    var first = colours.find(function (c) { return c.image; }) || colours[0] || null;
    currentColour = first;
    $("pm-colours-wrap").hidden = !colours.length;
    $("pm-colour-name").textContent = first ? first.name : "";
    $("pm-colours").innerHTML = colours.map(function (c, i) {
      return '<label class="opt' + (c.image ? "" : " is-empty") + '"><input type="radio" name="pm-colour" value="' + i + '"' + (c === first ? " checked" : "") + "><span>" + esc(c.name) + "</span></label>";
    }).join("");
    $("pm-gallery").hidden = !current.catalogue_slug;
    if (current.catalogue_slug) $("pm-gallery").href = "iphones/index.html?model=" + encodeURIComponent(current.catalogue_slug);
  }

  function openProduct(id) {
    current = byId(id);
    currentOption = current.options[0];
    renderProductColours();
    renderProductPhoto();
    $("pm-cond").textContent = categoryOf(current).tag;
    $("pm-name").textContent = current.name;
    $("pm-blurb").textContent = current.blurb;
    $("pm-specs").innerHTML = current.specs.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("");
    $("pm-note").textContent = isPhone(current)
      ? (current.colours && current.colours.length ? "Tell us your SIM type (physical + eSIM or eSIM only). We confirm this colour is available on WhatsApp before you pay." : "Tell us your preferred colour and SIM type (physical + eSIM or eSIM only). We confirm availability on WhatsApp before you pay.")
      : "We confirm availability and fit on WhatsApp before you pay.";
    $("pm-opts-wrap").hidden = current.options.length < 2;
    $("pm-opts").innerHTML = current.options.map(function (o, i) {
      return '<label class="opt"><input type="radio" name="pm-opt" value="' + i + '"' + (i === 0 ? " checked" : "") + "><span>" + esc(o.label) + "</span></label>";
    }).join("");
    renderProductPrice();
    modal.showModal();
  }

  function renderProductPrice() {
    var o = currentOption;
    $("pm-price").textContent = money(o.price);
    var variant = describeChoice(current, o.label, currentColour && currentColour.name);
    $("pm-wa").href = waUrl("Hello Nebula Technologies, is the " + current.name + variant + " at " + money(o.price) + " available?");
  }

  /* ---------- Cart ---------- */

  // Lines keep the option's label, not its position, so edits in the dashboard
  // can't silently turn a saved 256GB line into a 512GB one.
  var cart = [];

  function optionOf(line) {
    var p = byId(line.id);
    return p && p.options.find(function (o) { return o.label === line.opt; });
  }

  function loadCart() {
    try {
      var saved = JSON.parse(localStorage.getItem(CART_KEY)) || [];
      cart = saved.filter(optionOf);
    } catch (e) {
      cart = [];
    }
  }

  function save() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* private mode: cart lasts for this page only */ }
  }

  // " (256GB, Pink)" for messages, or nothing when there's no choice to report.
  function describeChoice(p, label, colour) {
    var parts = [];
    if (p.options.length > 1) parts.push(label);
    if (colour) parts.push(colour);
    return parts.length ? " (" + parts.join(", ") + ")" : "";
  }

  function addToCart(id, label, colour) {
    var line = cart.find(function (l) { return l.id === id && l.opt === label && (l.colour || null) === (colour || null); });
    if (line) line.qty += 1; else cart.push({ id: id, opt: label, colour: colour || null, qty: 1 });
    changed();
    toast(byId(id).name + " added to your cart");
  }

  function total() {
    return cart.reduce(function (sum, l) { return sum + optionOf(l).price * l.qty; }, 0);
  }

  function orderText() {
    var lines = cart.map(function (l) {
      var p = byId(l.id), o = optionOf(l);
      var variant = describeChoice(p, o.label, l.colour);
      return "- " + l.qty + " x " + p.name + variant + ": " + money(o.price * l.qty);
    });
    return "Hello Nebula Technologies, I'd like to order:\n" + lines.join("\n") + "\n\nSubtotal: " + money(total());
  }

  function changed() {
    save();
    renderCart();
  }

  function renderCart() {
    var count = cart.reduce(function (n, l) { return n + l.qty; }, 0);
    $("cart-count").textContent = count;
    $("cart-count").hidden = !count;
    $("cart-open").setAttribute("aria-label", "Open cart, " + count + (count === 1 ? " item" : " items"));
    $("cart-foot").hidden = !cart.length;
    $("cart-total").textContent = money(total());
    $("cart-send").href = waUrl(orderText());
    $("cart-lines").innerHTML = cart.length ? cart.map(function (l, i) {
      var p = byId(l.id), o = optionOf(l), name = esc(p.name);
      var chosen = (p.colours || []).find(function (c) { return c.name === l.colour; });
      var picture = chosen && chosen.image
        ? '<img src="' + esc(chosen.image.public_image_url) + '" alt="' + name + '" loading="lazy">'
        : l.colour ? artWithoutColourPhoto(p) : Art.productArt(p);
      var details = [p.options.length > 1 ? o.label : null, l.colour].filter(Boolean).join(" · ");
      return '<div class="line"><span class="line__art">' + picture + "</span><div>" +
        "<b>" + name + "</b>" + (details ? "<small>" + esc(details) + "</small>" : "") +
        '<span class="line__price">' + money(o.price * l.qty) + "</span>" +
        '<div class="qty"><button type="button" data-qty="-1" data-line="' + i + '" aria-label="One fewer ' + name + '">&minus;</button>' +
        "<span>" + l.qty + "</span>" +
        '<button type="button" data-qty="1" data-line="' + i + '" aria-label="One more ' + name + '">+</button>' +
        '<button class="line__remove" type="button" data-remove="' + i + '">Remove</button></div>' +
        "</div></div>";
    }).join("") : '<p class="empty">Your cart is empty.</p>';
  }

  var toastTimer;
  function toast(message) {
    var el = $("toast");
    el.textContent = message;
    el.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("is-on"); }, 2600);
  }

  /* ---------- Swap teaser (the full estimator is at swap/index.html) ---------- */

  var swapModels = [];
  var swapData = null;
  var swapStorage = 0;

  function renderSwapTeaser(swap) {
    swapData = swap;
    swapModels = swap.models;
    $("swap").hidden = !swap.settings.is_enabled || !swapModels.length;
    $("swap-title").textContent = swap.settings.headline;
    $("swap-intro").textContent = swap.settings.intro;
    $("swap-from").innerHTML = swapModels.map(function (m, i) { return '<option value="' + i + '">' + esc(m.name) + "</option>"; }).join("");
    var n = swap.questions.length;
    $("swap-meta").textContent = n ? "About a minute. " + n + (n === 1 ? " question" : " questions") + ", one at a time." : "";
    renderSwapStorage();
  }

  // Storage as a segmented control. Keeps the same size selected when the model changes, if it has it.
  function renderSwapStorage() {
    var model = swapModels[+$("swap-from").value];
    if (!model) return;
    var previous = $("swap-storage").querySelector('[aria-pressed="true"]');
    var keep = previous ? model.options.findIndex(function (o) { return o.label === previous.textContent; }) : -1;
    swapStorage = keep > -1 ? keep : 0;
    $("swap-storage-field").hidden = model.options.length < 2;
    $("swap-storage").innerHTML = model.options.map(function (o, i) {
      return '<button type="button" data-swap-storage="' + i + '" aria-pressed="' + (i === swapStorage) + '">' + esc(o.label) + "</button>";
    }).join("");
    renderSwapValue();
  }

  function renderSwapValue() {
    var model = swapModels[+$("swap-from").value];
    var option = model.options[swapStorage];
    $("swap-storage").querySelectorAll("button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(+b.dataset.swapStorage === swapStorage));
    });
    $("swap-value").textContent = money(window.NebulaSwapEngine.best(swapData.settings, option.value, swapData.questions));
    $("swap-start").href = "swap/index.html?model=" + encodeURIComponent(model.id) + "&storage=" + encodeURIComponent(option.label);
  }

  /* ---------- Navigation, search and scrolling ---------- */

  function setMenu(open) {
    document.body.classList.toggle("menu-open", open);
    $("menu-toggle").setAttribute("aria-expanded", String(open));
  }

  function setSearch(open) {
    $("search-form").classList.toggle("is-open", open);
    $("search-toggle").setAttribute("aria-expanded", String(open));
    if (open) {
      setMenu(false);
      // Focus once visible: a field that's still hidden can't take focus.
      setTimeout(function () { $("search").focus(); }, 60);
    }
  }

  // Shows the arrows only when a row overflows, and greys them out at each end.
  function updateRail(rail) {
    var nav = document.querySelector('[data-rail-nav="' + rail.dataset.rail + '"]');
    if (!nav) return;
    var overflow = rail.scrollWidth - rail.clientWidth;
    nav.hidden = overflow < 8;
    nav.querySelector("[data-rail-prev]").disabled = rail.scrollLeft < 8;
    nav.querySelector("[data-rail-next]").disabled = rail.scrollLeft > overflow - 8;
  }

  function updateRails() {
    document.querySelectorAll("[data-rail]").forEach(updateRail);
  }

  function setUpRails() {
    document.querySelectorAll("[data-rail]").forEach(function (rail) {
      rail.addEventListener("scroll", function () { updateRail(rail); }, { passive: true });
      var nav = document.querySelector('[data-rail-nav="' + rail.dataset.rail + '"]');
      nav.addEventListener("click", function (e) {
        var b = e.target.closest("button");
        if (!b) return;
        var step = rail.clientWidth * 0.8;
        rail.scrollBy({ left: b.hasAttribute("data-rail-prev") ? -step : step, behavior: "smooth" });
      });
    });
    window.addEventListener("resize", updateRails, { passive: true });
  }

  function setUpReveal() {
    var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still || !("IntersectionObserver" in window)) return;
    document.documentElement.classList.add("js");
    var seen = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-in");
        seen.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -6% 0px" });
    document.querySelectorAll(".reveal").forEach(function (el) { seen.observe(el); });
  }

  /* ---------- Page setup ---------- */

  function fillContact() {
    var hello = waUrl("Hello Nebula Technologies, I have a question.");
    document.querySelectorAll("[data-wa-link]").forEach(function (a) {
      a.href = hello;
      a.target = "_blank";
      a.rel = "noopener";
    });

    var rows = [];
    if (config.phone) rows.push(["tel:" + config.phone.replace(/[^+\d]/g, ""), config.phone]);
    if (config.email) rows.push(["mailto:" + config.email, config.email]);
    if (config.address) rows.push([null, config.address]);
    [$("contact-details"), $("footer-details")].forEach(function (host) {
      rows.forEach(function (r) {
        var el = document.createElement(r[0] ? "a" : "span");
        if (r[0]) el.href = r[0];
        el.textContent = r[1];
        var wrap = host.tagName === "UL" ? document.createElement("li") : document.createElement("div");
        wrap.appendChild(el);
        host.appendChild(wrap);
      });
    });
  }

  function init() {
    document.querySelectorAll("[data-art]").forEach(function (el) {
      el.innerHTML = Art.art(el.dataset.art, el.dataset.tint);
    });
    $("hero-knot").innerHTML = Art.knot();
    $("year").textContent = new Date().getFullYear();
    fillContact();
    renderCart();
    setUpReveal();
    setUpRails();

    window.NebulaSwapEngine.load(config).then(renderSwapTeaser).catch(function () {
      // The swap page explains the problem itself. The homepage just leaves the section out.
    });

    loadCatalog().then(function (rows) {
      if (!rows) {
        $("catalog").innerHTML = '<p class="empty">We can\'t load our products right now. Please refresh, or message us on WhatsApp.</p>';
        return;
      }
      useCatalog(rows);
      renderCategoryLinks();
      renderSections();
      renderCatalog();
      updateRails();
      loadCart();
      changed();
    });
  }

  /* ---------- Events ---------- */

  document.addEventListener("click", function (e) {
    var t = e.target.closest("button, a");
    if (!t) {
      // A click on the dialog itself is a click on its backdrop.
      if (e.target === modal) modal.close();
      if (e.target === $("cart-drawer")) $("cart-drawer").close();
      return;
    }
    var d = t.dataset;
    if (d.open) openProduct(d.open);
    if (d.add) addToCart(d.add, byId(d.add).options[0].label);
    if (d.chip) setFilter(d.chip);
    if (d.filter) setFilter(d.filter);
    if (d.swapStorage) {
      swapStorage = +d.swapStorage;
      renderSwapValue();
    }
    // Any link in the menu closes the menu and the search panel.
    if (t.tagName === "A") {
      setMenu(false);
      setSearch(false);
    }
    if (d.qty) {
      var line = cart[+d.line];
      line.qty += +d.qty;
      if (line.qty < 1) cart.splice(+d.line, 1);
      changed();
    }
    if (d.remove) {
      cart.splice(+d.remove, 1);
      changed();
    }
    if (t.hasAttribute("data-close")) t.closest("dialog").close();
  });

  $("pm-opts").addEventListener("change", function (e) {
    currentOption = current.options[+e.target.value];
    renderProductPrice();
  });

  $("pm-colours").addEventListener("change", function (e) {
    currentColour = current.colours[+e.target.value];
    $("pm-colour-name").textContent = currentColour.name;
    renderProductPhoto();
    renderProductPrice();
  });

  $("pm-add").addEventListener("click", function () {
    addToCart(current.id, currentOption.label, currentColour && currentColour.name);
    modal.close();
  });

  $("cart-open").addEventListener("click", function () { $("cart-drawer").showModal(); });
  $("menu-toggle").addEventListener("click", function () {
    setSearch(false);
    setMenu(!document.body.classList.contains("menu-open"));
  });
  $("search-toggle").addEventListener("click", function () {
    setSearch(!$("search-form").classList.contains("is-open"));
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    setMenu(false);
    setSearch(false);
  });

  $("search").addEventListener("input", function (e) {
    state.query = e.target.value;
    state.filter = "all";
    renderCatalog();
  });
  $("search-form").addEventListener("submit", function (e) {
    e.preventDefault();
    setSearch(false);
    $("shop").scrollIntoView();
  });

  $("sort").addEventListener("change", function (e) {
    state.sort = e.target.value;
    renderCatalog();
  });

  $("swap-from").addEventListener("change", renderSwapStorage);
  $("swap-form").addEventListener("submit", function (e) { e.preventDefault(); });

  init();
})();
