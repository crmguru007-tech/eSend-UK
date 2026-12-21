/* eSEND 360 website behaviour: header, menu, tabs, scroll reveal and the enquiry form. No dependencies. */
(function () {
  "use strict";
  var cfg = window.ESEND360_CONFIG || {};
  var appUrl = String(cfg.appUrl || "").replace(/\/+$/, "");
  var endpoint = cfg.enquiryEndpoint || (appUrl ? appUrl + "/api/public/enquiries" : "/api/public/enquiries");

  // Links into the app
  document.querySelectorAll("[data-app-link]").forEach(function (a) {
    var path = a.getAttribute("data-app-path") || "/login";
    if (appUrl) a.setAttribute("href", appUrl + path);
  });
  // Organisation details for the privacy notice, from config.js
  document.querySelectorAll("[data-controller]").forEach(function (el) {
    if (cfg.controller) el.textContent = cfg.controller;
  });
  document.querySelectorAll("[data-privacy-email]").forEach(function (el) {
    if (!cfg.privacyEmail) return;
    var a = document.createElement("a");
    a.href = "mailto:" + cfg.privacyEmail;
    a.textContent = cfg.privacyEmail;
    el.textContent = "";
    el.appendChild(a);
  });
  document.querySelectorAll("[data-year]").forEach(function (el) {
    el.textContent = String(new Date().getFullYear());
  });

  // Header on scroll, mobile menu
  var header = document.querySelector(".site-header");
  var menuBtn = document.querySelector(".menu-btn");
  function onScroll() {
    if (header) header.classList.toggle("scrolled", window.scrollY > 12);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  if (menuBtn && header) {
    menuBtn.addEventListener("click", function () {
      var open = header.classList.toggle("open");
      menuBtn.setAttribute("aria-expanded", String(open));
      menuBtn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    });
    header.querySelectorAll(".nav-links a").forEach(function (a) {
      a.addEventListener("click", function () {
        header.classList.remove("open");
        menuBtn.setAttribute("aria-expanded", "false");
      });
    });
  }

  // Tabs (WAI-ARIA tabs pattern, arrow keys move between tabs)
  document.querySelectorAll("[data-tabs]").forEach(function (root) {
    var tabs = Array.prototype.slice.call(root.querySelectorAll('[role="tab"]'));
    function select(tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        var panel = document.getElementById(t.getAttribute("aria-controls"));
        if (panel) panel.hidden = !on;
      });
      if (focus) tab.focus();
    }
    tabs.forEach(function (t, i) {
      t.addEventListener("click", function () {
        select(t, false);
      });
      t.addEventListener("keydown", function (e) {
        var next = null;
        if (e.key === "ArrowDown" || e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
        if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
        if (e.key === "Home") next = tabs[0];
        if (e.key === "End") next = tabs[tabs.length - 1];
        if (next) {
          e.preventDefault();
          select(next, true);
        }
      });
    });
  });

  // Reveal on scroll
  var reveals = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) {
            en.target.classList.add("in");
            io.unobserve(en.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
    );
    reveals.forEach(function (el) {
      io.observe(el);
    });
  } else {
    reveals.forEach(function (el) {
      el.classList.add("in");
    });
  }

  // Buttons that pre-select what the visitor wants
  document.querySelectorAll("[data-interest]").forEach(function (a) {
    a.addEventListener("click", function () {
      var r = document.querySelector('input[name="interest"][value="' + a.getAttribute("data-interest") + '"]');
      if (r) r.checked = true;
    });
  });

  // Enquiry form
  var form = document.getElementById("enquiry");
  if (!form) return;
  form.setAttribute("action", endpoint);
  form.elements.startedAt.value = String(Date.now());
  form.elements.sourceUrl.value = location.href.split("#")[0];
  var alertBox = document.getElementById("form-alert");
  var submit = form.querySelector('button[type="submit"]');
  if (location.hash === "#contact-error" && alertBox) {
    alertBox.textContent = "Your enquiry didn't go through. Please check the form and try again.";
    alertBox.hidden = false;
  }

  var MESSAGES = {
    name: "Please tell us your name.",
    email: "Please give an email address we can reply to.",
    organisation: "Please tell us your school, council or organisation.",
    orgType: "Please choose what kind of organisation you are.",
    message: "Please add a short message.",
    privacyAgreed: "Please confirm you have read how we use your details.",
    phone: "That phone number doesn't look right.",
    pupilCount: "Please give a whole number.",
  };

  function setError(name, text) {
    var err = document.getElementById("e-" + name);
    if (err) err.textContent = text || "";
    var input = form.elements[name];
    if (input && input.setAttribute) {
      if (text) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
  }
  function clearErrors() {
    Object.keys(MESSAGES).concat(["jobTitle", "interest"]).forEach(function (n) {
      setError(n, "");
    });
    if (alertBox) alertBox.hidden = true;
  }
  function localCheck(data) {
    var errors = {};
    if (!data.name.trim()) errors.name = MESSAGES.name;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email.trim())) errors.email = MESSAGES.email;
    if (!data.organisation.trim()) errors.organisation = MESSAGES.organisation;
    if (!data.orgType) errors.orgType = MESSAGES.orgType;
    if (!data.message.trim()) errors.message = MESSAGES.message;
    if (data.phone && !/^[0-9+()\-\s]{6,40}$/.test(data.phone.trim())) errors.phone = MESSAGES.phone;
    if (data.pupilCount !== "" && !/^\d{1,6}$/.test(String(data.pupilCount).trim())) errors.pupilCount = MESSAGES.pupilCount;
    if (!data.privacyAgreed) errors.privacyAgreed = MESSAGES.privacyAgreed;
    return errors;
  }
  function showErrors(errors) {
    var first = null;
    Object.keys(errors).forEach(function (k) {
      setError(k, errors[k]);
      if (!first) first = form.elements[k];
    });
    if (first && first.focus) first.focus();
  }
  function success(reference) {
    var card = document.getElementById("enquiry-card");
    var wrap = document.createElement("div");
    wrap.className = "success";
    wrap.setAttribute("role", "status");
    wrap.setAttribute("tabindex", "-1");
    wrap.innerHTML =
      '<div class="big"><svg width="34" height="34"><use href="#i-check"/></svg></div>' +
      "<h3>Thank you, we've got it</h3>" +
      "<p>Your enquiry is with the eSEND 360 team. We'll reply to the email you gave, usually within two working days.</p>";
    if (reference) {
      var ref = document.createElement("span");
      ref.className = "ref";
      ref.textContent = "Reference " + reference;
      wrap.appendChild(ref);
    }
    card.innerHTML = "";
    card.appendChild(wrap);
    wrap.focus();
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearErrors();
    var fd = new FormData(form);
    var data = {
      name: String(fd.get("name") || ""),
      email: String(fd.get("email") || ""),
      phone: String(fd.get("phone") || ""),
      organisation: String(fd.get("organisation") || ""),
      orgType: String(fd.get("orgType") || ""),
      jobTitle: String(fd.get("jobTitle") || ""),
      interest: String(fd.get("interest") || "GENERAL"),
      pupilCount: String(fd.get("pupilCount") || ""),
      message: String(fd.get("message") || ""),
      privacyAgreed: fd.get("privacyAgreed") === "true",
      marketingOptIn: fd.get("marketingOptIn") === "true",
      website: String(fd.get("website") || ""),
      startedAt: Number(fd.get("startedAt") || 0),
      sourceUrl: String(fd.get("sourceUrl") || ""),
    };
    var errors = localCheck(data);
    if (Object.keys(errors).length) return showErrors(errors);

    submit.disabled = true;
    submit.classList.add("loading");
    submit.querySelector(".label").textContent = "Sending…";
    fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), credentials: "omit" })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (body) {
            return { status: res.status, body: body };
          });
      })
      .then(function (r) {
        if (r.status >= 200 && r.status < 300) return success(r.body.reference);
        if (r.status === 422 && r.body.fields) return showErrors(r.body.fields);
        alertBox.textContent =
          r.status === 429
            ? "We've had a lot of enquiries from your connection. Please try again in an hour."
            : "Sorry, your enquiry didn't go through. Please try again in a moment.";
        alertBox.hidden = false;
      })
      .catch(function () {
        alertBox.textContent = "We couldn't reach the server. Please check your connection and try again.";
        alertBox.hidden = false;
      })
      .then(function () {
        if (!document.body.contains(submit)) return;
        submit.disabled = false;
        submit.classList.remove("loading");
        submit.querySelector(".label").textContent = "Send enquiry";
      });
  });
})();
