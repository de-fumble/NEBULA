// Privacy mode: blurs every amount on screen so the books can be used in public.
// While it's on, any "₦1,234" text that appears anywhere (lists, sheets, toasts, the command bar)
// is wrapped in a span the stylesheet blurs. Printed invoices and WhatsApp messages are not affected.
(function (B) {
  "use strict";

  var KEY = "nebula-books-private";
  var root = document.documentElement;
  var AMOUNT = /-?₦\s?\d[\d,]*(?:\.\d+)?/g;
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, OPTION: 1, TITLE: 1 };

  function wrap(node) {
    var text = node.nodeValue;
    var parent = node.parentNode;
    if (!text || text.indexOf("₦") < 0 || !parent || SKIP[parent.nodeName] || (parent.classList && parent.classList.contains("amt"))) return;
    AMOUNT.lastIndex = 0;
    var frag = document.createDocumentFragment();
    var last = 0, found = false, m;
    while ((m = AMOUNT.exec(text))) {
      found = true;
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      var span = document.createElement("span");
      span.className = "amt";
      span.textContent = m[0];
      frag.appendChild(span);
      last = m.index + m[0].length;
    }
    if (!found) return;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    parent.replaceChild(frag, node);
  }

  function scan(node) {
    if (node.nodeType === 3) return wrap(node);
    if (node.nodeType !== 1 || SKIP[node.nodeName]) return;
    var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    var list = [];
    while (walker.nextNode()) list.push(walker.currentNode);
    list.forEach(wrap);
  }

  // Wrapping adds nodes, which calls this again; those have nothing left to wrap, so it settles at once.
  var observer = new MutationObserver(function (changes) {
    changes.forEach(function (c) {
      if (c.type === "characterData") wrap(c.target);
      else c.addedNodes.forEach(scan);
    });
  });

  function set(on) {
    if (on) {
      root.dataset.private = "on";
      scan(document.body);
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    } else {
      delete root.dataset.private;
      observer.disconnect();
    }
    try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) {}
    var b = B.$("privacy-toggle");
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Show figures (H)" : "Hide figures (H)";
    b.setAttribute("aria-label", on ? "Show figures" : "Hide figures");
    b.classList.toggle("is-on", on);
  }

  function on() { return root.dataset.private === "on"; }

  B.$("privacy-toggle").addEventListener("click", function () {
    set(!on());
    B.toast(on() ? "Figures hidden. Hover one to peek." : "Figures shown.");
  });

  var saved = false;
  try { saved = localStorage.getItem(KEY) === "1"; } catch (e) {}
  set(saved);

  B.privacy = { toggle: function () { B.$("privacy-toggle").click(); }, on: on };
})(window.Books);
