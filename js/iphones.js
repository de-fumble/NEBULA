// Everything here comes from Nebula's own Supabase project: no other device service is called.
(function () {
  "use strict";

  var config = window.NEBULA.config;
  var $ = function (id) { return document.getElementById(id); };
  var PAGE = 1000;

  var models = [];
  var state = { model: null, variants: [], variant: null, image: null };
  var imagesByVariant = {};

  // Reads a whole table a page at a time.
  function readAll(table, order) {
    var rows = [];
    function next(offset) {
      var url = config.supabaseUrl + "/rest/v1/" + table + "?select=*&order=" + order + "&limit=" + PAGE + "&offset=" + offset;
      return fetch(url, { headers: { apikey: config.supabaseKey } }).then(function (res) {
        if (!res.ok) throw new Error(table + " returned " + res.status);
        return res.json();
      }).then(function (page) {
        rows = rows.concat(page);
        return page.length === PAGE ? next(offset + PAGE) : rows;
      });
    }
    return next(0);
  }

  function renderPhoto() {
    var photo = $("ip-photo");
    var credit = $("ip-credit");
    photo.textContent = "";
    credit.textContent = "";
    if (!state.image) {
      var note = document.createElement("p");
      note.textContent = "Photo coming soon. Ask us and we'll send you one of this colour.";
      photo.appendChild(note);
      return;
    }
    var img = document.createElement("img");
    img.src = state.image.public_image_url;
    img.alt = state.model.model_name + " in " + state.variant.colour_name;
    photo.appendChild(img);
    credit.textContent = state.image.attribution || (state.image.attribution_required ? state.image.license_name : "");
    if (state.image.source_url && state.image.attribution_required) {
      var link = document.createElement("a");
      link.href = state.image.source_url;
      link.rel = "noopener";
      link.target = "_blank";
      link.textContent = " Source";
      credit.appendChild(link);
    }
  }

  function renderThumbs() {
    var host = $("ip-thumbs");
    host.textContent = "";
    var images = imagesByVariant[state.variant.id] || [];
    if (images.length < 2) return;
    images.forEach(function (image, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "ip-thumb";
      b.setAttribute("aria-pressed", String(image === state.image));
      b.setAttribute("aria-label", "Photo " + (i + 1));
      var img = document.createElement("img");
      img.src = image.public_image_url;
      img.alt = "";
      img.loading = "lazy";
      b.appendChild(img);
      b.addEventListener("click", function () {
        state.image = image;
        renderPhoto();
        renderThumbs();
      });
      host.appendChild(b);
    });
  }

  function chooseVariant(variant) {
    state.variant = variant;
    state.image = (imagesByVariant[variant.id] || [])[0] || null;
    $("ip-colour-name").textContent = variant.colour_name;
    document.querySelectorAll(".ip-chip").forEach(function (c) {
      c.setAttribute("aria-pressed", String(c.dataset.id === variant.id));
    });
    renderPhoto();
    renderThumbs();
  }

  function chooseModel(model, allVariants) {
    state.model = model;
    state.variants = allVariants.filter(function (v) { return v.model_id === model.id; });
    $("ip-name").textContent = model.model_name;
    $("ip-year").textContent = String(model.release_year);
    var host = $("ip-colours");
    host.textContent = "";
    state.variants.forEach(function (v) {
      var b = document.createElement("button");
      b.type = "button";
      var hasPhoto = (imagesByVariant[v.id] || []).length > 0;
      b.className = "ip-chip" + (hasPhoto ? "" : " is-empty");
      b.dataset.id = v.id;
      b.textContent = v.colour_name;
      b.addEventListener("click", function () { chooseVariant(v); });
      host.appendChild(b);
    });
    var firstWithPhoto = state.variants.find(function (v) { return (imagesByVariant[v.id] || []).length; });
    if (state.variants.length) chooseVariant(firstWithPhoto || state.variants[0]);
  }

  $("year").textContent = new Date().getFullYear();

  Promise.all([
    readAll("iphone_models", "sort_order"),
    readAll("iphone_variants", "sort_order"),
    readAll("iphone_variant_images", "sort_order")
  ]).then(function (rows) {
    models = rows[0];
    var variants = rows[1];
    rows[2].forEach(function (image) {
      (imagesByVariant[image.variant_id] = imagesByVariant[image.variant_id] || []).push(image);
    });
    Object.keys(imagesByVariant).forEach(function (id) {
      imagesByVariant[id].sort(function (a, b) { return (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0); });
    });
    if (!models.length) {
      $("ip-status").textContent = "Our iPhone gallery is being prepared. Please check back soon.";
      return;
    }
    var select = $("ip-model");
    models.forEach(function (m, i) {
      var o = document.createElement("option");
      o.value = i;
      o.textContent = m.model_name;
      select.appendChild(o);
    });
    select.addEventListener("change", function () { chooseModel(models[+select.value], variants); });
    var wanted = new URLSearchParams(location.search).get("model");
    var at = Math.max(0, models.findIndex(function (m) { return m.model_slug === wanted; }));
    select.value = at;
    chooseModel(models[at], variants);
    $("ip-status").textContent = "";
    $("ip-browser").hidden = false;
  }).catch(function () {
    $("ip-status").textContent = "We can't load the gallery right now. Please refresh in a moment.";
  });
})();
