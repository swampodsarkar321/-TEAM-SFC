/* Steadfast Ticket Watch - content script
 * Support panel er ticket list scan kore, customer last reply diyeche kina dhore,
 * last reply time dekhaay. Sob ticket ek ek kore khola hoy (scan mode).
 */
(() => {
  "use strict";

  if (window.__SFW_ACTIVE__) return;
  window.__SFW_ACTIVE__ = true;
  if (window.top !== window) return; // top frame only

  /* ------------------------------- constants ------------------------------- */

  const ID_RE = /#\s*(\d{5,})/;
  const BADGE_CLASS = "sfw-badge";
  const STORE_STATE = "sfwStateV1";
  const STORE_SETTINGS = "sfwSettingsV1";
  const STORE_UI = "sfwUiV1";
  const SCAN_KEY = "sfwScanSessionV1";
  const SCAN_STOP = "sfwScanStop";

  const DEFAULTS = {
    scanDelayMs: 300,
    loadTimeoutMs: 3000,
    autoScanOnLoad: false,
    showBadges: true,
    notify: false,
    confirmScan: true,
    loadAllRows: true,
    liveWatch: true,
    scanMode: "auto",
    openDashboard: true,
    quickCheckMinutes: 5,
    customListSelector: "",
    customThreadSelector: "",
  };

  const STATE_FILTERS = ["all", "needs", "done"];

  /* -------------------------------- helpers ------------------------------- */

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const now = () => Date.now();

  function hash(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return h;
  }

  function debounce(fn, ms) {
    let t = 0;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function fmtAgo(ts) {
    if (!ts) return "never";
    const diff = now() - ts;
    if (diff < 45 * 1000) return "just now";
    if (diff < 60 * 60 * 1000) return Math.round(diff / 60000) + "m ago";
    if (diff < 24 * 60 * 60 * 1000) return Math.round(diff / 3600000) + "h ago";
    return Math.round(diff / 86400000) + "d ago";
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && parseFloat(cs.opacity) > 0.05;
  }

  function firstId(text) {
    const m = ID_RE.exec(text || "");
    return m ? m[1] : null;
  }

  function rowText(row) {
    if (!row) return "";
    let t = row.innerText;
    if (!t || !t.trim()) t = row.textContent || "";
    const badge = row.querySelector ? row.querySelector("." + BADGE_CLASS) : null;
    if (badge && badge.textContent) t = t.split(badge.textContent).join(" ");
    return t;
  }

  /* ------------------------------- settings -------------------------------- */

  const state = {
    settings: { ...DEFAULTS },
    tickets: new Map(),
    scanning: false,
    cancelScan: false,
    quickChecking: false,
    progress: { done: 0, total: 0, current: "" },
    preloading: false,
    preloadCount: 0,
    lastScanAt: 0,
    lastQuickAt: 0,
    scanStartedAt: 0,
    lastDiff: null,
    filter: "all",
    collapsed: false,
    hidden: false,
  };

  async function loadSettings() {
    try {
      const obj = await chrome.storage.sync.get(STORE_SETTINGS);
      const s = obj && obj[STORE_SETTINGS];
      if (s && typeof s === "object") state.settings = { ...DEFAULTS, ...s };
    } catch (e) {
      /* ignore */
    }
  }

  async function loadState() {
    try {
      const obj = await chrome.storage.local.get(STORE_STATE);
      const s = obj && obj[STORE_STATE];
      if (!s || !Array.isArray(s.tickets)) return;
      state.lastScanAt = s.lastScanAt || 0;
      state.lastQuickAt = s.lastQuickAt || 0;
      state.lastDiff = s.lastDiff || null;
      state.tickets = new Map(s.tickets.filter((t) => t && t.id).map((t) => [t.id, t]));
    } catch (e) {
      /* ignore */
    }
  }

  let persistTimer = 0;
  function persistNow() {
    clearTimeout(persistTimer);
    try {
      chrome.storage.local.set({
        [STORE_STATE]: {
       origin: location.origin,
       hostname: location.hostname,
       baseUrl: location.href.split("?")[0].split("#")[0],
       adminId: getAdminId(),
          tickets: [...state.tickets.values()],
          lastScanAt: state.lastScanAt,
          lastQuickAt: state.lastQuickAt,
          lastDiff: state.lastDiff,
          savedAt: now(),
        },
      });
    } catch (e) {
      /* ignore */
    }
  }

  async function syncToFirebase() {
    try {
      const obj = await chrome.storage.local.get("sfwFbSession");
      const sess = obj && obj.sfwFbSession;
      if (!sess || !sess.uid || !sess.idToken) return;
      const FB_DB_URL = "https://support-ticket-tracker-52d85-default-rtdb.asia-southeast1.firebasedatabase.app";
      const tickets = [...state.tickets.values()];
      await fetch(FB_DB_URL + "/users/" + sess.uid + "/tickets.json?auth=" + sess.idToken, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tickets: tickets, lastScanAt: state.lastScanAt, savedAt: now() }),
      });
    } catch (e) {
      /* ignore */
    }
  }
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persistNow, 250);
  }

  async function loadUi() {
    try {
      const obj = await chrome.storage.local.get(STORE_UI);
      const ui = obj && obj[STORE_UI];
      if (!ui || typeof ui !== "object") return;
      state.collapsed = !!ui.collapsed;
      state.hidden = !!ui.hidden;
      state.filter = STATE_FILTERS.includes(ui.filter) ? ui.filter : "all";
      state.uiPos = ui.pos || null;
    } catch (e) {
      /* ignore */
    }
  }

  function saveUi() {
    try {
      chrome.storage.local.set({
        [STORE_UI]: {
          collapsed: state.collapsed,
          hidden: state.hidden,
          filter: state.filter,
          pos: state.uiPos || null,
        },
      });
    } catch (e) {
      /* ignore */
    }
  }

  /* ------------------------------ time parsing ----------------------------- */

  // Relative time must be a standalone token (e.g. "2m", "21h", "3d"),
  // otherwise "#3885031 Shoply" er moto id+name theke vul time dhore fele.
  const REL_TIME_RE = /(?:^|[\s·|•,>(])(\d{1,2}\s*(?:s|m|h|d|w))(?:\s*ago)?(?=$|[\s·|•,<)])/i;
  const CLOCK_TIME_RE = /\b\d{1,2}:\d{2}\s*(?:AM|PM)\b/i;
  const WORD_TIME_RE = /\b(?:just now|now|yesterday|today)\b/i;

  function isTimeText(t) {
    if (!t) return false;
    const s = String(t).trim();
    if (!s || s.length > 40) return false;
    if (/\b\d{1,2}:\d{2}\s*(?:AM|PM)\b/i.test(s)) return true;
    if (/^(?:just now|now)$/i.test(s)) return true;
    if (/^\d+\s*(?:s|m|h|d|w)(?:\s*ago)?$/i.test(s)) return true;
    if (/^(?:yesterday|today)(?:\s*,?\s*\d{1,2}:\d{2}\s*(?:AM|PM))?$/i.test(s)) return true;
    return false;
  }

  function extractTimeText(text) {
    if (!text) return "";
    const s = String(text);
    let best = "";
    let bestIdx = -1;

    const cm = CLOCK_TIME_RE.exec(s);
    if (cm) {
      best = cm[0];
      bestIdx = cm.index;
    }
    const rm = REL_TIME_RE.exec(s);
    if (rm && rm.index >= bestIdx) {
      best = rm[1] || rm[0];
      bestIdx = rm.index;
    }
    const wm = WORD_TIME_RE.exec(s);
    if (wm && wm.index >= bestIdx) {
      best = wm[0];
      bestIdx = wm.index;
    }
    return best.replace(/\s+/g, " ").trim();
  }

  function parseTimeToMs(text, fallback) {
    const fb = fallback === undefined ? 0 : fallback;
    if (!text) return fb;
    const s = String(text).trim().toLowerCase();
    if (s === "now" || s === "just now") return now();
    let m = /^(\d+)\s*(s|m|h|d|w)(?:\s*ago)?$/.exec(s);
    if (m) {
      const n = +m[1];
      const unit = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[m[2]];
      return now() - n * unit;
    }
    if (s.startsWith("yesterday")) return now() - 86400000;
    if (s.startsWith("today")) return now() - 3600000;
    const cleaned = s.replace(/[·|].*$/, "").replace(/\b(?:read|delivered|sent)\b/g, "").trim();
    const cm = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(cleaned);
    if (cm) {
      let hh = parseInt(cm[1], 10);
      const mm = parseInt(cm[2], 10);
      const ap = cm[3].toLowerCase();
      if (ap === "pm" && hh < 12) hh += 12;
      if (ap === "am" && hh === 12) hh = 0;
      const d = new Date();
      d.setHours(hh, mm, 0, 0);
      let ms = d.getTime();
      if (ms > now() + 5 * 60000) ms -= 86400000;
      return ms;
    }
    const parsed = Date.parse(cleaned);
    if (!Number.isNaN(parsed)) return parsed;
    return fb;
  }

  function getAdminId() {
    try {
      const m = document.body.innerText.match(/admin\s*id[:\s#]*(\d{3,})/i);
      if (m) return m[1];
      const el = document.querySelector("[data-admin-id], [data-adminid]");
      if (el) return el.getAttribute("data-admin-id") || el.getAttribute("data-adminid");
    } catch (e) {
      /* ignore */
    }
    return "";
  }

  let rowsCache = { at: 0, rows: [] };

  function scoreRow(el) {
    const r = el.getBoundingClientRect();
    let s = 0;
    if (r.height >= 50 && r.height <= 170) s += 10;
    if (r.width >= 200 && r.width <= 760) s += 10;
    s -= Math.abs(r.height - 105) / 25;
    return s;
  }

  function climbToRow(el) {
    const vw = window.innerWidth;
    let cur = el;
    let best = null;
    let fallback = null;
    for (let i = 0; i < 10 && cur && cur !== document.body; i++) {
      const r = cur.getBoundingClientRect();
      if (
        r.width >= 170 &&
        r.width <= 820 &&
        r.height >= 36 &&
        r.height <= 300 &&
        r.left < vw * 0.55 &&
        r.right < vw * 0.68
      ) {
        fallback = cur;
        const cs = getComputedStyle(cur);
        const clickable =
          cs.cursor === "pointer" ||
          typeof cur.onclick === "function" ||
          cur.matches(
            'a,li,tr,[role="button"],[role="option"],[role="link"],button,[wire\\:click],[x-on\\:click],[data-ticket-id],[data-ticket],[data-id]'
          );
        if (clickable) best = cur;
      }
      cur = cur.parentElement;
    }
    return best || fallback;
  }

  function collectRows(force) {
    const t = now();
    if (!force && t - rowsCache.at < 1200 && rowsCache.rows.length) {
      if (rowsCache.rows.every(([, el]) => el && el.isConnected)) return rowsCache.rows;
    }

    const map = new Map();

    if (state.settings.customListSelector) {
      try {
        document.querySelectorAll(state.settings.customListSelector).forEach((el) => {
          const id = firstId(rowText(el));
          if (id && el.isConnected) map.set(id, el);
        });
      } catch (e) {
        /* invalid selector */
      }
      if (map.size) {
        rowsCache = { at: t, rows: [...map.entries()] };
        return rowsCache.rows;
      }
    }

    let nodes = [];
    try {
      const snap = document.evaluate(
        ".//text()[contains(., '#')]",
        document,
        null,
        XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
        null
      );
      for (let i = 0; i < snap.snapshotLength; i++) nodes.push(snap.snapshotItem(i));
    } catch (e) {
      /* ignore */
    }

    for (const node of nodes) {
      if (!node || !ID_RE.test(node.nodeValue || "")) continue;
      const textEl = node.parentElement;
      if (!textEl || !isVisible(textEl)) continue;
      const row = climbToRow(textEl);
      if (!row) continue;
      const id = firstId(rowText(row));
      if (!id) continue;
      const prev = map.get(id);
      if (!prev || scoreRow(row) > scoreRow(prev)) map.set(id, row);
    }

    rowsCache = { at: t, rows: [...map.entries()] };
    return rowsCache.rows;
  }

  function findRowById(id) {
    const rows = collectRows();
    for (const [rid, el] of rows) if (rid === id && el && el.isConnected) return el;
    return null;
  }

  function findListScroller() {
    const rows = collectRows();
    if (!rows.length) return null;
    let cur = rows[0][1].parentElement;
    while (cur && cur !== document.body) {
      if (cur.scrollHeight > cur.clientHeight + 60 && cur.clientHeight > 120) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function findRowTime(lines, idLine, raw) {
    const inLine = extractTimeText(idLine);
    if (inLine) return inLine;

    const idx = lines.indexOf(idLine);
    if (idx >= 0) {
      for (let d = 1; d <= 2; d++) {
        for (const j of [idx + d, idx - d]) {
          if (j < 0 || j >= lines.length) continue;
          const l = lines[j];
          if (/^(?:just now|now|\d+\s*(?:s|m|h|d|w)(?:\s*ago)?)$/i.test(l)) return l;
        }
      }
    }

    // Any relative token, but ignore the "Created ..." line.
    for (const l of lines) {
      if (/^created\b/i.test(l)) continue;
      if (l === idLine) continue;
      const m = /(?:^|\s)(just now|now|\d+\s*(?:s|m|h|d|w)(?:\s*ago)?)(?=\s|$)/i.exec(l);
      if (m) return m[1].replace(/\s+/g, " ").trim();
    }

    return extractTimeText(lines.filter((l) => !/^created\b/i.test(l)).join(" "));
  }

  function readListRow(row, id) {
    const raw = rowText(row);
    const lines = raw
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    const pick = (sel) => {
      try {
        const el = row.querySelector(sel);
        return el ? (el.textContent || "").replace(/\s+/g, " ").trim() : "";
      } catch (e) {
        return "";
      }
    };

    let idLine = lines.find((l) => l.indexOf("#" + id) !== -1) || "";
    if (!idLine) {
      const m = ID_RE.exec(raw);
      idLine = m ? raw.slice(Math.max(0, m.index - 8)).split("\n")[0].trim() : "";
    }

    // Packzy real DOM: name/subject/preview/time er nijer class ache.
    const elName = pick(".ticket-item__name");
    const elSubject = pick(".ticket-item__subject");
    const elPreview = pick(".ticket-item__preview");
    const elTime = pick(".ticket-item__time");

    const timeText = elTime || findRowTime(lines, idLine, raw);
    let name = elName || idLine.replace(new RegExp("#\\s*" + id), "").trim();
    if (timeText && name.length > timeText.length + 2) {
      try {
        const re = new RegExp("\\s*" + timeText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "i");
        name = name.replace(re, "").trim();
      } catch (e) {
        /* ignore */
      }
    }
    if (!elName) {
      name = name.replace(/^[A-Z]\s+(?=\S)/, "").trim();
    }
    name = name.replace(/\s{2,}/g, " ").replace(/[·|]+$/g, "").trim();

    const idx = lines.indexOf(idLine);
    // idLine-e naam na thakle (packzy: name alada line-e) porer line theke nao.
    if (!name && idx >= 0) {
      for (let j = idx + 1; j < Math.min(lines.length, idx + 4); j++) {
        const l = lines[j];
        if (!l || isTimeText(l) || /^#\d+/.test(l) || /^created\b/i.test(l)) continue;
        if (/^(?:low|high|medium|open|closed|pending|pick up|delivery)$/i.test(l)) continue;
        name = l;
        break;
      }
    }

    let subject = elSubject;
    if (!subject && idx >= 0) {
      for (let j = idx + 1; j < Math.min(lines.length, idx + 4); j++) {
        const l = lines[j];
        if (!l || l.length < 2 || isTimeText(l) || l === name) continue;
        if (/^#\d+/.test(l)) continue;
        subject = l;
        break;
      }
    }

    const skip = new Set([
      "low",
      "high",
      "medium",
      "open",
      "closed",
      "pending",
      "delivery",
      "support",
      "other",
      "payment",
      "billing",
      "service",
      "pick up",
      "assigned",
      "unassigned",
      "new",
    ]);
    let snippet = elPreview;
    if (!snippet) {
      for (const l of lines) {
        if (l === idLine || l === subject || l === name) continue;
        if (isTimeText(l)) continue;
        if (skip.has(l.toLowerCase())) continue;
        if (/^created\b/i.test(l)) continue;
        if (l.length > snippet.length) snippet = l;
      }
    }

    return {
      name: name.slice(0, 80),
      subject: subject.slice(0, 90),
      snippet: snippet.slice(0, 200),
      timeText,
      lastActivityAt: parseTimeToMs(timeText, 0),
    };
  }

  /* ----------------------------- thread finding ---------------------------- */

  let threadCache = { el: null, at: 0 };

  function getThreadRoot(force) {
    const t = now();
    if (!force && threadCache.el && threadCache.el.isConnected && t - threadCache.at < 3000) return threadCache.el;
    const el = computeThreadRoot();
    threadCache = { el, at: t };
    return el;
  }

  function computeThreadRoot() {
    if (state.settings.customThreadSelector) {
      try {
        const el = document.querySelector(state.settings.customThreadSelector);
        if (el) return el;
      } catch (e) {
        /* invalid selector */
      }
    }

    const rows = collectRows();
    if (!rows.length) return null;

    let listRight = 0;
    for (const [, el] of rows) {
      const r = el.getBoundingClientRect();
      if (r.right > listRight) listRight = r.right;
    }
    if (!listRight) return null;

    const vw = window.innerWidth;
    const box = findReplyBox(listRight, vw);
    if (box) {
      const col = climbToColumn(box, listRight, vw);
      if (col) return col;
    }

    const leaves = collectTimeLeaves(document, listRight - 5, vw * 0.93);
    if (!leaves.length) return null;
    leaves.sort((a, b) => b.rect.bottom - a.rect.bottom);

    let cur = leaves[0].el;
    let best = null;
    let bestCount = 0;
    for (let i = 0; i < 11 && cur && cur !== document.body; i++) {
      const c = countTimeLeaves(cur, 420);
      if (c > bestCount) {
        best = cur;
        bestCount = c;
      }
      cur = cur.parentElement;
    }
    return best;
  }

  function findReplyBox(listRight, vw) {
    const sel = 'textarea, [contenteditable="true"], [contenteditable=""], input[type="text"][placeholder]';
    let best = null;
    let bestBottom = -1;
    const nodes = document.querySelectorAll(sel);
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 18) continue;
      if (r.left < listRight - 50) continue;
      if (r.left > vw * 0.9) continue;
      if (r.bottom > window.innerHeight + 10) continue;
      if (r.bottom > bestBottom) {
        bestBottom = r.bottom;
        best = el;
      }
    }
    return best;
  }

  function climbToColumn(box, listRight, vw) {
    let cur = box;
    let best = null;
    for (let i = 0; i < 12 && cur && cur !== document.body; i++) {
      const r = cur.getBoundingClientRect();
      if (r.left < listRight - 50) break;
      if (r.width > vw * 0.85) break;
      if (r.width >= 200 && r.height >= 140) best = cur;
      cur = cur.parentElement;
    }
    return best || (box ? box.parentElement : null);
  }

  function countTimeLeaves(root, cap) {
    if (!root) return 0;
    let count = 0;
    let guard = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode()) && guard++ < (cap || 500)) {
      if (isTimeText((n.nodeValue || "").trim())) count++;
    }
    return count;
  }

  function collectTimeLeaves(root, minLeft, maxLeft) {
    const out = [];
    if (!root) return out;
    let guard = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode()) && guard++ < 7000) {
      const text = (n.nodeValue || "").trim();
      if (!text || text.length > 40) continue;
      if (!isTimeText(text)) continue;
      const el = n.parentElement;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (r.left < minLeft || r.right > maxLeft) continue;
      out.push({ el, rect: r, text });
    }
    return out;
  }

  /* --------------------------- message direction --------------------------- */

  function labelSender(startEl, stopEl) {
    // Packzy te message wrapper-e explicit class thake: .msg--inbound / .msg--outbound
    try {
      const wrapper = startEl.closest && startEl.closest('[class*="msg--"]');
      if (wrapper) {
        const cls = String(wrapper.className || "");
        if (/msg--inbound|msg--customer|msg--merchant/i.test(cls)) return "customer";
        if (/msg--outbound|msg--agent|msg--admin/i.test(cls)) return "agent";
      }
    } catch (e) {
      /* ignore */
    }

    let cur = startEl;
    for (let i = 0; i < 9 && cur && cur !== stopEl && cur !== document.body; i++) {
      const head = (cur.textContent || "").slice(0, 160);
      // role badge text can be glued to the message ("...AgentMerchant..."),
      // so no word-boundary requirement here.
      // packzy panel-e customer role often "Merchant".
      const hasAgent = /Agent|Admin/i.test(head);
      const hasCustomer = /Customer|Merchant/i.test(head);
      if (hasAgent !== hasCustomer) return hasAgent ? "agent" : "customer";
      cur = cur.parentElement;
    }
    return null;
  }

  function messageContainer(startEl, stopEl) {
    let cur = startEl;
    for (let i = 0; i < 9 && cur && cur !== stopEl && cur !== document.body; i++) {
      const txt = cur.textContent || "";
      if (/Agent|Customer|Merchant|Admin/i.test(txt) && txt.length > 8) return cur;
      cur = cur.parentElement;
    }
    return startEl.parentElement || startEl;
  }

  function findBubbleIn(container) {
    if (!container) return null;
    let best = null;
    let bestLen = 0;
    let nodes = [];
    try {
      nodes = container.querySelectorAll("*");
    } catch (e) {
      nodes = [];
    }
    const limit = Math.min(nodes.length, 200);
    for (let i = 0; i < limit; i++) {
      const el = nodes[i];
      if (el.children.length > 4) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 14) continue;
      const cs = getComputedStyle(el);
      const radius = parseFloat(cs.borderTopLeftRadius) || 0;
      const bg = cs.backgroundColor || "";
      const hasBg = !!bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
      if (radius >= 6 || hasBg) {
        const len = (el.innerText || el.textContent || "").length;
        if (len > bestLen) {
          best = el;
          bestLen = len;
        }
      }
    }
    return best;
  }

  function cleanBubbleText(bubble) {
    let text = ((bubble && (bubble.innerText || bubble.textContent)) || "").replace(/\s+/g, " ").trim();
    text = text
      .replace(/\b\d{1,2}:\d{2}\s*(?:AM|PM)\b(?:\s*[·|]\s*(?:Read|Delivered|Sent))?/gi, "")
      .replace(/\b(?:Read|Delivered|Sent)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    return text.slice(0, 180);
  }

  // Ek ta message wrapper khuje ber kore (jate exactly ekta time thake),
  // jate thread-er onno message ba header theke text na uthe.
  function closestMessage(startEl, stopEl) {
    let cur = startEl.parentElement || startEl;
    let best = cur;
    for (let i = 0; i < 9 && cur && cur !== stopEl && cur !== document.body; i++) {
      if (countTimeLeaves(cur, 300) === 1) best = cur;
      else break;
      cur = cur.parentElement;
    }
    return best;
  }

  function readThreadLast(threadEl) {
    if (!threadEl) return null;
    const tr = threadEl.getBoundingClientRect();
    const centerX = tr.left + tr.width / 2;
    const leaves = collectTimeLeaves(threadEl, tr.left - 5, tr.right + 5);
    if (!leaves.length) return null;

    leaves.sort((a, b) => b.rect.bottom - a.rect.bottom);
    const last = leaves[0];
    const mid = last.rect.left + last.rect.width / 2;

    let sender = mid > centerX ? "agent" : "customer";
    const byLabel = labelSender(last.el, threadEl);
    if (byLabel) sender = byLabel;

    const container = messageContainer(last.el, threadEl);
    const msgEl = closestMessage(last.el, threadEl) || container;
    const bubble = findBubbleIn(msgEl) || msgEl;
    let text = cleanBubbleText(bubble);
    if (!text) text = cleanBubbleText(msgEl);

    return {
      sender,
      timeText: last.text.replace(/\s*[·|]\s*(?:Read|Delivered|Sent)\s*/i, "").trim(),
      text,
    };
  }

  // Thread-er shesh koyekta message (dashboard inline peek-er jonno)
  function readThreadRecent(threadEl, limit) {
    const out = [];
    if (!threadEl) return out;

    let nodes = [];
    try {
      nodes = [...threadEl.querySelectorAll("article.msg, .msg, [class*='msg--']")];
    } catch (e) {
      nodes = [];
    }

    const items = nodes.filter((el) => {
      if (!el || !el.isConnected) return false;
      const cls = String(el.className || "");
      if (!/(?:^|\s)msg(?:\s|$)|msg--/i.test(cls)) return false;
      // nested message wrapper ba time-less container bad
      if (el.querySelector("article.msg, .msg, [class*='msg--']")) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 30 || r.height < 14) return false;
      return true;
    });

    const tr = threadEl.getBoundingClientRect();
    const centerX = tr.left + tr.width / 2;

    for (const el of items) {
      const bodyEl = el.querySelector(".msg__body, .bubble") || findBubbleIn(el) || el;
      let text = cleanBubbleText(bodyEl);
      if (!text) text = cleanBubbleText(el);
      if (!text) continue;

      const r = el.getBoundingClientRect();
      const leaves = collectTimeLeaves(el, r.left - 8, r.right + 8);
      leaves.sort((a, b) => a.rect.top - b.rect.top);
      const timeText = leaves.length
        ? leaves[0].text.replace(/\s*[·|]\s*(?:Read|Delivered|Sent)\s*/i, "").trim()
        : "";

      let sender = labelSender(el, threadEl);
      if (!sender) sender = r.left + r.width / 2 > centerX ? "agent" : "customer";

      out.push({ sender, text: text.slice(0, 240), timeText });
    }

    return out.slice(-Math.max(1, limit || 6));
  }

  function getUrlTicketId() {
    try {
      const v = new URL(location.href).searchParams.get("ticket_id");
      return v && /^\d{4,}$/.test(v) ? v : null;
    } catch (e) {
      return null;
    }
  }

  function buildTicketUrl(id) {
    try {
      const u = new URL(location.href);
      u.searchParams.set("ticket_id", id);
      return u.toString();
    } catch (e) {
      return location.pathname + "?ticket_id=" + encodeURIComponent(id);
    }
  }

  function getActiveThreadId() {
    const thread = getThreadRoot();
    if (!thread) return null;
    const tr = thread.getBoundingClientRect();
    let guard = 0;
    const walker = document.createTreeWalker(thread, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode()) && guard++ < 3500) {
      const txt = (n.nodeValue || "").trim();
      if (!txt) continue;
      const m = ID_RE.exec(txt);
      if (!m) continue;
      const el = n.parentElement;
      if (!el) continue;
      if (!isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.top < tr.top + 140 && r.bottom > tr.top - 20) return m[1];
    }
    const m2 = ID_RE.exec(thread.innerText || "");
    if (m2) return m2[1];
    return getUrlTicketId();
  }

  function threadFingerprint() {
    const t = getThreadRoot();
    if (!t) return "";
    const txt = (t.innerText || "").replace(/\s+/g, " ");
    return txt.length + ":" + hash(txt.slice(-600));
  }

  function scrollThreadToBottom() {
    const thread = getThreadRoot();
    if (!thread) return;
    let best = null;
    let nodes = [];
    try {
      nodes = thread.querySelectorAll("*");
    } catch (e) {
      nodes = [];
    }
    const limit = Math.min(nodes.length, 3000);
    for (let i = 0; i < limit; i++) {
      const el = nodes[i];
      if (!el || !el.isConnected) continue;
      if (el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 100) {
        if (!best || el.scrollHeight > best.scrollHeight) best = el;
      }
    }
    if (best) {
      try {
        best.scrollTop = best.scrollHeight;
      } catch (e) {
        /* ignore */
      }
    }
  }

  /* -------------------------------- clicking ------------------------------- */

  function clickRow(row) {
    if (!row) return false;
    try {
      row.scrollIntoView({ block: "center", inline: "nearest" });
    } catch (e) {
      /* ignore */
    }
    const r = row.getBoundingClientRect();
    const x = Math.round(r.left + Math.min(r.width * 0.35, 130));
    const y = Math.round(r.top + r.height / 2);
    const target = document.elementFromPoint(x, y) || row;

    const fire = (type, Ctor, extra) => {
      try {
        const opts = Object.assign(
          { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 },
          extra || {}
        );
        target.dispatchEvent(new Ctor(type, opts));
      } catch (e) {
        /* ignore */
      }
    };

    fire("pointerover", PointerEvent);
    fire("pointerenter", PointerEvent);
    fire("pointerdown", PointerEvent, { buttons: 1 });
    fire("mousedown", MouseEvent, { buttons: 1 });
    fire("pointerup", PointerEvent, { buttons: 0 });
    fire("mouseup", MouseEvent, { buttons: 0 });
    fire("click", MouseEvent, { buttons: 0 });
    return true;
  }

  async function waitForOpen(id, prevFp) {
    const t0 = now();
    const deadline = t0 + state.settings.loadTimeoutMs;
    let changedAt = 0;

    while (now() < deadline) {
      if (state.cancelScan) return false;
      await sleep(160);

      const tid = getActiveThreadId();
      const fp = threadFingerprint();

      if (tid === id && fp && fp !== prevFp) return true;
      if (tid === id && now() - t0 > 1000) return true;

      if (fp && fp !== prevFp) {
        if (!changedAt) changedAt = now();
        if (now() - changedAt > 380) return true;
      }
    }
    return false;
  }

  /* -------------------------------- badges --------------------------------- */

  function applyRowBadge(id, rec) {
    if (!state.settings.showBadges) return;
    const row = findRowById(id);
    if (!row) return;

    let badge = row.querySelector("." + BADGE_CLASS);
    const cls =
      BADGE_CLASS + (rec.needsReply ? " sfw-needs" : rec.lastSender === "agent" ? " sfw-done" : " sfw-unknown");
    if (!badge) {
      badge = document.createElement("span");
      if (getComputedStyle(row).position === "static") row.style.position = "relative";
      row.appendChild(badge);
    }
    if (badge.className !== cls) badge.className = cls;

    const rel = rec.lastActivityAt
      ? fmtAgo(rec.lastActivityAt)
      : rec.listTimeText || rec.lastMessageTimeText || "";
    const suffix = rel ? " \u00b7 " + rel : "";
    const label = rec.needsReply
      ? "\u25cf Customer replied" + suffix
      : rec.lastSender === "agent"
      ? "\u2713 You replied" + suffix
      : "? Not checked";
    if (badge.textContent !== label) badge.textContent = label;

    const title = [
      rec.name || "#" + id,
      rec.subject ? "Subject: " + rec.subject : "",
      rec.needsReply
        ? "Last message: customer"
        : rec.lastSender === "agent"
        ? "Last message: you (agent)"
        : "Last message: not determined",
      rel ? "Last activity: " + rel : "",
      rec.lastMessagePreview ? "Preview: " + rec.lastMessagePreview : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (badge.title !== title) badge.title = title;

    row.classList.toggle("sfw-row-needs", !!rec.needsReply);
    row.classList.toggle("sfw-row-done", rec.lastSender === "agent" && !rec.needsReply);
  }

  function removeAllBadges() {
    document.querySelectorAll("." + BADGE_CLASS).forEach((el) => el.remove());
    document.querySelectorAll(".sfw-row-needs, .sfw-row-done").forEach((el) => {
      el.classList.remove("sfw-row-needs", "sfw-row-done");
    });
  }

  function refreshAllBadges() {
    const rows = collectRows(true);
    for (const [id] of rows) {
      const rec = state.tickets.get(id);
      if (rec) applyRowBadge(id, rec);
    }
  }

  /* --------------------------------- scan ---------------------------------- */

  const LOAD_MORE_RE =
    /(?:load|show|see|view)\s*(?:more|older|previous)\b|(?:more|older|previous)\s*(?:tickets|results|rows|items|messages)|আরও\s*দেখুন|আরো\s*দেখুন|আরও|আরো|লোড\s*মোর|लोड\s*मोर/i;

  function looksLikePager(el, txt) {
    const cls = String(el.className || "") + " " + String(el.getAttribute("aria-label") || "");
    if (/(?:pagination|pager|load|more|next)/i.test(cls)) return true;
    return /^(?:next|next page|›|»|→)$/i.test(txt);
  }

  // Paginated/infinite list hole "Load more" / next button click kore dey.
  function clickLoadMore() {
    const candidates = [];
    const push = (el) => {
      if (el && el.isConnected && candidates.indexOf(el) === -1) candidates.push(el);
    };

    try {
      document
        .querySelectorAll('button, a, [role="button"], [wire\\:click], [x-on\\:click]')
        .forEach(push);
    } catch (e) {
      /* ignore */
    }
    try {
      document
        .querySelectorAll(
          '[class*="load" i], [class*="more" i], [class*="pagination" i], [class*="pager" i], [class*="next" i]'
        )
        .forEach(push);
    } catch (e) {
      /* ignore */
    }

    // Fallback: plain div/span "Load more" (class/role chara)
    try {
      document.querySelectorAll("button, a, span, div").forEach((el) => {
        if (el.children.length > 2) return;
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (t && t.length <= 50) push(el);
      });
    } catch (e) {
      /* ignore */
    }

    for (const el of candidates) {
      if (!el || !el.isConnected) continue;
      if (el.closest && el.closest(".sfw-panel, .sfw-fab, .sfw-toast, .sfw-badge")) continue;

      let txt = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!txt || txt.length > 50) continue;
      if (/loading|please wait|opening/i.test(txt)) continue;

      const isLoadMore = LOAD_MORE_RE.test(txt);
      const isPager = looksLikePager(el, txt);
      if (!isLoadMore && !isPager) continue;

      // "Next day delivery" type text vul kore click na kore
      if (!isLoadMore && !/(?:pagination|pager|next)/i.test(String(el.className || ""))) continue;

      if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;

      const r = el.getBoundingClientRect();
      if ((r.width < 12 || r.height < 10) && !(el.offsetWidth || el.offsetHeight || el.getClientRects().length)) {
        continue;
      }

      try {
        // Kichu UI-te button viewport-e na thakle click handler fire kore na.
        try {
          el.scrollIntoView({ block: "center" });
        } catch (e) {
          /* ignore */
        }
        el.click();
        return true;
      } catch (e) {
        /* ignore */
      }
    }
    return false;
  }

  // Row-er kachakachi section/heading theke section name ber kore (dashboard grouping)
  function rowSection(el) {
    let cur = el;
    for (let i = 0; i < 10 && cur && cur !== document.body; i++) {
      let prev = cur.previousElementSibling;
      let hops = 0;
      while (prev && hops++ < 8) {
        const txt = (prev.textContent || "").replace(/\s+/g, " ").trim();
        if (/^(H1|H2|H3|H4|H5|H6|HEADER|LEGEND)$/.test(prev.tagName) && txt && txt.length < 45) {
          return txt;
        }
        try {
          const h = prev.querySelector("h1,h2,h3,h4,h5,h6,.section-title,.card-title");
          if (h) {
            const t = (h.textContent || "").replace(/\s+/g, " ").trim();
            if (t && t.length < 45) return t;
          }
        } catch (e) {
          /* ignore */
        }
        prev = prev.previousElementSibling;
      }
      cur = cur.parentElement;
    }
    return "";
  }

  // Ticket row gulo je scrollable container-er bhitor e ache, sudhu segulo return kore
  function listScrollers() {
    const rows = collectRows(true);
    const rowEls = rows.map(([, el]) => el).filter(Boolean);
    const out = [];
    const seen = new Set();

    const containsRow = (el) => rowEls.some((r) => r !== el && el.contains(r));

    const consider = (el) => {
      if (!el || seen.has(el) || el === document.body || el === document.documentElement) return;
      let cs;
      try {
        cs = getComputedStyle(el);
      } catch (e) {
        return;
      }
      if (!/(auto|scroll|overlay)/.test(cs.overflowY)) return;
      if (el.scrollHeight <= el.clientHeight + 16) return;
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 90) return;
      if (!containsRow(el)) return;
      seen.add(el);
      out.push(el);
    };

    for (const el of rowEls) {
      let cur = el.parentElement;
      for (let i = 0; i < 14 && cur && cur !== document.body; i++) {
        consider(cur);
        cur = cur.parentElement;
      }
    }

    if (!out.length) {
      const one = findListScroller();
      if (one) out.push(one);
    }
    return out;
  }

  // Active section label (e.g. "Mine 297" -> "Mine") dashboard grouping-er jonno
  let pendingSection = "";

  function isActiveQueueTab(el) {
    const cls = String(el.className || "");
    if (/(?:^|[\s_-])(?:active|on|selected|is-active)(?:$|[\s_-])/i.test(cls)) return true;
    if (el.getAttribute && el.getAttribute("aria-selected") === "true") return true;
    return false;
  }

  function hasQueueTabs() {
    try {
      const els = document.querySelectorAll('.scope-pill, [role="tab"], .nav-link, .tab, .source-tab');
      for (const el of els) {
        const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (/^(?:unassigned|assigned|all\s*open|my\s*tickets|mine)\b/i.test(txt) || /^mine\d*/i.test(txt)) {
          return true;
        }
      }
    } catch (e) {
      /* ignore */
    }
    return false;
  }

  function findMineTab() {
    let els = [];
    try {
      els = [...document.querySelectorAll('.scope-pill, [role="tab"], .nav-link, .tab, .source-tab')];
    } catch (e) {
      return null;
    }
    for (const el of els) {
      const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
      // Text "Mine297" er moto glued hote pare, tai \b chara match.
      if (/^(?:my\s*tickets|mine)/i.test(txt)) return el;
    }
    return null;
  }

  // Packzy te apnar kaj sudhu "Mine" queue-te. Scan suru holei Mine select koro,
  // onno section (Unassigned / Assigned / All open) kokhono scan korbo na.
  async function ensureMineSection() {
    const mine = findMineTab();
    if (!mine) return false;
    pendingSection = "Mine";
    if (isActiveQueueTab(mine)) return true;

    const firstText = () => {
      const el = document.querySelector(".ticket-item");
      return el ? (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 100) : "";
    };
    const beforeText = firstText();

    try {
      mine.click();
    } catch (e) {
      return false;
    }

    // List refresh na howa porjonto wait koro (purano section-er row scan na hoy).
    for (let i = 0; i < 14; i++) {
      await sleep(300);
      if (isActiveQueueTab(mine) && firstText() && (firstText() !== beforeText || !beforeText)) break;
    }
    await sleep(500);
    pendingSection = "Mine";
    return true;
  }

  async function assertMineSafe() {
    const ok = await ensureMineSection();
    if (!ok && hasQueueTabs()) {
      toast("Mine tab paoa jayni — onno queue (Assigned/All) scan bondho kora holo.");
      return { ok: false, hasMine: false };
    }
    return { ok: true, hasMine: ok };
  }

  function activeSectionLabel() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const trySelectors = (sels) => {
      for (const sel of sels) {
        let els = [];
        try {
          els = [...document.querySelectorAll(sel)];
        } catch (e) {
          continue;
        }
        const out = [];
        for (const el of els) {
          const r = el.getBoundingClientRect();
          if (r.width < 20 || r.height < 12) continue;
          if (r.left > vw * 0.92 || r.top > vh * 0.95) continue;
          const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!txt || txt.length > 50) continue;
          if (txt.includes("#")) continue; // ticket row, not a section tab
          out.push({ txt, area: r.width * r.height });
        }
        if (out.length) {
          out.sort((a, b) => b.area - a.area);
          return out[0].txt;
        }
      }
      return "";
    };

    // Queue/scope pill sobcheye age — packzy te "Mine297" eita.
    let label = trySelectors([
      ".scope-pill--on",
      '[class*="scope-pill"][class*="on"]',
      '[class*="scope-pill"][class*="active"]',
      '[class*="queue"][class*="active"]',
      '[class*="queue"][class*="on"]',
    ]);

    if (!label) {
      label = trySelectors([
        '.active',
        '.selected',
        '[aria-selected="true"]',
        '.is-active',
        '[class*="active"]',
      ]);
      if (label && /^(?:inbox|all|support)\b/i.test(label)) label = "";
    }

    if (!label) return "";
    return label.replace(/\s*\d[\d,]*\s*$/, "").trim();
  }

  function collectInto(acc) {
    let rows = [];
    try {
      rows = collectRows(true);
    } catch (e) {
      rows = [];
    }
    for (const [id, el] of rows) {
      if (acc.has(id)) continue;
      let info = {};
      try {
        info = readListRow(el, id);
      } catch (e) {
        info = {};
      }
      acc.set(
        id,
        Object.assign(
          { id, section: pendingSection || rowSection(el) || "", ticketUrl: buildTicketUrl(id) },
          info
        )
      );
    }
    if (state.preloading) state.preloadCount = acc.size;
    return acc;
  }

  // Ek scroller upor theke niche, tarpor niche theke upor — virtualized list-er
  // scroll-anchoring gap gulo ei reverse pass e dhora pore.
  // Load-more click er por row ashte 1-4 second lagte pare — poll kore dekho.
  async function tryLoadMore(acc) {
    if (!clickLoadMore()) return false;
    const before = acc.size;
    for (let i = 0; i < 8; i++) {
      await sleep(500);
      collectInto(acc);
      if (acc.size > before) return true;
    }
    return acc.size > before;
  }

  // Koto dur porjonto scroll kora hoyeche mone rakhe — notun page ashle
  // sudhu notun area sweep kori, prothom theke abar na.
  const sweptMax = new Map();

  // Ek scroller upor theke niche (jotokhon na sesh hoy), tarpor niche theke upor.
  // scrollHeight barle (infinite scroll / load more) sei notun area-o sweep hoy.
  async function sweepScroller(s, acc, factor, full) {
    const step = Math.max(110, Math.floor(Math.max(160, s.clientHeight || 400) * factor));
    const positions = [];
    let guard = 0;

    const covered = full ? 0 : Math.max(0, (sweptMax.get(s) || 0) - Math.floor((s.clientHeight || 400) * 0.6));
    let pos = covered;
    try {
      s.scrollTop = pos;
    } catch (e) {
      /* ignore */
    }
    await sleep(full ? 240 : 150);
    collectInto(acc);

    while (guard++ < 500) {
      if (state.cancelScan || !s.isConnected) return;
      const max = Math.max(0, (s.scrollHeight || 0) - (s.clientHeight || 0));
      if (pos > max) pos = max;
      try {
        s.scrollTop = pos;
      } catch (e) {
        /* ignore */
      }
      positions.push(pos);
      await sleep(full ? 290 : 190);
      collectInto(acc);
      if (pos >= max) break;
      pos = Math.min(max, pos + step);
    }

    // Reverse pass — scroll anchoring-e hariye jawa row dhore.
    for (let i = positions.length - 1; i >= 0; i--) {
      if (state.cancelScan || !s.isConnected) return;
      try {
        s.scrollTop = positions[i];
      } catch (e) {
        /* ignore */
      }
      await sleep(full ? 250 : 160);
      collectInto(acc);
    }

    try {
      const end = Math.max(0, (s.scrollHeight || 0) - (s.clientHeight || 0));
      const prev = sweptMax.get(s) || 0;
      sweptMax.set(s, Math.max(prev, end));
    } catch (e) {
      /* ignore */
    }
  }

  async function sweepWindow(acc, factor) {
    const root = document.scrollingElement || document.documentElement;
    const step = Math.max(160, Math.floor(window.innerHeight * factor));
    const positions = [];
    let guard = 0;
    let pos = 0;

    window.scrollTo(0, 0);
    await sleep(200);
    collectInto(acc);

    while (guard++ < 500) {
      if (state.cancelScan) return;
      const max = Math.max(0, (root.scrollHeight || 0) - window.innerHeight);
      if (pos > max) pos = max;
      window.scrollTo(0, pos);
      positions.push(pos);
      await sleep(260);
      collectInto(acc);
      if (pos >= max) break;
      pos = Math.min(max, pos + step);
    }

    for (let i = positions.length - 1; i >= 0; i--) {
      if (state.cancelScan) return;
      window.scrollTo(0, positions[i]);
      await sleep(220);
      collectInto(acc);
    }
  }

  function listScrollHeight(scrollers) {
    let h = 0;
    for (const s of scrollers) {
      try {
        h += Math.max(0, s.scrollHeight || 0);
      } catch (e) {
        /* ignore */
      }
    }
    const root = document.scrollingElement || document.documentElement;
    return h + (root ? Math.max(0, root.scrollHeight || 0) : 0);
  }

  async function scrollAllScrollers(acc, maxPasses) {
    const limit = maxPasses || 40;
    let idle = 0;

    for (let pass = 0; pass < limit && idle < 2; pass++) {
      if (state.cancelScan) break;

      // Protibar notun kore khujo — "Load more" / re-render-e DOM node bodlate pare.
      let scrollers = listScrollers();
      const before = acc.size;
      const heightBefore = listScrollHeight(scrollers);
      const full = pass === 0;
      const factor = full ? 0.6 : 0.85;

      if (!scrollers.length) {
        await sweepWindow(acc, full ? 0.6 : 0.85);
      } else {
        for (const s of scrollers) {
          if (!s.isConnected) continue;
          await sweepScroller(s, acc, factor, full);
        }
      }
      collectInto(acc);

      // Notun row na ashleo list lamba hole (infinite scroll) aro pass chai.
      scrollers = listScrollers();
      const grew = listScrollHeight(scrollers) > heightBefore + 8;

      if (acc.size === before && !grew) {
        if (await tryLoadMore(acc)) {
          idle = 0;
          continue;
        }
        idle++;
      } else {
        idle = 0;
      }
    }
    return acc;
  }

  // Dashboard-e onek section/tab thakle protita tab click kore ticket collect kore
  async function sweepSections(acc) {
    const tabs = [];
    try {
      document
        .querySelectorAll('[role="tab"], .nav-link, .nav-tabs button, .nav-tabs a, .tab, .tabs button, .tabs a')
        .forEach((el) => {
          if (!el || !el.isConnected) return;
          const r = el.getBoundingClientRect();
          if (r.width < 18 || r.height < 12) return;
          if (r.left > window.innerWidth * 0.72) return;
          const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!txt || txt.length > 40) return;
          tabs.push(el);
        });
    } catch (e) {
      /* ignore */
    }
    if (tabs.length < 2) return acc;

    const original =
      tabs.find((t) => /(?:^|\s)(?:active|selected|is-active|show)(?:\s|$)/i.test(String(t.className))) ||
      null;

    for (const t of tabs.slice(0, 16)) {
      if (state.cancelScan) break;
      try {
        t.click();
        await sleep(650);
        collectInto(acc);
        await scrollAllScrollers(acc, 45);
      } catch (e) {
        /* ignore */
      }
    }

    if (original && original.isConnected) {
      try {
        original.click();
        await sleep(500);
        collectInto(acc);
      } catch (e) {
        /* ignore */
      }
    }
    return acc;
  }

  async function preloadAllRows() {
    const mineCheck = await assertMineSafe();
    if (!mineCheck.ok) {
      return { ids: [], meta: {}, aborted: true };
    }
    const hasMine = mineCheck.hasMine;
    pendingSection = activeSectionLabel() || pendingSection || (hasMine ? "Mine" : "");
    sweptMax.clear();
    const acc = new Map();
    collectInto(acc);

    state.preloading = true;
    state.preloadCount = acc.size;
    const tick = setInterval(() => {
      try {
        renderPanel();
      } catch (e) {
        /* ignore */
      }
    }, 700);

    const scrollers = listScrollers();
    const startTops = scrollers.map((s) => s.scrollTop);

    // NOTE: tab/section click kori na — jei section active (e.g. "Mine")
    // sekhaner sob ticket scroll kore scan hoy. Onno section click korle
    // 27k+ assigned ticket scan hoye jete pare.
    try {
      await scrollAllScrollers(acc, 60);
    } finally {
      clearInterval(tick);
      state.preloading = false;
      state.preloadCount = 0;
    }

    scrollers.forEach((s, i) => {
      if (s.isConnected) {
        try {
          s.scrollTop = startTops[i] || 0;
        } catch (e) {
          /* ignore */
        }
      }
    });
    await sleep(250);
    collectInto(acc);

    return { ids: [...acc.keys()], meta: Object.fromEntries(acc) };
  }

  /* ------------------------------ scan session ----------------------------- */

  function readScanSession() {
    try {
      const raw = sessionStorage.getItem(SCAN_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeScanSession(s) {
    try {
      sessionStorage.setItem(SCAN_KEY, JSON.stringify(s));
    } catch (e) {
      /* ignore */
    }
  }

  function clearScanSession() {
    try {
      sessionStorage.removeItem(SCAN_KEY);
      sessionStorage.removeItem(SCAN_STOP);
    } catch (e) {
      /* ignore */
    }
  }

  function isScanStopped() {
    try {
      return sessionStorage.getItem(SCAN_STOP) === "1";
    } catch (e) {
      return false;
    }
  }

  function useUrlScan() {
    const mode = state.settings.scanMode || "auto";
    if (mode === "url") return true;
    if (mode === "click") return false;
    return !!getUrlTicketId() || /(^|\.)packzy\.com$/i.test(location.hostname);
  }

  function startScan(opts) {
    if (state.scanning) return Promise.resolve({ ok: true, alreadyScanning: true });
    if (useUrlScan()) return startUrlScan(opts);
    return scanAllClick(opts);
  }

  async function startUrlScan(opts) {
    if (state.scanning) return { ok: true, alreadyScanning: true };

    if (state.settings.confirmScan && !(opts && opts.skipConfirm)) {
      const ok = window.confirm(
        "Apnar Mine section-er sob ticket scan hobe.\n\n" +
          "Age pura list scroll kore sob ticket load hobe (Load older tickets-o click hobe), " +
          "tarpor protiti ticket page reload kore last message check hobe. 297 ticket hole koyek minute lagte pare.\n\nContinue?"
      );
      if (!ok) return { ok: false, cancelled: true };
    }

    try {
      sessionStorage.removeItem(SCAN_STOP);
    } catch (e) {
      /* ignore */
    }

    const mineCheck = await assertMineSafe();
    if (!mineCheck.ok) {
      state.scanning = false;
      renderPanel();
      return { ok: false, error: "Mine tab not found. Support panel-e Mine queue khule abar try korun." };
    }

    let ids = [];
    let meta = {};
    const startedAt = now();
    state.scanStartedAt = startedAt;

    if (state.settings.loadAllRows) {
      state.scanning = true;
      state.cancelScan = false;
      state.progress = { done: 0, total: 0, current: "" };
      renderPanel();
      toast("Loading all tickets by scrolling the full list...", 2500);

      const res = await preloadAllRows();
      if (res.aborted) {
        state.scanning = false;
        state.cancelScan = false;
        renderPanel();
        return { ok: false, error: "Mine tab not found." };
      }
      ids = res.ids;
      meta = res.meta;

      if (state.cancelScan) {
        state.scanning = false;
        state.cancelScan = false;
        renderPanel();
        return { ok: false, cancelled: true };
      }
    } else {
      pendingSection = activeSectionLabel() || (mineCheck.hasMine ? "Mine" : "");
      const acc = new Map();
      collectInto(acc);
      ids = [...acc.keys()];
      meta = Object.fromEntries(acc);
    }

    if (!ids.length) {
      state.scanning = false;
      renderPanel();
      toast("Kono ticket row paoa jayni. Support panel page-e achen kina check korun.");
      return { ok: false, error: "Kono ticket paoa jayni. Support panel-e login ache kina check korun." };
    }

    state.scanning = true;
    state.cancelScan = false;
    state.scanStartedAt = startedAt;
    state.progress = { done: 0, total: ids.length, current: ids[0] };
    renderPanel();

    writeScanSession({
      ids,
      meta,
      index: 0,
      total: ids.length,
      attempts: 0,
      originalUrl: location.href,
      startedAt,
      fullMine: !!state.settings.loadAllRows,
    });

    state.progress = { done: 0, total: ids.length, current: ids[0] };
    renderPanel();
    toast("Starting scan: " + ids.length + " tickets", 1800);
    await sleep(400);

    if (isScanStopped()) {
      state.scanning = false;
      state.scanStartedAt = 0;
      renderPanel();
      return { ok: false, cancelled: true };
    }
    location.assign(buildTicketUrl(ids[0]));
    return { ok: true, total: ids.length };
  }

  async function resumeUrlScan() {
    const session = readScanSession();
    if (!session || !Array.isArray(session.ids) || !session.ids.length) return;

    if (isScanStopped()) {
      clearScanSession();
      return;
    }

    if (session.index >= session.ids.length) {
      finishUrlScan(session);
      return;
    }

    state.scanning = true;
    state.cancelScan = false;
    state.scanStartedAt = session.startedAt || state.scanStartedAt || now();
    state.progress = {
      done: session.index,
      total: session.total || session.ids.length,
      current: session.ids[session.index],
    };
    renderPanel();

    const expectedId = session.ids[session.index];
    const currentId = getUrlTicketId() || getActiveThreadId();

    if (currentId !== expectedId) {
      session.attempts = (session.attempts || 0) + 1;
      if (session.attempts > 3) {
        session.index++;
        session.attempts = 0;
        writeScanSession(session);
        if (session.index >= session.ids.length) {
          finishUrlScan(session);
          return;
        }
        location.assign(buildTicketUrl(session.ids[session.index]));
        return;
      }
      writeScanSession(session);
      await sleep(450);
      if (isScanStopped()) {
        clearScanSession();
        return;
      }
      location.assign(buildTicketUrl(expectedId));
      return;
    }

    const deadline = now() + Math.max(state.settings.loadTimeoutMs, 4500);
    let res = null;
    let threadEl = null;

    while (now() < deadline) {
      if (isScanStopped()) {
        clearScanSession();
        state.scanning = false;
        renderPanel();
        return;
      }
      await sleep(320);
      const thread = getThreadRoot(true);
      if (!thread) continue;
      threadEl = thread;
      res = readThreadLast(thread);
      if (res) break;
    }

    // List page-e scan shuru hole metaInfo (list row) beshi reliable.
    // Ticket page-er row parse vul hote pare, tai sudhu missing field fill koro.
    const metaInfo = (session.meta && session.meta[expectedId]) || {};
    const row = findRowById(expectedId);
    const live = row ? readListRow(row, expectedId) : null;
    const info = Object.assign({}, metaInfo);
    if (live) {
      for (const k of Object.keys(live)) {
        const v = live[k];
        const cur = info[k];
        if (v !== "" && v != null && (cur === undefined || cur === "" || (k === "lastActivityAt" && !cur))) {
          info[k] = v;
        }
      }
    }
    const prev = state.tickets.get(expectedId) || {};
    const rec = Object.assign({}, prev, info, {
      id: expectedId,
      section: info.section || prev.section || "",
      ticketUrl: info.ticketUrl || prev.ticketUrl || buildTicketUrl(expectedId),
      lastSender: res ? res.sender : "unknown",
      lastMessageTimeText: res ? res.timeText : "",
      lastMessagePreview: res ? res.text : info.snippet || "",
      recent: threadEl
        ? readThreadRecent(threadEl, 6)
        : res
        ? [{ sender: res.sender, text: res.text, timeText: res.timeText }]
        : prev.recent || [],
      needsReply: !!res && res.sender === "customer",
      checkedAt: now(),
    });

    state.tickets.set(expectedId, rec);
    applyRowBadge(expectedId, rec);
    persistNow();

    session.index++;
    session.attempts = 0;
    session.done = session.index;
    writeScanSession(session);

    state.progress = {
      done: session.index,
      total: session.total || session.ids.length,
      current: "",
    };
    renderPanel();

    await sleep(state.settings.scanDelayMs);

    if (session.index >= session.ids.length) {
      finishUrlScan(session);
      return;
    }
    if (isScanStopped()) {
      clearScanSession();
      return;
    }
    location.assign(buildTicketUrl(session.ids[session.index]));
  }

  function finishUrlScan(session) {
    const wasQuick = !!session.quick;
    state.scanning = false;
    if (!wasQuick) state.lastScanAt = now();
    state.progress = {
      done: session.ids.length,
      total: session.ids.length,
      current: "",
    };

    if (wasQuick) {
      const before = session.before || {};
      const newIds = session.ids.filter((id) => {
        const t = state.tickets.get(id);
        return !!(t && t.needsReply && !before[id]);
      });
      state.lastQuickAt = now();
      state.lastDiff = { at: now(), ids: newIds, count: newIds.length };
      persistNow();
      clearScanSession();
      try {
        sessionStorage.setItem("sfwScanFinishedAt", String(now()));
      } catch (e) {
        /* ignore */
      }
      renderPanel();
      if (newIds.length) {
        toast(newIds.length + " ta ticket-e notun customer reply!", 4000);
        notifyQuickDiff(newIds);
      } else {
        toast("Quick check sesh — notun customer reply nai.", 3000);
      }
      state.scanStartedAt = 0;
      const backQuick = session.originalUrl || buildTicketUrl(session.ids[session.ids.length - 1]);
      setTimeout(() => location.assign(backQuick), 500);
      return;
    }

    if (session.fullMine && Array.isArray(session.ids) && session.ids.length > 0) {
      const keep = new Set(session.ids);
      for (const id of [...state.tickets.keys()]) {
        if (!keep.has(id)) state.tickets.delete(id);
      }
    }

    state.scanStartedAt = 0;
    persistNow();
    clearScanSession();
    syncToFirebase();
    try {
      sessionStorage.setItem("sfwScanFinishedAt", String(now()));
    } catch (e) {
      /* ignore */
    }
    renderPanel();
    toast("Scan complete! " + session.ids.length + " tickets checked.", 3500);
    if (state.settings.openDashboard) openDashboard();
    const back = session.originalUrl || buildTicketUrl(session.ids[session.ids.length - 1]);
    setTimeout(() => location.assign(back), 500);
  }

  function stopScan() {
    state.cancelScan = true;
    state.scanning = false;
    state.progress.current = "";
    clearScanSession();
    try {
      sessionStorage.setItem(SCAN_STOP, "1");
    } catch (e) {
      /* ignore */
    }
    renderPanel();
    toast("Scan stopped.");
  }

  /* ---------------------- quick check (incremental) ------------------------ */

  function listSnippet(info) {
    return String((info && (info.snippet || info.subject || "")) || "").trim().slice(0, 240);
  }

  function storedSnippet(t) {
    return String((t && (t.snippet || t.lastMessagePreview || "")) || "").trim().slice(0, 240);
  }

  function hasDraft() {
    try {
      const active = document.activeElement;
      if (active && (active.tagName === "TEXTAREA" || active.isContentEditable)) {
        const v = active.value || active.innerText || "";
        if (String(v).trim()) return true;
      }
      const boxes = document.querySelectorAll(
        'textarea, [contenteditable="true"], [contenteditable=""]'
      );
      for (const b of boxes) {
        const v = b.value || b.innerText || "";
        if (String(v).trim().length > 0) return true;
      }
    } catch (e) {
      /* ignore */
    }
    return false;
  }

  async function quickCheck(opts) {
    const auto = !!(opts && opts.auto);
    if (state.scanning || state.quickChecking) return { skipped: true };

    state.quickChecking = true;
    try {
      const mineCheck = await assertMineSafe();
      if (!mineCheck.ok) {
        return { checked: 0, changed: 0, error: "Mine tab not found." };
      }
      pendingSection = activeSectionLabel() || pendingSection || (mineCheck.hasMine ? "Mine" : "");

      const acc = new Map();
      collectInto(acc);
      if (!acc.size) {
        if (!auto) toast("No ticket rows found. Check that you are on the support list page.");
        return { checked: 0, changed: 0 };
      }

      // List-er preview na bodlale dhore nichi ticket-e notun message nei.
      const changed = [];
      for (const [id, info] of acc) {
        const prev = state.tickets.get(id);
        const live = listSnippet(info);
        if (!prev || (live && live !== storedSnippet(prev))) changed.push(id);
      }

      state.lastQuickAt = now();
      if (!changed.length) {
        state.lastDiff = { at: now(), ids: [], count: 0 };
        persistNow();
        renderPanel();
        if (!auto) toast("Quick check: " + acc.size + " row dekha holo, notun kichu nai.", 2200);
        return { checked: acc.size, changed: 0 };
      }

      const meta = Object.fromEntries(acc);
      const before = {};
      for (const id of changed) {
        before[id] = !!(state.tickets.get(id) && state.tickets.get(id).needsReply);
      }

      writeScanSession({
        ids: changed,
        meta,
        index: 0,
        total: changed.length,
        attempts: 0,
        originalUrl: location.href,
        startedAt: now(),
        quick: true,
        before,
        auto,
      });

      state.quickChecking = false;
      state.scanning = true;
      state.cancelScan = false;
      state.progress = { done: 0, total: changed.length, current: changed[0] };
      renderPanel();
      if (!auto) {
        toast("Quick check: " + changed.length + " ta ticket-e notun activity. Check hocche...", 2500);
      }
      await sleep(450);

      if (isScanStopped()) {
        state.scanning = false;
        renderPanel();
        return { checked: acc.size, changed: changed.length };
      }
      location.assign(buildTicketUrl(changed[0]));
      return { checked: acc.size, changed: changed.length };
    } finally {
      state.quickChecking = false;
    }
  }

  function notifyQuickDiff(ids) {
    if (!state.settings.notify || !ids.length) return;
    const recs = ids.map((id) => state.tickets.get(id)).filter(Boolean);
    const names = recs.slice(0, 3).map((r) => r.name || "#" + r.id).join(", ");
    try {
      chrome.runtime.sendMessage({
        type: "sfw:notify",
        title:
          ids.length +
          " ta notun customer reply" +
          (recs[0] && recs[0].section ? " (" + recs[0].section + ")" : ""),
        message:
          names +
          (recs.length > 3 ? " +" + (recs.length - 3) + " more" : "") +
          "\nQuick check: " +
          new Date().toLocaleTimeString(),
      });
    } catch (e) {
      /* ignore */
    }
  }

  let quickTimer = 0;
  function startQuickTimer() {
    clearInterval(quickTimer);
    const mins = Number(state.settings.quickCheckMinutes) || 0;
    if (mins <= 0) return;
    const every = Math.max(2, mins) * 60000;
    quickTimer = setInterval(() => {
      if (state.scanning || !state.settings.liveWatch) return;
      if (document.hidden) return;
      // Ticket page-e auto navigate korle reply likhchite interrupt hote pare.
      if (getUrlTicketId()) return;
      if (hasDraft()) return;
      quickCheck({ auto: true });
    }, every);
  }

  async function scanAllClick(opts) {
    if (state.scanning) return { ok: true, alreadyScanning: true };

    const mineCheck = await assertMineSafe();
    if (!mineCheck.ok) {
      return { ok: false, error: "Mine tab not found. Support panel-e Mine queue khule abar try korun." };
    }
    const hasMine = mineCheck.hasMine;
    pendingSection = activeSectionLabel() || pendingSection || (hasMine ? "Mine" : "");
    sweptMax.clear();
    let acc = new Map();
    collectInto(acc);
    let ids = [...acc.keys()];
    if (!ids.length) {
      toast("Kono ticket row paoa jayni. Support panel page-e achen kina check korun.");
      return { ok: false, error: "Kono ticket row paoa jayni. Support panel page-e achen kina check korun." };
    }

    if (state.settings.confirmScan && !(opts && opts.skipConfirm)) {
      const ok = window.confirm(
        "Ei dashboard-e " +
          ids.length +
          " ta ticket paoa geche.\n\n" +
          "Scan korle protiti ticket ek ek kore khola hobe (mark as read hote pare). Continue?"
      );
      if (!ok) return { ok: false, cancelled: true };
    }

    state.scanning = true;
    state.cancelScan = false;
    state.scanStartedAt = now();
    state.lastScanAt = 0;
    state.progress = { done: 0, total: ids.length, current: "" };
    renderPanel();

    const runLoop = async () => {
      try {
        if (state.settings.loadAllRows) {
          toast("Loading all tickets by scrolling the full list...", 1800);
          const loaded = await preloadAllRows();
          if (loaded.aborted) return;
          ids = loaded.ids;
          acc = new Map(Object.entries(loaded.meta));
          state.progress.total = ids.length;
          renderPanel();
        }

        const originalId = getActiveThreadId();

        for (let i = 0; i < ids.length; i++) {
          if (state.cancelScan) break;
          const id = ids[i];
          state.progress.current = id;
          renderPanel();

          let row = findRowById(id);
          if (!row) {
            const snap = collectRows(true);
            const found = snap.find(([rid]) => rid === id);
            row = found ? found[1] : null;
          }
          if (!row) {
            state.progress.done = i + 1;
            renderPanel();
            continue;
          }

          const prevFp = threadFingerprint();
          clickRow(row);
          await waitForOpen(id, prevFp);
          scrollThreadToBottom();
          await sleep(state.settings.scanDelayMs);

          const thread = getThreadRoot(true);
          const res = thread ? readThreadLast(thread) : null;
          const freshRow = findRowById(id) || row;
          const info = readListRow(freshRow, id);
          const metaInfo = acc.get(id) || {};

          const rec = {
            id,
            name: info.name || metaInfo.name || "",
            subject: info.subject || metaInfo.subject || "",
            snippet: info.snippet || metaInfo.snippet || "",
            listTimeText: info.timeText || metaInfo.timeText || "",
            lastActivityAt: info.lastActivityAt || metaInfo.lastActivityAt || 0,
            section: metaInfo.section || "",
            ticketUrl: metaInfo.ticketUrl || buildTicketUrl(id),
            lastSender: res ? res.sender : "unknown",
            lastMessageTimeText: res ? res.timeText : "",
            lastMessagePreview: res ? res.text : info.snippet || metaInfo.snippet || "",
            recent: thread
              ? readThreadRecent(thread, 6)
              : res
              ? [{ sender: res.sender, text: res.text, timeText: res.timeText }]
              : [],
            needsReply: !!res && res.sender === "customer",
            checkedAt: now(),
          };

          state.tickets.set(id, rec);
          applyRowBadge(id, rec);
          state.progress.done = i + 1;
          persist();
          renderPanel();

          await sleep(50);
        }

        if (state.settings.loadAllRows && !state.cancelScan && ids.length > 0) {
          const keep = new Set(ids);
          for (const id of [...state.tickets.keys()]) {
            if (!keep.has(id)) state.tickets.delete(id);
          }
        }

        if (originalId) {
          const orig = findRowById(originalId);
          if (orig) {
            clickRow(orig);
            await sleep(350);
          }
        }
      } catch (err) {
        console.error("[Ticket Watch] scan error", err);
        toast("Scan-e problem hoyeche. Abar try korun.");
      } finally {
        state.scanning = false;
        state.cancelScan = false;
        state.scanStartedAt = 0;
        state.progress.current = "";
        state.lastScanAt = now();
        persistNow();
        renderPanel(true);
        getThreadRoot(true);
        refreshAllBadges();
      }
    };

    if (opts && opts.fastAck) {
      runLoop();
      return { ok: true };
    }
    await runLoop();
    return { ok: true };
  }

  /* ------------------------------ live watcher ----------------------------- */

  async function pollActiveThread() {
    if (state.scanning || !state.settings.liveWatch) return;
    const thread = getThreadRoot();
    if (!thread) return;
    const id = getActiveThreadId();
    if (!id) return;

    const res = readThreadLast(thread);
    if (!res) return;

    const needsReply = res.sender === "customer";
    const prev = state.tickets.get(id);

    if (
      prev &&
      prev.lastSender === res.sender &&
      prev.lastMessagePreview === res.text &&
      prev.needsReply === needsReply
    ) {
      return;
    }

    const row = findRowById(id);
    const info = row ? readListRow(row, id) : {};
    const rec = Object.assign({}, prev || {}, info, {
      id,
      lastSender: res.sender,
      lastMessageTimeText: res.timeText,
      lastMessagePreview: res.text,
      recent: readThreadRecent(thread, 6),
      needsReply,
      checkedAt: now(),
    });

    state.tickets.set(id, rec);
    applyRowBadge(id, rec);
    persist();
    renderPanel();

    if (needsReply && (!prev || !prev.needsReply)) notifyCustomerReply(rec);
  }

  function notifyCustomerReply(rec) {
    if (!state.settings.notify) return;
    try {
      chrome.runtime.sendMessage({
        type: "sfw:notify",
        title: "Customer replied \u2014 " + (rec.name || "#" + rec.id),
        message: (rec.subject ? rec.subject + "\n" : "") + (rec.lastMessagePreview || "").slice(0, 180),
      });
    } catch (e) {
      /* ignore */
    }
  }

  /* --------------------------------- panel --------------------------------- */

  let panelEl = null;
  let fabEl = null;
  let fabBadgeEl = null;
  let listEl = null;
  let statsEl = null;
  let countEl = null;
  let progressEl = null;
  let barEl = null;
  let progressTextEl = null;
  let footEl = null;
  let scanBtn = null;
  let toastEl = null;
  let refreshTimer = 0;

  function mountPanel() {
    if (document.getElementById("sfw-panel")) return;

    panelEl = document.createElement("div");
    panelEl.id = "sfw-panel";
    panelEl.className = "sfw-panel";
    panelEl.innerHTML = `
      <div class="sfw-head" id="sfw-drag">
        <span class="sfw-dot"></span>
        <span class="sfw-title">Ticket Watch</span>
        <span class="sfw-count" id="sfw-count">0</span>
        <span class="sfw-head-spacer"></span>
        <button type="button" class="sfw-icon" id="sfw-min" title="Minimize">&#8211;</button>
        <button type="button" class="sfw-icon" id="sfw-close" title="Hide">&#215;</button>
      </div>
      <div class="sfw-body">
        <div class="sfw-actions">
          <button type="button" class="sfw-btn sfw-primary" id="sfw-scan">Scan all tickets</button>
          <button type="button" class="sfw-btn" id="sfw-refresh" title="Refresh badges">Refresh</button>
          <button type="button" class="sfw-btn" id="sfw-dashboard" title="Full details dashboard">Dashboard</button>
        </div>
        <label class="sfw-check"><input type="checkbox" id="sfw-loadall" /> Load all rows first (slow)</label>
        <div class="sfw-progress" id="sfw-progress" hidden>
          <div class="sfw-bar"><span id="sfw-bar-fill"></span></div>
          <div class="sfw-progress-text" id="sfw-progress-text"></div>
        </div>
        <div class="sfw-stats" id="sfw-stats"></div>
        <div class="sfw-tabs" id="sfw-tabs">
          <button type="button" data-filter="all">All</button>
          <button type="button" data-filter="needs">Needs reply</button>
          <button type="button" data-filter="done">Replied</button>
        </div>
        <div class="sfw-list" id="sfw-list"></div>
        <div class="sfw-foot" id="sfw-foot"></div>
      </div>
    `;
    document.body.appendChild(panelEl);

    fabEl = document.createElement("button");
    fabEl.type = "button";
    fabEl.id = "sfw-fab";
    fabEl.className = "sfw-fab";
    fabEl.innerHTML = `<span class="sfw-fab-icon">\uD83C\uDFAB</span><span class="sfw-fab-badge" id="sfw-fab-badge">0</span>`;
    fabEl.hidden = true;
    document.body.appendChild(fabEl);

    countEl = document.getElementById("sfw-count");
    listEl = document.getElementById("sfw-list");
    statsEl = document.getElementById("sfw-stats");
    progressEl = document.getElementById("sfw-progress");
    barEl = document.getElementById("sfw-bar-fill");
    progressTextEl = document.getElementById("sfw-progress-text");
    footEl = document.getElementById("sfw-foot");
    scanBtn = document.getElementById("sfw-scan");
    fabBadgeEl = document.getElementById("sfw-fab-badge");

    const loadAll = document.getElementById("sfw-loadall");
    if (loadAll) { loadAll.checked = !!state.settings.loadAllRows; loadAll.addEventListener("change", () => { state.settings.loadAllRows = loadAll.checked; saveSettings(); }); }

    if (scanBtn) scanBtn.addEventListener("click", () => { if (state.scanning) stopScan(); else startScan(); });

    const refreshBtn = document.getElementById("sfw-refresh");
    if (refreshBtn) refreshBtn.addEventListener("click", () => { getThreadRoot(true); collectRows(true); refreshAllBadges(); renderPanel(true); toast("Refreshed"); });

    const dashBtn = document.getElementById("sfw-dashboard");
    if (dashBtn) dashBtn.addEventListener("click", openDashboard);

    const minBtn = document.getElementById("sfw-min");
    if (minBtn) minBtn.addEventListener("click", () => setCollapsed(true));
    const closeBtn = document.getElementById("sfw-close");
    if (closeBtn) closeBtn.addEventListener("click", () => setHidden(true));
    if (fabEl) fabEl.addEventListener("click", () => setHidden(false));

    const tabsEl = document.getElementById("sfw-tabs");
    if (tabsEl) tabsEl.addEventListener("click", (e) => { const btn = e.target.closest("button[data-filter]"); if (!btn) return; state.filter = btn.getAttribute("data-filter"); saveUi(); renderPanel(); });

    setupDrag();

    if (state.uiPos) {
      panelEl.style.left = state.uiPos.left + "px";
      panelEl.style.top = state.uiPos.top + "px";
      panelEl.style.right = "auto";
      panelEl.style.bottom = "auto";
    }

    setCollapsed(state.collapsed);
    setHidden(state.hidden);
    renderPanel();
    updateStatus();

    setupDrag();

    if (state.uiPos) {
      panelEl.style.left = state.uiPos.left + "px";
      panelEl.style.top = state.uiPos.top + "px";
      panelEl.style.right = "auto";
      panelEl.style.bottom = "auto";
    }

    setCollapsed(state.collapsed);
    setHidden(state.hidden);
    renderPanel();
    updateStatus();
  }

  function setupDrag() {
    const handle = document.getElementById("sfw-drag"); if (!handle) return;
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest("button")) return;
      const r = panelEl.getBoundingClientRect();
      const offX = e.clientX - r.left;
      const offY = e.clientY - r.top;
      panelEl.style.right = "auto";
      panelEl.style.bottom = "auto";

      const move = (ev) => {
        const left = Math.min(Math.max(0, ev.clientX - offX), window.innerWidth - r.width);
        const top = Math.min(Math.max(0, ev.clientY - offY), window.innerHeight - 46);
        panelEl.style.left = left + "px";
        panelEl.style.top = top + "px";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        const rr = panelEl.getBoundingClientRect();
        state.uiPos = { left: Math.round(rr.left), top: Math.round(rr.top) };
        saveUi();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      e.preventDefault();
    });
  }

  function setCollapsed(v) {
    state.collapsed = !!v;
    if (panelEl) panelEl.classList.toggle("sfw-collapsed", state.collapsed);
    saveUi();
  }

  function setHidden(v) {
    state.hidden = !!v;
    if (panelEl) panelEl.style.display = state.hidden ? "none" : "";
    if (fabEl) fabEl.hidden = !state.hidden;
    saveUi();
  }

  function showPanel() {
    setHidden(false);
    setCollapsed(false);
    renderPanel(true);
  }

  function openDashboard() {
    try {
      chrome.runtime.sendMessage({ type: "sfw:openDashboard" });
    } catch (e) {
      try {
        window.open(chrome.runtime.getURL("src/dashboard.html"), "_blank");
      } catch (err) {
        /* ignore */
      }
    }
  }

  function saveSettings() {
    try {
      chrome.storage.sync.set({ [STORE_SETTINGS]: state.settings });
    } catch (e) {
      /* ignore */
    }
  }

  function renderPanel(scrollTopKeep) {
    if (!panelEl) return;

    const tickets = [...state.tickets.values()];
    const needs = tickets.filter((t) => t.needsReply);
    const done = tickets.filter((t) => t.lastSender === "agent" && !t.needsReply);
    const total = tickets.length;

    if (countEl) countEl.textContent = String(needs.length);
    if (fabBadgeEl) {
      fabBadgeEl.textContent = String(needs.length);
      fabEl.classList.toggle("sfw-fab-alert", needs.length > 0);
    }

    if (scanBtn) {
      scanBtn.textContent = state.scanning ? "Stop scan" : "Scan all tickets";
      scanBtn.classList.toggle("sfw-danger", state.scanning);
    }

    if (progressEl) {
      progressEl.hidden = !state.scanning;
      if (state.scanning) {
        const pct = state.progress.total ? Math.round((100 * state.progress.done) / state.progress.total) : 0;
        if (barEl) barEl.style.width = pct + "%";
        if (progressTextEl) {
          if (state.progress.total) {
            progressTextEl.textContent =
              state.progress.done +
              "/" +
              state.progress.total +
              " checked" +
              (state.progress.current ? " \u00b7 #" + state.progress.current : "");
          } else {
            progressTextEl.textContent =
              "Sob ticket load hocche\u2026 (" + (state.preloadCount || 0) + " paoa geche)";
          }
        }
      }
    }

    if (statsEl) {
      statsEl.replaceChildren();
      const mk = (n, label, cls) => {
        const d = document.createElement("div");
        d.className = "sfw-stat " + (cls || "");
        const b = document.createElement("b");
        b.textContent = String(n);
        const s = document.createElement("span");
        s.textContent = label;
        d.append(b, s);
        return d;
      };
      statsEl.append(mk(needs.length, "Needs reply", "sfw-needs"), mk(done.length, "You replied", "sfw-done"), mk(total, "Checked", ""));
    }

    const tabs = document.getElementById("sfw-tabs");
    if (tabs) {
      tabs.querySelectorAll("button[data-filter]").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-filter") === state.filter);
      });
    }

    if (listEl) {
      const keep = scrollTopKeep ? listEl.scrollTop : 0;
      listEl.replaceChildren();

      let items = tickets.slice();
      if (state.filter === "needs") items = items.filter((t) => t.needsReply);
      else if (state.filter === "done") items = items.filter((t) => t.lastSender === "agent" && !t.needsReply);

      items.sort((a, b) => {
        const an = a.needsReply ? 1 : 0;
        const bn = b.needsReply ? 1 : 0;
        if (an !== bn) return bn - an;
        const bt = b.lastActivityAt || parseTimeToMs(b.listTimeText || b.lastMessageTimeText, b.checkedAt || 0);
        const at = a.lastActivityAt || parseTimeToMs(a.listTimeText || a.lastMessageTimeText, a.checkedAt || 0);
        return bt - at;
      });

      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "sfw-empty";
        empty.textContent = total
          ? "Ei filter-e kono ticket nei."
          : "Ekhono scan kora hoyni. 'Scan all tickets' chapun.";
        listEl.appendChild(empty);
      }

      const cap = 200;
      items.slice(0, cap).forEach((rec) => listEl.appendChild(buildItem(rec)));
      if (items.length > cap) {
        const more = document.createElement("div");
        more.className = "sfw-empty";
        more.textContent = "+" + (items.length - cap) + " more tickets";
        listEl.appendChild(more);
      }

      if (scrollTopKeep) listEl.scrollTop = keep;
    }

    if (footEl) {
      footEl.textContent = state.lastScanAt
        ? "Last scan: " + fmtAgo(state.lastScanAt) + " \u00b7 " + total + " checked"
        : "Not scanned yet";
    }
  }

  function buildItem(rec) {
    const item = document.createElement("button");
    item.type = "button";
    item.className =
      "sfw-item" + (rec.needsReply ? " sfw-needs" : rec.lastSender === "agent" ? " sfw-done" : " sfw-unknown");
    item.dataset.id = rec.id;

    const top = document.createElement("div");
    top.className = "sfw-item-top";

    const name = document.createElement("span");
    name.className = "sfw-item-name";
    name.textContent = rec.name || "#" + rec.id;

    const time = document.createElement("span");
    time.className = "sfw-item-time";
    time.textContent = rec.lastActivityAt
      ? fmtAgo(rec.lastActivityAt)
      : rec.listTimeText || rec.lastMessageTimeText || "";

    top.append(name, time);

    const sub = document.createElement("div");
    sub.className = "sfw-item-sub";
    sub.textContent =
      (rec.subject ? rec.subject + " \u00b7 " : "") +
      (rec.needsReply ? "Customer replied" : rec.lastSender === "agent" ? "You replied" : "Not checked");

    item.append(top, sub);

    if (rec.lastMessagePreview) {
      const p = document.createElement("div");
      p.className = "sfw-item-prev";
      p.textContent = rec.lastMessagePreview;
      item.appendChild(p);
    }

    item.addEventListener("click", () => openTicket(rec.id));
    return item;
  }

  function openTicket(id) {
    const row = findRowById(id);
    if (row) {
      clickRow(row);
      return;
    }
    // Row list-er baire hole direct ticket URL-e jao
    try {
      location.href = buildTicketUrl(id);
    } catch (e) {
      toast("Ticket khuje paoa jayni.");
    }
  }

  function toast(msg, ms) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "sfw-toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("sfw-show");
    clearTimeout(toastEl.__t);
    toastEl.__t = setTimeout(() => toastEl.classList.remove("sfw-show"), ms || 2600);
  }

  function updateStatus() {
    if (!panelEl) return;
    const rows = collectRows();
    const thread = getThreadRoot();
    const status = document.createElement("div");
    status.className = "sfw-status";
    status.textContent =
      "Rows: " + rows.length + " \u00b7 Thread: " + (thread ? "found" : "not found");
    const body = panelEl.querySelector(".sfw-body");
    const old = body.querySelector(".sfw-status");
    if (old) old.remove();
    body.insertBefore(status, body.firstChild);
  }

  /* ------------------------------- observers ------------------------------- */

  let observer = null;

  function isOurs(node) {
    if (!node) return false;
    const el = node.nodeType === 1 ? node : node.parentElement;
    return !!(el && el.closest && el.closest(".sfw-panel, .sfw-fab, .sfw-toast, .sfw-badge"));
  }

  const scheduleRefresh = debounce(() => {
    if (observerMuted) return;
    const rows = collectRows();
    for (const [id] of rows) {
      const rec = state.tickets.get(id);
      if (rec) applyRowBadge(id, rec);
    }
    renderPanel(true);
    updateStatus();
  }, 550);

  let observerMuted = false;

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (!isOurs(m.target)) {
          scheduleRefresh();
          return;
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  /* --------------------------------- init ---------------------------------- */

  function onReady(fn) {
    let done = false;
    const run = () => {
      if (done || !document.body) return;
      done = true;
      fn();
    };
    if (document.body) return run();
    document.addEventListener("DOMContentLoaded", run, { once: true });
    const mo = new MutationObserver(() => {
      if (document.body) {
        mo.disconnect();
        run();
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }

  function waitForBodyReady() {
    if (document.body) return Promise.resolve();
    return new Promise((resolve) => onReady(resolve));
  }

  function publicState() {
    const tickets = [...state.tickets.values()];
    return {
      origin: location.origin,
      hostname: location.hostname,
      baseUrl: location.href.split("?")[0].split("#")[0],
      scanning: state.scanning,
      preloading: state.preloading,
      preloadCount: state.preloadCount,
      scanStartedAt: state.scanStartedAt || 0,
      progress: state.progress,
      lastScanAt: state.lastScanAt,
      lastQuickAt: state.lastQuickAt,
      lastDiff: state.lastDiff,
      tickets,
      counts: {
        total: tickets.length,
        needs: tickets.filter((t) => t.needsReply).length,
        done: tickets.filter((t) => t.lastSender === "agent" && !t.needsReply).length,
      },
    };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "sfw:getState") {
      sendResponse(publicState());
      return true;
    }
    if (msg.type === "sfw:scan") {
      (async () => {
        await initPromise;
        await waitForBodyReady();
        if (state.scanning) {
          sendResponse({ ok: true, alreadyScanning: true });
          return;
        }
        if (useUrlScan()) {
          // fastAck: respond right after Mine check/preload starts or let preload run
          // wait: if loadAllRows is true, preloadAllRows can take ~30s, so respond early once Mine check passes
          if (state.settings.confirmScan && !msg.skipConfirm) {
            const r = await startUrlScan({ skipConfirm: false });
            sendResponse(r || { ok: true });
            return;
          }
          const mineCheck = await assertMineSafe();
          if (!mineCheck.ok) {
            sendResponse({ ok: false, error: "Mine tab not found. Open Mine queue in support panel and try." });
            return;
          }
          sendResponse({ ok: true });
          startUrlScan({ skipConfirm: true });
        } else {
          const r = await startScan({ skipConfirm: !!msg.skipConfirm, fastAck: true });
          sendResponse(r || { ok: true });
        }
      })();
      return true;
    }
    if (msg.type === "sfw:stop") {
      stopScan();
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === "sfw:quick") {
      (async () => {
        await initPromise;
        await waitForBodyReady();
        const r = await quickCheck({ auto: false });
        sendResponse(r && r.error ? { ok: false, error: r.error } : { ok: true, ...(r || {}) });
      })();
      return true;
    }
    if (msg.type === "sfw:show") {
      showPanel();
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === "sfw:open" && msg.id) {
      showPanel();
      openTicket(String(msg.id));
      sendResponse({ ok: true });
      return true;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !changes[STORE_SETTINGS]) return;
    state.settings = { ...DEFAULTS, ...(changes[STORE_SETTINGS].newValue || {}) };
    if (state.settings.showBadges) refreshAllBadges();
    else removeAllBadges();
    startQuickTimer();
    const loadAll = document.getElementById("sfw-loadall");
    if (loadAll) loadAll.checked = !!state.settings.loadAllRows;
    renderPanel();
  });

  async function init() {
    // Synchronously restore active scan state so Dashboard/Popup never flicker during page navigation
    const activeSess = readScanSession();
    if (activeSess && Array.isArray(activeSess.ids) && activeSess.ids.length && !isScanStopped()) {
      state.scanning = true;
      state.scanStartedAt = activeSess.startedAt || now();
      state.progress = {
        done: activeSess.index || 0,
        total: activeSess.total || activeSess.ids.length,
        current: activeSess.ids[activeSess.index] || "",
      };
    }

    await loadSettings();
    await loadState();
    await loadUi();

    onReady(() => {
      mountPanel();
      startObserver();
      setInterval(pollActiveThread, 2500);
      startQuickTimer();

      // re-apply saved badges + monitor SPA route/DOM changes
      setTimeout(() => {
        getThreadRoot(true);
        refreshAllBadges();
        renderPanel();
        updateStatus();
      }, 1200);

      if (state.settings.autoScanOnLoad) {
        setTimeout(() => {
          if (!state.scanning && state.tickets.size === 0) startScan();
        }, 3000);
      }

      // URL-scan session thakle next ticket process koro
      setTimeout(resumeUrlScan, 900);
    });
  }

  // expose a small debug surface for troubleshooting from DevTools
  window.__SFW_DEBUG__ = {
    state,
    collectRows,
    collectInto,
    readListRow,
    rowText,
    listScrollers,
    activeSectionLabel,
    ensureMineSection,
    findMineTab,
    preloadAllRows,
    getThreadRoot,
    readThreadLast,
    readThreadRecent,
    labelSender,
    getActiveThreadId,
    buildTicketUrl,
    quickCheck,
  };

  const initPromise = init();
})();
