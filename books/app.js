// Nebula Books: sign in, navigation and theme.
(function (B) {
  "use strict";

  var $ = B.$, db = B.db;

  function showLogin(message) {
    $("boot").hidden = true;
    $("app-view").hidden = true;
    $("login-view").hidden = false;
    $("login-error").hidden = !message;
    $("login-error").textContent = message || "";
  }

  // How this visit started, for the audit log: a fresh sign-in, or a session the browser kept.
  var arrival = "resumed";

  function enter(session) {
    token = session.access_token;
    signingOut = false;
    return B.must(db.from("admins").select("user_id").eq("user_id", session.user.id).maybeSingle()).then(function (row) {
      if (!row) {
        return B.audit("security", "refused", "Tried to open Books with a login that has no access", { email: session.user.email }).then(function () {
          return db.auth.signOut();
        }).then(function () {
          showLogin("This login doesn't have access to the books. Add it with supabase/make-admin.sql.");
        });
      }
      B.user = session.user;
      B.audit("session", arrival === "signed_in" ? "signed in" : "opened books", arrival === "signed_in" ? "Signed in" : "Opened Books (already signed in on this device)");
      $("who").textContent = session.user.email;
      $("who").title = session.user.email;
      $("avatar").textContent = (session.user.email || "?").charAt(0);
      return B.loadData().then(function () {
        return B.show(location.hash.slice(1) in { overview: 1, sales: 1, stock: 1, expenses: 1, debts: 1, contacts: 1, settings: 1, audit: 1 } ? location.hash.slice(1) : "overview");
      }).then(function () {
        $("setup-notice").hidden = true;
      }).catch(function (error) {
        var msg = B.explain(error);
        if (/isn't set up/.test(msg)) {
          $("setup-notice").hidden = false;
          document.querySelectorAll(".main section").forEach(function (s) { s.hidden = true; });
        } else {
          B.toast(msg, true);
        }
      }).then(function () {
        $("boot").hidden = true;
        $("login-view").hidden = true;
        $("app-view").hidden = false;
      });
    }).catch(function (error) {
      showLogin(B.explain(error));
    });
  }

  $("login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var button = $("login-submit");
    B.busy(button, true, "Signing in…");
    $("login-error").hidden = true;
    db.auth.signInWithPassword({
      email: $("login-email").value.trim(),
      password: $("login-password").value
    }).then(function (r) {
      if (r.error) return showLogin(r.error && /invalid login/i.test(r.error.message) ? "That email or password is incorrect." : B.explain(r.error));
      $("login-password").value = "";
      arrival = "signed_in";
      return enter(r.data.session);
    }).finally(function () {
      B.busy(button, false, "Sign in");
    });
  });

  $("sign-out").addEventListener("click", function () {
    signingOut = true;
    B.audit("session", "signed out", "Signed out").then(function () {
      return db.auth.signOut();
    }).then(function () { B.user = null; showLogin(); });
  });

  /* ---------- Moving around ---------- */

  function go(name) {
    if (history.replaceState) history.replaceState(null, "", "#" + name);
    return B.show(name).catch(function (e) { B.toast(B.explain(e), true); });
  }

  document.querySelector(".side__nav").addEventListener("click", function (e) {
    var b = e.target.closest("[data-view]");
    if (!b) return;
    b.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    go(b.dataset.view);
  });

  // Buttons anywhere: data-action opens a sheet, data-go switches view.
  document.addEventListener("click", function (e) {
    var a = e.target.closest("[data-action]");
    if (a && B.actions[a.dataset.action]) return B.actions[a.dataset.action]();
    var g = e.target.closest("[data-go]");
    if (!g) return;
    if (g.dataset.go === "stock-items") {
      go("stock").then(function () { return B.stock.setTab("items"); });
    } else if (g.dataset.go === "stock") {
      go("stock").then(function () { return B.stock.setTab("phones"); });
    } else {
      go(g.dataset.go);
    }
  });

  /* ---------- Theme (shared with the shop admin) ---------- */

  function showTheme() {
    var dark = document.documentElement.dataset.theme === "dark";
    $("theme-toggle").setAttribute("aria-pressed", String(dark));
    $("theme-toggle").title = dark ? "Light mode" : "Dark mode";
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

  $("login-knot").innerHTML = window.NebulaArt.knot();

  db.auth.getSession().then(function (r) {
    if (r.data.session) return enter(r.data.session);
    showLogin();
  }).catch(function () {
    showLogin();
  });

  // Leaving the page (closing the tab, or reloading) is logged with a request that survives the page closing.
  var token = null;
  var signingOut = false;
  window.addEventListener("pagehide", function () {
    if (!B.user || !token || signingOut) return;
    try {
      fetch(B.config.supabaseUrl + "/rest/v1/rpc/books_audit_log", {
        method: "POST",
        keepalive: true,
        headers: { apikey: B.config.supabaseKey, Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "session", action: "left", summary: "Closed or reloaded Books", details: {}, device: B.device() })
      }).catch(function () {});
    } catch (e) { /* nothing to do while the page is closing */ }
  });

  db.auth.onAuthStateChange(function (event, session) {
    if (session && session.access_token) token = session.access_token;
    if (event === "SIGNED_OUT") showLogin();
  });
})(window.Books);
