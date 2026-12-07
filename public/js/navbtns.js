/* Swipit · Back / Forward buttons (top-left, round): frosted glass, and they grow like the Mac dock when the cursor comes near.
   Back shows only when there is a page to go back to (never on the opening page);
   Forward shows only after you have gone back. */
(function () {
  "use strict";
  var KEY = "swipit.nb";
  var mem;
  try { mem = JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch (e) { mem = {}; }
  mem.pages = mem.pages || {};
  if (mem.max == null) mem.max = -1;
  function save() { try { sessionStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) {} }
  function page() { return (location.hash || "#landing").slice(1) || "landing"; }

  function stamp() {
    var st = history.state || {};
    var i = st.nb;
    if (i == null) {
      i = (mem.cur == null ? -1 : mem.cur) + 1;   // a new page comes right after the current one
      mem.max = i;                                // and drops any old "forward" pages
      try { history.replaceState(Object.assign({}, st, { nb: i }), ""); } catch (e) {}
    }
    mem.cur = i;
    mem.pages[i] = page();
    save();
  }

  var ARROW = {
    back: "M15 5l-7 7 7 7",
    fwd: "M9 5l7 7-7 7"
  };
  function btn(id, label, d) {
    return '<button type="button" class="nb-b" id="' + id + '" aria-label="' + label + '"><span class="nb-tip">' + label + '</span>' +
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg></button>';
  }

  var css = document.createElement("style");
  css.textContent =
    "#nbDock{position:fixed;left:16px;top:16px;z-index:9000;display:flex;align-items:flex-start;gap:6px;padding:5px;border-radius:999px;" +
    "background:rgba(28,28,34,.34);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);" +
    "border:1px solid rgba(255,255,255,.16);box-shadow:0 10px 30px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.22);" +
    "transition:opacity .35s ease,transform .35s cubic-bezier(.2,.8,.2,1)}" +
    "#nbDock.nb-off{opacity:0;transform:translateY(-16px) scale(.9);pointer-events:none}" +
    "html.app #nbDock{top:calc(12px + env(safe-area-inset-top,0px));left:12px;padding:4px;gap:6px}html.app .nb-b{width:32px;height:32px}html.app .nb-tip{display:none}" +
    ".nb-b{position:relative;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;cursor:pointer;color:#fff;padding:0;" +
    "background:linear-gradient(160deg,rgba(255,255,255,.26),rgba(255,255,255,.06));border:1px solid rgba(255,255,255,.22);" +
    "box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 4px 14px rgba(0,0,0,.25);" +
    "transition:width .16s cubic-bezier(.2,.8,.2,1),height .16s cubic-bezier(.2,.8,.2,1),opacity .3s}" +
    ".nb-b[hidden]{display:none}.nb-b svg{width:46%;height:46%}" +
    ".nb-b:focus-visible{outline:2px solid #fff;outline-offset:3px}" +
    ".nb-b:active{filter:brightness(1.3)}" +
    ".nb-tip{position:absolute;top:calc(100% + 10px);left:50%;transform:translateX(-50%) translateY(-4px);white-space:nowrap;font:600 12px system-ui;" +
    "padding:5px 10px;border-radius:9px;color:#fff;background:rgba(30,30,36,.72);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);" +
    "border:1px solid rgba(255,255,255,.16);opacity:0;pointer-events:none;transition:opacity .15s,transform .15s}" +
    ".nb-b:hover .nb-tip,.nb-b:focus-visible .nb-tip{opacity:1;transform:translateX(-50%) translateY(0)}" +
    "@media (prefers-reduced-motion:reduce){.nb-b{transition:none}}";
  document.head.appendChild(css);

  var dock = document.createElement("nav");
  dock.id = "nbDock";
  dock.setAttribute("aria-label", "Page history");
  dock.className = "nb-off";
  dock.innerHTML = btn("nbBack", "Back", ARROW.back) + btn("nbFwd", "Forward", ARROW.fwd);
  document.body.appendChild(dock);
  var bBack = dock.querySelector("#nbBack"), bFwd = dock.querySelector("#nbFwd");
  bBack.onclick = function () { history.back(); };
  bFwd.onclick = function () { history.forward(); };

  function update() {
    var i = mem.cur, pg = page();
    var prev = mem.pages[i - 1];
    var canBack = i > 0 && prev != null && pg !== "landing" && prev !== "landing";
    var canFwd = i < mem.max && mem.pages[i + 1] != null;
    bBack.hidden = !canBack;
    bFwd.hidden = !canFwd;
    dock.classList.toggle("nb-off", !canBack && !canFwd);
  }

  /* Mac-dock style magnification: each button grows by how close the cursor is */
  var reduce = matchMedia("(prefers-reduced-motion:reduce)");
  function magnify(x) {
    var base = document.documentElement.classList.contains("app") ? 32 : 36;
    [bBack, bFwd].forEach(function (b) {
      if (b.hidden) return;
      var r = b.getBoundingClientRect(), c = r.left + r.width / 2;
      var t = x == null ? 0 : Math.max(0, 1 - Math.abs(x - c) / 110);
      var s = 1 + 0.35 * t * t * (3 - 2 * t);
      // grow the button itself (not just its picture), so the other button slides aside instead of being covered
      b.style.width = b.style.height = Math.round(base * s) + "px";
    });
  }
  dock.addEventListener("mousemove", function (e) { if (!reduce.matches) magnify(e.clientX); });
  dock.addEventListener("mouseleave", function () { magnify(null); });

  /* keep clear of the top menu bar: if they would touch, sit just below it */
  function place() {
    if (document.documentElement.classList.contains("app")) { dock.style.top = ""; return; }
    var need = 16 + 2 * 46 + 16; // dock width at most, plus a little space
    var top = 16;
    ["nav", "tabs"].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el || !el.offsetHeight || getComputedStyle(el).display === "none") return;
      var r = el.getBoundingClientRect();
      // a bar across the top-left corner (phone tab bar, or the menu on a narrow screen): sit just below it
      if (r.width && r.left < need && r.top < 70 && r.bottom > 0) top = Math.max(top, Math.round(r.bottom + 10));
    });
    dock.style.top = top === 16 ? "" : top + "px";
  }
  addEventListener("resize", place);
  var pq = 0;
  addEventListener("scroll", function () { if (pq) return; pq = 1; requestAnimationFrame(function () { pq = 0; place(); }); }, { passive: true });

  stamp(); update(); place(); setTimeout(place, 800);
  addEventListener("hashchange", function () { setTimeout(function () { stamp(); update(); magnify(null); place(); }, 0); });
  addEventListener("popstate", function () { setTimeout(function () { stamp(); update(); }, 0); });
})();
