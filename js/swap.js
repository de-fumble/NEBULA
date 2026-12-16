(function () {
  "use strict";

  var config = window.NEBULA.config;
  var Art = window.NebulaArt;
  var Engine = window.NebulaSwapEngine;
  var esc = Art.esc;
  var $ = function (id) { return document.getElementById(id); };
  var money = function (n) { return config.currency + Math.round(n).toLocaleString("en-NG"); };

  // Long enough to see the tick land, short enough to feel instant.
  var ADVANCE_DELAY = 260;
  var TICK = '<svg class="sw-opt__tick" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10.5l3.2 3L15 6.5"/></svg>';

  var data = null;
  var targets = [];
  var state = { model: null, storage: null, answers: {}, target: null, offer: 0 };
  var step = 0;
  var trail = [];   // the steps visited on the way here, so Back retraces them
  var busy = false; // true while a choice is animating, so a double tap can't skip a question

  function waUrl(text) {
    return "https://wa.me/" + config.whatsapp + "?text=" + encodeURIComponent(text);
  }

  /* ---------- The steps ---------- */

  // One screen each: the phone, its storage (when there's a choice), every question, then the result.
  function steps() {
    var list = [{ kind: "model" }];
    if (!state.model || state.model.options.length > 1) list.push({ kind: "storage" });
    data.questions.forEach(function (q) { list.push({ kind: "question", q: q }); });
    list.push({ kind: "result" });
    return list;
  }

  function chosenAnswers() {
    return data.questions.filter(function (q) { return state.answers[q.id] !== undefined; }).map(function (q) {
      return { question: q.label, option: q.options[state.answers[q.id]] };
    });
  }

  function isRejected() {
    return chosenAnswers().some(function (a) { return a.option.type === "reject"; });
  }

  function phoneName() {
    return state.model.name + (state.model.options.length > 1 ? " " + state.storage.label : "");
  }

  function currentResult() {
    return Engine.calculate(data.settings, state.storage.value, chosenAnswers());
  }

  function rangeText(result) {
    return result.low === result.high ? money(result.high) : money(result.low) + " – " + money(result.high);
  }

  // The most the phone could still be worth, given the answers so far.
  function runningValue() {
    if (!state.model) return null;
    var bases = state.storage ? [state.storage] : state.model.options;
    var values = bases.map(function (o) { return Engine.upTo(data.settings, o.value, data.questions, state.answers); });
    if (values.some(function (v) { return v === null; })) return null;
    return Math.max.apply(null, values);
  }

  /* ---------- Screens ---------- */

  function choiceScreen(title, help, labels, selected, grid) {
    return '<h2 class="sw-q__title" id="sw-title" tabindex="-1">' + esc(title) + "</h2>" +
      (help ? '<p class="sw-q__help">' + esc(help) + "</p>" : "") +
      '<div class="sw-opts' + (grid ? " sw-opts--grid" : "") + '" role="group" aria-labelledby="sw-title">' +
      labels.map(function (label, i) {
        var on = i === selected;
        return '<button type="button" class="sw-opt' + (on ? " is-on" : "") + '" data-pick="' + i + '" aria-pressed="' + on + '">' +
          "<span>" + esc(label) + "</span>" + TICK + "</button>";
      }).join("") + "</div>";
  }

  function rejectedScreen() {
    return '<p class="sw-result__label">' + esc(phoneName()) + "</p>" +
      '<h2 class="sw-q__title" id="sw-title" tabindex="-1">We can\'t value this phone online</h2>' +
      '<p class="sw-q__help">' + esc(data.settings.reject_message) + "</p>" +
      '<a class="btn btn--full sw-send" id="sw-send" href="#" target="_blank" rel="noopener">Ask us on WhatsApp</a>' +
      '<button class="sw-link sw-restart" type="button" data-restart>Start over</button>';
  }

  function resultScreen() {
    if (isRejected()) return rejectedScreen();
    var result = currentResult();

    var breakdown = data.settings.show_breakdown && result.lines.length
      ? '<details class="sw-details"><summary>How we worked it out</summary><ul class="sw-lines">' +
        "<li><span>Starting value</span><b>" + money(result.base) + "</b></li>" +
        result.lines.map(function (l) {
          return "<li><span>" + esc(l.label) + "</span><b>" + (l.up ? "+" : "&minus;") + money(l.change) + "</b></li>";
        }).join("") + "</ul></details>"
      : "";

    var towards = targets.length
      ? '<div class="sw-extra"><label class="sw-label" for="sw-target">Put it towards <span>Optional</span></label>' +
        '<select id="sw-target"><option value="">Not sure yet</option>' + targets.map(function (t, i) {
          return '<option value="' + i + '"' + (state.target === t ? " selected" : "") + ">" +
            esc(t.name) + (t.variant ? ", " + esc(t.variant) : "") + " (" + money(t.price) + ")</option>";
        }).join("") + "</select>" +
        '<p class="sw-topup" id="sw-topup" hidden></p></div>'
      : "";

    var open = state.offer > 0;
    var offer = '<div class="sw-extra">' +
      '<button class="sw-link" type="button" id="sw-offer-toggle" aria-expanded="' + open + '" aria-controls="sw-offer-wrap">Have a price in mind?</button>' +
      '<div class="sw-offer" id="sw-offer-wrap"' + (open ? "" : " hidden") + ">" +
      '<label class="sw-label" for="sw-offer">Your asking price <span>Optional</span></label>' +
      '<div class="sw-money"><span aria-hidden="true">' + esc(config.currency) + "</span>" +
      '<input id="sw-offer" inputmode="numeric" autocomplete="off" value="' + (open ? state.offer.toLocaleString("en-NG") : "") + '"></div>' +
      '<p class="sw-hint">We\'ll add it to your message and agree the final value when we see the phone.</p></div></div>';

    return '<p class="sw-result__label">Your estimated swap value</p>' +
      '<h2 class="sw-result__value" id="sw-title" tabindex="-1">' + rangeText(result) + "</h2>" +
      '<p class="sw-result__phone">' + esc(phoneName()) + "</p>" +
      breakdown + towards + offer +
      '<a class="btn btn--full sw-send" id="sw-send" href="#" target="_blank" rel="noopener">Send to us on WhatsApp</a>' +
      '<button class="sw-link sw-restart" type="button" data-restart>Start over</button>';
  }

  function screenFor(s) {
    if (s.kind === "model") {
      return choiceScreen("Which iPhone do you have?", "", data.models.map(function (m) { return m.name; }), data.models.indexOf(state.model), true);
    }
    if (s.kind === "storage") {
      var options = state.model.options;
      return choiceScreen("How much storage does it have?", "On your iPhone: Settings > General > About.", options.map(function (o) { return o.label; }), options.indexOf(state.storage), true);
    }
    if (s.kind === "question") {
      return choiceScreen(s.q.label, s.q.help, s.q.options.map(function (o) { return o.label; }), state.answers[s.q.id], false);
    }
    return resultScreen();
  }

  /* ---------- Moving between steps ---------- */

  function renderTop() {
    var list = steps();
    var total = list.length - 1;
    var atResult = list[step].kind === "result";
    var value = atResult ? null : runningValue();
    $("sw-back").hidden = step === 0;
    $("sw-count").textContent = atResult ? "" : "Step " + (step + 1) + " of " + total;
    $("sw-running").textContent = value === null ? "" : "Up to " + money(value);
    $("sw-track-fill").style.width = (atResult ? 100 : step / total * 100) + "%";
  }

  function go(index, backwards) {
    var list = steps();
    step = Math.max(0, Math.min(index, list.length - 1));
    $("sw-stage").innerHTML = '<div class="sw-screen' + (backwards ? " sw-screen--back" : "") + '">' + screenFor(list[step]) + "</div>";
    renderTop();
    updateResult();
    busy = false;
  }

  // Moves focus to the new question, so keyboard and screen reader users land on it.
  function focusStep() {
    var title = $("sw-title");
    if (title) title.focus({ preventScroll: true });
    var top = $("sw-flow").getBoundingClientRect().top;
    if (top < 0) $("sw-flow").scrollIntoView({ block: "start" });
  }

  function pick(i) {
    if (busy) return;
    var s = steps()[step];
    if (s.kind === "model") {
      var model = data.models[i];
      if (model !== state.model) {
        var label = state.storage && state.storage.label;
        state.model = model;
        state.storage = model.options.length === 1
          ? model.options[0]
          : model.options.find(function (o) { return o.label === label; }) || null;
      }
    } else if (s.kind === "storage") {
      state.storage = state.model.options[i];
    } else if (s.kind === "question") {
      state.answers[s.q.id] = i;
    } else {
      return;
    }

    busy = true;
    $("sw-stage").querySelectorAll(".sw-opt").forEach(function (b) {
      var on = +b.dataset.pick === i;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    renderTop();
    setTimeout(function () {
      trail.push(step);
      // An answer we can't accept goes straight to the result: no point asking the rest.
      go(isRejected() ? steps().length - 1 : step + 1);
      focusStep();
    }, ADVANCE_DELAY);
  }

  function back() {
    if (busy || step === 0) return;
    go(trail.length ? trail.pop() : step - 1, true);
    focusStep();
  }

  function restart() {
    state = { model: null, storage: null, answers: {}, target: null, offer: 0 };
    trail = [];
    go(0, true);
    focusStep();
  }

  /* ---------- The result and the message ---------- */

  function message(result) {
    var lines = chosenAnswers().map(function (a) { return "- " + a.question + " " + a.option.label; });
    var text = "Hello Nebula Technologies, I'd like to swap my " + phoneName() + ".\n" + lines.join("\n");
    if (!result || result.rejected) return waUrl(text + "\n\nThe estimator couldn't value it. What are my options?");
    text += "\n\nYour estimator showed " + rangeText(result) + ".";
    if (state.target) text += "\nI'd like: " + state.target.name + (state.target.variant ? " " + state.target.variant : "") + " (" + money(state.target.price) + ").";
    if (state.offer) text += "\nI'm hoping for " + money(state.offer) + ".";
    return waUrl(text + "\nCan we confirm it?");
  }

  // Refreshes the parts of the result that change while the customer types, without redrawing the screen.
  function updateResult() {
    var send = $("sw-send");
    if (!send) return;
    var result = currentResult();
    send.href = message(result);
    var topup = $("sw-topup");
    if (!topup || result.rejected) return;
    topup.hidden = !state.target;
    if (!state.target) return;
    var low = Math.max(0, state.target.price - result.high);
    var high = Math.max(0, state.target.price - result.low);
    topup.textContent = high === 0
      ? "Your phone may cover it."
      : "You'd pay about " + (low === high ? money(high) : money(low) + " to " + money(high)) + ".";
  }

  /* ---------- Events ---------- */

  $("sw-back").addEventListener("click", back);

  $("sw-stage").addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.pick !== undefined) pick(+b.dataset.pick);
    if (b.hasAttribute("data-restart")) restart();
    if (b.id === "sw-offer-toggle") {
      var open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", String(open));
      $("sw-offer-wrap").hidden = !open;
      if (open) $("sw-offer").focus();
    }
  });

  $("sw-stage").addEventListener("input", function (e) {
    if (e.target.id !== "sw-offer") return;
    var digits = e.target.value.replace(/\D/g, "").slice(0, 12);
    state.offer = digits ? +digits : 0;
    e.target.value = digits ? state.offer.toLocaleString("en-NG") : "";
    updateResult();
  });

  $("sw-stage").addEventListener("change", function (e) {
    if (e.target.id !== "sw-target") return;
    state.target = e.target.value === "" ? null : targets[+e.target.value];
    updateResult();
  });

  /* ---------- Start ---------- */

  function closed(message) {
    $("sw-status").hidden = false;
    $("sw-status").innerHTML = '<div class="sw-closed"><p></p><a class="btn" data-wa-link href="#">Chat on WhatsApp</a></div>';
    $("sw-status").querySelector("p").textContent = message;
    wireWhatsApp();
  }

  function wireWhatsApp() {
    document.querySelectorAll("[data-wa-link]").forEach(function (a) {
      a.href = waUrl("Hello Nebula Technologies, I'd like to swap my iPhone.");
      a.target = "_blank";
      a.rel = "noopener";
    });
  }

  // Follows a link such as swap/?model=ip15-pro&storage=256GB from the homepage,
  // and returns the step to start on. Back still leads to the skipped steps.
  function applyLinkChoice() {
    var params = new URLSearchParams(location.search);
    var model = data.models.find(function (m) { return m.id === params.get("model"); });
    if (!model) return 0;
    state.model = model;
    state.storage = model.options.length === 1
      ? model.options[0]
      : model.options.find(function (o) { return o.label === params.get("storage"); }) || null;
    trail = [0];
    if (!state.storage) return 1;
    if (model.options.length > 1) trail.push(1);
    return trail.length;
  }

  // The list of phones to swap for is a nice extra: the estimator still works without it.
  function loadTargets() {
    return Promise.all([
      Engine.fetchTable(config, "categories", "sort_order"),
      Engine.fetchTable(config, "products", "sort_order")
    ]).then(function (rows) {
      var phoneCategories = rows[0].filter(function (c) { return c.kind === "iphone"; }).map(function (c) { return c.id; });
      rows[1].filter(function (p) { return phoneCategories.indexOf(p.category_id) > -1; }).forEach(function (p) {
        p.options.forEach(function (o) {
          targets.push({ name: p.name, variant: p.options.length > 1 ? o.label : "", price: o.price });
        });
      });
    }).catch(function () { targets = []; });
  }

  $("year").textContent = new Date().getFullYear();
  $("sw-knot").innerHTML = Art.knot();
  wireWhatsApp();

  Promise.all([Engine.load(config), loadTargets()]).then(function (rows) {
    data = rows[0];
    if (!data.settings.is_enabled || !data.models.length) {
      if (data.settings.headline) $("sw-headline").textContent = data.settings.headline;
      return closed("Online swap estimates are paused at the moment. Message us and we'll value your phone directly.");
    }
    $("sw-headline").textContent = data.settings.headline;
    $("sw-intro").textContent = data.settings.intro;
    $("sw-disclaimer").textContent = data.settings.disclaimer;
    document.title = data.settings.headline + " | Nebula Technologies";
    var start = applyLinkChoice();
    $("sw-status").hidden = true;
    $("sw-flow").hidden = false;
    go(start);
  }).catch(function () {
    closed("We can't load the estimator right now. Please refresh, or message us and we'll value your phone directly.");
  });
})();
