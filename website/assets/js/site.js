/* eSEND 360 website: menu, reveal, the thread line, carousel, tabs and the forms. No dependencies. */
(function () {
  "use strict";
  var cfg = window.ESEND360_CONFIG || {};
  var appUrl = String(cfg.appUrl || "").replace(/\/+$/, "");
  var endpoint = cfg.enquiryEndpoint || (appUrl ? appUrl + "/api/public/enquiries" : "/api/public/enquiries");
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // Settings from config.js
  $$("[data-app-link]").forEach(function (a) {
    if (appUrl) a.href = appUrl + (a.getAttribute("data-app-path") || "/login");
  });
  $$("[data-cfg]").forEach(function (el) {
    var v = cfg[el.getAttribute("data-cfg")];
    if (!v) return;
    el.textContent = v;
    if (el.hasAttribute("data-cfg-tel")) el.href = "tel:" + String(v).replace(/[^0-9+]/g, "");
    if (el.hasAttribute("data-cfg-mail")) el.href = "mailto:" + v;
  });
  $$("[data-cfg-wrap]").forEach(function (el) {
    if (!cfg[el.getAttribute("data-cfg-wrap")]) el.hidden = true;
  });
  $$("[data-year]").forEach(function (el) { el.textContent = String(new Date().getFullYear()); });

  // Mobile menu
  var header = $(".site-header"), menu = $(".menu-btn");
  if (menu) menu.addEventListener("click", function () {
    var open = header.classList.toggle("open");
    menu.setAttribute("aria-expanded", String(open));
    menu.textContent = open ? "Close" : "Menu";
  });

  // Fade in as sections arrive
  var reveals = $$(".reveal");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.12 });
    reveals.forEach(function (el) { io.observe(el); });
  } else reveals.forEach(function (el) { el.classList.add("in"); });

  // The pink thread that runs down the page from photo to photo, drawn as you scroll
  var host = $("[data-thread-host]"), path = host && $(".thread path", host), length = 0;
  function visible(el) { return el.offsetParent !== null && !el.closest("[hidden]") && !el.closest('[aria-hidden="true"]'); }
  function layout() {
    if (!path) return;
    var hr = host.getBoundingClientRect(), pts = [];
    $$("[data-thread]", host).filter(visible).forEach(function (el) {
      var r = el.getBoundingClientRect();
      pts.push({ x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height });
    });
    if (pts.length < 2) { path.setAttribute("d", ""); return; }
    var d = "";
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      var ax = a.x + a.w * 0.45, ay = a.y + a.h * 0.97;
      var bx = b.x + b.w * 0.72, by = b.y + b.h * 0.04;
      var dy = by - ay;
      if (!i) d = "M" + ax + " " + ay;
      else d += " M" + ax + " " + ay;
      d += " C" + ax + " " + (ay + dy * 0.55) + " " + bx + " " + (by - dy * 0.55) + " " + bx + " " + by;
    }
    path.setAttribute("d", d);
    length = path.getTotalLength();
    path.style.strokeDasharray = length + " " + length;
    draw();
  }
  function draw() {
    if (!path || !length) return;
    var total = document.documentElement.scrollHeight - innerHeight;
    var p = total > 0 ? Math.min(1, (scrollY + innerHeight * 0.55) / (host.offsetHeight)) : 1;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) p = 1;
    path.style.strokeDashoffset = String(length * (1 - p));
  }
  if (path) {
    addEventListener("scroll", draw, { passive: true });
    addEventListener("resize", layout);
    addEventListener("load", layout);
    if ("ResizeObserver" in window) new ResizeObserver(layout).observe(host);
    layout();
  }

  // Carousel ("Then everyone joins in")
  $$("[data-carousel]").forEach(function (root) {
    var slides = $$(".slide", root), i = 0, count = $("[data-count]", root);
    function show(n) {
      i = (n + slides.length) % slides.length;
      slides.forEach(function (s, k) {
        s.classList.toggle("on", k === i);
        if (k === i) s.removeAttribute("aria-hidden"); else s.setAttribute("aria-hidden", "true");
        $$("button", s).forEach(function (b) { b.tabIndex = k === i ? 0 : -1; });
      });
      count.textContent = i + 1 + " of " + slides.length;
    }
    $$(".prev", root).forEach(function (b) { b.addEventListener("click", function () { show(i - 1); $(".slide.on .prev", root).focus(); }); });
    $$(".next", root).forEach(function (b) { b.addEventListener("click", function () { show(i + 1); $(".slide.on .next", root).focus(); }); });
    root.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") show(i + 1);
      if (e.key === "ArrowLeft") show(i - 1);
    });
  });

  // Tabs: role chips on the home page, sign up / log in
  $$('[role="tablist"]').forEach(function (list) {
    var tabs = $$('[role="tab"]', list);
    function select(t, focus) {
      tabs.forEach(function (x) {
        var on = x === t;
        x.setAttribute("aria-selected", String(on));
        x.tabIndex = on ? 0 : -1;
        var p = document.getElementById(x.getAttribute("aria-controls"));
        if (p) p.hidden = !on;
      });
      if (focus) t.focus();
      layout();
    }
    tabs.forEach(function (t, k) {
      t.addEventListener("click", function () { select(t); });
      t.addEventListener("keydown", function (e) {
        var n = e.key === "ArrowRight" ? k + 1 : e.key === "ArrowLeft" ? k - 1 : null;
        if (n === null) return;
        e.preventDefault();
        select(tabs[(n + tabs.length) % tabs.length], true);
      });
    });
  });

  // Forms: Book a demo (contact) and Set up your school (sign up). Both reach the app's Website enquiries.
  var form = $("#enquiry");
  if (!form) return;
  form.action = endpoint;
  var started = Date.now();
  var alertBox = $("#form-alert"), submit = $('button[type="submit"]', form), label = submit.textContent;
  var kind = form.getAttribute("data-kind");
  var careers = /about=careers/.test(location.search);
  if (careers && $("#f-msg")) $("#f-msg").placeholder = "Tell us a little about you and the work you'd like to do.";
  var ROLE = {
    SENCO: ["SCHOOL", "SENCo"], TEACHER: ["SCHOOL", "Teacher or TA"], HEAD: ["SCHOOL", "Headteacher or school leader"],
    SCHOOL_ADMIN: ["SCHOOL", "School business or admin"], TRUST: ["TRUST", "Trust leader"], PARENT: ["PARENT", "Parent or carer"],
    LA: ["LA", "Local authority"], HEALTH: ["HEALTH", "Health or social care"], OTHER: ["OTHER", ""],
  };
  var MSG = {
    name: "Please tell us your name.", email: "Please give an email address we can reply to.",
    organisation: "Please tell us your school or organisation.", message: "Please tell us what would help.",
    privacyAgreed: "Please confirm you’ve read how we use your details.",
  };
  function setErr(k, t) {
    var e = document.getElementById("e-" + k);
    if (e) e.textContent = t || "";
    var f = form.elements[k];
    if (f && f.setAttribute) { if (t) f.setAttribute("aria-invalid", "true"); else f.removeAttribute("aria-invalid"); }
  }
  function show(errors) {
    var first = null;
    Object.keys(errors).forEach(function (k) { setErr(k, errors[k]); if (!first && form.elements[k]) first = form.elements[k]; });
    if (first && first.focus) first.focus();
  }
  function done(ref) {
    var card = $("#form-card"), box = document.createElement("div");
    box.className = "done"; box.setAttribute("role", "status"); box.tabIndex = -1;
    box.innerHTML = '<div class="badge"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#141b4d" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 10 17l9-10"/></svg></div><h2></h2><p></p>';
    $("h2", box).textContent = kind === "signup" ? "Thank you, we’ll be in touch" : "Thank you, we’ve got it";
    $("p", box).textContent = kind === "signup"
      ? "We’ll check your details and email you a link to set up your school’s first account, usually within two working days."
      : "We’ll reply to the email you gave, usually within two working days.";
    if (ref) { var r = document.createElement("span"); r.className = "ref"; r.textContent = "Reference " + ref; box.appendChild(r); }
    card.innerHTML = ""; card.appendChild(box); box.focus();
  }
  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    Object.keys(MSG).forEach(function (k) { setErr(k, ""); });
    alertBox.hidden = true;
    var fd = new FormData(form), get = function (k) { return String(fd.get(k) || "").trim(); };
    var role = ROLE[get("role")] || ROLE.OTHER;
    var data = {
      name: get("name"), email: get("email"), organisation: get("organisation"),
      orgType: kind === "signup" ? "SCHOOL" : role[0],
      jobTitle: kind === "signup" ? "" : role[1],
      interest: kind === "signup" ? "SIGNUP" : careers ? "CAREERS" : "DEMO",
      message: kind === "signup" ? "Asked to set up their school on eSEND 360." : get("message"),
      privacyAgreed: fd.get("privacyAgreed") === "true",
      website: get("website"), startedAt: started, sourceUrl: location.href.split("#")[0],
    };
    var errors = {};
    if (!data.name) errors.name = MSG.name;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) errors.email = MSG.email;
    if (!data.organisation) errors.organisation = MSG.organisation;
    if (!data.message) errors.message = MSG.message;
    if (!data.privacyAgreed) errors.privacyAgreed = MSG.privacyAgreed;
    if (Object.keys(errors).length) return show(errors);
    submit.classList.add("loading"); submit.textContent = "Sending…";
    fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), credentials: "omit" })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (b) { return { s: res.status, b: b }; }); })
      .then(function (r) {
        if (r.s >= 200 && r.s < 300) return done(r.b.reference);
        if (r.s === 422 && r.b.fields) return show(r.b.fields);
        alertBox.textContent = r.s === 429 ? "We’ve had a lot of messages from your connection. Please try again in an hour." : "Sorry, that didn’t go through. Please try again in a moment.";
        alertBox.hidden = false;
      })
      .catch(function () { alertBox.textContent = "We couldn’t reach the server. Please check your connection and try again."; alertBox.hidden = false; })
      .then(function () { if (document.body.contains(submit)) { submit.classList.remove("loading"); submit.textContent = label; } });
  });
})();
