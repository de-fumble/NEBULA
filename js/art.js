// Product drawings, shared by the shop and the admin dashboard.
window.NebulaArt = (function () {
  "use strict";

  function lens(x, y, r) {
    return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="url(#nb-lens)" stroke="#55555a" stroke-width=".8"/>' +
      '<circle cx="' + x + '" cy="' + y + '" r="' + r * 0.62 + '" fill="none" stroke="#6e6e73" stroke-width=".5"/>' +
      '<circle cx="' + x + '" cy="' + y + '" r="' + r * 0.3 + '" fill="#050507"/>' +
      '<circle cx="' + (x - r * 0.3) + '" cy="' + (y - r * 0.32) + '" r="' + r * 0.13 + '" fill="#fff" opacity=".55"/>';
  }

  // A soft light across a surface, so flat colours read as glass and metal.
  function sheen(x, y, w, h, r) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + r + '" fill="url(#nb-sheen)"/>';
  }

  function phone(tint, camera) {
    return '<rect x="52" y="14" width="96" height="212" rx="17" fill="' + tint + '" stroke="currentColor" stroke-opacity=".5" stroke-width=".8"/>' +
      sheen(52, 14, 96, 212, 17) +
      '<rect x="53.2" y="15.2" width="93.6" height="209.6" rx="16" fill="none" stroke="#fff" stroke-opacity=".32" stroke-width=".7"/>' +
      '<rect x="148.4" y="66" width="1.5" height="26" rx=".75" fill="currentColor" opacity=".6"/>' +
      '<rect x="50.1" y="60" width="1.5" height="16" rx=".75" fill="currentColor" opacity=".6"/>' +
      '<rect x="50.1" y="82" width="1.5" height="16" rx=".75" fill="currentColor" opacity=".6"/>' +
      '<g stroke-opacity=".35" stroke-width=".7">' + camera + "</g>";
  }

  // Shared gradients. Kept in the page once, and not display:none, which would disable them.
  function ensureDefs() {
    if (typeof document === "undefined" || document.getElementById("nb-art-defs")) return;
    var holder = document.createElement("div");
    holder.innerHTML = '<svg id="nb-art-defs" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden"><defs>' +
      '<linearGradient id="nb-sheen" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#fff" stop-opacity=".34"/><stop offset=".42" stop-color="#fff" stop-opacity="0"/>' +
      '<stop offset=".7" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".2"/></linearGradient>' +
      '<radialGradient id="nb-lens" cx=".42" cy=".38" r=".7"><stop offset="0" stop-color="#3b3f4c"/><stop offset=".7" stop-color="#121216"/><stop offset="1" stop-color="#050507"/></radialGradient>' +
      "</defs></svg>";
    document.body.appendChild(holder.firstChild);
  }

  var drawings = {
    pro: function (t) {
      return phone(t, '<rect x="52" y="30" width="96" height="60" rx="13" fill="' + t + '" stroke="currentColor"/>' +
        '<rect x="52" y="30" width="96" height="60" rx="13" fill="#000" opacity=".1"/>' +
        lens(72, 48, 11) + lens(72, 73, 11) + lens(95, 60, 11) +
        '<circle cx="130" cy="48" r="5" fill="#f2efe6" stroke="currentColor" stroke-width=".7"/>' +
        '<circle cx="130" cy="72" r="3" fill="#111"/>');
    },
    air: function (t) {
      return phone(t, '<rect x="60" y="28" width="80" height="27" rx="13.5" fill="#000" opacity=".12"/>' +
        '<rect x="60" y="28" width="80" height="27" rx="13.5" fill="none" stroke="currentColor"/>' +
        lens(75, 41.5, 9) + '<circle cx="126" cy="41.5" r="4" fill="#f2efe6" stroke="currentColor" stroke-width=".7"/>');
    },
    pill: function (t) {
      return phone(t, '<rect x="62" y="26" width="30" height="62" rx="15" fill="#000" opacity=".12"/>' +
        '<rect x="62" y="26" width="30" height="62" rx="15" fill="none" stroke="currentColor"/>' +
        lens(77, 42, 10) + lens(77, 71, 10) +
        '<circle cx="102" cy="44" r="3.5" fill="#f2efe6" stroke="currentColor" stroke-width=".7"/>');
    },
    square3: function (t) {
      return phone(t, '<rect x="60" y="24" width="56" height="58" rx="14" fill="#000" opacity=".12"/>' +
        '<rect x="60" y="24" width="56" height="58" rx="14" fill="none" stroke="currentColor"/>' +
        lens(75, 40, 10.5) + lens(75, 66, 10.5) + lens(99, 53, 10.5) +
        '<circle cx="104" cy="32" r="3" fill="#f2efe6" stroke="currentColor" stroke-width=".6"/>');
    },
    square2: function (t) {
      return phone(t, '<rect x="60" y="24" width="52" height="52" rx="14" fill="#000" opacity=".12"/>' +
        '<rect x="60" y="24" width="52" height="52" rx="14" fill="none" stroke="currentColor"/>' +
        lens(74, 38, 9.5) + lens(98, 62, 9.5) +
        '<circle cx="98" cy="37" r="3" fill="#f2efe6" stroke="currentColor" stroke-width=".6"/>');
    },
    "case": function (t) {
      return '<rect x="50" y="12" width="100" height="216" rx="20" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' + sheen(50, 12, 100, 216, 20) +
        '<rect x="62" y="24" width="58" height="58" rx="14" fill="#fff" opacity=".12" stroke="currentColor"/>' +
        ringMark(100, 138) +
        '<path d="M48 70v30M152 64v22" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>';
    },
    glass: function (t) {
      return '<rect x="66" y="26" width="92" height="200" rx="17" fill="none" stroke="currentColor" stroke-dasharray="3 3"/>' +
        '<rect x="46" y="14" width="92" height="200" rx="17" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' +
        '<rect x="75" y="24" width="34" height="9" rx="4.5" fill="#111"/>' +
        '<path d="M64 120l40-52M74 148l44-58" stroke="#fff" stroke-width="5" stroke-linecap="round"/>';
    },
    lens: function (t) {
      return '<rect x="42" y="50" width="116" height="140" rx="16" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' +
        lens(78, 88, 21) + lens(78, 150, 21) + lens(126, 119, 21);
    },
    charger: function (t) {
      return '<path d="M84 42V14M116 42V14" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>' +
        '<rect x="50" y="42" width="100" height="156" rx="20" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' + sheen(50, 42, 100, 156, 20) +
        '<rect x="88" y="132" width="24" height="8" rx="4" fill="#111"/><rect x="88" y="160" width="24" height="8" rx="4" fill="#111"/>' +
        '<path d="M60 56h80" stroke="currentColor" stroke-width=".5" opacity=".5"/>';
    },
    stand: function (t) {
      return '<rect x="34" y="192" width="132" height="24" rx="12" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' +
        '<path d="M108 192V78" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>' +
        '<rect x="74" y="20" width="68" height="134" rx="12" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' + sheen(74, 20, 68, 134, 12) +
        ringMark(108, 88, 21) +
        '<circle cx="58" cy="180" r="13" fill="#fff" stroke="currentColor"/><rect x="142" y="172" width="18" height="16" rx="4" fill="#fff" stroke="currentColor"/>';
    },
    bank: function (t) {
      return '<rect x="50" y="46" width="100" height="148" rx="18" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' + sheen(50, 46, 100, 148, 18) +
        '<g stroke="#f4f4f2">' + ringMark(100, 114, 34, "#f4f4f2") + '</g>' +
        '<circle cx="86" cy="178" r="2" fill="#f4f4f2"/><circle cx="96" cy="178" r="2" fill="#f4f4f2"/><circle cx="106" cy="178" r="2" fill="#777"/><circle cx="116" cy="178" r="2" fill="#777"/>';
    },
    cable: function (t) {
      return '<path d="M70 42C70 118 150 72 146 132S60 136 66 190" fill="none" stroke="' + t + '" stroke-width="7" stroke-linecap="round"/>' +
        '<path d="M70 42C70 118 150 72 146 132S60 136 66 190" fill="none" stroke="#fff" stroke-width=".9" stroke-dasharray="3 5"/>' +
        '<rect x="60" y="16" width="20" height="30" rx="5" fill="#f4f4f2" stroke="currentColor" stroke-width=".9"/>' +
        '<rect x="56" y="186" width="20" height="30" rx="5" fill="#f4f4f2" stroke="currentColor" stroke-width=".9"/>';
    },
    buds: function (t) {
      return '<rect x="50" y="108" width="100" height="84" rx="26" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' +
        '<path d="M50 136h100" stroke="currentColor" stroke-width=".8"/><circle cx="100" cy="158" r="2.4" fill="#111"/>' +
        '<path d="M70 92c-15 0-20-13-20-23 0-14 10-23 23-23 10 0 16 8 16 16v48c0 6-10 6-10 0V92z" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' +
        '<path d="M130 92c15 0 20-13 20-23 0-14-10-23-23-23-10 0-16 8-16 16v48c0 6 10 6 10 0V92z" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>';
    },
    strap: function (t) {
      return '<path d="M100 150C24 118 30 22 100 18c70 4 76 100 0 132" fill="none" stroke="' + t + '" stroke-width="7"/>' +
        '<path d="M100 150C24 118 30 22 100 18c70 4 76 100 0 132" fill="none" stroke="#fff" stroke-width="1" stroke-dasharray="2 4"/>' +
        '<rect x="66" y="138" width="68" height="90" rx="12" fill="#fff" stroke="currentColor" stroke-width=".9"/>' +
        '<circle cx="100" cy="152" r="5" fill="#111"/>';
    },
    wallet: function (t) {
      return '<rect x="46" y="62" width="108" height="120" rx="14" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' +
        '<path d="M46 96h108" stroke="currentColor"/><rect x="60" y="46" width="80" height="50" rx="6" fill="#f4f4f2" stroke="currentColor"/>' +
        '<path d="M46 96h108v72a14 14 0 01-14 14H60a14 14 0 01-14-14z" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' +
        '<rect x="52" y="102" width="96" height="74" rx="9" fill="none" stroke="#fff" stroke-width=".8" stroke-dasharray="3 3" opacity=".7"/>';
    },
    tag: function (t) {
      return '<circle cx="100" cy="120" r="66" fill="' + t + '" stroke="currentColor" stroke-width=".9"/>' +
        '<circle cx="100" cy="120" r="58" fill="none" stroke="currentColor" stroke-width=".5"/>' +
        '<circle cx="100" cy="120" r="18" fill="none" stroke="currentColor" stroke-width=".8"/>';
    }
  };

  function ringMark(x, y, r, colour) {
    r = r || 30;
    var stroke = colour || "currentColor";
    return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="none" stroke="' + stroke + '" stroke-width=".9"/>' +
      '<circle cx="' + x + '" cy="' + y + '" r="' + r * 0.84 + '" fill="none" stroke="' + stroke + '" stroke-width=".5"/>';
  }

  function art(name, tint, label) {
    ensureDefs();
    var a11y = label ? 'role="img" aria-label="' + esc(label) + '"' : 'aria-hidden="true"';
    var draw = drawings[name] || drawings.pro;
    var colour = /^#[0-9a-f]{6}$/i.test(tint) ? tint : "#d8d6d0";
    return '<svg viewBox="0 0 200 240" ' + a11y + '>' + draw(colour) + "</svg>";
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // The drawing, or the product's photo when it has one.
  function productArt(p) {
    var photo = p.image_url || p.catalogue_image;
    if (photo) return '<img src="' + esc(photo) + '" alt="' + esc(p.name) + '" loading="lazy">';
    return art(p.art, p.tint, p.name);
  }

  // The hero's rotating knot: three lobes of fine ellipses taken from the logo.
  function knot() {
    var out = "";
    for (var lobe = 0; lobe < 3; lobe++) {
      for (var i = 0; i < 26; i++) {
        var a = lobe * 120 + (i - 13) * 2.5;
        var rx = 62 + i * 2.1;
        var ry = 128 - i * 1.3;
        out += '<ellipse cx="0" cy="' + (-92 + i * 1.1) + '" rx="' + rx + '" ry="' + ry + '" transform="rotate(' + a + ')"/>';
      }
    }
    return '<svg viewBox="-280 -280 560 560" fill="none" stroke="currentColor" stroke-width=".55">' + out + "</svg>";
  }

  return { art: art, esc: esc, productArt: productArt, knot: knot, names: Object.keys(drawings) };
})();
