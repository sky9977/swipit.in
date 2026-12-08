/* Swipit Live: connects the page to the Swipit API (/api/*).
   Logged-out visitors keep the demo. Logged-in users get their own name, cards,
   savings and transactions, plus an account panel. Session tokens live in
   httpOnly cookies, so this script never sees them. */
(function () {
  "use strict";
  const api = async (path, opts = {}) => {
    const r = await fetch("/api" + path, {
      method: opts.method || "GET",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "Something went wrong."); e.status = r.status; throw e; }
    return j;
  };
  const h = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toastMsg = (t) => (typeof toast === "function" ? toast(t) : alert(t));
  const L = { config: null, me: null, catalog: null, demoAddCard: typeof addCard === "function" ? addCard : null };
  window.SwipitLive = L;
  L.login = () => openLogin(); L.account = () => (L.me ? openAccount() : openLogin()); L.password = () => openPassword(); L.logout = () => logout();

  /* ---------- styles + account pill ---------- */
  const css = document.createElement("style");
  css.textContent = `
  #swl-auth{position:fixed;top:14px;right:18px;z-index:9000;display:flex;gap:8px;align-items:center}
  #swl-auth[hidden]{display:none}
  body:not(.lnd) #swl-auth{display:none!important}
  body.lnd #swl-auth{position:absolute}
  #swl-auth .me{display:inline-flex;align-items:center;gap:8px;padding:5px 14px 5px 5px}
  #swl-auth .av{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;flex:none;background:#fff;color:#111;font:700 13px/1 system-ui;text-transform:uppercase}
  #swl-auth .nm{overflow:hidden;text-overflow:ellipsis}
  #swl-auth button{border-radius:999px;padding:9px 18px;font:600 13px/1 system-ui;cursor:pointer;white-space:nowrap;
    -webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:0 6px 24px rgba(0,0,0,.22);transition:transform .15s,opacity .15s}
  #swl-auth button:hover{transform:translateY(-1px)}
  #swl-auth .in{background:rgba(20,20,24,.72);color:#fff;border:1px solid rgba(255,255,255,.28)}
  #swl-auth .up{background:#fff;color:#111;border:1px solid #fff}
  #swl-auth .me{background:rgba(20,20,24,.72);color:#fff;border:1px solid rgba(255,255,255,.28);max-width:200px;overflow:hidden;text-overflow:ellipsis}
  #swl-auth button:focus-visible{outline:2px solid #fff;outline-offset:2px}
  @media (max-width:860px){#swl-auth{position:absolute;top:var(--swl-top,14px);right:12px}#swl-auth button{padding:9px 14px}}
  .swl label{display:block;margin:10px 0 4px;font-size:13px;opacity:.8}
  .swl input,.swl select{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;font:inherit}
  .swl .row2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .swl .err{color:#c0392b;font-size:13px;min-height:18px;margin-top:8px}
  .swl .li2{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid rgba(127,127,127,.2)}
  .swl .link{background:none;border:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit;padding:0}
  .swl .note{font-size:12px;opacity:.7;margin-top:8px}`;
  document.head.appendChild(css);

  // Top-right account bar: "Log in" + "Sign up" for visitors, the user's name once logged in.
  const bar = document.createElement("div");
  bar.id = "swl-auth";
  bar.hidden = true;
  bar.setAttribute("role", "navigation");
  bar.setAttribute("aria-label", "Account");
  document.body.appendChild(bar);
  const setPill = () => {
    if (L.me) {
      const nm = L.me.profile.fullName || L.me.user.email.split("@")[0];
      bar.innerHTML = `<button type="button" class="me" id="swl-pill" title="My profile" aria-label="My profile: ${h(nm)}"><span class="av" aria-hidden="true">${h(nm.trim().charAt(0) || "?")}</span><span class="nm">${h(nm)}</span></button>`;
      bar.querySelector(".me").onclick = () => openAccount();
    } else {
      bar.innerHTML = `<button type="button" class="in" id="swl-pill">Log in</button><button type="button" class="up" id="swl-signup">Sign up</button>`;
      bar.querySelector(".in").onclick = () => openLogin("login");
      bar.querySelector(".up").onclick = () => openLogin("signup");
    }
    bar.hidden = false;
    placeBar();
  };
  // On phones the app's tab bar sits at the top, so the account buttons go just below it (top-right).
  function placeBar() {
    const t = document.getElementById("tabs");
    const shown = t && t.offsetHeight > 0 && getComputedStyle(t).display !== "none";
    bar.style.setProperty("--swl-top", (shown ? Math.round(t.getBoundingClientRect().bottom + window.scrollY + 10) : 14) + "px");
  }
  addEventListener("resize", placeBar);
  addEventListener("hashchange", () => setTimeout(placeBar, 400));

  const modal = (inner) => {
    const m = document.createElement("div");
    m.className = "mod";
    m.innerHTML = `<div class="card glass swl" role="dialog" aria-modal="true" style="max-width:440px;width:calc(100vw - 32px);max-height:86vh;overflow:auto">${inner}</div>`;
    m.onclick = (e) => { if (e.target === m) m.remove(); };
    document.body.appendChild(m);
    const f = m.querySelector("input,select,button"); if (f) f.focus();
    return m;
  };
  const busy = async (btn, fn) => { const t = btn.textContent; btn.disabled = true; btn.textContent = "Please wait…"; try { await fn(); } finally { btn.disabled = false; btn.textContent = t; } };

  /* ---------- login + sign-up (email and password) ---------- */
  function openLogin(mode) {
    let signup = mode === "signup";
    const m = modal(`<h3 id="swl-t"></h3><p class="mut" id="swl-s"></p>
      <div class="row2" role="tablist" style="margin:12px 0 4px"><button type="button" class="btn" id="swl-tl" role="tab">Log in</button><button type="button" class="btn g" id="swl-ts" role="tab">Create account</button></div>
      <div id="swl-gw"><a href="/api/auth/google" id="swl-g" class="btn" style="width:100%;margin:10px 0 2px;display:flex;align-items:center;justify-content:center;gap:10px;background:#fff;color:#1f1f1f;border:1px solid rgba(0,0,0,.12);text-decoration:none">
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.2C12.5 13.6 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z"/></svg>
        <span id="swl-gt">Continue with Google</span></a>
        <div style="display:flex;align-items:center;gap:10px;margin:12px 0 2px;font-size:12px;opacity:.6"><span style="flex:1;height:1px;background:currentColor;opacity:.3"></span>or use email<span style="flex:1;height:1px;background:currentColor;opacity:.3"></span></div></div>
      <form id="swl-f" novalidate>
        <div id="swl-nmw"><label for="swl-nm2">Your name</label><input id="swl-nm2" autocomplete="name" maxlength="80"></div>
        <label for="swl-em">Email</label><input id="swl-em" name="email" type="email" autocomplete="email username" required maxlength="254">
        <label for="swl-pw">Password</label>
        <div style="position:relative"><input id="swl-pw" name="password" type="password" required minlength="8" maxlength="72" style="padding-right:64px">
          <button type="button" class="link" id="swl-eye" style="position:absolute;right:12px;top:50%;transform:translateY(-50%);font-size:13px">Show</button></div>
        <p class="note" id="swl-hint">At least 8 characters, with a letter and a number.</p>
        <label style="display:flex;align-items:center;gap:8px;margin-top:12px;font-size:14px;opacity:1"><input type="checkbox" id="swl-rm" checked style="width:auto"> Remember me on this device</label>
        <button class="btn" style="width:100%;margin-top:14px" type="submit" id="swl-go"></button>
        <div class="err" id="swl-e" role="alert"></div>
        <p class="note" id="swl-fpw"><button type="button" class="link" id="swl-fp">Forgot password?</button></p>
      </form>`);
    const $m = (s) => m.querySelector(s), pw = $m("#swl-pw");
    const paint = () => {
      $m("#swl-t").textContent = signup ? "Create your Swipit account" : "Log in to Swipit";
      $m("#swl-s").textContent = signup ? "Free. Add your cards and Swipit picks the best one for every payment." : "Welcome back.";
      $m("#swl-tl").className = "btn" + (signup ? " g" : ""); $m("#swl-ts").className = "btn" + (signup ? "" : " g");
      $m("#swl-tl").setAttribute("aria-selected", String(!signup)); $m("#swl-ts").setAttribute("aria-selected", String(signup));
      $m("#swl-nmw").hidden = !signup; $m("#swl-hint").hidden = !signup; $m("#swl-fpw").hidden = signup;
      pw.autocomplete = signup ? "new-password" : "current-password";
      $m("#swl-go").textContent = signup ? "Create account" : "Log in";
      $m("#swl-gt").textContent = signup ? "Sign up with Google" : "Continue with Google";
      $m("#swl-e").textContent = "";
    };
    $m("#swl-tl").onclick = () => { signup = false; paint(); };
    $m("#swl-ts").onclick = () => { signup = true; paint(); };
    $m("#swl-fp").onclick = () => { const em = $m("#swl-em").value.trim(); m.remove(); openForgot(em); };
    $m("#swl-eye").onclick = () => { const show = pw.type === "password"; pw.type = show ? "text" : "password"; $m("#swl-eye").textContent = show ? "Hide" : "Show"; };
    // Google blocks its sign-in page inside phone-app web views, so the button shows on the website only.
    if (document.documentElement.classList.contains("app")) $m("#swl-gw").hidden = true;
    $m("#swl-g").onclick = () => { $m("#swl-gt").textContent = "Opening Google…"; };
    paint();
    $m("#swl-em").focus();
    $m("#swl-f").onsubmit = (e) => { e.preventDefault(); busy($m("#swl-go"), async () => {
      $m("#swl-e").textContent = "";
      const body = { email: $m("#swl-em").value.trim(), password: pw.value, remember: $m("#swl-rm").checked };
      if (signup) body.fullName = $m("#swl-nm2").value.trim();
      try {
        const r = await api(signup ? "/auth/signup" : "/auth/login", { method: "POST", body });
        if (r.needsConfirmation) { $m("#swl-e").textContent = r.message; signup = false; paint(); $m("#swl-e").textContent = r.message; return; }
        m.remove(); await load(true);
        toastMsg(signup ? "Welcome to Swipit!" : "You're logged in");
        if (L.me && !L.me.cards.length) openAccount(true);
      } catch (err) { $m("#swl-e").textContent = err.message; }
    }); };
  }

  const pwField = (id, label, ac) => `<label for="${id}">${label}</label><input id="${id}" type="password" autocomplete="${ac}" required minlength="8" maxlength="72">`;

  function openForgot(email) {
    const m = modal(`<h3>Reset your password</h3><p class="mut">Enter your account email and we'll send you a link to set a new password.</p>
      <form id="swl-ff"><label for="swl-fe">Email</label><input id="swl-fe" type="email" autocomplete="email" required maxlength="254" value="${h(email || "")}">
      <button class="btn" style="width:100%;margin-top:14px" type="submit">Send reset link</button><div class="err" id="swl-fx" role="alert"></div>
      <p class="note"><button type="button" class="link" id="swl-fb">Back to log in</button></p></form>`);
    m.querySelector("#swl-fb").onclick = () => { m.remove(); openLogin(); };
    m.querySelector("#swl-ff").onsubmit = (e) => { e.preventDefault(); busy(e.target.querySelector("button[type=submit]"), async () => {
      const out = m.querySelector("#swl-fx"); out.textContent = "";
      try { const r = await api("/auth/forgot", { method: "POST", body: { email: m.querySelector("#swl-fe").value.trim() } }); out.style.color = "inherit"; out.textContent = r.message; }
      catch (err) { out.style.color = ""; out.textContent = err.message; }
    }); };
  }

  function openReset(token) {
    const m = modal(`<h3>Choose a new password</h3><p class="mut">At least 8 characters, with a letter and a number.</p>
      <form id="swl-rf">${pwField("swl-rp1", "New password", "new-password")}${pwField("swl-rp2", "Type it again", "new-password")}
      <button class="btn" style="width:100%;margin-top:14px" type="submit">Save new password</button><div class="err" id="swl-rx" role="alert"></div></form>`);
    m.querySelector("#swl-rf").onsubmit = (e) => { e.preventDefault(); busy(e.target.querySelector("button"), async () => {
      const a = m.querySelector("#swl-rp1").value, b = m.querySelector("#swl-rp2").value, out = m.querySelector("#swl-rx");
      if (a !== b) { out.textContent = "The two passwords don't match."; return; }
      try { await api("/auth/reset", { method: "POST", body: { accessToken: token, password: a } }); m.remove(); toastMsg("Password changed. Please log in."); openLogin(); }
      catch (err) { out.textContent = err.message; }
    }); };
  }

  function openPassword() {
    const m = modal(`<h3>Change password</h3>
      <form id="swl-cf">${pwField("swl-cp0", "Current password", "current-password")}${pwField("swl-cp1", "New password", "new-password")}${pwField("swl-cp2", "Type the new password again", "new-password")}
      <p class="note">At least 8 characters, with a letter and a number.</p>
      <button class="btn" style="width:100%;margin-top:14px" type="submit">Change password</button><div class="err" id="swl-cx" role="alert"></div></form>`);
    m.querySelector("#swl-cf").onsubmit = (e) => { e.preventDefault(); busy(e.target.querySelector("button"), async () => {
      const out = m.querySelector("#swl-cx"), n1 = m.querySelector("#swl-cp1").value;
      if (n1 !== m.querySelector("#swl-cp2").value) { out.textContent = "The two new passwords don't match."; return; }
      try { await api("/auth/password", { method: "POST", body: { currentPassword: m.querySelector("#swl-cp0").value, newPassword: n1 } }); m.remove(); toastMsg("Password changed"); }
      catch (err) { out.textContent = err.message; }
    }); };
  }

  async function logout() { try { await api("/auth/logout", { method: "POST", body: {} }); } catch {} location.hash = "home"; location.reload(); }

  /* ---------- account panel ---------- */
  async function getCatalog() { if (!L.catalog) L.catalog = (await api("/catalog")).cards; return L.catalog; }

  async function openAccount(focusAdd) {
    const me = L.me, cat = await getCatalog();
    const cards = me.cards.map((c) => `<div class="li2"><div><b>${h(c.card ? c.card.issuer + " " + c.card.name : c.catalogId)}</b>
      <div class="mut" style="font-size:12px">${[c.nickname, c.last4 ? "•••• " + c.last4 : "", c.dueDay ? "bill due on day " + c.dueDay : ""].filter(Boolean).map(h).join(" · ") || "&nbsp;"}</div></div>
      <button class="link" data-del="${h(c.id)}">Remove</button></div>`).join("") || `<p class="mut">No cards yet. Add the cards you own so Swipit can pick the best one for each payment.</p>`;
    const m = modal(`<h3>My profile</h3><p class="mut" style="font-size:13px">${h(me.user.email)}</p>
      <form id="swl-pf"><div class="row2"><div><label for="swl-nm">Name</label><input id="swl-nm" maxlength="80" value="${h(me.profile.fullName)}"></div>
      <div><label for="swl-ct">City</label><input id="swl-ct" maxlength="60" value="${h(me.profile.city)}"></div></div>
      <button class="btn g" style="margin-top:10px" type="submit">Save profile</button></form>
      <h3 style="margin-top:22px">My cards</h3><div id="swl-cards">${cards}</div>
      <form id="swl-af"><label for="swl-cs">Add a card</label><select id="swl-cs" required><option value="">Choose your card…</option>
      ${cat.map((c) => `<option value="${h(c.id)}">${h(c.issuer + " " + c.name)}</option>`).join("")}</select>
      <div class="row2"><div><label for="swl-nn">Nickname (optional)</label><input id="swl-nn" maxlength="40"></div>
      <div><label for="swl-l4">Last 4 digits (optional)</label><input id="swl-l4" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" autocomplete="off"></div></div>
      <div class="row2"><div><label for="swl-lm">Credit limit ₹ (optional)</label><input id="swl-lm" inputmode="numeric" maxlength="9"></div>
      <div><label for="swl-dd">Bill due day (optional)</label><input id="swl-dd" inputmode="numeric" maxlength="2" placeholder="1–31"></div></div>
      <button class="btn" style="width:100%;margin-top:14px" type="submit">Add card</button>
      <p class="note">Swipit never asks for your full card number, CVV or OTP. Reward rates are estimates.</p><div class="err" id="swl-ae" role="alert"></div></form>
      <h3 style="margin-top:22px">Bill reminders</h3><p class="mut" style="font-size:13px">Get a notification 3 days before a card bill is due (needs a bill due day on the card).</p>
      <button class="btn g" id="swl-push" type="button">${L.config.vapidPublicKey ? "Turn on reminders" : "Reminders not available yet"}</button>
      <div class="row" style="margin-top:22px;gap:16px;flex-wrap:wrap"><button class="link" id="swl-pw2" type="button">Change password</button>${me.user.isAdmin ? '<a class="link" href="/admin.html">Admin page</a>' : ""}<button class="link" id="swl-out" type="button">Log out</button></div>`);
    m.querySelector("#swl-pf").onsubmit = (e) => { e.preventDefault(); busy(e.target.querySelector("button"), async () => {
      try { await api("/me", { method: "PUT", body: { fullName: m.querySelector("#swl-nm").value, city: m.querySelector("#swl-ct").value } }); await load(true); toastMsg("Profile saved"); }
      catch (err) { toastMsg(err.message); }
    }); };
    m.querySelector("#swl-af").onsubmit = (e) => { e.preventDefault(); busy(e.target.querySelector("button"), async () => {
      const v = (id) => m.querySelector(id).value.trim();
      try {
        await api("/cards", { method: "POST", body: { catalogId: v("#swl-cs"), nickname: v("#swl-nn"), last4: v("#swl-l4"), creditLimit: v("#swl-lm") ? Number(v("#swl-lm").replace(/[,\s]/g, "")) : null, dueDay: v("#swl-dd") ? Number(v("#swl-dd")) : null } });
        m.remove(); await load(true); toastMsg("Card added"); openAccount();
      } catch (err) { m.querySelector("#swl-ae").textContent = err.message; }
    }); };
    m.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Remove this card from Swipit?")) return;
      try { await api("/cards/" + encodeURIComponent(b.dataset.del), { method: "DELETE" }); m.remove(); await load(true); toastMsg("Card removed"); openAccount(); }
      catch (err) { toastMsg(err.message); }
    }));
    const pb = m.querySelector("#swl-push");
    pb.disabled = !L.config.vapidPublicKey;
    pb.onclick = () => busy(pb, enablePush);
    m.querySelector("#swl-out").onclick = logout;
    m.querySelector("#swl-pw2").onclick = () => { m.remove(); openPassword(); };
    if (focusAdd) m.querySelector("#swl-cs").focus();
  }

  async function enablePush() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return toastMsg("This browser doesn't support notifications.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return toastMsg("Notifications are blocked for this site.");
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const k = L.config.vapidPublicKey, raw = atob((k + "=".repeat((4 - (k.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
    await api("/push/subscribe", { method: "POST", body: sub.toJSON() });
    toastMsg("Bill reminders are on");
  }

  /* ---------- put live data into the existing app ---------- */
  const ord = (n) => n + (n % 10 == 1 && n != 11 ? "st" : n % 10 == 2 && n != 12 ? "nd" : n % 10 == 3 && n != 13 ? "rd" : "th");
  const dayLabel = (iso) => {
    const d = new Date(iso), t = new Date(), y = new Date(Date.now() - 864e5);
    if (d.toDateString() === t.toDateString()) return "Today";
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
  };

  function apply(me, txs) {
    try { USER = me.profile.fullName || me.user.email.split("@")[0]; USER_EMAIL = me.user.email; } catch (e) {}
    const live = me.cards.filter((c) => c.card).map((c) => ({
      id: c.id, k: c.card.skin, n: c.card.network, brand: c.card.issuer.toUpperCase(), tier: c.nickname || c.card.name,
      num: "•••• •••• •••• " + (c.last4 || "••••"), exp: "••/••", cid: "•••",
      r: Object.assign({}, c.card.rates), bal: 0, lim: c.creditLimit || 0, due: c.dueDay ? ord(c.dueDay) + " monthly" : "—", live: true,
    }));
    if (live.length && typeof CARDS !== "undefined") {
      const named = me.cards.filter((c) => c.card);
      if (window.SWX_LIVE) live.forEach((c, i) => window.SWX_LIVE.register(c.id, c.k, named[i].card.issuer + " " + named[i].card.name));
      CARDS.splice(0, CARDS.length, ...live);
      if (window.SWX_LIVE) { window.SWX_LIVE.prune(live.map((c) => c.id)); window.SWX_LIVE.select(live[0].id); }
    }
    if (typeof S !== "undefined") {
      S.saved = me.summary.saved;
      const list = txs.map((t) => [t.merchant, t.category, Number(t.amount), dayLabel(t.occurred_at)]);
      S.tx.splice(0, S.tx.length, ...list);
      hookTx();
    }
    if (typeof route === "function") route();
    dueAlerts(me);
  }

  // Bill-due alerts in the Notifications section (3 days ahead, once per card per month).
  function dueAlerts(me) {
    if (!window.SWX_LIVE || !window.SWX_LIVE.notify) return;
    if (!L.cleaned) { L.cleaned = true; window.SWX_LIVE.keepLive(); }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    for (const c of me.cards) {
      if (!c.dueDay || !c.card) continue;
      const daysIn = (y, mo) => new Date(y, mo + 1, 0).getDate();
      const onDay = (y, mo) => new Date(y, mo, Math.min(c.dueDay, daysIn(y, mo)));
      let due = onDay(today.getFullYear(), today.getMonth());
      if (due < today) due = onDay(today.getFullYear(), today.getMonth() + 1);
      const days = Math.round((due - today) / 864e5), key = "swl-due:" + c.id + ":" + due.toISOString().slice(0, 10);
      if (days > 3 || localStorage.getItem(key)) continue;
      localStorage.setItem(key, "1");
      const name = c.nickname || c.card.issuer + " " + c.card.name;
      window.SWX_LIVE.notify({ type: "bill", sev: 1, live: true, route: "bills",
        title: days === 0 ? name + " bill is due today" : name + " bill due in " + days + (days === 1 ? " day" : " days"),
        body: "Due on " + due.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ". Pay the full amount on time to avoid interest." });
    }
  }

  // Payments made in the app call S.tx.unshift(...); save each one to the server.
  let hooked = false, lastSaved = 0;
  function hookTx() {
    lastSaved = S.saved;
    if (hooked) return;
    hooked = true;
    const orig = S.tx.unshift;
    S.tx.unshift = function (...items) {
      const res = orig.apply(this, items);
      if (L.me) for (const t of items) {
        if (!Array.isArray(t) || !Number(t[2])) continue;
        const saved = Math.max(0, Math.min(Math.abs(Number(t[2])), S.saved - lastSaved));
        lastSaved = S.saved;
        api("/transactions", { method: "POST", body: { merchant: String(t[0]).slice(0, 80), category: String(t[1]).slice(0, 30), amount: Number(t[2]), saved } })
          .catch(() => toastMsg("Couldn't save that payment to your account"));
      }
      return res;
    };
  }

  async function load(force) {
    try {
      const [me, tx] = await Promise.all([api("/me"), api("/transactions")]);
      L.me = me;
      apply(me, tx.transactions);
    } catch (e) {
      L.me = null;
      if (force && e.status !== 401) toastMsg(e.message);
    }
    setPill();
  }

  // other scripts (flight booking) can open the login window
  window.swipitLogin = (mode) => openLogin(mode);

  // "+ Link new card" opens the real form when logged in.
  window.addCard = function () { if (L.me) openAccount(true); else if (L.config && L.config.accounts) openLogin(); else if (L.demoAddCard) L.demoAddCard(); };

  (async () => {
    const hp = new URLSearchParams((location.hash || "").replace(/^#/, ""));
    let resetToken = null;
    if (hp.get("type") === "recovery" && hp.get("access_token")) resetToken = hp.get("access_token");
    const via = hp.get("login");
    if (via) {
      history.replaceState(null, "", location.pathname + location.search + "#home");
      if (typeof route === "function") route();
      if (via === "failed") setTimeout(() => toastMsg("Google sign-in didn't finish. Please try again."), 600);
    }
    if (resetToken || hp.get("error_description")) {
      const msg = hp.get("error_description");
      history.replaceState(null, "", location.pathname + "#home");
      if (typeof route === "function") route();
      if (msg) setTimeout(() => toastMsg(msg.includes("expired") ? "That reset link has expired. Ask for a new one." : msg), 600);
    }
    try { L.config = await api("/config"); } catch { return; }
    if (resetToken) setTimeout(() => openReset(resetToken), 400);
    if (!L.config.accounts) return;
    await load(false);
    if (via === "google" && L.me) { toastMsg("You're logged in with Google"); if (!L.me.cards.length) openAccount(true); }
  })();
})();
