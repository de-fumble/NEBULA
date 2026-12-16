// The dashboard's "Swap estimator" area. admin.js calls this with its shared helpers.
window.NebulaSwapAdmin = function (h) {
  "use strict";

  var db = h.db, $ = h.$, esc = h.esc, money = h.money, must = h.must, toast = h.toast;
  var explain = h.explain, busy = h.busy, ask = h.ask, iconButton = h.iconButton, formError = h.formError;
  var Engine = window.NebulaSwapEngine;

  var settings = null;
  var models = [];
  var questions = [];
  var settingsSnapshot = "";

  var nextOrder = function (rows) {
    return rows.reduce(function (max, r) { return Math.max(max, r.sort_order || 0); }, 0) + 10;
  };

  /* ---------- Loading ---------- */

  function load() {
    return Promise.all([
      must(db.from("swap_settings").select("*").maybeSingle()),
      must(db.from("swap_models").select("*").order("sort_order")),
      must(db.from("swap_questions").select("*").order("sort_order"))
    ]).then(function (rows) {
      var first = !settings;
      settings = rows[0];
      models = rows[1];
      questions = rows[2];
      $("swap-missing").hidden = true;
      $("swap-panels").hidden = false;
      if (first && settings) fillSettings();
      renderModels();
      renderQuestions();
      renderTest();
    }).catch(function (error) {
      if (error && (error.code === "PGRST205" || error.code === "42P01")) {
        $("swap-missing").hidden = false;
        $("swap-panels").hidden = true;
        return;
      }
      toast(explain(error), true);
    });
  }

  function apply(change, message) {
    return change().then(load).then(function () {
      if (message) toast(message);
    }).catch(function (error) {
      toast(explain(error), true);
      return load();
    });
  }

  /* ---------- Page wording and calculation rules ---------- */

  function fillSettings() {
    $("sa-enabled").checked = settings.is_enabled;
    $("sa-breakdown").checked = settings.show_breakdown;
    $("sa-headline").value = settings.headline;
    $("sa-intro").value = settings.intro;
    $("sa-disclaimer").value = settings.disclaimer;
    $("sa-reject").value = settings.reject_message;
    $("sa-mode").value = settings.percent_mode;
    $("sa-spread").value = settings.spread_percent;
    $("sa-round").value = settings.round_to;
    $("sa-min").value = settings.minimum_value;
    settingsSnapshot = JSON.stringify(readSettings());
    renderFormula();
  }

  function readSettings() {
    return {
      is_enabled: $("sa-enabled").checked,
      show_breakdown: $("sa-breakdown").checked,
      headline: $("sa-headline").value.trim(),
      intro: $("sa-intro").value.trim(),
      disclaimer: $("sa-disclaimer").value.trim(),
      reject_message: $("sa-reject").value.trim(),
      percent_mode: $("sa-mode").value,
      spread_percent: Number($("sa-spread").value),
      round_to: Number($("sa-round").value),
      minimum_value: Number($("sa-min").value)
    };
  }

  function settingsProblem(s) {
    if (!s.headline) return "Please enter a headline for the page.";
    if (!isFinite(s.spread_percent) || s.spread_percent < 0 || s.spread_percent > 50) return "The estimate range must be between 0% and 50%.";
    if (!Number.isInteger(s.round_to) || s.round_to < 1) return "Rounding must be a whole amount of at least 1.";
    if (!Number.isInteger(s.minimum_value) || s.minimum_value < 0) return "The minimum value must be a whole amount of 0 or more.";
    return null;
  }

  function renderFormula() {
    var s = readSettings();
    if (settingsProblem(s)) return;
    var stack = s.percent_mode === "add"
      ? "work out every percentage from the starting rate"
      : "work out each percentage from the running total, one after the other";
    $("sa-formula").textContent = "Start with the phone's rate, " + stack + ", then apply any fixed amounts. Round down to the nearest " +
      money(s.round_to) + (s.minimum_value ? " and never go below " + money(s.minimum_value) : "") + ". Customers see " +
      (s.spread_percent ? "a range from " + s.spread_percent + "% below that figure up to that figure." : "that exact figure.");
  }

  $("sa-form").addEventListener("input", function () {
    renderFormula();
    if (settings) renderTest();
  });

  $("sa-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var s = readSettings();
    var problem = settingsProblem(s);
    if (problem) return formError("sa-error", problem);
    $("sa-error").hidden = true;
    var button = $("sa-save");
    busy(button, true, "Saving…");
    must(db.from("swap_settings").update(s).eq("id", true)).then(function () {
      settingsSnapshot = JSON.stringify(s);
      toast("Saved. The swap page is up to date.");
      return load();
    }).catch(function (error) {
      formError("sa-error", explain(error));
    }).finally(function () {
      busy(button, false, "Save page and rules");
    });
  });

  /* ---------- Phones and rates ---------- */

  function renderModels() {
    $("sm-count").textContent = models.length + (models.length === 1 ? " phone" : " phones");
    $("sm-rows").innerHTML = models.length ? models.map(function (m, i) {
      var id = esc(m.id), name = esc(m.name);
      return '<div class="row row--plain' + (m.is_active ? "" : " is-hidden") + '">' +
        '<div class="row__main"><button class="row__name" type="button" data-edit="' + id + '">' + name + "</button>" +
        '<div class="row__sub rates">' + m.options.map(function (o) { return "<span>" + esc(o.label) + " <b>" + money(o.value) + "</b></span>"; }).join("") + "</div>" +
        (m.is_active ? "" : '<div class="row__tags"><span class="tag tag--off">Hidden</span></div>') + "</div>" +
        '<div class="row__actions">' +
        iconButton("up", "Move " + name + " up", 'data-move="' + id + '" data-dir="-1"', i === 0) +
        iconButton("down", "Move " + name + " down", 'data-move="' + id + '" data-dir="1"', i === models.length - 1) +
        iconButton(m.is_active ? "hide" : "show", (m.is_active ? "Hide " : "Show ") + name, 'data-toggle="' + id + '"') +
        iconButton("edit", "Edit " + name, 'data-edit="' + id + '"') +
        "</div></div>";
    }).join("") : '<p class="empty">No phones yet, so the swap page is closed. Add one to open it.</p>';
  }

  function swapOrder(table, rows, id, dir) {
    var at = rows.findIndex(function (r) { return r.id === id; });
    var other = rows[at + dir];
    if (!other) return;
    var a = rows[at];
    apply(function () {
      return must(db.from(table).update({ sort_order: other.sort_order }).eq("id", a.id)).then(function () {
        return must(db.from(table).update({ sort_order: a.sort_order }).eq("id", other.id));
      });
    });
  }

  function onListClick(table, rows, open) {
    return function (e) {
      var t = e.target.closest("button");
      if (!t) return;
      var d = t.dataset;
      var list = rows();
      if (d.edit) open(list.find(function (r) { return r.id === d.edit; }));
      if (d.move) swapOrder(table, list, d.move, Number(d.dir));
      if (d.toggle) {
        var row = list.find(function (r) { return r.id === d.toggle; });
        apply(function () {
          return must(db.from(table).update({ is_active: !row.is_active }).eq("id", row.id));
        }, (row.name || "Question") + (row.is_active ? " hidden" : " is now visible"));
      }
    };
  }

  $("sm-rows").addEventListener("click", onListClick("swap_models", function () { return models; }, openModel));
  $("sq-rows").addEventListener("click", onListClick("swap_questions", function () { return questions; }, openQuestion));

  var editingModel = null;
  var modelSnapshot = "";

  function rateRow(label, value) {
    var row = document.createElement("div");
    row.className = "opt-row";
    row.innerHTML = '<input type="text" maxlength="30" placeholder="Storage, e.g. 256GB" aria-label="Storage">' +
      '<span class="opt-price"><span>' + esc(window.NEBULA.config.currency) + '</span><input type="number" min="0" step="1" inputmode="numeric" placeholder="Rate" aria-label="Rate"></span>' +
      '<button class="x" type="button" data-row-remove aria-label="Remove this row">&times;</button>';
    row.querySelector('input[type="text"]').value = label || "";
    row.querySelector('input[type="number"]').value = value === undefined ? "" : value;
    return row;
  }

  function readRates() {
    return Array.prototype.map.call(document.querySelectorAll("#sm-rates .opt-row"), function (r) {
      return { label: r.querySelector('input[type="text"]').value.trim(), value: r.querySelector('input[type="number"]').value.trim() };
    });
  }

  function modelState() {
    return JSON.stringify([$("sm-name").value, $("sm-active").checked, readRates()]);
  }

  function openModel(m) {
    editingModel = m || null;
    $("sm-title").textContent = m ? "Edit phone and rates" : "Add phone";
    $("sm-delete").hidden = !m;
    $("sm-error").hidden = true;
    $("sm-name").value = m ? m.name : "";
    $("sm-active").checked = m ? m.is_active : true;
    $("sm-rates").innerHTML = "";
    (m ? m.options : [{ label: "" }]).forEach(function (o) { $("sm-rates").appendChild(rateRow(o.label, o.value)); });
    modelSnapshot = modelState();
    $("sm-dialog").showModal();
    $("sm-name").focus();
  }

  $("sm-new").addEventListener("click", function () { openModel(null); });
  $("sm-rate-add").addEventListener("click", function () {
    var row = rateRow();
    $("sm-rates").appendChild(row);
    row.querySelector("input").focus();
  });

  function removeRow(host, errorId, message) {
    return function (e) {
      if (!e.target.closest("[data-row-remove]")) return;
      if (host.children.length === 1) return formError(errorId, message);
      e.target.closest(".opt-row").remove();
    };
  }

  $("sm-rates").addEventListener("click", removeRow($("sm-rates"), "sm-error", "A phone needs at least one storage size and rate."));

  $("sm-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var name = $("sm-name").value.trim();
    var rates = readRates();
    if (!name) return formError("sm-error", "Please enter the phone's name.");
    var seen = {};
    for (var i = 0; i < rates.length; i++) {
      var r = rates[i];
      if (!r.label) return formError("sm-error", "Every rate needs a storage size, such as 256GB.");
      if (r.value === "" || !isFinite(r.value) || Number(r.value) < 0) return formError("sm-error", "Please enter a valid rate for " + r.label + ".");
      if (seen[r.label.toLowerCase()]) return formError("sm-error", 'You have two rows called "' + r.label + '".');
      seen[r.label.toLowerCase()] = true;
    }
    var row = {
      name: name,
      is_active: $("sm-active").checked,
      options: rates.map(function (x) { return { label: x.label, value: Math.round(Number(x.value)) }; })
    };
    var button = $("sm-save");
    busy(button, true, "Saving…");
    var save = editingModel
      ? db.from("swap_models").update(row).eq("id", editingModel.id)
      : db.from("swap_models").insert(Object.assign(row, { sort_order: nextOrder(models) }));
    must(save).then(function () {
      modelSnapshot = modelState();
      $("sm-dialog").close();
      toast("Rates saved");
      return load();
    }).catch(function (error) {
      formError("sm-error", explain(error));
    }).finally(function () {
      busy(button, false, "Save");
    });
  });

  $("sm-delete").addEventListener("click", function () {
    var m = editingModel;
    ask('Delete "' + m.name + '"?', "Customers won't be able to choose this phone. To remove it for now, use Hide instead.", "Delete phone").then(function (yes) {
      if (!yes) return;
      return must(db.from("swap_models").delete().eq("id", m.id)).then(function () {
        modelSnapshot = modelState();
        $("sm-dialog").close();
        toast(m.name + " deleted");
        return load();
      }).catch(function (error) {
        formError("sm-error", explain(error));
      });
    });
  });

  $("sm-adjust-go").addEventListener("click", function () {
    var percent = Number($("sm-adjust").value);
    if ($("sm-adjust").value.trim() === "" || !isFinite(percent) || percent === 0 || percent < -90 || percent > 500) {
      return toast("Enter a percentage to move all rates by, such as 5 or -5.", true);
    }
    var word = percent > 0 ? "Increase" : "Reduce";
    ask(word + " every rate by " + Math.abs(percent) + "%?", "This changes all phones at once, rounded to the nearest " + money(1000) + ". Because of rounding, reversing it later may not restore the exact old rates.", word + " all rates").then(function (yes) {
      if (!yes) return;
      $("sm-adjust").value = "";
      return apply(function () {
        return must(db.rpc("adjust_swap_rates", { percent: percent }));
      }, "All rates updated");
    });
  });

  /* ---------- Condition questions ---------- */

  function isIncrease(o) {
    return o.type === "add_percent" || o.type === "add_fixed";
  }

  function describe(o) {
    if (o.type === "reject") return "Can't accept";
    if (!o.amount) return "No change";
    var sign = isIncrease(o) ? "+" : "−";
    return sign + (o.type === "percent" || o.type === "add_percent" ? o.amount + "%" : money(o.amount));
  }

  function renderQuestions() {
    $("sq-rows").innerHTML = questions.length ? questions.map(function (q, i) {
      var id = esc(q.id), label = esc(q.label);
      return '<div class="row row--plain' + (q.is_active ? "" : " is-hidden") + '">' +
        '<div class="row__main"><button class="row__name" type="button" data-edit="' + id + '">' + label + "</button>" +
        '<div class="row__sub rates">' + q.options.map(function (o) {
          var mark = o.type === "reject" ? ' class="is-reject"' : isIncrease(o) && o.amount ? ' class="is-up"' : "";
          return "<span>" + esc(o.label) + " <b" + mark + ">" + esc(describe(o)) + "</b></span>";
        }).join("") + "</div>" +
        (q.is_active ? "" : '<div class="row__tags"><span class="tag tag--off">Hidden</span></div>') + "</div>" +
        '<div class="row__actions">' +
        iconButton("add", "Add an answer to this question", 'data-add-answer="' + id + '"') +
        iconButton("up", "Move this question up", 'data-move="' + id + '" data-dir="-1"', i === 0) +
        iconButton("down", "Move this question down", 'data-move="' + id + '" data-dir="1"', i === questions.length - 1) +
        iconButton(q.is_active ? "hide" : "show", (q.is_active ? "Hide" : "Show") + " this question", 'data-toggle="' + id + '"') +
        iconButton("edit", "Edit this question", 'data-edit="' + id + '"') +
        "</div></div>";
    }).join("") : '<p class="empty">No questions yet. Customers will only get the full rate for their phone.</p>';
  }

  var editingQuestion = null;
  var questionSnapshot = "";

  function answerRow(o) {
    o = o || { label: "", type: "none", amount: 0 };
    // An answer worth nothing is stored as a 0% reduction and shown as "No change".
    var shown = !o.amount && o.type !== "reject" ? "none" : o.type;
    var row = document.createElement("div");
    row.className = "opt-row opt-row--answer";
    row.innerHTML = '<input type="text" maxlength="80" placeholder="Answer, e.g. Cracked" aria-label="Answer">' +
      '<select aria-label="What this answer does">' +
      '<option value="none">No change to price</option>' +
      '<option value="percent">Reduces price by %</option>' +
      '<option value="fixed">Reduces price by amount</option>' +
      '<option value="add_percent">Increases price by %</option>' +
      '<option value="add_fixed">Increases price by amount</option>' +
      '<option value="reject">Can\'t accept phone</option></select>' +
      '<input type="number" min="0" step="any" inputmode="decimal" aria-label="Amount">' +
      '<button class="x" type="button" data-row-remove aria-label="Remove this answer">&times;</button>';
    row.querySelector('input[type="text"]').value = o.label;
    row.querySelector("select").value = shown;
    row.querySelector('input[type="number"]').value = shown === "none" || shown === "reject" ? "" : o.amount;
    syncAnswerRow(row);
    return row;
  }

  function syncAnswerRow(row) {
    var type = row.querySelector("select").value;
    var amount = row.querySelector('input[type="number"]');
    var unused = type === "reject" || type === "none";
    amount.disabled = unused;
    amount.placeholder = unused ? "" : type === "percent" || type === "add_percent" ? "%" : window.NEBULA.config.currency;
    if (unused) amount.value = "";
  }

  function readAnswers() {
    return Array.prototype.map.call(document.querySelectorAll("#sq-answers .opt-row"), function (r) {
      return { label: r.querySelector('input[type="text"]').value.trim(), type: r.querySelector("select").value, amount: r.querySelector('input[type="number"]').value.trim() };
    });
  }

  function questionState() {
    return JSON.stringify([$("sq-label").value, $("sq-help").value, $("sq-active").checked, readAnswers()]);
  }

  function openQuestion(q) {
    editingQuestion = q || null;
    $("sq-title").textContent = q ? "Edit question" : "Add question";
    $("sq-delete").hidden = !q;
    $("sq-error").hidden = true;
    $("sq-label").value = q ? q.label : "";
    $("sq-help").value = q ? q.help : "";
    $("sq-active").checked = q ? q.is_active : true;
    $("sq-answers").innerHTML = "";
    (q ? q.options : [{ label: "", type: "none", amount: 0 }]).forEach(function (o) { $("sq-answers").appendChild(answerRow(o)); });
    questionSnapshot = questionState();
    $("sq-dialog").showModal();
    $("sq-label").focus();
  }

  $("sq-new").addEventListener("click", function () { openQuestion(null); });

  // Opens the question with a new blank answer ready to fill in.
  $("sq-rows").addEventListener("click", function (e) {
    var t = e.target.closest("[data-add-answer]");
    if (!t) return;
    openQuestion(questions.find(function (q) { return q.id === t.dataset.addAnswer; }));
    var row = answerRow();
    $("sq-answers").appendChild(row);
    row.querySelector("input").focus();
  });
  $("sq-answer-add").addEventListener("click", function () {
    var row = answerRow();
    $("sq-answers").appendChild(row);
    row.querySelector("input").focus();
  });
  $("sq-answers").addEventListener("click", removeRow($("sq-answers"), "sq-error", "A question needs at least one answer."));
  $("sq-answers").addEventListener("change", function (e) {
    if (e.target.tagName === "SELECT") syncAnswerRow(e.target.closest(".opt-row"));
  });

  $("sq-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var label = $("sq-label").value.trim();
    var answers = readAnswers();
    if (!label) return formError("sq-error", "Please enter the question.");
    var seen = {};
    for (var i = 0; i < answers.length; i++) {
      var a = answers[i];
      if (!a.label) return formError("sq-error", "Every answer needs some text.");
      if (seen[a.label.toLowerCase()]) return formError("sq-error", 'You have two answers called "' + a.label + '".');
      seen[a.label.toLowerCase()] = true;
      if (a.type === "reject" || a.type === "none") continue;
      var n = Number(a.amount);
      if (a.amount === "" || !isFinite(n) || n <= 0) return formError("sq-error", 'Please enter the rate for "' + a.label + '", or choose "No change to price".');
      if (a.type === "percent" && n > 100) return formError("sq-error", 'The reduction for "' + a.label + '" can\'t be more than 100%.');
      if (a.type === "add_percent" && n > 1000) return formError("sq-error", 'The increase for "' + a.label + '" can\'t be more than 1000%.');
    }
    var row = {
      label: label,
      help: $("sq-help").value.trim(),
      is_active: $("sq-active").checked,
      options: answers.map(function (x) {
        if (x.type === "none") return { label: x.label, type: "percent", amount: 0 };
        return { label: x.label, type: x.type, amount: x.type === "reject" ? 0 : Number(x.amount) };
      })
    };
    var button = $("sq-save");
    busy(button, true, "Saving…");
    var save = editingQuestion
      ? db.from("swap_questions").update(row).eq("id", editingQuestion.id)
      : db.from("swap_questions").insert(Object.assign(row, { sort_order: nextOrder(questions) }));
    must(save).then(function () {
      questionSnapshot = questionState();
      $("sq-dialog").close();
      toast("Question saved");
      return load();
    }).catch(function (error) {
      // The check on answer types lives in the database, so an older setup refuses increases.
      formError("sq-error", error && error.code === "23514"
        ? "Your database needs updating to allow this. Paste supabase/swap.sql into the Supabase SQL Editor, press Run, then save again."
        : explain(error));
    }).finally(function () {
      busy(button, false, "Save");
    });
  });

  $("sq-delete").addEventListener("click", function () {
    var q = editingQuestion;
    ask("Delete this question?", "Its answers will no longer affect estimates. To remove it for now, use Hide instead.", "Delete question").then(function (yes) {
      if (!yes) return;
      return must(db.from("swap_questions").delete().eq("id", q.id)).then(function () {
        questionSnapshot = questionState();
        $("sq-dialog").close();
        toast("Question deleted");
        return load();
      }).catch(function (error) {
        formError("sq-error", explain(error));
      });
    });
  });

  h.guardDialog($("sm-dialog"), function () { return modelState() !== modelSnapshot; });
  h.guardDialog($("sq-dialog"), function () { return questionState() !== questionSnapshot; });

  /* ---------- Test tool: runs the same calculation the swap page uses ---------- */

  var test = { model: "", storage: 0, answers: {} };

  function renderTest() {
    var visibleModels = models.filter(function (m) { return m.is_active; });
    var visibleQuestions = questions.filter(function (q) { return q.is_active; });
    if (!visibleModels.some(function (m) { return m.id === test.model; })) {
      test.model = visibleModels[0] ? visibleModels[0].id : "";
      test.storage = 0;
    }
    var model = visibleModels.find(function (m) { return m.id === test.model; });
    if (!model) {
      $("st-fields").innerHTML = "";
      $("st-output").innerHTML = '<p class="muted">Add a visible phone to test the calculation.</p>';
      return;
    }
    if (!model.options[test.storage]) test.storage = 0;

    var field = function (label, attr, options, selected) {
      return "<label>" + esc(label) + "<select " + attr + ">" + options.map(function (o, i) {
        return '<option value="' + i + '"' + (i === selected ? " selected" : "") + ">" + esc(o) + "</option>";
      }).join("") + "</select></label>";
    };
    var modelAt = visibleModels.indexOf(model);
    $("st-fields").innerHTML =
      field("Phone", 'data-st="model"', visibleModels.map(function (m) { return m.name; }), modelAt) +
      field("Storage", 'data-st="storage"', model.options.map(function (o) { return o.label + " (" + money(o.value) + ")"; }), test.storage) +
      visibleQuestions.map(function (q) {
        var picked = test.answers[q.id] || 0;
        if (!q.options[picked]) picked = 0;
        return field(q.label, 'data-st-q="' + esc(q.id) + '"', q.options.map(function (o) { return o.label + " (" + describe(o) + ")"; }), picked);
      }).join("");

    var s = readSettings();
    if (settingsProblem(s)) {
      $("st-output").innerHTML = '<p class="muted">Fix the calculation rules above to see a result.</p>';
      return;
    }
    var answers = visibleQuestions.map(function (q) {
      var picked = q.options[test.answers[q.id] || 0] || q.options[0];
      return { question: q.label, option: picked };
    });
    var r = Engine.calculate(s, model.options[test.storage].value, answers);
    if (r.rejected) {
      $("st-output").innerHTML = '<p class="st-result is-reject">Can\'t accept</p><p class="muted">"' + esc(r.rejectedBy.option.label) + '" stops the estimate, and the customer sees your "can\'t accept" message.</p>';
      return;
    }
    var line = function (label, value) { return "<li><span>" + esc(label) + "</span><b>" + value + "</b></li>"; };
    $("st-output").innerHTML = '<p class="muted small">Customer sees</p><p class="st-result">' +
      (r.low === r.high ? money(r.high) : money(r.low) + " to " + money(r.high)) + "</p>" +
      '<ul class="st-lines">' + line("Rate", money(r.base)) +
      r.lines.map(function (l) { return line(l.label, (l.up ? "+" : "−") + money(l.change)); }).join("") +
      line("Result before rounding", money(Math.max(r.value, 0))) + "</ul>";
  }

  $("st-fields").addEventListener("change", function (e) {
    var t = e.target;
    var visibleModels = models.filter(function (m) { return m.is_active; });
    if (t.dataset.st === "model") {
      test.model = visibleModels[+t.value].id;
      test.storage = 0;
    }
    if (t.dataset.st === "storage") test.storage = +t.value;
    if (t.dataset.stQ) test.answers[t.dataset.stQ] = +t.value;
    renderTest();
  });

  return { load: load };
};
