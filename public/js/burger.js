/* Swipit · Burger menu. On every page: the plain "Swipit" name in the top-left corner with a round ☰ button
   just below it. Tapping ☰ opens a glass menu with every page link and tool (built fresh from the bar each
   time, so badges and the current page stay correct); while it is open, the name shows at the top of the
   menu instead of on the page. */
(function () {
  "use strict";
  var nav = document.getElementById("nav");
  if (!nav) return;

  var css = document.createElement("style");
  css.textContent =
    // every page: the plain "Swipit" name in the top-left corner, with the round ☰ button just below it
    // other pages: no bar behind them
    "body:not(.lnd) nav.top#nav{left:max(16px,env(safe-area-inset-left,0px));top:var(--bg-top,calc(14px + env(safe-area-inset-top,0px)));transform:none;width:auto;max-width:none;padding:0;pointer-events:none;flex-direction:column;align-items:flex-start;gap:8px;" +
    "background:transparent!important;border-color:transparent!important;box-shadow:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}" +
    "body:not(.lnd) nav.top#nav:before,body:not(.lnd) nav.top#nav:after{display:none!important}" +
    "body:not(.lnd) nav.top#nav>:not(.bg-btn):not(.bg-name){display:none!important}" +
    "body:not(.lnd) nav.top#nav>.bg-btn,body:not(.lnd) nav.top#nav>.bg-name{pointer-events:auto}" +
    // phones (website, not the Android/iPhone app): no Home/Apps/Travel/Swiype/Pay/Me tab bar, ☰ is the menu
    "html:not(.app) #tabs{display:none!important}" +
    // no sliding when the position changes, but still fades/slides away on scroll
    "body:not(.lnd) nav.top#nav{transition:translate .35s cubic-bezier(.2,.8,.2,1),opacity .35s ease!important}" +
    // front page: same corner layout; the old name-with-logo button is replaced by the plain name
    "nav.top#nav>.bg-btn{display:none}body.lnd nav.top#nav>.bg-btn,body:not(.lnd) nav.top#nav>.bg-btn{display:grid}" +
    "body.lnd nav.top#nav>.lhome{display:none!important}" +
    // front page too: the name and ☰ stay in the corner while you read, hide while moving down the page,
    // and come back as soon as you move up (same as every other page)
    "body.lnd nav.top#nav{position:fixed}" +
    "body.lnd nav.top#nav.nav-up{translate:0 -140px}" +
    // while hidden they can't be tapped by accident
    "nav.top#nav.nav-up>*{pointer-events:none!important}" +
    "body.lnd nav.top#nav>.bg-name{position:absolute;left:max(16px,env(safe-area-inset-left,0px));top:4px;pointer-events:auto}" +
    "body.lnd nav.top#nav>.bg-btn{position:absolute;left:max(16px,env(safe-area-inset-left,0px));top:38px;pointer-events:auto}" +
    // the name: plain text, no logo
    ".bg-name{display:block;margin:0;padding:2px 1px;border:0;background:none;cursor:pointer;color:#fff;font:700 20px/1.1 Sora,system-ui,sans-serif;letter-spacing:-.02em;text-shadow:0 2px 14px rgba(0,0,0,.55);transition:opacity .2s ease}" +
    ".bg-name:focus-visible{outline:2px solid #fff;outline-offset:3px;border-radius:6px}" +
    // while the menu is open the name moves into the menu, so it leaves the page
    "body.bg-open .bg-name{opacity:0;pointer-events:none!important}" +
    "#bgMenu .bg-title{margin:2px 6px 14px;color:#fff;font:700 22px/1.1 Sora,system-ui,sans-serif;letter-spacing:-.02em}" +
    ".bg-btn{width:44px;height:44px;border-radius:50%;place-items:center;cursor:pointer;color:#fff;padding:0;flex:none;" +
    "background:rgba(22,22,28,.55);-webkit-backdrop-filter:blur(20px) saturate(170%);backdrop-filter:blur(20px) saturate(170%);border:1px solid rgba(255,255,255,.16);box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 8px 24px rgba(0,0,0,.3)}" +
    "html.phone .bg-btn{background:rgba(22,22,28,.92);-webkit-backdrop-filter:none;backdrop-filter:none}" +
    ".bg-btn:focus-visible{outline:2px solid #fff;outline-offset:2px}" +
    ".bg-btn i{display:block;width:18px;height:2px;border-radius:2px;background:currentColor;position:relative;transition:background .2s}" +
    ".bg-btn i:before,.bg-btn i:after{content:'';position:absolute;left:0;width:18px;height:2px;border-radius:2px;background:currentColor;transition:transform .25s cubic-bezier(.2,.8,.2,1)}" +
    ".bg-btn i:before{top:-6px}.bg-btn i:after{top:6px}" +
    ".bg-btn[aria-expanded=true] i{background:transparent}.bg-btn[aria-expanded=true] i:before{transform:translateY(6px) rotate(45deg)}.bg-btn[aria-expanded=true] i:after{transform:translateY(-6px) rotate(-45deg)}" +
    // the menu
    "#bgMenu{position:fixed;z-index:60;left:max(16px,env(safe-area-inset-left,0px));width:min(360px,calc(100vw - 24px));max-height:calc(100svh - 110px);overflow:auto;" +
    "padding:14px;border-radius:24px;color:#f5f5f7;background:rgba(22,22,28,.72);-webkit-backdrop-filter:blur(24px) saturate(170%);backdrop-filter:blur(24px) saturate(170%);" +
    "border:1px solid rgba(255,255,255,.14);box-shadow:0 20px 50px rgba(0,0,0,.45);transform-origin:top left;animation:bgIn .22s cubic-bezier(.2,.8,.2,1)}" +
    "html.phone #bgMenu{background:rgba(20,20,26,.96);-webkit-backdrop-filter:none;backdrop-filter:none}" +
    "@keyframes bgIn{from{opacity:0;transform:translateY(-8px) scale(.97)}}" +
    "#bgMenu h5{margin:4px 6px 8px;font:600 11px system-ui;letter-spacing:.08em;text-transform:uppercase;color:rgba(235,235,245,.5)}" +
    "#bgMenu .bg-pages{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:12px}" +
    "#bgMenu a{display:flex;align-items:center;gap:10px;padding:11px 12px;border-radius:14px;color:inherit;text-decoration:none;font:500 15px system-ui;cursor:pointer;position:relative;background:rgba(255,255,255,.04)}" +
    "#bgMenu a:hover,#bgMenu a:focus-visible{background:rgba(255,255,255,.1);outline:none}" +
    "#bgMenu a.on{background:rgba(255,255,255,.14);font-weight:600}" +
    "#bgMenu .bg-tools a{background:none;padding:9px 10px}" +
    "#bgMenu a svg{width:20px;height:20px;flex:none}" +
    "#bgMenu .bdg{position:static;margin-left:auto;min-width:20px;height:20px;padding:0 6px;border-radius:99px;font:700 11px system-ui;display:inline-grid;place-items:center;background:#ff3b30;color:#fff}" +
    // narrow screens: a few decorations spill past the right edge, which made the page wider than the phone
    // (and pushed the bar off-screen). Clip that spill so the page is exactly as wide as the screen.
    "@media (max-width:860px){html,body{overflow-x:clip}}" +
    "@media (prefers-reduced-motion:reduce){#bgMenu{animation:none}.bg-btn i:before,.bg-btn i:after{transition:none}}";
  document.head.appendChild(css);

  var btn = document.createElement("button");
  btn.type = "button"; btn.className = "bg-btn";
  btn.setAttribute("aria-label", "Menu"); btn.setAttribute("aria-expanded", "false"); btn.setAttribute("aria-controls", "bgMenu");
  btn.innerHTML = "<i></i>";
  nav.appendChild(btn);

  var name = document.createElement("button");
  name.type = "button"; name.className = "bg-name"; name.textContent = "Swipit";
  name.setAttribute("aria-label", "Swipit");
  // on the front page it enters the app (like before); on other pages it goes back to the front page
  name.addEventListener("click", function (e) {
    e.stopPropagation();
    location.hash = document.body.classList.contains("lnd") ? "#home" : "#landing";
  });
  nav.insertBefore(name, btn);

  var menu = null;
  function item(src, label) {
    var a = document.createElement("a");
    if (src.getAttribute("href")) a.href = src.getAttribute("href");
    if (src.getAttribute("onclick")) a.setAttribute("onclick", src.getAttribute("onclick"));
    if (src.dataset.p) a.dataset.p = src.dataset.p;
    if (src.classList.contains("on")) { a.className = "on"; a.setAttribute("aria-current", "page"); }
    var svg = src.querySelector("svg");
    if (svg) a.appendChild(svg.cloneNode(true));
    var t = document.createElement("span"); t.textContent = label; a.appendChild(t);
    var b = src.querySelector(".bdg");
    if (b && b.textContent.trim() && getComputedStyle(b).display !== "none") { var bb = b.cloneNode(true); bb.removeAttribute("id"); a.appendChild(bb); }
    if (!a.href && !a.getAttribute("onclick")) return null;
    a.addEventListener("click", function () { setTimeout(close, 0); });
    return a;
  }
  function build() {
    var m = document.createElement("div");
    m.id = "bgMenu"; m.setAttribute("role", "dialog"); m.setAttribute("aria-label", "Menu");
    var pages = document.createElement("div"); pages.className = "bg-pages";
    var tools = document.createElement("div"); tools.className = "bg-tools";
    [].forEach.call(nav.children, function (el) {
      if (el === btn || el.classList.contains("logo") || el.classList.contains("lhome")) return;
      if (el.classList.contains("ngrp")) {
        [].forEach.call(el.querySelectorAll("a"), function (a) { var it = item(a, a.getAttribute("aria-label") || a.dataset.tip || ""); if (it) tools.appendChild(it); });
        return;
      }
      if (el.tagName !== "A") return;
      var text = el.textContent.replace(/9\+|\d+/g, "").trim();
      if (el.getAttribute("onclick") === "palette()") { var s = item(el, "Search"); if (s) tools.appendChild(s); return; }
      var it = el.querySelector("svg") ? item(el, el.getAttribute("aria-label") || text) : item(el, text);
      if (!it) return;
      (el.querySelector("svg") ? tools : pages).appendChild(it);
    });
    m.innerHTML = "<div class=\"bg-title\">Swipit</div><h5>Pages</h5>";
    m.appendChild(pages);
    var h = document.createElement("h5"); h.textContent = "Tools & account"; m.appendChild(h);
    m.appendChild(tools);
    return m;
  }
  function place() {
    if (!menu) return;
    var r = btn.getBoundingClientRect();
    menu.style.top = Math.round(Math.max(r.bottom, 0) + 10) + "px";
  }
  function open() {
    if (menu) return;
    menu = build();
    document.body.appendChild(menu);
    place();
    document.body.classList.add("bg-open");
    btn.setAttribute("aria-expanded", "true");
    var first = menu.querySelector("a"); if (first) first.focus({ preventScroll: true });
  }
  function close(refocus) {
    if (!menu) return;
    menu.remove(); menu = null;
    document.body.classList.remove("bg-open");
    btn.setAttribute("aria-expanded", "false");
    if (refocus) btn.focus({ preventScroll: true });
  }
  btn.addEventListener("click", function (e) { e.stopPropagation(); menu ? close() : open(); });
  document.addEventListener("click", function (e) { if (menu && !menu.contains(e.target) && e.target !== btn) close(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && menu) close(true); });
  addEventListener("hashchange", function () { close(); });
  addEventListener("resize", place);
  // the front page's top row scrolls away with the page: close the menu once the ☰ button is off-screen
  addEventListener("scroll", function () { if (menu && btn.getBoundingClientRect().bottom < 0) close(); }, { passive: true });
  // if the bar slides away while scrolling, close the menu too
  new MutationObserver(function () { if (nav.classList.contains("nav-up")) close(); }).observe(nav, { attributes: true, attributeFilter: ["class"] });
  // phones: the app-style tab bar sits at the very top of the page, so ☰ sits just below it while it shows
  var tabs = document.getElementById("tabs"), tq = 0;
  function under() {
    tq = 0;
    var r = tabs && tabs.offsetHeight && getComputedStyle(tabs).display !== "none" ? tabs.getBoundingClientRect() : null;
    if (r && r.bottom > 0) nav.style.setProperty("--bg-top", Math.round(r.bottom + 10) + "px");
    else nav.style.removeProperty("--bg-top");
    place();
  }
  if (tabs) {
    addEventListener("scroll", function () { if (!tq) { tq = 1; requestAnimationFrame(under); } }, { passive: true });
    addEventListener("resize", under); addEventListener("hashchange", function () { setTimeout(under, 50); setTimeout(under, 500); });
    if (window.ResizeObserver) new ResizeObserver(under).observe(tabs);
    under();
  }

})();
