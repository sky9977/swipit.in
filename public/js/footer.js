/* Swipit · Footer. A big, roomy footer at the bottom of every page:
   1. a short brief about Swipit,
   2. how the website keeps people safe (only things the site really does),
   3. every page link, grouped, plus the social links (Instagram, LinkedIn, GitHub). */
(function () {
  "use strict";

  // Social links. Paste the full address between the quotes; an empty one shows as "Coming soon".
  var SOCIAL = {
    instagram: "https://www.instagram.com/swipit.in/",
    linkedin: "https://www.linkedin.com/company/swipitxyz",
    github: "https://github.com/sky9977/swipit.in"
  };

  var ICON = {
    instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17.3" cy="6.7" r="1.2" fill="currentColor"/></svg>',
    linkedin: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7.5 10.5v6M7.5 7.6v.1M11 16.5v-6m0 2.6c0-1.6 1-2.7 2.5-2.7s2.5 1 2.5 2.7v3.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    github: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.2a9.8 9.8 0 0 0-3.1 19.1c.5.1.7-.2.7-.5v-1.7c-2.7.6-3.3-1.3-3.3-1.3-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.5-1.1-4.5-4.8 0-1.1.4-1.9 1-2.6-.1-.3-.4-1.3.1-2.6 0 0 .8-.3 2.7 1a9.3 9.3 0 0 1 4.9 0c1.9-1.3 2.7-1 2.7-1 .5 1.3.2 2.3.1 2.6.6.7 1 1.6 1 2.6 0 3.8-2.3 4.6-4.5 4.8.4.3.7.9.7 1.8v2.7c0 .3.2.6.7.5A9.8 9.8 0 0 0 12 2.2z"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    card: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 9.5h18M7 15h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    pay: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7.5 3v5.5c0 4.6-3.1 8.2-7.5 9.5-4.4-1.3-7.5-4.9-7.5-9.5V6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M8.8 12.2l2.2 2.2 4.3-4.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    key: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M11 12l8-8m-3 3l2.5 2.5M14 9l2 2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    db: '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="6" rx="7.5" ry="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>'
  };

  // Only what the website really does today.
  var SAFE = [
    ["lock", "Encrypted, every time", "Swipit only opens over HTTPS. Browsers are told to never use a plain, unencrypted connection for a full year (HSTS), so your connection can't be quietly downgraded."],
    ["card", "We never ask for your full card number, CVV or OTP", "Cards are saved by name, with the last four digits at most, so there is nothing stored that could be used to make a payment."],
    ["pay", "Payments handled by Razorpay", "Payments on Swipit go through Razorpay: your card or UPI details are typed into Razorpay's secure checkout and never touch Swipit's servers. Each payment's digital signature is checked before a ticket is issued, and if a booking fails, the money is refunded automatically."],
    ["key", "Safe sign-in", "Passwords are stored scrambled (hashed) by our sign-in provider, Supabase; we never see them. Google sign-in uses a one-time code check (PKCE). Your session is kept in secure cookies that page scripts can't read."],
    ["db", "Only you can see your data", "Every account is walled off in the database (row-level security): your cards, bookings and history can only be read by you."],
    ["eye", "Built-in browser protections", "A content security policy blocks unknown scripts, other sites can't frame Swipit to trick your clicks, and the camera and microphone work only when you allow them. Camera frames are read on your device and never uploaded."]
  ];

  var COLS = [
    ["Explore", [["home", "Home"], ["apps", "All apps"], ["cards", "My cards"], ["rewards", "Rewards"], ["shop", "Shop"], ["bills", "Bills"]]],
    ["Travel", [["flights", "Flights"], ["hotels", "Hotels"], ["trips", "Trips"]]],
    ["Smart tools", [["assistant", "Swiype"], ["advisor", "Card advisor"], ["loyalty", "Loyalty and points"], ["guard", "Token guard"]]],
    ["Company", [["blog", "Blog"], ["help", "Help"], ["terms", "Terms"], ["privacy", "Privacy"], ["security", "Security"]]]
  ];

  var css = document.createElement("style");
  css.textContent =
    "footer.sf{display:block;max-width:none!important;width:auto;margin:260px 0 0;padding:0;border:0!important;color:rgba(235,235,245,.74);font-size:15px;line-height:1.6;position:relative;z-index:2;isolation:isolate;min-height:100vh;min-height:100svh;display:flex;flex-direction:column;justify-content:center;background:#000;background-image:radial-gradient(90% 50% at 50% 38%,rgba(255,255,255,.05),rgba(255,255,255,0) 70%)}" +
    // the page melts into black over a tall, eased fade just above the footer, so there is no sudden colour change
    "footer.sf:before{content:'';position:absolute;left:0;right:0;bottom:100%;height:260px;pointer-events:none;background:linear-gradient(180deg,rgba(0,0,0,0) 0%,rgba(0,0,0,.08) 18%,rgba(0,0,0,.22) 35%,rgba(0,0,0,.42) 52%,rgba(0,0,0,.64) 68%,rgba(0,0,0,.84) 84%,#000 100%)}" +
    // full width even when the page content is narrower, and no animation of any kind inside the footer
    "footer.sf{margin-left:calc(50% - 50vw)!important;margin-right:calc(50% - 50vw)!important}" +
    "footer.sf,footer.sf *,footer.sf *:before,footer.sf *:after{animation:none!important;transition:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}" +
    ".sf-in{width:min(1120px,calc(100% - 40px));margin:0 auto;padding:clamp(44px,6vw,72px) 0 calc(48px + env(safe-area-inset-bottom,0px))}" +
    ".sf-panel{padding:0;background:none;border:0}" +
    ".sf h2,.sf h3,.sf h4{color:#fff;margin:0}" +
    ".sf a{color:inherit;text-decoration:none;cursor:pointer;margin:0}" +
    ".sf a:hover{color:#fff}.sf a:focus-visible{outline:2px solid #fff;outline-offset:3px;border-radius:6px}" +
    // 1 · the brief
    ".sf-top{display:grid;grid-template-columns:1fr 1.4fr;gap:clamp(24px,4vw,56px);align-items:start}" +
    ".sf-name{font:800 clamp(34px,4.2vw,48px)/1 Sora,system-ui,sans-serif;letter-spacing:-.04em;color:#fff}" +
    ".sf-tag{margin-top:8px;font:600 15px/1.3 Sora,system-ui,sans-serif;color:rgba(255,255,255,.9)}" +
    ".sf-brief p{margin:0 0 10px;font-size:14.5px}" +
    ".sf-note{display:inline-block;margin-top:4px;padding:6px 12px;border-radius:99px;font-size:12.5px;color:rgba(235,235,245,.8);background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1)}" +
    ".sf-hr{height:1px;margin:clamp(32px,4vw,48px) 0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.16),transparent);border:0}" +
    // 2 · security
    ".sf-sec-h{display:flex;justify-content:space-between;align-items:end;gap:16px;flex-wrap:wrap;margin-bottom:18px}" +
    ".sf-sec-h h3{font:700 clamp(18px,1.8vw,21px)/1.2 Sora,system-ui,sans-serif;letter-spacing:-.02em}" +
    ".sf-sec-h p{margin:4px 0 0;max-width:520px;font-size:13.5px}" +
    ".sf-sec{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}" +
    ".sf-s{padding:16px;border-radius:16px;background:linear-gradient(180deg,#111114,#08080a);border:1px solid rgba(255,255,255,.08);box-shadow:inset 0 1px 0 rgba(255,255,255,.07)}" +
    ".sf-s svg{width:20px;height:20px;color:#fff;display:block;margin-bottom:10px}" +
    ".sf-s h4{font:650 14.5px/1.35 system-ui,sans-serif;margin-bottom:6px}" +
    ".sf-s p{margin:0;font-size:13px;line-height:1.55}" +
    // 3 · links + social
    ".sf-links{display:grid;grid-template-columns:repeat(4,1fr) 1.3fr;gap:28px}" +
    ".sf-col h4{font:600 12px/1 system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:rgba(235,235,245,.5);margin-bottom:18px}" +
    ".sf-col ul{list-style:none;margin:0;padding:0;display:grid;gap:12px}" +
    ".sf-col a{font-size:14.5px}" +
    ".sf-soc{display:grid;gap:10px}" +
    ".sf-sl{display:flex;align-items:center;gap:12px;padding:11px 14px;border-radius:14px;background:linear-gradient(180deg,#111114,#08080a);border:1px solid rgba(255,255,255,.09);color:#fff!important;font-weight:600}" +
    ".sf-sl svg{width:22px;height:22px;flex:none}" +
    ".sf-sl small{margin-left:auto;font-weight:500;font-size:12px;color:rgba(235,235,245,.5)}" +
    "a.sf-sl:hover{background:#17171b}" +
    ".sf-sl[aria-disabled=true]{opacity:.55;cursor:default}" +
    // bottom line
    ".sf-bot{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-top:clamp(40px,6vw,64px);padding-top:24px;border-top:1px solid rgba(255,255,255,.08);font-size:13px;color:rgba(235,235,245,.5)}" +
    "@media (max-width:980px){.sf-sec{grid-template-columns:1fr 1fr}.sf-links{grid-template-columns:repeat(2,1fr)}.sf-soc-col{grid-column:1/-1}}" +
    "@media (max-width:720px){.sf-top{grid-template-columns:1fr}.sf-sec{grid-template-columns:1fr}}" +
    "@media (max-width:420px){.sf-links{gap:24px 16px}}";
  document.head.appendChild(css);

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  function social(key, label) {
    var url = SOCIAL[key];
    if (url) return '<a class="sf-sl" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + ICON[key] + label + '<small>Open ↗</small></a>';
    return '<span class="sf-sl" aria-disabled="true">' + ICON[key] + label + '<small>Coming soon</small></span>';
  }

  window.swFooter = function () {
    var year = new Date().getFullYear();
    return '<footer class="sf" aria-label="Site footer"><div class="sf-in"><div class="sf-panel">' +
      '<div class="sf-top"><div><div class="sf-name">Swipit</div><div class="sf-tag">Every swipe, smarter.</div></div>' +
      '<div class="sf-brief"><p>Swipit keeps all your credit cards in one place and tells you which card to use for every payment, so each swipe earns the most rewards, points and savings.</p>' +
      '<p>Pay bills, book flights and hotels, shop, track loyalty points and ask Swiype, our assistant, anything about your cards, all from one app.</p>' +
      '<span class="sf-note">Early access: some screens use demo data while we launch.</span></div></div>' +
      '<hr class="sf-hr">' +
      '<div class="sf-sec-h"><div><h3>How Swipit keeps you safe</h3><p>Plain answers about what protects your account, your cards and your payments.</p></div>' +
      '<a onclick="go(\'security\')" style="font-weight:600;color:#fff">Read the security page →</a></div>' +
      '<div class="sf-sec">' + SAFE.map(function (s) { return '<div class="sf-s">' + ICON[s[0]] + '<h4>' + esc(s[1]) + '</h4><p>' + esc(s[2]) + '</p></div>'; }).join("") + '</div>' +
      '<hr class="sf-hr">' +
      '<nav class="sf-links" aria-label="Footer">' +
      COLS.map(function (c) {
        return '<div class="sf-col"><h4>' + esc(c[0]) + '</h4><ul>' + c[1].map(function (l) { return '<li><a href="#' + l[0] + '">' + esc(l[1]) + '</a></li>'; }).join("") + '</ul></div>';
      }).join("") +
      '<div class="sf-col sf-soc-col"><h4>Follow Swipit</h4><div class="sf-soc">' + social("instagram", "Instagram") + social("linkedin", "LinkedIn") + social("github", "GitHub") + '</div></div>' +
      '</nav>' +
      '<div class="sf-bot"><span>© ' + year + ' Swipit. All rights reserved.</span><span><a href="https://swipit.in/">swipit.in</a></span></div>' +
      '</div></div></footer>';
  };

  // the page may already be on screen with the old footer: swap it in once
  function swap() {
    var old = document.querySelector("#app footer:not(.sf)");
    if (old) old.outerHTML = window.swFooter();
  }
  swap();
  addEventListener("load", swap);

  // Gentle glide: when you stop scrolling DOWN while the footer is only partly on screen,
  // the page glides on its own until the footer fills the whole screen. Scrolling up is never pulled.
  var lastY = window.scrollY, dir = 0, timer = 0, gliding = false, touching = false;
  var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function settle() {
    timer = 0;
    if (gliding || touching || still || dir <= 0) return;
    var f = document.querySelector("#app footer.sf");
    if (!f) return;
    var top = f.getBoundingClientRect().top, h = window.innerHeight;
    if (top > 2 && top < h * 0.7) {
      gliding = true;
      window.scrollTo({ top: Math.round(window.scrollY + top), behavior: "smooth" });
      setTimeout(function () { gliding = false; }, 900);
    }
  }
  addEventListener("scroll", function () {
    var y = window.scrollY;
    if (y !== lastY) dir = y > lastY ? 1 : -1;
    lastY = y;
    if (gliding) return;
    clearTimeout(timer); timer = setTimeout(settle, 160);
  }, { passive: true });
  addEventListener("touchstart", function () { touching = true; }, { passive: true });
  addEventListener("touchend", function () { touching = false; clearTimeout(timer); timer = setTimeout(settle, 220); }, { passive: true });
  addEventListener("hashchange", function () { dir = 0; });
})();
