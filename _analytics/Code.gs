/**
 * Erik's Site Visitor & Interaction Logger (Google Apps Script)
 *
 * SECURITY MODEL:
 * - Zero secrets, zero home IPs, and zero Spreadsheet IDs live in this file.
 * - Configure private settings in Apps Script -> Project Settings -> Script Properties:
 *     MY_IPS          = comma-separated IPs to ignore (e.g. "1.2.3.4,5.6.7.8")
 *     SPREADSHEET_ID  = optional if this script is container-bound to your Sheet
 *     ALLOWED_ORIGINS = optional comma-separated hostnames (default: erikjosephmoyer.com,www.erikjosephmoyer.com,erikjosephmoyer.github.io)
 *     LOG_BOTS        = "true" to archive blocked bots in a separate Bots tab (default: "false")
 * - Keep the Google Sheet sharing set to Restricted (only your Google account).
 * - Deploy Web App as: Execute as Me | Who has access: Anyone.
 * - doGet() is locked down so external callers can never read logs or trigger actions.
 */

var HEADERS = [
  "firstSeen", "lastSeen", "totalViews", "classification", "ip",
  "city", "region", "country", "org", "hostname",
  "referrer", "pages", "actions", "device", "os",
  "browser", "screenSize", "hardware", "refTag", "fingerprint",
  "userAgent", "latitude", "longitude", "postal", "timezone",
  "language", "connectionType", "viewport"
];

var ACT_HEADERS = [
  "date", "classification", "ip", "city", "region",
  "country", "org", "hostname", "referrer", "page",
  "action", "detail", "device", "os", "browser",
  "hardware", "refTag"
];

var BOT_HEADERS = HEADERS.concat(["botScore", "botReasons"]);

var VALID_PAGES = {
  main: true, tech: true, app: true, suite: true,
  audiobooker: true, converter: true, dictator: true, musicker: true,
  narrator: true, reader: true, scanner: true, translator: true, typesetter: true
};

var DEFAULT_ALLOWED_ORIGINS = [
  "erikjosephmoyer.com",
  "www.erikjosephmoyer.com",
  "erikjosephmoyer.github.io"
];

function getConfig() {
  var props = PropertiesService.getScriptProperties();
  var myIpsRaw = props.getProperty("MY_IPS") || "";
  var myIps = myIpsRaw.split(/[,\s]+/).map(function(s) { return s.trim(); }).filter(Boolean);
  var originsRaw = props.getProperty("ALLOWED_ORIGINS") || "";
  var allowedOrigins = originsRaw
    ? originsRaw.split(/[,\s]+/).map(function(s) { return s.trim().toLowerCase(); }).filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;
  return {
    myIps: myIps,
    spreadsheetId: (props.getProperty("SPREADSHEET_ID") || "").trim(),
    allowedOrigins: allowedOrigins,
    logBots: String(props.getProperty("LOG_BOTS") || "false").toLowerCase() === "true"
  };
}

function getSpreadsheet(cfg) {
  cfg = cfg || getConfig();
  if (cfg.spreadsheetId) {
    try { return SpreadsheetApp.openById(cfg.spreadsheetId); } catch (e) {}
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

function doGet() {
  return ContentService.createTextOutput("Method not allowed");
}

function safeCell(val, maxLen) {
  var s = String(val === null || val === undefined ? "" : val).replace(/[\r\n\t]+/g, " ").trim();
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function normalizePage(raw) {
  var p = String(raw || "").trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  if (!p || p === "index.html" || p === "home") return "main";
  var seg = p.split("/")[0];
  if (VALID_PAGES[seg]) return seg;
  return /^[a-z0-9_-]{1,32}$/.test(seg) ? seg : "main";
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    if (!e || !e.postData || !e.postData.contents) return ContentService.createTextOutput("No data");
    var rawBody = String(e.postData.contents || "");
    if (rawBody.length > 32768) return ContentService.createTextOutput("Payload too large");

    var data = JSON.parse(rawBody);
    if (!data || typeof data !== "object") return ContentService.createTextOutput("Invalid payload");

    var cfg = getConfig();
    var siteHost = String(data.siteHost || "").trim().toLowerCase().replace(/:\d+$/, "");
    if (siteHost && cfg.allowedOrigins.indexOf(siteHost) < 0) {
      return ContentService.createTextOutput("Origin blocked");
    }

    var ip = safeCell(data.ip || "", 64);
    if (ip && cfg.myIps.indexOf(ip) >= 0) return ContentService.createTextOutput("Filtered");

    var ua = safeCell(data.userAgent || "", 400);
    var host = safeCell(data.hostname || "", 200);
    var g = null;
    if (ip) {
      g = fetchGeo(ip);
      if (g) {
        data.city = data.city || g.city || "";
        data.region = data.region || g.regionName || "";
        data.country = data.country || g.country || "";
        data.org = data.org || g.isp || g.org || "";
        data.latitude = data.latitude || g.lat || "";
        data.longitude = data.longitude || g.lon || "";
        data.postal = data.postal || g.zip || "";
        data.timezone = data.timezone || g.timezone || "";
        host = formatHost(g) || host;
      }
    }

    var page = normalizePage(data.page);
    var action = safeCell(data.action || "pageview", 60) || "pageview";
    var detail = safeCell(data.detail || "", 240);
    var ref = safeCell(data.referrer || "", 300);
    var refTag = safeCell(data.refTag || "", 120);
    var fp = safeCell(data.fingerprint || "", 128);
    var screenSize = safeCell(data.screenSize || "", 32);
    var viewport = safeCell(data.viewport || "", 32);
    var outerSize = safeCell(data.outerSize || "", 32);
    var hw = safeCell(data.hardware || "", 160);
    var org = safeCell(data.org || "", 160);
    var city = safeCell(data.city || "", 100);
    var region = safeCell(data.region || "", 100);
    var country = safeCell(data.country || "", 100);
    var lat = safeCell(data.latitude || "", 32);
    var lon = safeCell(data.longitude || "", 32);
    var postal = safeCell(data.postal || "", 32);
    var tz = safeCell(data.timezone || "", 64);
    var lang = safeCell(data.language || "", 32);
    var conn = safeCell(data.connectionType || "", 32);

    var device = parseDevice(ua) || safeCell(data.device || "", 32);
    var os = parseOS(ua) || safeCell(data.os || "", 32);
    var browser = parseBrowser(ua) || safeCell(data.browser || "", 40);

    var verdict = classifyVisitor({
      ip: ip, ua: ua, org: org, host: host, referrer: ref,
      device: device, os: os, browser: browser,
      screenSize: screenSize, viewport: viewport, outerSize: outerSize,
      hardware: hw, webdriver: Boolean(data.webdriver),
      pluginsCount: data.pluginsCount, languagesCount: data.languagesCount,
      hasActions: action !== "pageview" && action !== "scroll",
      geo: g
    });

    // Always use authoritative server clock in Eastern Time
    var ts = Utilities.formatDate(new Date(), "America/New_York", "MM/dd/yy h:mm a");

    var sheets = setupSheets(getSpreadsheet(cfg), cfg.logBots);

    if (verdict.classification === "bot") {
      if (cfg.logBots && sheets.bots) {
        var botRow = [
          ts, "", 1, "bot", ip, city, region, country, org, host, ref, page,
          formatActionLabel(action, detail), device, os, browser, screenSize, hw, refTag, fp, ua,
          lat, lon, postal, tz, lang, conn, viewport, verdict.score, verdict.reasons.join(", ")
        ];
        sheets.bots.insertRowAfter(1);
        sheets.bots.getRange(2, 1, 1, BOT_HEADERS.length).setNumberFormat("@").setValues([botRow]).setFontWeight("normal");
      }
      return ContentService.createTextOutput("Bot ignored");
    }

    var visSheet = sheets.visitors;
    var actSheet = sheets.actions;
    var lastRow = visSheet.getLastRow();
    var matchRow = -1;
    var ex = null;

    if (lastRow > 1) {
      var rows = visSheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
      for (var i = 0; i < rows.length; i++) {
        var rowIp = String(rows[i][4] || "").trim();
        var rowFp = String(rows[i][19] || "").trim();
        if ((ip && rowIp === ip) || (fp && rowFp === fp)) {
          matchRow = i + 2;
          ex = rows[i];
          break;
        }
      }
    }

    var finalBrowser = browser || (ex ? String(ex[15] || "") : "");
    var finalOs = os || (ex ? String(ex[14] || "") : "");
    var finalDevice = device || (ex ? String(ex[13] || "") : "");
    var finalCity = city || (ex ? String(ex[5] || "") : "");
    var finalRegion = region || (ex ? String(ex[6] || "") : "");
    var finalCountry = country || (ex ? String(ex[7] || "") : "");
    var finalOrg = org || (ex ? String(ex[8] || "") : "");
    var finalHw = hw || (ex ? String(ex[17] || "") : "");
    var finalHost = host || (ex ? String(ex[9] || "") : "");
    var finalRef = ref || (ex ? String(ex[10] || "") : "");
    var finalTag = refTag || (ex ? String(ex[18] || "") : "");

    var finalCls = verdict.classification;
    if (ex && String(ex[3] || "").trim() === "human" && verdict.score < 80) {
      finalCls = "human";
    }
    if (action !== "pageview" && action !== "scroll" && verdict.score < 80) {
      finalCls = "human";
    }

    actSheet.insertRowAfter(1);
    actSheet.getRange(2, 1, 1, ACT_HEADERS.length).setNumberFormat("@").setValues([[
      ts, finalCls, ip, finalCity, finalRegion, finalCountry, finalOrg, finalHost,
      ref, page, action, detail, finalDevice, finalOs, finalBrowser, finalHw, refTag
    ]]).setFontWeight("normal");

    var actLbl = formatActionLabel(action, detail);
    if (matchRow > 0) {
      var row = ex.slice();
      while (row.length < HEADERS.length) row.push("");
      var firstSeen = parseToTimestamp(row[0]) || ts;
      row[0] = firstSeen;
      row[1] = (ts !== firstSeen) ? ts : "";
      if (action === "pageview") row[2] = (parseInt(row[2], 10) || 1) + 1;
      row[3] = finalCls;
      row[11] = addUnique(row[11], page);
      row[12] = addUnique(row[12], actLbl);
      row[18] = addUnique(row[18], refTag);
      var upd = {
        4: ip, 5: finalCity, 6: finalRegion, 7: finalCountry, 8: finalOrg,
        9: finalHost, 10: finalRef, 13: finalDevice, 14: finalOs, 15: finalBrowser,
        16: screenSize, 17: finalHw, 19: fp, 20: ua,
        21: lat, 22: lon, 23: postal, 24: tz, 25: lang, 26: conn, 27: viewport
      };
      for (var k in upd) {
        if ((!row[k] || row[k] === "") && upd[k]) row[k] = upd[k];
      }
      if (finalDevice) row[13] = finalDevice;
      if (finalOs) row[14] = finalOs;
      if (finalBrowser) row[15] = finalBrowser;

      visSheet.deleteRow(matchRow);
      visSheet.insertRowAfter(1);
      visSheet.getRange(2, 1, 1, HEADERS.length).setNumberFormat("@");
      visSheet.getRange(2, 3, 1, 1).setNumberFormat("0");
      visSheet.getRange(2, 1, 1, HEADERS.length).setValues([row]).setFontWeight("normal");
    } else {
      var newRow = [
        ts, "", 1, finalCls, ip, finalCity, finalRegion, finalCountry, finalOrg, finalHost,
        finalRef, page, actLbl, finalDevice, finalOs, finalBrowser, screenSize, finalHw,
        finalTag, fp, ua, lat, lon, postal, tz, lang, conn, viewport
      ];
      visSheet.insertRowAfter(1);
      visSheet.getRange(2, 1, 1, HEADERS.length).setNumberFormat("@");
      visSheet.getRange(2, 3, 1, 1).setNumberFormat("0");
      visSheet.getRange(2, 1, 1, HEADERS.length).setValues([newRow]).setFontWeight("normal");
    }

    return ContentService.createTextOutput("OK");
  } catch (err) {
    return ContentService.createTextOutput("Error");
  } finally {
    lock.releaseLock();
  }
}

function formatActionLabel(action, detail) {
  if (action === "pageview") return detail ? ("view: " + detail) : "";
  return detail ? (action + ": " + detail) : action;
}

function addUnique(str, val) {
  var list = String(str || "").split(", ").filter(Boolean);
  if (val && list.indexOf(val) < 0) list.push(val);
  return list.join(", ");
}

function setupSheets(ss, includeBots) {
  ss = ss || getSpreadsheet();
  var vis = ss.getSheetByName("Visitors") || ss.getSheetByName("Sheet1") || ss.getSheets()[0];
  vis.setName("Visitors");
  vis.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight("bold");
  vis.setFrozenRows(1);

  var act = ss.getSheetByName("Actions") || ss.getSheetByName("Activity") || ss.getSheetByName("Events") || ss.insertSheet("Actions");
  act.setName("Actions");
  act.getRange(1, 1, 1, ACT_HEADERS.length).setValues([ACT_HEADERS]).setFontWeight("bold");
  act.setFrozenRows(1);

  var bots = ss.getSheetByName("Bots");
  if (!bots && includeBots) {
    bots = ss.insertSheet("Bots");
  }
  if (bots) {
    bots.getRange(1, 1, 1, BOT_HEADERS.length).setValues([BOT_HEADERS]).setFontWeight("bold");
    bots.setFrozenRows(1);
  }
  return { visitors: vis, actions: act, bots: bots };
}

function updateHeaders() {
  setupSheets(getSpreadsheet(), false);
}

/**
 * One-click maintenance function (run from Apps Script editor):
 * - Removes your own IPs (from Script Properties MY_IPS)
 * - Fixes misclassified OS/Browser/Device (iPhone/iPad macOS -> iOS/iPadOS, CriOS/FxiOS, iPad -> Tablet)
 * - Fixes Bear in Mind / Dirty Pawlitics action categories
 * - Deduplicates visitor rows by IP/fingerprint and preserves all unique pages/actions
 * - Reclassifies all historical rows with the multi-signal bot engine
 * - Archives confirmed bots into a separate "Bots" tab so "Visitors" and "Actions" stay clean
 */
function cleanAndReclassifySheet() {
  var cfg = getConfig();
  var ss = getSpreadsheet(cfg);
  var sheets = setupSheets(ss, true);
  var vis = sheets.visitors;
  var act = sheets.actions;
  var botsSheet = sheets.bots;

  var botIps = {};
  var botFps = {};
  var ipProfile = {};
  var mergedByKey = {};
  var cleanVisitors = [];
  var archivedBots = [];

  if (vis.getLastRow() > 1) {
    var rows = vis.getRange(2, 1, vis.getLastRow() - 1, Math.max(vis.getLastColumn(), HEADERS.length)).getValues();
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r[0]) continue;
      var ip = String(r[4] || "").trim();
      if (ip && cfg.myIps.indexOf(ip) >= 0) continue;

      var fp = String(r[19] || "").trim();
      var ua = String(r[20] || "").trim();
      var org = String(r[8] || "").trim();
      var host = String(r[9] || "").trim();
      var ref = String(r[10] || "").trim();
      var pages = String(r[11] || "main").trim() || "main";
      var acts = String(r[12] || "").trim();
      if (/^\d+\.\d+\.\d+\.\d+$|^[0-9a-f:]{10,}$|^(America|Asia|Europe|Africa|Australia|Pacific|Indian|Atlantic|UTC)/i.test(acts)) acts = "";
      acts = acts.replace(/poem:\s*(Bear in Mind|Dirty Pawlitics)/gi, "fiction: $1");

      var dev = ua ? parseDevice(ua) : String(r[13] || "").trim();
      var os = ua ? parseOS(ua) : String(r[14] || "").trim();
      var brw = ua ? parseBrowser(ua) : String(r[15] || "").trim();
      var scr = String(r[16] || "").trim();
      var hw = String(r[17] || "").trim();
      if (/APPLE-ENGINEERING|^\d+x\d+$/i.test(hw)) hw = "";
      var tag = String(r[18] || "").trim();
      if (/^https?:\/\//i.test(tag)) tag = "";
      var vp = String(r[27] || "").trim();

      var verdict = classifyVisitor({
        ip: ip, ua: ua, org: org, host: host, referrer: ref,
        device: dev, os: os, browser: brw,
        screenSize: scr, viewport: vp, hardware: hw,
        hasActions: Boolean(acts)
      });

      var rec = [
        parseToTimestamp(r[0]),
        r[1] ? parseToTimestamp(r[1]) : "",
        parseInt(r[2], 10) || 1,
        verdict.classification,
        ip,
        String(r[5] || "").trim(),
        String(r[6] || "").trim(),
        String(r[7] || "").trim(),
        org,
        host,
        ref,
        pages,
        acts,
        dev,
        os,
        brw,
        scr,
        hw,
        tag,
        fp,
        ua,
        String(r[21] || "").trim(),
        String(r[22] || "").trim(),
        String(r[23] || "").trim(),
        String(r[24] || "").trim(),
        String(r[25] || "").trim(),
        String(r[26] || "").trim(),
        vp
      ];

      if (verdict.classification === "bot") {
        if (ip) botIps[ip] = true;
        if (fp) botFps[fp] = true;
        archivedBots.push(rec.concat([verdict.score, verdict.reasons.join(", ")]));
        continue;
      }

      var key = ip || fp || ("row_" + i);
      if (mergedByKey[key]) {
        var prev = mergedByKey[key];
        prev[2] = (parseInt(prev[2], 10) || 1) + (parseInt(rec[2], 10) || 1);
        prev[11] = mergeUniqueLists(prev[11], rec[11]);
        prev[12] = mergeUniqueLists(prev[12], rec[12]);
        prev[18] = mergeUniqueLists(prev[18], rec[18]);
        for (var c = 4; c < HEADERS.length; c++) {
          if ((!prev[c] || prev[c] === "") && rec[c]) prev[c] = rec[c];
        }
        if (prev[3] !== "human" && rec[3] === "human") prev[3] = "human";
      } else {
        mergedByKey[key] = rec;
        cleanVisitors.push(rec);
      }

      if (ip) {
        ipProfile[ip] = {
          cls: mergedByKey[key][3], city: mergedByKey[key][5], reg: mergedByKey[key][6],
          ctry: mergedByKey[key][7], org: mergedByKey[key][8], host: mergedByKey[key][9],
          ref: mergedByKey[key][10], dev: mergedByKey[key][13], os: mergedByKey[key][14],
          brw: mergedByKey[key][15], hw: mergedByKey[key][17], tag: mergedByKey[key][18]
        };
      }
    }
  }

  vis.clearContents();
  vis.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight("bold");
  if (cleanVisitors.length > 0) {
    vis.getRange(2, 1, cleanVisitors.length, HEADERS.length).setNumberFormat("@");
    vis.getRange(2, 3, cleanVisitors.length, 1).setNumberFormat("0");
    vis.getRange(2, 1, cleanVisitors.length, HEADERS.length).setValues(cleanVisitors).setFontWeight("normal");
  }

  if (archivedBots.length > 0 && botsSheet) {
    var existingBots = {};
    if (botsSheet.getLastRow() > 1) {
      var bRows = botsSheet.getRange(2, 1, botsSheet.getLastRow() - 1, BOT_HEADERS.length).getValues();
      for (var bi = 0; bi < bRows.length; bi++) {
        var bk = String(bRows[bi][0] || "") + "|" + String(bRows[bi][4] || "") + "|" + String(bRows[bi][19] || "");
        existingBots[bk] = true;
      }
    }
    var toAdd = archivedBots.filter(function(b) {
      var bk = String(b[0] || "") + "|" + String(b[4] || "") + "|" + String(b[19] || "");
      return !existingBots[bk];
    });
    if (toAdd.length > 0) {
      var startRow = botsSheet.getLastRow() + 1;
      botsSheet.getRange(startRow, 1, toAdd.length, BOT_HEADERS.length).setNumberFormat("@").setValues(toAdd).setFontWeight("normal");
    }
  }

  if (act.getLastRow() > 1) {
    var aRows = act.getRange(2, 1, act.getLastRow() - 1, Math.max(act.getLastColumn(), ACT_HEADERS.length)).getValues();
    var cleanActions = [];
    for (var j = 0; j < aRows.length; j++) {
      var ar = aRows[j];
      if (!ar[0]) continue;
      var aip = String(ar[2] || "").trim();
      if (!/^\d+\.\d+\.\d+\.\d+$|:/.test(aip) && /^\d+\.\d+\.\d+\.\d+$|:/.test(String(ar[11] || "").trim())) {
        aip = String(ar[11]).trim();
      }
      if (aip && (cfg.myIps.indexOf(aip) >= 0 || botIps[aip])) continue;

      var p = ipProfile[aip];
      var pg = normalizePage(ar[9] || "main");
      var actn = String(ar[10] || "pageview").trim() || "pageview";
      var det = String(ar[11] || "").trim();
      if (det === aip || /^\d+\.\d+\.\d+\.\d+$|:/.test(det)) det = "";
      if (/Bear in Mind|Dirty Pawlitics/i.test(det)) actn = "fiction";

      if (p) {
        cleanActions.push([
          parseToTimestamp(ar[0]), p.cls, aip, p.city, p.reg, p.ctry, p.org, p.host,
          String(ar[8] || p.ref || "").trim(), pg, actn, det,
          p.dev, p.os, p.brw, p.hw, String(ar[16] || p.tag || "").trim()
        ]);
      } else {
        var aVerdict = classifyVisitor({
          ip: aip, ua: "Mozilla/5.0", org: String(ar[6] || ""), host: String(ar[7] || ""),
          referrer: String(ar[8] || ""), device: String(ar[12] || ""), hardware: String(ar[15] || ""),
          hasActions: actn !== "pageview"
        });
        if (aVerdict.classification === "bot") continue;
        cleanActions.push([
          parseToTimestamp(ar[0]), aVerdict.classification, aip,
          String(ar[3] || "").trim(), String(ar[4] || "").trim(), String(ar[5] || "").trim(),
          String(ar[6] || "").trim(), String(ar[7] || "").trim(), String(ar[8] || "").trim(),
          pg, actn, det, String(ar[12] || "").trim(), String(ar[13] || "").trim(),
          String(ar[14] || "").trim(), String(ar[15] || "").trim(), String(ar[16] || "").trim()
        ]);
      }
    }
    act.clearContents();
    act.getRange(1, 1, 1, ACT_HEADERS.length).setValues([ACT_HEADERS]).setFontWeight("bold");
    if (cleanActions.length > 0) {
      act.getRange(2, 1, cleanActions.length, ACT_HEADERS.length).setNumberFormat("@").setValues(cleanActions).setFontWeight("normal");
    }
  }
}

function mergeUniqueLists(a, b) {
  var out = String(a || "").split(", ").filter(Boolean);
  var add = String(b || "").split(", ").filter(Boolean);
  for (var i = 0; i < add.length; i++) {
    if (out.indexOf(add[i]) < 0) out.push(add[i]);
  }
  return out.join(", ");
}

function fetchGeo(ip) {
  if (!ip) return null;
  try {
    var r = UrlFetchApp.fetch(
      "http://ip-api.com/json/" + encodeURIComponent(ip) +
      "?fields=status,city,regionName,country,org,isp,reverse,mobile,proxy,hosting,lat,lon,zip,timezone",
      { muteHttpExceptions: true }
    );
    var g = r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null;
    return (g && g.status === "success") ? g : null;
  } catch (e) {
    return null;
  }
}

function formatHost(g) {
  if (!g) return "";
  var f = [g.mobile ? "Cellular" : "", g.proxy ? "VPN/Proxy" : "", g.hosting ? "Datacenter" : ""].filter(Boolean);
  return (g.reverse || "") + (f.length ? (g.reverse ? " " : "") + "[" + f.join(", ") + "]" : "");
}

function parseDim(s) {
  var m = String(s || "").trim().match(/^(\d+)x(\d+)$/);
  return m ? { w: parseInt(m[1], 10), h: parseInt(m[2], 10) } : null;
}

var BOT_UA_RE = /bot|crawl|spider|slurp|bingbot|msnbot|googlebot|yandex|baiduspider|duckduckbot|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|whatsapp|telegrambot|pingdom|uptimerobot|headless|phantomjs|selenium|puppeteer|playwright|swiftshader|ahrefs|semrush|mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|anthropic|ccbot|applebot|python-requests|curl\/|wget\/|go-http-client|axios\//i;
var BOT_HOST_RE = /googlebot\.com|google-proxy|crawl-|group-ib\.com|hwclouds-dns\.com|compute-\d+\.amazonaws\.com|clients\.your-server\.de|internap\.com|msnbot|search\.msn\.com/i;
var SPAM_REF_RE = /scriblihelp\.com|semalt\.com|buttons-for-website|darodar\.com|ilovevitaly/i;
var DC_ORG_RE = /amazon\.com|amazon\s*tech|aws|google\s*llc|google\s*cloud|microsoft|azure|hetzner|digitalocean|ovh|linode|akamai|leaseweb|purevoltage|ava\s*host|m247|huawei|datacamp|iovz|tencent|alibaba|aliyun|oracle|vultr|choopa|contabo|scaleway|ultahost|level3|ip\s*volume|fast\s*servers|gtt\s*communications|steel-axis|cisco\s*opendns|cisco-umbrella|hurricane\s*electric|apple-engineering|cloudflare|fastly|quadranet|psychz|frantech|buyvm|serverius|worldstream|zenlayer|datapacket|ionos|rackspace|softlayer|ibm\s*cloud|netcup|upcloud/i;

function classifyVisitor(v) {
  var score = 0;
  var reasons = [];
  var ua = String(v.ua || "").trim();
  var org = String(v.org || "").trim();
  var host = String(v.host || "").trim();
  var ref = String(v.referrer || "").trim();
  var hw = String(v.hardware || "").trim();
  var dev = String(v.device || "").trim() || parseDevice(ua);
  var ip = String(v.ip || "").trim();
  var g = v.geo || null;

  if (v.webdriver) {
    score += 100;
    reasons.push("webdriver");
  }
  if (!ua || !/Mozilla/i.test(ua)) {
    score += 100;
    reasons.push("no-ua");
  }
  if (BOT_UA_RE.test(ua)) {
    score += 100;
    reasons.push("bot-ua");
  }
  if (BOT_HOST_RE.test(host)) {
    score += 100;
    reasons.push("bot-host");
  }
  if (SPAM_REF_RE.test(ref)) {
    score += 90;
    reasons.push("spam-ref");
  }

  var isDc = Boolean((g && g.hosting) || /\[[^\]]*Datacenter[^\]]*\]/i.test(host) || DC_ORG_RE.test(org));
  var isVpn = Boolean((g && g.proxy) || /\[[^\]]*VPN\/Proxy[^\]]*\]/i.test(host));
  if (isDc) {
    score += 60;
    reasons.push("datacenter");
  } else if (isVpn && !v.hasActions) {
    score += 35;
    reasons.push("vpn-no-actions");
  }

  var sdim = parseDim(v.screenSize);
  var vdim = parseDim(v.viewport);
  var odim = parseDim(v.outerSize);

  if (odim && odim.w === 0 && odim.h === 0) {
    score += 80;
    reasons.push("zero-outer-window");
  }
  if (sdim && vdim) {
    var sMax = Math.max(sdim.w, sdim.h), sMin = Math.min(sdim.w, sdim.h);
    var vMax = Math.max(vdim.w, vdim.h), vMin = Math.min(vdim.w, vdim.h);
    if (vMax > sMax + 20 || vMin > sMin + 20) {
      score += 90;
      reasons.push("vp-exceeds-screen");
    }
    if (dev === "Desktop" && sdim.w === vdim.w && sdim.h === vdim.h) {
      score += 60;
      reasons.push("desktop-exact-vp");
    }
    if (dev === "Mobile" && sdim.w >= 1000 && sdim.h >= 1000) {
      score += 80;
      reasons.push("mobile-desktop-screen");
    }
    if (dev === "Desktop" && sdim.h > sdim.w && sdim.h >= 1500) {
      score += 80;
      reasons.push("desktop-tall-screen");
    }
  }

  if (hw) {
    if (/Google\s*\||SwiftShader|llvmpipe|Mesa OffScreen/i.test(hw)) {
      score += 80;
      reasons.push("software-gpu");
    }
    var mCores = hw.match(/(\d+)c\b/);
    if (mCores && parseInt(mCores[1], 10) >= 32) {
      score += 50;
      reasons.push("server-cores");
    }
    if (dev === "Mobile" && /\b(16|32|64)GB\b/i.test(hw)) {
      score += 70;
      reasons.push("mobile-server-ram");
    }
    if ((/Linux/i.test(ua) || /Windows/i.test(ua)) && /Intel Iris OpenGL Engine/i.test(hw)) {
      score += 75;
      reasons.push("mac-gpu-on-non-mac");
    }
  }

  var mChr = ua.match(/Chrome\/(\d+)/);
  if (mChr && parseInt(mChr[1], 10) < 120) {
    score += 70;
    reasons.push("ancient-chrome");
  }
  if (/Windows NT 6\.1/i.test(ua)) {
    score += 40;
    reasons.push("win7-ua");
  }
  if (!ip) {
    score += 50;
    reasons.push("no-ip");
  }
  if (typeof v.languagesCount === "number" && v.languagesCount === 0) {
    score += 45;
    reasons.push("no-languages");
  }

  if (v.hasActions && score < 100) {
    score -= 50;
    reasons.push("human-engagement");
  }

  var cls = score >= 80 ? "bot" : (score >= 50 ? "likelyBot" : "human");
  return { classification: cls, score: score, reasons: reasons };
}

function parseToTimestamp(s) {
  if (!s) return "";
  if (Object.prototype.toString.call(s) === "[object Date]" && !isNaN(s.getTime())) {
    return Utilities.formatDate(s, "America/New_York", "MM/dd/yy h:mm a");
  }
  var str = String(s).trim();
  var parts = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i);
  if (parts) {
    var m = ("0" + parseInt(parts[1], 10)).slice(-2);
    var day = ("0" + parseInt(parts[2], 10)).slice(-2);
    var yr = String(parseInt(parts[3], 10)).slice(-2);
    var h = parseInt(parts[4], 10);
    var min = parts[5];
    var ampm = parts[6] ? parts[6].toUpperCase() : (h >= 12 ? "PM" : "AM");
    if (!parts[6]) h = h % 12 || 12;
    return m + "/" + day + "/" + yr + " " + h + ":" + min + " " + ampm;
  }
  var d = new Date(str);
  return !isNaN(d.getTime()) ? Utilities.formatDate(d, "America/New_York", "MM/dd/yy h:mm a") : str;
}

function parseBrowser(u) {
  u = String(u || "");
  if (/EdgiOS\//i.test(u)) return "Edge (iOS)";
  if (/Edg\//i.test(u)) return "Edge";
  if (/CriOS\//i.test(u)) return "Chrome (iOS)";
  if (/FxiOS\//i.test(u)) return "Firefox (iOS)";
  if (/OPR\//i.test(u)) return "Opera";
  if (/SamsungBrowser\//i.test(u)) return "Samsung Internet";
  if (/LinkedInApp/i.test(u)) return "LinkedIn In-App";
  if (/Instagram/i.test(u)) return "Instagram In-App";
  if (/FBAN|FBAV/i.test(u)) return "Facebook In-App";
  if (/Chrome\//i.test(u) && !/Edg/i.test(u)) return "Chrome";
  if (/Firefox\//i.test(u)) return "Firefox";
  if (/Safari\//i.test(u) && !/Chrome/i.test(u)) return "Safari";
  if (/iPhone|iPad/i.test(u) && /AppleWebKit/i.test(u)) return "iOS WebView";
  return "Other";
}

function parseOS(u) {
  u = String(u || "");
  if (/iPad/i.test(u)) return "iPadOS";
  if (/iPhone|iPod/i.test(u)) return "iOS";
  if (/Android/i.test(u)) return "Android";
  if (/Windows/i.test(u)) return "Windows";
  if (/Mac OS X|Macintosh/i.test(u)) return "macOS";
  if (/CrOS/i.test(u)) return "ChromeOS";
  if (/Linux/i.test(u)) return "Linux";
  return "Other";
}

function parseDevice(u) {
  u = String(u || "");
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(u)) return "Tablet";
  if (/Mobi|iPhone|iPod|Android.*Mobile/i.test(u)) return "Mobile";
  return "Desktop";
}
