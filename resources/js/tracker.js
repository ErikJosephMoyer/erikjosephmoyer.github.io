(function () {
  "use strict";
  if (window.__EM_TRACKER_LOADED__) return;
  window.__EM_TRACKER_LOADED__ = true;

  var ENDPOINT = "https://script.google.com/macros/s/AKfycbyGOEbCkiWFHZnEcwRAjpV8W2uhB8qvynAOgSmn5IYC4xCwLebSLDcn6CsPt7NmSzsy/exec";
  if (!ENDPOINT || ENDPOINT.indexOf("https://script.google.com/") !== 0) return;

  var ALLOWED_HOSTS = ["erikjosephmoyer.com", "www.erikjosephmoyer.com", "erikjosephmoyer.github.io"];
  if (ALLOWED_HOSTS.indexOf(location.hostname.toLowerCase()) < 0) return;

  function detectPage() {
    var path = (location.pathname || "/").replace(/^\/+|\/+$/g, "").toLowerCase();
    if (!path || path === "index.html") return "main";
    return path.split("/")[0] || "main";
  }

  var PAGE = detectPage();
  var ACTIVE_MS = 0;
  var LAST_VISIBLE_MS = document.visibilityState === "hidden" ? 0 : Date.now();
  var SENT_KEYS = {};

  function getRefTag() {
    try {
      var sp = new URLSearchParams(location.search);
      var tag = sp.get("ref") || sp.get("utm_source") || sp.get("source") || sp.get("via") || "";
      if (tag) return tag.slice(0, 80);
    } catch (e) {}
    return (location.hash || "").slice(0, 80);
  }

  function getInitialReferrer() {
    var raw = document.referrer || "";
    try {
      if (raw) {
        var u = new URL(raw);
        if (ALLOWED_HOSTS.indexOf(u.hostname.toLowerCase()) < 0) {
          sessionStorage.setItem("em_ext_ref", raw);
          return raw;
        }
      }
      return sessionStorage.getItem("em_ext_ref") || raw;
    } catch (e) {
      return raw;
    }
  }

  function getHardware() {
    var gpu = "";
    try {
      var c = document.createElement("canvas");
      var gl = c.getContext("webgl") || c.getContext("experimental-webgl");
      if (gl) {
        var ext = gl.getExtension("WEBGL_debug_renderer_info");
        var r = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        if (r) {
          var s = String(r);
          if (/SwiftShader/i.test(s)) gpu = "Google SwiftShader";
          else if (/Apple GPU/i.test(s)) gpu = "Apple GPU";
          else if (/Apple/i.test(s)) gpu = "Apple";
          else if (/NVIDIA/i.test(s)) gpu = "NVIDIA";
          else if (/AMD|Radeon/i.test(s)) gpu = "AMD";
          else if (/Intel/i.test(s)) gpu = "Intel";
          else if (/Adreno|Qualcomm/i.test(s)) gpu = "Qualcomm";
          else if (/Mali|ARM/i.test(s)) gpu = "ARM";
          else if (/Google/i.test(s)) gpu = "Google";
          else gpu = s.slice(0, 40);
        }
      }
    } catch (e) {}
    var parts = [];
    if (gpu) parts.push(gpu);
    if (navigator.hardwareConcurrency) parts.push(navigator.hardwareConcurrency + "c");
    if (navigator.deviceMemory) parts.push(navigator.deviceMemory + "GB");
    return parts.join(" | ");
  }

  function isAutomatedClient() {
    try {
      if (navigator.webdriver) return true;
      if (window._phantom || window.__nightmare || window.callPhantom || window.Buffer) return true;
      for (var k in document) {
        if (/^\$cdc_/.test(k)) return true;
      }
    } catch (e) {}
    return false;
  }

  function getETStamp() {
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        year: "2-digit", month: "2-digit", day: "2-digit",
        hour: "numeric", minute: "2-digit", hour12: true
      }).formatToParts(new Date());
      var m = {};
      for (var i = 0; i < parts.length; i++) m[parts[i].type] = parts[i].value;
      return { date: m.month + "/" + m.day + "/" + m.year, time: m.hour + ":" + m.minute + " " + m.dayPeriod };
    } catch (e) {
      return { date: "", time: "" };
    }
  }

  async function sha256Hex(str) {
    try {
      var buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    } catch (e) {
      var h = 0;
      for (var i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
      return "fb_" + Math.abs(h).toString(16);
    }
  }

  async function getVisitorContext() {
    var cachedIp = "";
    var cachedFp = "";
    try {
      cachedIp = sessionStorage.getItem("em_ip") || "";
      cachedFp = sessionStorage.getItem("em_fp") || "";
    } catch (e) {}

    var hw = getHardware();
    var tz = "";
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}
    var screenSize = (screen.width || 0) + "x" + (screen.height || 0);
    var viewport = (window.innerWidth || 0) + "x" + (window.innerHeight || 0);
    var outerSize = (window.outerWidth || 0) + "x" + (window.outerHeight || 0);

    if (!cachedFp) {
      var fpSrc = [
        navigator.userAgent || "",
        screenSize,
        screen.colorDepth || "",
        tz,
        navigator.language || "",
        hw,
        navigator.maxTouchPoints || 0,
        window.devicePixelRatio || 1
      ].join("|");
      cachedFp = await sha256Hex(fpSrc);
      try { sessionStorage.setItem("em_fp", cachedFp); } catch (e) {}
    }

    if (!cachedIp) {
      var ipEndpoints = ["https://api64.ipify.org?format=json", "https://api.ipify.org?format=json"];
      for (var i = 0; i < ipEndpoints.length; i++) {
        try {
          var ctrl = new AbortController();
          var t = setTimeout(function () { ctrl.abort(); }, 2500);
          var r = await fetch(ipEndpoints[i], { signal: ctrl.signal, cache: "no-store" });
          clearTimeout(t);
          if (r.ok) {
            var j = await r.json();
            if (j && j.ip) {
              cachedIp = String(j.ip).trim();
              try { sessionStorage.setItem("em_ip", cachedIp); } catch (e) {}
              break;
            }
          }
        } catch (e) {}
      }
    }

    var conn = "";
    try { conn = (navigator.connection && navigator.connection.effectiveType) || ""; } catch (e) {}

    return {
      ip: cachedIp,
      fingerprint: cachedFp,
      siteHost: location.hostname.toLowerCase(),
      userAgent: navigator.userAgent || "",
      screenSize: screenSize,
      viewport: viewport,
      outerSize: outerSize,
      hardware: hw,
      timezone: tz,
      language: navigator.language || "",
      languagesCount: (navigator.languages && navigator.languages.length) || 0,
      pluginsCount: (navigator.plugins && navigator.plugins.length) || 0,
      connectionType: conn,
      webdriver: isAutomatedClient(),
      referrer: getInitialReferrer(),
      refTag: getRefTag()
    };
  }

  var ctxPromise = getVisitorContext();
  var resolvedCtx = null;
  ctxPromise.then(function (c) { resolvedCtx = c; });

  function postPayload(payload, preferBeacon) {
    var body = JSON.stringify(payload);
    if (preferBeacon && navigator.sendBeacon) {
      try {
        var ok = navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "text/plain;charset=UTF-8" }));
        if (ok) return;
      } catch (e) {}
    }
    try {
      fetch(ENDPOINT, {
        method: "POST",
        mode: "no-cors",
        keepalive: true,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: body
      }).catch(function () {});
    } catch (e) {}
  }

  function track(action, detail, opts) {
    opts = opts || {};
    var act = String(action || "pageview").trim();
    var det = String(detail || "").trim().slice(0, 220);
    if (opts.onceKey) {
      if (SENT_KEYS[opts.onceKey]) return;
      SENT_KEYS[opts.onceKey] = true;
    }
    var sendWith = function (ctx) {
      var st = getETStamp();
      var payload = {
        date: st.date,
        time: st.time,
        page: opts.page || PAGE,
        action: act,
        detail: det,
        siteHost: ctx.siteHost,
        ip: ctx.ip,
        fingerprint: ctx.fingerprint,
        userAgent: ctx.userAgent,
        screenSize: ctx.screenSize,
        viewport: (window.innerWidth || 0) + "x" + (window.innerHeight || 0),
        outerSize: (window.outerWidth || 0) + "x" + (window.outerHeight || 0),
        hardware: ctx.hardware,
        timezone: ctx.timezone,
        language: ctx.language,
        languagesCount: ctx.languagesCount,
        pluginsCount: ctx.pluginsCount,
        connectionType: ctx.connectionType,
        webdriver: ctx.webdriver,
        referrer: ctx.referrer,
        refTag: getRefTag() || ctx.refTag
      };
      postPayload(payload, Boolean(opts.beacon));
    };

    if (resolvedCtx) sendWith(resolvedCtx);
    else ctxPromise.then(sendWith);
  }

  window.EMTrack = track;

  var skipInitialPageview = (PAGE === "main" && Boolean(window.__EM_LEGACY_MAIN_TRACKER__));
  if (!skipInitialPageview) {
    track("pageview", location.hash || (location.search || ""), { onceKey: "pv:" + PAGE + ":" + location.hash });
  }

  window.addEventListener("hashchange", function () {
    if (location.hash) {
      track("view", location.hash, { onceKey: "hash:" + PAGE + ":" + location.hash });
    }
  });

  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest ? e.target.closest("a, button, summary") : null;
    if (!el) return;
    var tag = el.tagName.toLowerCase();

    if (tag === "summary") {
      var sumTxt = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (sumTxt) track("expand", sumTxt, { onceKey: "exp:" + PAGE + ":" + sumTxt });
      return;
    }

    if (tag === "a") {
      var href = el.getAttribute("href") || "";
      if (!href || href === "#" || href.indexOf("javascript:") === 0) return;
      if (href.indexOf("mailto:") === 0) {
        track("contact", href.slice(0, 80), { beacon: true });
        return;
      }
      if (href.indexOf("#") === 0) {
        track("section", href, { onceKey: "sec:" + PAGE + ":" + href });
        return;
      }
      try {
        var u = new URL(href, location.href);
        var isDownload = el.hasAttribute("download") || /\.(pdf|docx?|xlsx?|pptx?|zip|txt|csv|mp3|wav|m4a|m4b|epub)$/i.test(u.pathname);
        if (isDownload) {
          var fname = decodeURIComponent(u.pathname.split("/").pop() || href).slice(0, 100);
          track("download", fname, { beacon: true });
          return;
        }
        if (ALLOWED_HOSTS.indexOf(u.hostname.toLowerCase()) >= 0) {
          var targetPage = u.pathname.replace(/^\/+|\/+$/g, "") || "main";
          if (targetPage !== PAGE) {
            track("nav", targetPage + (u.hash || ""), { beacon: true });
          }
        } else {
          if (!(PAGE === "main" && window.__EM_LEGACY_MAIN_TRACKER__)) {
            track("external", u.href.slice(0, 160), { beacon: true });
          }
        }
      } catch (err) {}
      return;
    }

    if (tag === "button" && PAGE !== "main") {
      var label = (el.getAttribute("data-track") || el.textContent || el.id || "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (label) {
        track("tool_action", label, { onceKey: "btn:" + PAGE + ":" + label });
      }
    }
  }, true);

  document.addEventListener("change", function (e) {
    var el = e.target;
    if (!el || el.tagName !== "INPUT" || el.type !== "file" || !el.files || !el.files.length) return;
    var f = el.files[0];
    var ext = (f.name && f.name.indexOf(".") >= 0) ? f.name.split(".").pop().toLowerCase().slice(0, 10) : (f.type || "file");
    track("file_upload", (el.id || "file") + " (" + ext + ")", { onceKey: "up:" + PAGE + ":" + ext });
  }, true);

  document.addEventListener("copy", function () {
    track("copy", PAGE, { onceKey: "copy:" + PAGE });
  });

  var scrollTimer = null;
  window.addEventListener("scroll", function () {
    if (scrollTimer) return;
    scrollTimer = setTimeout(function () {
      scrollTimer = null;
      var docH = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
      var winH = window.innerHeight || 0;
      if (docH <= winH + 100) return;
      var pct = Math.round(((window.scrollY + winH) / docH) * 100);
      if (pct >= 50) track("scroll", "50%", { onceKey: "scr50:" + PAGE });
      if (pct >= 90) track("scroll", "90%", { onceKey: "scr90:" + PAGE });
    }, 300);
  }, { passive: true });

  function flushEngagement() {
    if (LAST_VISIBLE_MS) {
      ACTIVE_MS += Date.now() - LAST_VISIBLE_MS;
      LAST_VISIBLE_MS = 0;
    }
    var secs = Math.round(ACTIVE_MS / 1000);
    if (secs >= 3) {
      track("engage", secs + "s", { beacon: true, onceKey: "eng:" + PAGE });
    }
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      flushEngagement();
    } else {
      LAST_VISIBLE_MS = Date.now();
    }
  });
  window.addEventListener("pagehide", flushEngagement);
})();
