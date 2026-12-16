// The swap calculation, shared by the shop, the swap page and the dashboard's test tool.
window.NebulaSwapEngine = (function () {
  "use strict";

  function floorTo(value, step) {
    return Math.floor(value / step) * step;
  }

  var PERCENT_SIGN = { percent: -1, add_percent: 1 };
  var FIXED_SIGN = { fixed: -1, add_fixed: 1 };

  /*
   * settings: the swap_settings row.
   * base:     the rate for the chosen phone and storage.
   * answers:  [{ question: "Screen?", option: { label, type, amount } }, ...]
   *
   * Percentage changes apply first, then fixed amounts. The result is rounded
   * down, held at the minimum value, and given as a range ending at that figure.
   */
  function calculate(settings, base, answers) {
    var refused = answers.filter(function (a) { return a.option.type === "reject"; })[0];
    if (refused) return { rejected: true, rejectedBy: refused, lines: [] };

    var lines = [];
    var value = base;
    answers.forEach(function (a) {
      var sign = PERCENT_SIGN[a.option.type];
      if (!sign || !a.option.amount) return;
      var from = settings.percent_mode === "add" ? base : value;
      var change = from * a.option.amount / 100;
      value += sign * change;
      lines.push({ question: a.question, label: a.option.label, change: change, up: sign > 0 });
    });
    answers.forEach(function (a) {
      var sign = FIXED_SIGN[a.option.type];
      if (!sign || !a.option.amount) return;
      value += sign * a.option.amount;
      lines.push({ question: a.question, label: a.option.label, change: a.option.amount, up: sign > 0 });
    });

    var minimum = settings.minimum_value;
    var high = Math.max(floorTo(Math.max(value, 0), settings.round_to), minimum);
    var low = Math.max(floorTo(high * (1 - settings.spread_percent / 100), settings.round_to), minimum);
    return { rejected: false, base: base, lines: lines, value: value, low: low, high: high };
  }

  // The best acceptable answer to a question, or null when every answer is a refusal.
  function topOption(q, base) {
    var effect = function (o) {
      if (PERCENT_SIGN[o.type]) return PERCENT_SIGN[o.type] * base * o.amount / 100;
      return FIXED_SIGN[o.type] ? FIXED_SIGN[o.type] * o.amount : 0;
    };
    var usable = q.options.filter(function (o) { return o.type !== "reject"; });
    if (!usable.length) return null;
    return usable.reduce(function (a, b) { return effect(b) > effect(a) ? b : a; });
  }

  /*
   * The most a phone could still be valued at, given the answers chosen so far.
   * chosen: { questionId: optionIndex }. Unanswered questions take their best answer.
   * Returns null when a chosen answer means the phone can't be accepted.
   */
  function upTo(settings, base, questions, chosen) {
    chosen = chosen || {};
    var answers = [];
    questions.forEach(function (q) {
      var option = chosen[q.id] !== undefined ? q.options[chosen[q.id]] : topOption(q, base);
      if (option) answers.push({ question: q.label, option: option });
    });
    var result = calculate(settings, base, answers);
    return result.rejected ? null : result.high;
  }

  // The most a phone could be valued at: the best acceptable answer to every question.
  function best(settings, base, questions) {
    return upTo(settings, base, questions, {});
  }

  function fetchTable(config, table, order) {
    var url = config.supabaseUrl + "/rest/v1/" + table + "?select=*" + (order ? "&order=" + order : "");
    return fetch(url, { headers: { apikey: config.supabaseKey } }).then(function (res) {
      if (!res.ok) throw new Error(table + " returned " + res.status);
      return res.json();
    });
  }

  // Resolves to the estimator's settings, phones and questions as the public sees them.
  function load(config) {
    return Promise.all([
      fetchTable(config, "swap_settings"),
      fetchTable(config, "swap_models", "sort_order"),
      fetchTable(config, "swap_questions", "sort_order")
    ]).then(function (rows) {
      if (!rows[0][0]) throw new Error("swap_settings is empty");
      return { settings: rows[0][0], models: rows[1], questions: rows[2] };
    });
  }

  return { calculate: calculate, best: best, upTo: upTo, load: load, fetchTable: fetchTable };
})();
