// The dashboard's "iPhone images" area. admin.js calls this with its shared helpers.
window.NebulaImagesAdmin = function (h) {
  "use strict";

  var db = h.db, $ = h.$, esc = h.esc, must = h.must, toast = h.toast, explain = h.explain, busy = h.busy, ask = h.ask, formError = h.formError;
  var BUCKET = "iphone-assets";
  var MAX_PHOTO = 10 * 1024 * 1024;
  var EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

  var models = [], variants = [], images = [];

  function readAll(table, order) {
    var rows = [], size = 1000;
    function next(from) {
      return must(db.from(table).select("*").order(order).range(from, from + size - 1)).then(function (page) {
        rows = rows.concat(page);
        return page.length === size ? next(from + size) : rows;
      });
    }
    return next(0);
  }

  function load() {
    return Promise.all([readAll("iphone_models", "sort_order"), readAll("iphone_variants", "sort_order"), readAll("iphone_variant_images", "sort_order")]).then(function (rows) {
      models = rows[0]; variants = rows[1]; images = rows[2];
      $("ii-missing").hidden = true;
      $("ii-panels").hidden = false;
      fillModels();
      render();
    }).catch(function (error) {
      if (error && (error.code === "PGRST205" || error.code === "42P01")) {
        $("ii-missing").hidden = false;
        $("ii-panels").hidden = true;
        return;
      }
      toast(explain(error), true);
    });
  }

  function fillModels() {
    var select = $("ii-model");
    var value = select.value;
    select.innerHTML = models.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.model_name) + "</option>"; }).join("");
    if (models.some(function (m) { return m.id === value; })) select.value = value;
  }

  function originalOf(image) {
    return image.image_metadata && image.image_metadata.original;
  }

  function imageCard(image) {
    var id = esc(image.id);
    var status = image.review_status;
    var label = status === "approved" ? (image.is_primary ? "Main photo" : "Approved") : status === "pending" ? "Needs review" : "Rejected";
    var link = image.source_url ? ' <a href="' + esc(image.source_url) + '" target="_blank" rel="noopener">Source</a>' : "";
    return '<article class="ii-card is-' + esc(status) + '" data-image="' + id + '">' +
      '<a class="ii-photo" href="' + esc(image.public_image_url) + '" target="_blank" rel="noopener"><img src="' + esc(image.public_image_url) + '" alt="" loading="lazy"></a>' +
      '<span class="tag' + (status === "pending" ? " tag--hot" : status === "rejected" ? " tag--off" : "") + '">' + label + "</span>" +
      '<p class="ii-meta">' + esc(image.image_type) + " · " + esc(image.source_name) + "<br>" + esc(image.license_name) + (image.author ? " · " + esc(image.author) : "") + link + (originalOf(image) ? "<br>Background edited" : "") + "</p>" +
      '<div class="ii-actions">' +
      (status !== "approved" ? '<button class="btn btn--small" type="button" data-act="approve">Approve</button>' : "") +
      (status === "approved" && !image.is_primary ? '<button class="btn btn--line btn--small" type="button" data-act="primary">Make main</button>' : "") +
      (status !== "rejected" ? '<button class="btn btn--line btn--small" type="button" data-act="background">Edit background</button>' : "") +
      (status !== "rejected" ? '<button class="btn btn--line btn--small" type="button" data-act="reject">Reject</button>' : "") +
      '<button class="btn btn--danger-line btn--small" type="button" data-act="delete">Delete</button>' +
      "</div></article>";
  }

  function render() {
    var approved = images.filter(function (i) { return i.review_status === "approved"; });
    var pending = images.filter(function (i) { return i.review_status === "pending"; }).length;
    var covered = variants.filter(function (v) { return approved.some(function (i) { return i.variant_id === v.id; }); }).length;
    $("ii-stats").innerHTML = "<div><b>" + covered + " of " + variants.length + '</b><span>Colours with a live photo</span></div><div><b>' + pending + "</b><span>Waiting for review</span></div>";

    var modelId = $("ii-model").value;
    var onlyReview = $("ii-only-review").checked;
    var list = variants.filter(function (v) { return v.model_id === modelId; });
    $("ii-colours").innerHTML = list.map(function (v) {
      var own = images.filter(function (i) {
        return i.variant_id === v.id && (!onlyReview || i.review_status === "pending");
      }).sort(function (a, b) { return (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0); });
      return '<div class="panel ii-colour"><div class="panel__head"><h2>' + esc(v.colour_name) + '</h2>' +
        '<button class="btn btn--line btn--small" type="button" data-upload="' + esc(v.id) + '">Add photo</button></div>' +
        (own.length ? '<div class="ii-grid">' + own.map(imageCard).join("") + "</div>" : '<p class="muted">' + (onlyReview ? "Nothing waiting for review." : "No photo yet. Customers see \"Photo coming soon\".") + "</p>") +
        "</div>";
    }).join("") || '<p class="empty">This model has no colours.</p>';
  }

  $("ii-model").addEventListener("change", render);
  $("ii-only-review").addEventListener("change", render);

  function setStatus(image, status, message) {
    var change = { review_status: status };
    if (status !== "approved") change.is_primary = false;
    return must(db.from("iphone_variant_images").update(change).eq("id", image.id)).then(load).then(function () { toast(message); });
  }

  $("ii-colours").addEventListener("click", function (e) {
    var t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.upload) return openUpload(t.dataset.upload);
    var image = images.find(function (i) { return i.id === t.closest("[data-image]").dataset.image; });
    var act = t.dataset.act;
    if (act === "background") return openBackground(image);
    var failed = function (error) { toast(explain(error), true); };
    if (act === "approve") setStatus(image, "approved", "Approved. Customers can now see this photo.").catch(failed);
    if (act === "reject") setStatus(image, "rejected", "Rejected. It won't show, and the script won't fetch it again.").catch(failed);
    if (act === "primary") {
      must(db.rpc("set_iphone_primary_image", { image_id: image.id })).then(load).then(function () { toast("This is now the main photo"); }).catch(failed);
    }
    if (act === "delete") {
      var fromScript = image.source_name !== "Dashboard upload";
      ask("Delete this photo?", fromScript ? "The script may fetch it again next time it runs. To keep it out for good, use Reject instead." : "This can't be undone.", "Delete photo").then(function (yes) {
        if (!yes) return;
        return must(db.from("iphone_variant_images").delete().eq("id", image.id)).then(function () {
          var files = [image.storage_path];
          if (originalOf(image)) files.push(originalOf(image).storage_path);
          return Promise.resolve(db.storage.from(BUCKET).remove(files)).catch(function () {});
        }).then(load).then(function () { toast("Photo deleted"); }).catch(failed);
      });
    }
  });

  /* ---------- Removing a photo's background ---------- */

  var bgImage = null, bgPhoto = null, bgMask = null, bgCleanMask = null, bgUndo = [], bgRun = 0, bgStroke = null;

  function bgCanvas(width, height) {
    var canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function bgCopy(source) {
    var copy = bgCanvas(source.width, source.height);
    copy.getContext("2d").drawImage(source, 0, 0);
    return copy;
  }

  function bgChoice(name) {
    return document.querySelector('input[name="' + name + '"]:checked').value;
  }

  // Draws what will be saved: the photo cut out by the mask, on the chosen background.
  function bgDraw() {
    var view = $("bg-canvas"), context = view.getContext("2d");
    context.clearRect(0, 0, view.width, view.height);
    if (bgMask) {
      if (bgChoice("bg-fill") === "white") {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, view.width, view.height);
      }
      var cut = bgCopy(bgPhoto), cutContext = cut.getContext("2d");
      cutContext.globalCompositeOperation = "destination-in";
      cutContext.drawImage(bgMask, 0, 0);
      context.drawImage(cut, 0, 0);
    } else if (bgPhoto) {
      context.drawImage(bgPhoto, 0, 0);
    }
    var stage = $("bg-stage");
    stage.classList.toggle("is-clear", !!bgMask && bgChoice("bg-fill") === "transparent");
    stage.classList.toggle("is-white", !!bgMask && bgChoice("bg-fill") === "white");
    stage.classList.toggle("is-painting", !!bgMask && bgChoice("bg-brush") !== "off");
  }

  function bgShow(mode, message) {
    $("bg-start").hidden = mode !== "start";
    $("bg-working").hidden = mode !== "working";
    $("bg-edit").hidden = mode !== "edit";
    $("bg-save").disabled = $("bg-approve").disabled = mode !== "edit";
    if (message) $("bg-working-text").textContent = message;
  }

  function bgError(message) {
    $("bg-error").textContent = message;
    $("bg-error").hidden = !message;
  }

  function bgUpdateButtons() {
    $("bg-undo").disabled = $("bg-reset").disabled = !bgUndo.length;
  }

  function openBackground(image) {
    bgImage = image;
    bgPhoto = bgMask = bgCleanMask = null;
    bgUndo = [];
    bgRun++;
    var run = bgRun;
    var variant = variants.find(function (v) { return v.id === image.variant_id; });
    var model = models.find(function (m) { return m.id === variant.model_id; });
    var original = originalOf(image);
    $("bg-title").textContent = model.model_name + " in " + variant.colour_name;
    $("bg-source").textContent = original ? "Starting from the original photo. Saving replaces your earlier edit." : "The photo stays on this computer until you save.";
    $("bg-original").hidden = !original;
    $("bg-approve").hidden = image.review_status === "approved";
    document.querySelector('input[name="bg-fill"][value="transparent"]').checked = true;
    document.querySelector('input[name="bg-brush"][value="off"]').checked = true;
    bgError("");
    bgShow("working", "Opening photo…");
    $("bg-progress").style.width = "0";
    var view = $("bg-canvas");
    view.width = view.height = 1;
    bgDraw();
    $("bg-dialog").showModal();
    window.NebulaBackground.isReady().then(function (ready) { $("bg-first").hidden = ready; });
    fetch(original ? original.public_image_url : image.public_image_url).then(function (res) {
      if (!res.ok) throw new Error("photo");
      return res.blob();
    }).then(createImageBitmap).then(function (bitmap) {
      if (run !== bgRun) return;
      var scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      bgPhoto = bgCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
      var context = bgPhoto.getContext("2d", { willReadFrequently: true });
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, bgPhoto.width, bgPhoto.height);
      view.width = bgPhoto.width;
      view.height = bgPhoto.height;
      bgShow("start");
      bgDraw();
    }).catch(function () {
      if (run !== bgRun) return;
      bgShow("none");
      bgError("This photo couldn't be opened. Check your connection and try again.");
    });
  }

  $("bg-run").addEventListener("click", function () {
    var run = bgRun;
    bgError("");
    bgShow("working", "Getting ready…");
    $("bg-progress").style.width = "0";
    window.NebulaBackground.cut(bgPhoto, function (update) {
      if (run !== bgRun) return;
      if (update.cutting) {
        $("bg-working-text").textContent = "Removing background…";
        $("bg-progress").style.width = "100%";
      } else {
        $("bg-working-text").textContent = "Downloading tool: " + Math.round(update.progress * 100) + "%";
        $("bg-progress").style.width = update.progress * 100 + "%";
      }
    }).then(function (alpha) {
      if (run !== bgRun) return;
      var mask = bgCanvas(bgPhoto.width, bgPhoto.height), context = mask.getContext("2d"), pixels = context.createImageData(mask.width, mask.height);
      for (var i = 0; i < alpha.length; i++) {
        pixels.data[i * 4 + 3] = alpha[i];
      }
      context.putImageData(pixels, 0, 0);
      bgMask = mask;
      bgCleanMask = bgCopy(mask);
      bgUndo = [];
      bgUpdateButtons();
      bgShow("edit");
      bgDraw();
    }).catch(function (error) {
      if (run !== bgRun) return;
      bgShow("start");
      bgError(error.message === "download" ? "The tool couldn't download. Check your connection and try again." : "This browser couldn't remove the background. Try the latest Chrome or Safari.");
    });
  });

  Array.from(document.querySelectorAll('input[name="bg-fill"], input[name="bg-brush"]')).forEach(function (input) {
    input.addEventListener("change", bgDraw);
  });

  function bgPoint(e) {
    var view = $("bg-canvas"), box = view.getBoundingClientRect();
    return { x: (e.clientX - box.left) * view.width / box.width, y: (e.clientY - box.top) * view.height / box.height, scale: view.width / box.width };
  }

  function bgPaint(from, to) {
    var context = bgMask.getContext("2d");
    context.globalCompositeOperation = bgChoice("bg-brush") === "erase" ? "destination-out" : "source-over";
    context.strokeStyle = "#fff";
    context.lineCap = "round";
    context.lineWidth = $("bg-size").value * to.scale;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x + .01, to.y); // A line with no length draws nothing, so a single click would not paint.
    context.stroke();
    bgDraw();
  }

  $("bg-canvas").addEventListener("pointerdown", function (e) {
    if (!bgMask || bgChoice("bg-brush") === "off") return;
    e.preventDefault();
    e.target.setPointerCapture(e.pointerId);
    bgUndo.push(bgCopy(bgMask));
    if (bgUndo.length > 12) bgUndo.shift();
    bgUpdateButtons();
    bgStroke = bgPoint(e);
    bgPaint(bgStroke, bgStroke);
  });
  $("bg-canvas").addEventListener("pointermove", function (e) {
    if (!bgStroke) return;
    var point = bgPoint(e);
    bgPaint(bgStroke, point);
    bgStroke = point;
  });
  ["pointerup", "pointercancel"].forEach(function (name) {
    $("bg-canvas").addEventListener(name, function () { bgStroke = null; });
  });

  $("bg-undo").addEventListener("click", function () {
    bgMask = bgUndo.pop();
    bgUpdateButtons();
    bgDraw();
  });
  $("bg-reset").addEventListener("click", function () {
    bgMask = bgCopy(bgCleanMask);
    bgUndo = [];
    bgUpdateButtons();
    bgDraw();
  });

  // Safari can't write WebP and hands back a PNG instead, so the file type comes from the result.
  function bgExport(fill) {
    return new Promise(function (resolve) {
      $("bg-canvas").toBlob(function (blob) {
        if (blob.type === "image/webp" || fill === "transparent") return resolve(blob);
        $("bg-canvas").toBlob(resolve, "image/jpeg", .92);
      }, "image/webp", .9);
    });
  }

  function bgSave(approve) {
    var image = bgImage, fill = bgChoice("bg-fill"), original = originalOf(image);
    var button = approve ? $("bg-approve") : $("bg-save");
    var label = button.textContent;
    bgError("");
    busy(button, true, "Saving…");
    var path, uploaded = false;
    bgExport(fill).then(function (blob) {
      if (blob.size > MAX_PHOTO) throw new Error("The finished photo is over 10MB. Please use a smaller original.");
      return sha256(blob).then(function (hash) {
        var base = (original || image).storage_path.replace(/\.[a-z0-9]+$/i, "");
        path = base + "-bg-" + hash.slice(0, 10) + "." + EXT[blob.type];
        return must(db.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: "31536000", upsert: true }));
      }).then(function () {
        uploaded = true;
        var keep = original || {
          storage_path: image.storage_path, public_image_url: image.public_image_url, width: image.width,
          height: image.height, bytes: image.bytes, attribution: image.attribution
        };
        var change = {
          storage_path: path,
          public_image_url: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
          width: $("bg-canvas").width,
          height: $("bg-canvas").height,
          bytes: blob.size,
          // Licences such as CC BY ask for changes to be stated, so the credit says so.
          attribution: keep.attribution ? keep.attribution + " Background removed." : keep.attribution,
          image_metadata: Object.assign({}, image.image_metadata, { original: keep, background: fill })
        };
        if (approve) change.review_status = "approved";
        return must(db.from("iphone_variant_images").update(change).eq("id", image.id));
      });
    }).then(function () {
      if (original && image.storage_path !== path) {
        return Promise.resolve(db.storage.from(BUCKET).remove([image.storage_path])).catch(function () {});
      }
    }).then(function () {
      bgMask = null;
      $("bg-dialog").close();
      toast(approve ? "Saved and approved. Customers can now see this photo." : image.review_status === "approved" ? "Saved. Customers now see the new photo." : "Saved. It still needs your approval.");
      return load();
    }).catch(function (error) {
      if (uploaded && path !== image.storage_path) Promise.resolve(db.storage.from(BUCKET).remove([path])).catch(function () {});
      bgError(explain(error));
    }).finally(function () {
      busy(button, false, label);
    });
  }

  $("bg-save").addEventListener("click", function () { bgSave(false); });
  $("bg-approve").addEventListener("click", function () { bgSave(true); });

  $("bg-original").addEventListener("click", function () {
    var image = bgImage, keep = originalOf(image);
    ask("Use the original photo?", "Your background edit will be deleted.", "Use original").then(function (yes) {
      if (!yes) return;
      var metadata = Object.assign({}, image.image_metadata);
      delete metadata.original;
      delete metadata.background;
      return must(db.from("iphone_variant_images").update({
        storage_path: keep.storage_path, public_image_url: keep.public_image_url, width: keep.width,
        height: keep.height, bytes: keep.bytes, attribution: keep.attribution, image_metadata: metadata
      }).eq("id", image.id)).then(function () {
        return Promise.resolve(db.storage.from(BUCKET).remove([image.storage_path])).catch(function () {});
      }).then(function () {
        bgMask = null;
        $("bg-dialog").close();
        toast("Back to the original photo");
        return load();
      });
    }).catch(function (error) {
      bgError(explain(error));
    });
  });

  $("bg-dialog").addEventListener("close", function () { bgRun++; });
  h.guardDialog($("bg-dialog"), function () { return !!bgMask; });
  $("bg-form").addEventListener("submit", function (e) { e.preventDefault(); });

  /* ---------- Adding a photo you own or have permission to use ---------- */

  var uploadVariant = null;

  function openUpload(variantId) {
    uploadVariant = variants.find(function (v) { return v.id === variantId; });
    var model = models.find(function (m) { return m.id === uploadVariant.model_id; });
    $("iu-title").textContent = model.model_name + " in " + uploadVariant.colour_name;
    $("iu-form").reset();
    $("iu-error").hidden = true;
    $("iu-dialog").showModal();
  }

  async function sha256(file) {
    var digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  $("iu-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var file = $("iu-file").files[0];
    var rights = $("iu-rights").value;
    var type = $("iu-type").value;
    var author = $("iu-author").value.trim();
    var sourceUrl = $("iu-source").value.trim();
    if (!file) return formError("iu-error", "Please choose a photo.");
    if (!EXT[file.type]) return formError("iu-error", "Please choose a JPEG, PNG or WebP photo.");
    if (file.size > MAX_PHOTO) return formError("iu-error", "That photo is over 10MB. Please choose a smaller one.");
    if (!rights) return formError("iu-error", "Please confirm your right to use this photo.");
    if (sourceUrl && !/^https:\/\//.test(sourceUrl)) return formError("iu-error", "The source link must start with https://");
    var model = models.find(function (m) { return m.id === uploadVariant.model_id; });
    var button = $("iu-save");
    busy(button, true, "Uploading…");
    var path;
    sha256(file).then(function (hash) {
      if (images.some(function (i) { return i.sha256 === hash; })) throw new Error("This exact photo is already in the catalogue.");
      path = model.model_slug + "/" + uploadVariant.colour_slug + "/" + type + "-" + hash.slice(0, 10) + "." + EXT[file.type];
      return must(db.storage.from(BUCKET).upload(path, file, { contentType: file.type, cacheControl: "31536000" })).then(function () {
        return must(db.from("iphone_variant_images").insert({
          variant_id: uploadVariant.id,
          image_type: type,
          storage_path: path,
          public_image_url: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
          bytes: file.size,
          sha256: hash,
          source_name: "Dashboard upload",
          source_id: hash,
          source_url: sourceUrl || null,
          author: author || null,
          license_name: rights,
          review_status: "approved"
        }));
      }).catch(function (error) {
        return Promise.resolve(db.storage.from(BUCKET).remove([path])).catch(function () {}).then(function () { throw error; });
      });
    }).then(function () {
      $("iu-dialog").close();
      toast("Photo added and live");
      return load();
    }).catch(function (error) {
      formError("iu-error", explain(error));
    }).finally(function () {
      busy(button, false, "Add photo");
    });
  });

  h.guardDialog($("iu-dialog"), function () { return !!$("iu-file").files[0]; });

  return { load: load };
};
