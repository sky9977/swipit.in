/* Swipit · Top bar hides while you scroll down the page and slides back as soon as you scroll up.
   It always shows near the top of the page, and stays put while you're using it (pointer on it or typing in it). */
(function () {
  "use strict";
  var nav = document.getElementById("nav");
  if (!nav) return;
  var css = document.createElement("style");
  css.textContent =
    "nav.top#nav{transition:background-color .5s,border-color .5s,box-shadow .5s,padding .5s cubic-bezier(.2,.8,.2,1),top .5s cubic-bezier(.2,.8,.2,1),translate .35s cubic-bezier(.2,.8,.2,1),opacity .35s ease}" +
    "nav.top#nav.nav-up{translate:0 calc(-100% - 28px);opacity:0;pointer-events:none}" +
    "@media (prefers-reduced-motion:reduce){nav.top#nav{transition:none}}";
  document.head.appendChild(css);

  var last = window.scrollY, q = 0, STEP = 8, TOP = 80;
  function busy() { return nav.matches(":hover") || nav.matches(":focus-within") || document.body.classList.contains("bg-open"); }
  function update() {
    q = 0;
    var y = Math.max(0, window.scrollY);
    if (y < TOP || busy()) nav.classList.remove("nav-up");
    else if (y > last + STEP) nav.classList.add("nav-up");      // scrolling down the page: hide
    else if (y < last - STEP) nav.classList.remove("nav-up");   // scrolling up: show again
    else return;                                                 // tiny movement: keep the last state
    last = y;
  }
  addEventListener("scroll", function () { if (!q) { q = 1; requestAnimationFrame(update); } }, { passive: true });
  // a new page always starts with the bar showing
  addEventListener("hashchange", function () { nav.classList.remove("nav-up"); last = window.scrollY; });
})();
