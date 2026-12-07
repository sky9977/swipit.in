/* Swipit · Phone smoothness (phones in portrait only; laptops and tablets are untouched).
   1. The background video keeps one fixed size, so it doesn't jump when Chrome's address bar slides away.
   2. Nothing blurs the moving video on phones (a tinted glass look instead); only pop-up windows keep their blur. */
(function () {
  "use strict";
  if (!window.SWIPIT_PHONE) return;
  var MAX = 12; // strongest blur on phones, in px

  var css = document.createElement("style");
  css.textContent =
    "html.phone .hbg{bottom:auto;height:100lvh}" +
    "html.phone .hbg>video,html.phone #cor video{transform:translateZ(0)}" +
    // without the live blur, the glass boxes get a deeper tint so small text stays easy to read
    "html.phone .card,html.phone .tile,html.phone .swc-t,html.phone .mt,html.phone .seg,html.phone .sxt{--ga:.74;background-color:rgba(16,16,22,.74)}" +
    "html.phone nav.top{--ga:.86;background-color:rgba(24,24,30,.86)}html.phone #tabs{--ga:.97;background-color:rgba(20,20,26,.97)}html.phone #nbDock{background:rgba(24,24,30,.72)}";
  document.head.appendChild(css);

  // Only pop-up windows keep their blur on phones. Every other glass box (cards, tiles,
  // buttons) would re-blur the playing video on every frame, which is what makes phones stutter;
  // they get a slightly darker see-through tint instead, so they still read as glass.
  var KEEP = /\.mod\b|dialog|sheet/i; // pop-up windows only; the top bars use a solid tint on phones
  var re = /blur\((\d+(?:\.\d+)?)px\)/g;
  function soften(v) { return v.replace(re, function (m, n) { return +n > MAX ? "blur(" + MAX + "px)" : m; }); }
  function tint(st) {
    var bg = st.getPropertyValue("background-color") || "";
    var m = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(bg);
    if (m && +m[4] < 0.75) st.setProperty("background-color", "rgba(" + m[1] + "," + m[2] + "," + m[3] + "," + Math.min(0.78, +m[4] + 0.22).toFixed(2) + ")", st.getPropertyPriority("background-color"));
  }
  function walk(rules, owner) {
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.cssRules && !r.style) { walk(r.cssRules, r); continue; }
      if (!r.style) continue;
      var bf = r.style.getPropertyValue("backdrop-filter") || r.style.getPropertyValue("-webkit-backdrop-filter");
      re.lastIndex = 0;
      if (!bf || !re.test(bf)) continue;
      re.lastIndex = 0;
      var parts = (r.selectorText || "").split(","), kept = parts.filter(function (p) { return KEEP.test(p); });
      var soft = soften(bf), pr = r.style.getPropertyPriority("backdrop-filter");
      if (kept.length === parts.length) {
        r.style.setProperty("backdrop-filter", soft, pr); r.style.setProperty("-webkit-backdrop-filter", soft, pr);
        continue;
      }
      var bg = r.style.getPropertyValue("background-color"), bgp = r.style.getPropertyPriority("background-color");
      r.style.setProperty("backdrop-filter", "none", pr); r.style.setProperty("-webkit-backdrop-filter", "none", pr);
      tint(r.style);
      if (kept.length) {
        // the bars that shared this rule keep their blur and original colour
        var imp = pr ? " !important" : "", body = "-webkit-backdrop-filter:" + soft + imp + ";backdrop-filter:" + soft + imp + ";" + (bg ? "background-color:" + bg + (bgp ? " !important" : "") + ";" : "");
        try { owner.insertRule(kept.join(",") + "{" + body + "}", i + 1); i++; } catch (e) {}
      }
    }
  }
  var done = new WeakSet();
  function run() {
    for (var i = 0; i < document.styleSheets.length; i++) {
      var sh = document.styleSheets[i];
      if (done.has(sh)) continue;
      try { walk(sh.cssRules, sh); done.add(sh); } catch (e) {}
    }
  }
  run();
  addEventListener("load", run);
  // styles added later by other scripts
  new MutationObserver(function () { run(); }).observe(document.head, { childList: true });
})();
