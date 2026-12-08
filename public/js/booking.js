/* Swipit · Real flight booking.
   Book → traveller details → pay with Razorpay → the ticket is booked with the airline (through Duffel)
   and the booking reference (PNR) is shown. If the airline can't confirm, the payment is refunded automatically.
   Only for one-way live fares; when booking isn't switched on, the old demo payment sheet is used. */
(function () {
  "use strict";
  var CFG = null;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var money = function (n) { return typeof inr === "function" ? inr(n) : "₹" + Math.round(n).toLocaleString("en-IN"); };
  var toastMsg = function (t) { if (typeof toast === "function") toast(t); };

  function api(path, opts) {
    opts = opts || {};
    return fetch("/api" + path, {
      method: opts.method || "GET", credentials: "same-origin",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || "Something went wrong."); e.status = r.status; throw e; }
        return j;
      });
    });
  }
  api("/config").then(function (c) { CFG = c; }).catch(function () {});

  var css = document.createElement("style");
  css.textContent =
    ".bk-g{display:grid;grid-template-columns:1fr 1fr;gap:8px 10px}.bk-g .w2{grid-column:1/-1}" +
    ".bk-p{border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:12px;margin-top:12px}" +
    ".bk-p h4{margin:0 0 6px;font:600 14px system-ui}" +
    ".bk-sum{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:10px 0 4px}" +
    ".bk-sum b{font:700 22px Sora,system-ui;white-space:nowrap}" +
    ".bk-tag{display:inline-block;font:600 11px system-ui;padding:3px 8px;border-radius:99px;background:rgba(255,200,0,.16);color:#ffd84d}" +
    ".bk-st{font:600 12px system-ui;padding:3px 9px;border-radius:99px;background:rgba(255,255,255,.1)}" +
    ".bk-st.ok{background:rgba(52,199,89,.18);color:#5ee08a}.bk-st.bad{background:rgba(255,69,58,.16);color:#ff8a80}" +
    ".bk-pnr{font:700 26px ui-monospace,Menlo,monospace;letter-spacing:.12em}" +
    "@media(max-width:480px){.bk-g{grid-template-columns:1fr}}";
  document.head.appendChild(css);

  function modal(inner) {
    var m = document.createElement("div");
    m.className = "mod";
    m.innerHTML = '<div class="card glass swl" role="dialog" aria-modal="true" style="max-width:520px;width:calc(100vw - 32px);max-height:88vh;overflow:auto">' + inner + "</div>";
    m.addEventListener("click", function (e) { if (e.target === m && !m.dataset.busy) m.remove(); });
    document.body.appendChild(m);
    return m;
  }
  function fmtTime(iso) {
    var m = /T(\d\d:\d\d)/.exec(iso || ""), d = /^(\d{4})-(\d\d)-(\d\d)/.exec(iso || "");
    if (!m || !d) return "";
    var mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+d[2] - 1];
    return +d[3] + " " + mon + ", " + m[1];
  }

  var rzpLoading = null;
  function loadRazorpay() {
    if (window.Razorpay) return Promise.resolve();
    if (rzpLoading) return rzpLoading;
    rzpLoading = new Promise(function (ok, no) {
      var s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.onload = ok; s.onerror = function () { rzpLoading = null; no(new Error("The payment window couldn't load. Check your internet and try again.")); };
      document.head.appendChild(s);
    });
    return rzpLoading;
  }

  function paxForm(i) {
    var max = new Date().toISOString().slice(0, 10);
    return '<div class="bk-p"><h4>Traveller ' + (i + 1) + ' (adult)</h4><div class="bk-g">' +
      '<div><label>Title</label><select data-k="title"><option value="">Choose</option><option value="mr">Mr</option><option value="ms">Ms</option><option value="mrs">Mrs</option><option value="miss">Miss</option><option value="dr">Dr</option></select></div>' +
      '<div><label>Gender</label><select data-k="gender"><option value="">Choose</option><option value="m">Male</option><option value="f">Female</option></select></div>' +
      '<div><label>First name</label><input data-k="givenName" autocomplete="' + (i ? "off" : "given-name") + '" maxlength="40"></div>' +
      '<div><label>Last name</label><input data-k="familyName" autocomplete="' + (i ? "off" : "family-name") + '" maxlength="40"></div>' +
      '<div class="w2"><label>Date of birth</label><input data-k="bornOn" type="date" max="' + max + '"></div>' +
      "</div></div>";
  }

  function openBooking(f, email) {
    var FL = window.FL, pax = FL.pax;
    var m = modal(
      "<h3>Book your flight</h3>" +
      '<p class="mut" style="margin:4px 0 0">' + esc(f.a[0]) + " " + esc(f.no) + " · " + esc(FL.A.c) + " → " + esc(FL.B.c) + " · " + esc(FL.date) + " · " + esc(FL.cls || "") + "</p>" +
      '<p class="note" style="margin-top:8px">Enter names exactly as on each traveller\'s ID (Aadhaar, passport). Names can\'t be changed after booking.</p>' +
      Array.from({ length: pax }, function (_, i) { return paxForm(i); }).join("") +
      '<div class="bk-p"><h4>Contact for the ticket</h4><div class="bk-g">' +
      '<div><label>Email</label><input id="bk-em" type="email" autocomplete="email" maxlength="254"></div>' +
      '<div><label>Mobile</label><input id="bk-ph" type="tel" autocomplete="tel" placeholder="+91 98765 43210" maxlength="20"></div>' +
      "</div></div>" +
      '<div class="bk-sum"><span class="mut">Total for ' + pax + " traveller" + (pax > 1 ? "s" : "") + '</span><b id="bk-amt">' + money(f.total || f.price * pax) + "</b></div>" +
      '<p class="note" style="margin:0">The final price is checked with the airline before you pay.</p>' +
      '<button class="btn" id="bk-go" style="width:100%;margin-top:14px">Continue to payment</button>' +
      '<div class="err" id="bk-e" role="alert"></div>' +
      '<p class="note" style="text-align:center"><button type="button" class="link" id="bk-x">Cancel</button></p>'
    );
    var $ = function (s) { return m.querySelector(s); };
    if (email) $("#bk-em").value = email;
    $("#bk-x").onclick = function () { m.remove(); };
    $("#bk-go").onclick = function () {
      var go = $("#bk-go"), err = $("#bk-e");
      err.textContent = "";
      var passengers = [].map.call(m.querySelectorAll(".bk-p"), function (box) {
        var o = {}; [].forEach.call(box.querySelectorAll("[data-k]"), function (el) { o[el.dataset.k] = el.value.trim(); }); return o;
      }).filter(function (o) { return "title" in o; });
      var miss = passengers.findIndex(function (p) { return !p.title || !p.gender || !p.givenName || !p.familyName || !p.bornOn; });
      if (miss > -1) { err.textContent = "Please fill in every detail for traveller " + (miss + 1) + "."; return; }
      var contact = { email: $("#bk-em").value.trim(), phone: $("#bk-ph").value.trim() };
      if (!contact.email || !contact.phone) { err.textContent = "Please add an email and mobile number for the ticket."; return; }
      go.disabled = true; go.textContent = "Checking the fare with the airline…"; m.dataset.busy = "1";
      var start;
      api("/bookings/start", { method: "POST", body: { offerId: f.offerId, passengers: passengers, contact: contact } })
        .then(function (r) { start = r; $("#bk-amt").textContent = money(r.amountInr); go.textContent = "Opening payment…"; return loadRazorpay(); })
        .then(function () { pay(m, start, contact, f); })
        .catch(function (e) {
          go.disabled = false; go.textContent = "Continue to payment"; delete m.dataset.busy;
          if (e.status === 401) { m.remove(); toastMsg("Please log in to book"); if (window.swipitLogin) swipitLogin(); return; }
          err.textContent = e.message;
        });
    };
  }

  function pay(m, start, contact, f) {
    var $ = function (s) { return m.querySelector(s); }, go = $("#bk-go");
    var done = false;
    var rz = new Razorpay({
      key: start.keyId, order_id: start.orderId, amount: start.amount, currency: start.currency,
      name: "Swipit", description: "Flight " + start.route,
      prefill: { email: contact.email, contact: contact.phone },
      notes: { booking: start.bookingId },
      theme: { color: "#111111" },
      handler: function (resp) {
        done = true;
        m.querySelector(".card").innerHTML = '<h3>Booking your ticket…</h3><p class="mut">Payment received. We are confirming your seat with the airline — this takes up to 30 seconds. Please don\'t close this page.</p>';
        api("/bookings/confirm", { method: "POST", body: { bookingId: start.bookingId, razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature } })
          .then(function (r) { delete m.dataset.busy; showResult(m, r.booking, start); })
          .catch(function (e) {
            delete m.dataset.busy;
            m.querySelector(".card").innerHTML = "<h3>We're still confirming</h3><p class=\"mut\">" + esc(e.message) + "</p><p class=\"mut\">Your payment is safe. Open <b>My bookings</b> in a minute to see your ticket — if it can't be booked, the money is refunded automatically.</p>" +
              '<button class="btn" style="width:100%;margin-top:12px" id="bk-my">My bookings</button>';
            m.querySelector("#bk-my").onclick = function () { m.remove(); openMine(); };
          });
      },
      modal: { ondismiss: function () { if (done) return; delete m.dataset.busy; go.disabled = false; go.textContent = "Continue to payment"; } },
    });
    rz.on("payment.failed", function (resp) { $("#bk-e").textContent = (resp.error && resp.error.description) || "The payment failed. No money was taken. Please try again."; });
    rz.open();
  }

  function itinHtml(it) {
    if (!it) return "";
    return (it.slices || []).map(function (sl) {
      return (sl.segments || []).map(function (g) {
        return '<div class="row sp" style="margin-top:6px"><b>' + esc(g.flight) + '</b><span class="mut">' + esc(g.from) + " " + esc(fmtTime(g.departs)) + " → " + esc(g.to) + " " + esc(fmtTime(g.arrives)) + "</span></div>";
      }).join("");
    }).join("") + (it.passengers && it.passengers.length ? '<div class="mut" style="margin-top:6px">' + esc(it.passengers.join(", ")) + "</div>" : "");
  }

  function showResult(m, b, start) {
    var card = m.querySelector(".card");
    if (b.status === "ticketed") {
      card.innerHTML = "<h3>Your flight is booked ✈️</h3>" +
        (start && start.testMode ? '<p><span class="bk-tag">TEST BOOKING — not a real ticket</span></p>' : "") +
        '<p class="mut" style="margin-bottom:4px">Airline booking reference (PNR)</p><div class="bk-pnr">' + esc(b.pnr) + "</div>" +
        itinHtml(b.itinerary) +
        '<p class="note">Use this PNR to check in on the airline\'s website or app. Paid ' + money(b.amountInr) + ".</p>" +
        '<button class="btn" style="width:100%;margin-top:12px" id="bk-my">My bookings</button>';
      card.querySelector("#bk-my").onclick = function () { m.remove(); openMine(); };
    } else {
      card.innerHTML = "<h3>We couldn't book this flight</h3><p class=\"mut\">" + esc(b.error || "The airline could not confirm this booking.") + "</p>" +
        '<button class="btn" style="width:100%;margin-top:12px" id="bk-ok">OK</button>';
      card.querySelector("#bk-ok").onclick = function () { m.remove(); };
    }
  }

  function openMine() {
    var m = modal('<h3>My flight bookings</h3><div id="bk-list" class="mut" style="margin-top:10px">Loading…</div>');
    api("/bookings").then(function (r) {
      var list = r.bookings || [];
      var lbl = { ticketed: ["Booked", "ok"], refunded: ["Refunded", "bad"], failed: ["Not booked", "bad"], paid: ["Confirming…", ""], pending: ["Waiting for payment", ""] };
      m.querySelector("#bk-list").innerHTML = list.length ? list.map(function (b) {
        var s = lbl[b.status] || [b.status, ""];
        return '<div class="bk-p"><div class="row sp"><b>' + esc(b.route) + '</b><span class="bk-st ' + s[1] + '">' + s[0] + "</span></div>" +
          (b.pnr ? '<div style="margin-top:6px">PNR <b style="font-family:ui-monospace,Menlo,monospace;letter-spacing:.1em">' + esc(b.pnr) + "</b></div>" : "") +
          itinHtml(b.itinerary) + (b.error ? '<div class="note">' + esc(b.error) + "</div>" : "") +
          '<div class="note">' + money(b.amountInr) + " · booked " + esc(new Date(b.createdAt).toLocaleDateString("en-IN")) + "</div></div>";
      }).join("") : "You haven't booked any flights yet.";
    }).catch(function (e) {
      if (e.status === 401) { m.remove(); if (window.swipitLogin) swipitLogin(); return; }
      m.querySelector("#bk-list").textContent = e.message;
    });
  }
  window.swipitBookings = openMine;

  // Replace the demo "Book" button with real booking when it's switched on and the fare is a live one-way fare.
  var demoBook = window.fBook;
  window.fBook = function (i) {
    var FL = window.FL, f = FL && FL.L[i];
    if (!f || !f.offerId || FL.rtw || !(CFG && CFG.booking)) return demoBook && demoBook(i);
    // you need to be logged in to book (so your tickets are saved to your account)
    api("/me").then(function (r) { openBooking(f, r.user && r.user.email); }).catch(function (e) {
      if (e.status === 401) { toastMsg("Please log in or create an account to book"); if (window.swipitLogin) swipitLogin(); }
      else toastMsg(e.message);
    });
  };

  // a "My bookings" link above the flight results
  function addLink() {
    if (!(CFG && CFG.booking)) return;
    var fr = document.getElementById("fr");
    if (!fr || document.getElementById("bk-mylink")) return;
    var a = document.createElement("button");
    a.type = "button"; a.id = "bk-mylink"; a.className = "btn g"; a.style.marginTop = "12px"; a.textContent = "My flight bookings";
    a.onclick = openMine;
    fr.parentNode.insertBefore(a, fr);
  }
  new MutationObserver(addLink).observe(document.body, { childList: true, subtree: true });
})();
