/* Steadfast Ticket Watch - full dashboard */

const STORE_STATE = "sfwStateV1";
const STORE_SETTINGS = "sfwSettingsV1";
const STORE_CUSTOM_DOMAIN = "sfwCustomDomain";
const DEFAULT_SUPPORT_URL = "https://dash.packzy.com/admin/support";
const IS_EXT = typeof chrome !== "undefined" && !!chrome.storage && !!chrome.storage.local;

const FB_API_KEY = "AIzaSyD-C5GEp8T_TTrC2w4GWdALeEyAh-NCDNg";
const FB_DB_URL = "https://support-ticket-tracker-52d85-default-rtdb.asia-southeast1.firebasedatabase.app";

let fbUser = null;

function fbLoadSession() {
  try {
    const raw = localStorage.getItem("sfwFbSession");
    if (raw) fbUser = JSON.parse(raw);
  } catch (e) { fbUser = null; }
}
function fbSaveSession(u) {
  try { localStorage.setItem("sfwFbSession", JSON.stringify(u)); } catch (e) { /* ignore */ }
}
async function fbLogin(email, pass) {
  const res = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + FB_API_KEY, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email, password: pass, returnSecureToken: true }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
  let adminId = "";
  let createdAt = 0;
  try {
    const dbRes = await fetch(FB_DB_URL + "/users/" + data.localId + ".json?auth=" + data.idToken);
    const dbVal = await dbRes.json();
    if (dbVal && dbVal.adminId) adminId = dbVal.adminId;
    if (dbVal && dbVal.createdAt) createdAt = dbVal.createdAt;
  } catch (e) { /* ignore */ }
  fbUser = { uid: data.localId, email: data.email, idToken: data.idToken, adminId: adminId, createdAt: createdAt };
  fbSaveSession(fbUser);
  return fbUser;
}
async function fbSignup(email, pass, adminId) {
  const res = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + FB_API_KEY, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email, password: pass, returnSecureToken: true }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
  try {
    await fetch(FB_DB_URL + "/users/" + data.localId + ".json?auth=" + data.idToken, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email, adminId: adminId, createdAt: Date.now() }),
    });
  } catch (e) { /* ignore */ }
  fbUser = { uid: data.localId, email: data.email, idToken: data.idToken, adminId: adminId, createdAt: Date.now() };
  fbSaveSession(fbUser);
  return fbUser;
}
function isAdmin() {
  if (!fbUser) return false;
  if (fbUser.email === "mdswampodsarkar@gmail.com") return true;
  if (fbUser.role === "admin") return true;
  return false;
}
function updateAdminVisibility() {
  const btn = document.querySelector(".side-item[data-view=\"admin\"]");
  if (btn) btn.hidden = !isAdmin();
}
let utPage = 0;
let utTickets = [];
let utFilter = "all";
async function openUserTicketsModal(u) {
  utTickets = [];
  utPage = 0;
  utFilter = "all";
  const t = el("ut-title"); if (t) t.textContent = "Tickets — " + (u.email || u.uid) + " (loading...)";
  const m = el("user-tickets-modal"); if (m) m.hidden = false;
  document.querySelectorAll(".ut-side").forEach((b) => b.classList.toggle("active", b.dataset.ut === "all"));
  // fetch this user's tickets from Firebase
  try {
    const sess = fbUser;
    const auth = sess && sess.idToken ? "?auth=" + sess.idToken : "";
    const res = await fetch(FB_DB_URL + "/users/" + u.uid + "/tickets.json" + auth);
    const val = await res.json();
    if (val && Array.isArray(val.tickets)) utTickets = val.tickets;
    else if (val && val.tickets) utTickets = Object.values(val.tickets);
  } catch (e) { /* ignore */ }
  // fallback to current data if empty
  if (!utTickets.length && data && Array.isArray(data.tickets)) utTickets = data.tickets;
  if (t) t.textContent = "Tickets — " + (u.email || u.uid) + " (" + utTickets.length + ")";
  renderUt();
}
function renderUt() {
  const tbody = el("ut-tbody"); if (!tbody) return;
  const PAGE = 20;
  let filtered = utTickets;
  if (utFilter === "missed") filtered = utTickets.filter((t) => t.needsReply);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE));
  if (utPage > totalPages - 1) utPage = totalPages - 1;
  if (utPage < 0) utPage = 0;
  const slice = filtered.slice(utPage * PAGE, (utPage + 1) * PAGE);
  tbody.replaceChildren();
  if (!slice.length) {
    const tr = document.createElement("tr"); const td = document.createElement("td"); td.colSpan = 6; td.className = "muted"; td.textContent = "No tickets."; tr.appendChild(td); tbody.appendChild(tr);
  } else {
    for (const t of slice) {
      const tr = document.createElement("tr");
      const idTd = document.createElement("td");
      idTd.className = "copyable-id";
      idTd.textContent = "#" + t.id;
      if (utFilter === "missed") {
        idTd.title = "Click to copy";
        idTd.addEventListener("click", () => {
          navigator.clipboard.writeText(String(t.id)).then(() => showToast("ID copied: " + t.id)).catch(() => {});
        });
      }
      const cells = [idTd];
      const nameTd = document.createElement("td"); nameTd.textContent = t.name || ""; cells.push(nameTd);
      const subjTd = document.createElement("td"); subjTd.textContent = t.subject || ""; cells.push(subjTd);
      const senderTd = document.createElement("td"); senderTd.textContent = t.lastSender || ""; cells.push(senderTd);
      const timeTd = document.createElement("td"); timeTd.textContent = t.lastActivityAt ? new Date(t.lastActivityAt).toLocaleString() : ""; cells.push(timeTd);
      const statusTd = document.createElement("td"); statusTd.textContent = t.needsReply ? "Needs reply" : "Replied"; cells.push(statusTd);
      for (const c of cells) tr.appendChild(c);
      tbody.appendChild(tr);
    }
  }
  const info = el("ut-info"); if (info) info.textContent = "Page " + (utPage + 1) + " of " + totalPages + " (" + filtered.length + " tickets)";
  const prev = el("ut-prev"); if (prev) prev.disabled = utPage <= 0;
  const next = el("ut-next"); if (next) next.disabled = utPage >= totalPages - 1;
}



async function renderAdmin() {
  const usersEl = el("admin-userlist");
  if (usersEl) usersEl.replaceChildren();
  let users = [];
  try {
    const res = await fetch(FB_DB_URL + "/users.json" + (fbUser && fbUser.idToken ? "?auth=" + fbUser.idToken : ""));
    const val = await res.json();
    if (val && typeof val === "object") users = Object.entries(val).map(([uid, v]) => ({ uid, ...(v || {}) }));
  } catch (e) { /* ignore */ }
  const tickets = (data && data.tickets) || [];
  if (el("admin-users")) el("admin-users").textContent = users.length;
  if (el("admin-tickets")) el("admin-tickets").textContent = tickets.length;
  if (el("admin-notreplied")) el("admin-notreplied").textContent = tickets.filter((t) => t.needsReply).length;
  if (el("admin-custreply")) el("admin-custreply").textContent = tickets.filter((t) => t.lastSender === "customer").length;
  // unreplied tickets list
  const unrepliedEl = el("admin-unreplied");
  if (unrepliedEl) {
    unrepliedEl.replaceChildren();
    const unreplied = tickets.filter((t) => t.needsReply);
    if (!unreplied.length) {
      const p = document.createElement("p"); p.className = "muted"; p.textContent = "Kono unreplied ticket nei."; unrepliedEl.appendChild(p);
    } else {
      for (const t of unreplied) {
        const row = document.createElement("div"); row.className = "admin-user-row";
        row.textContent = "#" + t.id + " — " + (t.name || "") + " — " + (t.subject || "") + " — " + (t.lastActivityAt ? new Date(t.lastActivityAt).toLocaleString() : "");
        unrepliedEl.appendChild(row);
      }
    }
  }
  if (usersEl) {
    if (!users.length) {
      const p = document.createElement("p"); p.className = "muted"; p.textContent = "No users found."; usersEl.appendChild(p);
    } else {
      for (const u of users) {
        const row = document.createElement("div"); row.className = "admin-user-row"; row.style.cursor = "pointer";
        row.textContent = (u.email || u.uid) + " — adminId: " + (u.adminId || "—") + " — joined: " + (u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—");
        row.addEventListener("click", () => openUserTicketsModal(u));
        usersEl.appendChild(row);
      }
    }
  }
}

function updateProfileUI() {
  const emailEl = el("sp-email");
  const adminEl = el("sp-admin");
  const joinedEl = el("sp-joined");
  const avatar = document.querySelector(".sp-avatar");
  if (fbUser) {
    if (emailEl) emailEl.textContent = fbUser.email || "—";
    if (adminEl) adminEl.textContent = "Admin ID: " + (fbUser.adminId || "—");
    if (joinedEl) joinedEl.textContent = "Joined: " + (fbUser.createdAt ? new Date(fbUser.createdAt).toLocaleDateString() : "—");
    if (avatar) avatar.textContent = (fbUser.email || "U").slice(0, 1).toUpperCase();
  } else {
    if (emailEl) emailEl.textContent = "Not logged in";
    if (adminEl) adminEl.textContent = "Admin ID: —";
    if (joinedEl) joinedEl.textContent = "Joined: —";
    if (avatar) avatar.textContent = "U";
  }
}

function fbLogout() {
  fbUser = null;
  try { localStorage.removeItem("sfwFbSession"); } catch (e) { /* ignore */ }
}


const el = (id) => document.getElementById(id);

let data = null;
let query = "";
let filter = "all";
let sectionFilter = "all";
let sort = "activity";
let dismissedDiffAt = 0;
let ticketPage = 0;
const PAGE_SIZE = 20;
let settings = null;
let customDomain = "";
let toastTimer = 0;
let stopped = false;
let notesMap = {};
let snoozedMap = {};
let pinnedMap = {};
let slaWarn = 24;
let slaHot = 48;
let refreshMs = 5000;
let refreshTimer = null;

function fmtAgo(ts) {
  if (!ts) return "—";
  const diff = Date.now() - ts;
  if (diff < 45000) return "just now";
  if (diff < 3600000) return Math.round(diff / 60000) + "m ago";
  if (diff < 86400000) return Math.round(diff / 3600000) + "h ago";
  if (diff < 604800000) return Math.round(diff / 86400000) + "d ago";
  return Math.round(diff / 604800000) + "w ago";
}

function fmtDateTime(ts) {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleString();
  } catch (e) {
    return "";
  }
}

function fmtAge(ms) {
  const h = Math.floor(ms / 3600000);
  if (h < 24) return h + "h";
  const d = Math.floor(h / 24);
  return d + "d " + (h % 24) + "h";
}

function initials(name) {
  const txt = String(name || "").trim();
  if (!txt) return "#";
  const parts = txt.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2);
  return (parts[0][0] || "") + (parts[1][0] || "");
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (e) {
    return "";
  }
}

function isSupportHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h) return false;
  if (h === "packzy.com" || h.endsWith(".packzy.com")) return true;
  if (h === "steadfast.com.bd" || h.endsWith(".steadfast.com.bd")) return true;
  if (h === "steadfast.com" || h.endsWith(".steadfast.com")) return true;
  if (customDomain) {
    const cd = String(customDomain).toLowerCase().trim();
    if (cd && (h === cd || h.endsWith("." + cd))) return true;
  }
  return false;
}

function ticketLink(t) {
  if (t.ticketUrl) return t.ticketUrl;
  const base = (data && data.baseUrl) || "";
  if (base) return base.split("?")[0] + "?ticket_id=" + encodeURIComponent(t.id);
  const origin = (data && data.origin) || "";
  return origin ? origin + "/admin/support?ticket_id=" + encodeURIComponent(t.id) : "";
}

function isUrgent(t) {
  const txt = ((t.subject || "") + " " + (t.lastMessagePreview || "") + " " + (t.snippet || "")).toLowerCase();
  const keys = ["refund", "cancel", "complain", "urgent", "kothay", "problem", "issue", "damaged", "missing", "delay"];
  return keys.some((k) => txt.includes(k));
}

function senderInfo(t) {
  if (t.lastSender === "customer") return { label: "Customer", cls: "customer" };
  if (t.lastSender === "agent") return { label: "You (agent)", cls: "agent" };
  return { label: "Unknown", cls: "unknown" };
}

function activityMs(t) {
  if (t.lastActivityAt) return t.lastActivityAt;
  return t.checkedAt || 0;
}

async function loadNotes() {
  if (!IS_EXT) { notesMap = {}; return; }
  try {
    const obj = await chrome.storage.local.get("sfwNotesV1");
    notesMap = (obj && obj.sfwNotesV1) || {};
  } catch (e) {
    notesMap = {};
  }
}
async function saveNote(id, text) {
  if (!text) delete notesMap[id];
  else notesMap[id] = text;
  try {
    await chrome.storage.local.set({ sfwNotesV1: notesMap });
  } catch (e) {
    /* ignore */
  }
}
function editNote(id) {
  const cur = notesMap[id] || "";
  const val = window.prompt("Note/tag for #" + id + ":", cur);
  if (val === null) return;
  saveNote(id, val.trim()).then(() => renderRows());
}

/* ------------------------------- loading -------------------------------- */
async function loadSettings() {
  if (!IS_EXT) { settings = {}; customDomain = ""; return; }
  try {
    const obj = await chrome.storage.sync.get([STORE_SETTINGS, STORE_CUSTOM_DOMAIN]);
    const s = obj && obj[STORE_SETTINGS];
    if (s && typeof s === "object") settings = { ...s };
    customDomain = (obj && obj[STORE_CUSTOM_DOMAIN]) || "";
  } catch (e) {
    settings = null;
  }
}

function getSetting(key, fallback) {
  if (settings && settings[key] != null) return settings[key];
  // defaults
  const defaults = {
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
  return defaults[key] != null ? defaults[key] : fallback;
}


function loadPrefs() {
  try {
    slaWarn = Number(localStorage.getItem("sfwSlaWarn")) || 24;
    slaHot = Number(localStorage.getItem("sfwSlaHot")) || 48;
    refreshMs = Number(localStorage.getItem("sfwRefreshMs")) || 5000;
  } catch (e) { /* ignore */ }
  const sel = el("autorefresh");
  if (sel) sel.value = String(refreshMs);
}

function setupRefreshTimer() {
  if (refreshTimer) clearInterval(refreshTimer);
  if (refreshMs > 0) refreshTimer = setInterval(refresh, refreshMs);
}

function promptSla() {
  const w = window.prompt("SLA warn threshold (hours):", String(slaWarn));
  if (w === null) return;
  const h = window.prompt("SLA hot threshold (hours):", String(slaHot));
  if (h === null) return;
  const wn = Number(w), hn = Number(h);
  if (Number.isFinite(wn) && wn > 0) slaWarn = Math.round(wn);
  if (Number.isFinite(hn) && hn > 0) slaHot = Math.round(hn);
  try { localStorage.setItem("sfwSlaWarn", String(slaWarn)); localStorage.setItem("sfwSlaHot", String(slaHot)); } catch (e) { /* ignore */ }
  render();
  showToast("SLA thresholds updated");
}

function loadSnoozed() {
  try { snoozedMap = JSON.parse(localStorage.getItem("sfwSnoozedV1") || "{}"); } catch (e) { snoozedMap = {}; }
}
function saveSnoozed() {
  try { localStorage.setItem("sfwSnoozedV1", JSON.stringify(snoozedMap)); } catch (e) { /* ignore */ }
}
function loadPinned() {
  try { pinnedMap = JSON.parse(localStorage.getItem("sfwPinnedV1") || "{}"); } catch (e) { pinnedMap = {}; }
}
function savePinned() {
  try { localStorage.setItem("sfwPinnedV1", JSON.stringify(pinnedMap)); } catch (e) { /* ignore */ }
}
function isPinned(id) { return !!pinnedMap[id]; }

function isSnoozed(id) {
  const exp = snoozedMap[id];
  if (!exp) return false;
  if (Date.now() > exp) { delete snoozedMap[id]; saveSnoozed(); return false; }
  return true;
}

async function loadStored() {
  try {
    const obj = await chrome.storage.local.get(STORE_STATE);
    const s = obj && obj[STORE_STATE];
    if (!s || !Array.isArray(s.tickets)) return null;
    return {
      origin: s.origin || "",
      hostname: s.hostname || hostOf(s.origin || ""),
      baseUrl: s.baseUrl || "",
      lastScanAt: s.lastScanAt || 0,
      lastQuickAt: s.lastQuickAt || 0,
      scanStartedAt: s.scanStartedAt || 0,
      lastDiff: s.lastDiff || null,
      savedAt: s.savedAt || 0,
      tickets: s.tickets,
    };
  } catch (e) {
    return null;
  }
}
async function loadFromFirebase() {
  if (!fbUser || !fbUser.uid || !fbUser.idToken) return null;
  try {
    const res = await fetch(FB_DB_URL + "/users/" + fbUser.uid + "/tickets.json?auth=" + fbUser.idToken);
    const val = await res.json();
    if (val && Array.isArray(val.tickets)) {
      return { origin: "", hostname: "", baseUrl: "", lastScanAt: val.lastScanAt || 0, lastQuickAt: 0, lastDiff: null, savedAt: val.savedAt || Date.now(), tickets: val.tickets };
    }
  } catch (e) { /* ignore */ }
  return null;
}


async function askLiveState() {
  if (!IS_EXT) return null;
  try {
    const tab = await findSupportTab();
    if (!tab || tab.id == null) return null;
    const res = await chrome.tabs.sendMessage(tab.id, { type: "sfw:getState" });
    if (res && Array.isArray(res.tickets)) {
      return {
        origin: res.origin || "",
        hostname: res.hostname || hostOf(res.origin || ""),
        baseUrl: res.baseUrl || "",
        adminId: res.adminId || "",
        lastScanAt: res.lastScanAt || 0,
        lastQuickAt: res.lastQuickAt || 0,
        lastDiff: res.lastDiff || null,
        savedAt: Date.now(),
        scanning: !!res.scanning,
        preloading: !!res.preloading,
        preloadCount: res.preloadCount || 0,
        scanStartedAt: res.scanStartedAt || 0,
        progress: res.progress || { done: 0, total: 0, current: "" },
        tickets: res.tickets,
      };
    }
  } catch (e) {
    /* content script not available */
  }
  return null;
}

async function findSupportTab() {
  if (!IS_EXT) return null;
  const cd = customDomain || (await (async () => {
    try {
      const obj = await chrome.storage.sync.get(STORE_CUSTOM_DOMAIN);
      return (obj && obj[STORE_CUSTOM_DOMAIN]) || "";
    } catch (e) {
      return "";
    }
  })());
  customDomain = cd;
  try {
    const tabs = await chrome.tabs.query({});
    const matching = [];
    for (const t of tabs) {
      if (!t.url) continue;
      let u;
      try {
        u = new URL(t.url);
      } catch (e) {
        continue;
      }
      if (isSupportHost(u.hostname)) {
        matching.push({ tab: t, isSupportPath: /support/i.test(u.pathname + u.search) });
      }
    }
    const sup = matching.find((m) => m.isSupportPath);
    if (sup) return sup.tab;
    if (matching.length) return matching[0].tab;
  } catch (e) {
    /* ignore */
  }
  return null;
}

/* -------------------------------- render -------------------------------- */
function stats(tickets) {
  const nowMs = Date.now();
  return {
    total: tickets.length,
    needs: tickets.filter((t) => t.needsReply).length,
    done: tickets.filter((t) => t.lastSender === "agent" && !t.needsReply).length,
    unknown: tickets.filter((t) => t.lastSender !== "agent" && t.lastSender !== "customer").length,
    stale: tickets.filter(
      (t) => t.needsReply && t.lastActivityAt && nowMs - t.lastActivityAt >= slaWarn * 3600000
    ).length,
    stale48: tickets.filter(
      (t) => t.needsReply && t.lastActivityAt && nowMs - t.lastActivityAt >= slaHot * 3600000
    ).length,
  };
}

function refreshSectionOptions(tickets) {
  const sel = el("section");
  const prev = sectionFilter;
  const names = [...new Set(tickets.map((t) => (t.section || "").trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
  sel.replaceChildren();
  const all = document.createElement("option");
  all.value = "all";
  all.textContent = "All sections";
  sel.appendChild(all);
  for (const n of names) {
    const o = document.createElement("option");
    o.value = n;
    o.textContent = n;
    sel.appendChild(o);
  }
  if (prev !== "all" && !names.includes(prev)) sectionFilter = "all";
  sel.value = sectionFilter;
  sel.disabled = names.length === 0;
}

function visibleTickets() {
  const all = ((data && data.tickets) || []).slice();
  const q = query.trim().toLowerCase();

  let out = all.filter((t) => {
    if (isSnoozed(t.id)) return false;
    if (filter === "done" && !(t.lastSender === "agent" && !t.needsReply)) return false;
    if (filter === "pinned" && !isPinned(t.id)) return false;
    if (filter === "unknown" && (t.lastSender === "agent" || t.lastSender === "customer")) return false;
    if (filter === "new") {
      const ids = (data && data.lastDiff && data.lastDiff.ids) || [];
      if (!ids.includes(String(t.id))) return false;
    }
    if (filter === "stale24" || filter === "stale48") {
      const limit = filter === "stale48" ? 48 : 24;
      if (!t.needsReply || !t.lastActivityAt || Date.now() - t.lastActivityAt < limit * 3600000) return false;
    }
    if (sectionFilter !== "all" && (t.section || "").trim() !== sectionFilter) return false;
    if (!q) return true;
    const hay = [t.id, t.name, t.subject, t.snippet, t.lastMessagePreview, t.section]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  out.sort((a, b) => {
    if (sort === "name") return String(a.name || "").localeCompare(String(b.name || ""));
    if (sort === "checked") return (b.checkedAt || 0) - (a.checkedAt || 0);
    if (sort === "oldest") return activityMs(a) - activityMs(b);
    if (sort === "urgent") {
      // needs reply first, then by activity
      if (a.needsReply !== b.needsReply) return a.needsReply ? -1 : 1;
      return activityMs(b) - activityMs(a);
    }
    return activityMs(b) - activityMs(a);
  });

  return out;
}

function updateClearButton() {
  const b = el("clear-filters");
  if (!b) return;
  const active = query.trim() !== "" || filter !== "all" || sectionFilter !== "all" || sort !== "activity";
  b.hidden = !active;
}

function renderRows() {
  updateClearButton();
  const rowsEl = el("rows");
  const tickets = visibleTickets();
  const total = (data && data.tickets && data.tickets.length) || 0;
  const shown = el("shown");
  if (shown) shown.textContent = tickets.length ? (Math.min((ticketPage + 1) * PAGE_SIZE, tickets.length)) + " / " + tickets.length : "0 / 0";

  rowsEl.replaceChildren();

  const totalPages = Math.max(1, Math.ceil(tickets.length / PAGE_SIZE));
  if (ticketPage > totalPages - 1) ticketPage = totalPages - 1;
  if (ticketPage < 0) ticketPage = 0;
  const slice = tickets.slice(ticketPage * PAGE_SIZE, (ticketPage + 1) * PAGE_SIZE);

  if (data && data.scanning && !tickets.length) {
    rowsEl.replaceChildren();
    for (let i = 0; i < 6; i++) {
      const sk = document.createElement("div");
      sk.className = "skeleton-row";
      sk.innerHTML = '<div class="sk-avatar"></div><div class="sk-lines"><div class="sk-line w60"></div><div class="sk-line w40"></div></div><div class="sk-pill"></div><div class="sk-time"></div><div class="sk-btn"></div>';
      rowsEl.appendChild(sk);
    }
    updatePaginationBar(0, 0, 1);
    return;
  }

  if (!tickets.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    const icon = document.createElement("span");
    icon.className = "empty-icon";
    icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 10h8M8 14h5"/></svg>';
    const h = document.createElement("h2");
    h.textContent = data && data.tickets.length ? "No tickets match" : "No data available";
    const p = document.createElement("p");
    p.textContent = data && data.tickets.length
      ? "Try changing search/filter."
      : "Open support panel and click Scan all Mine tickets. Scan sesh hole sob ticket ekhane details shoho dekhabe.";
    const cta = document.createElement("button");
    cta.className = "btn primary empty-cta";
    cta.type = "button";
    cta.textContent = "Scan all Mine tickets";
    cta.addEventListener("click", startScan);
    empty.append(icon, h, p, cta);
    rowsEl.appendChild(empty);
    updatePaginationBar(tickets.length, ticketPage, Math.max(1, Math.ceil(tickets.length / PAGE_SIZE)));
    return;
  }

  const frag = document.createDocumentFragment();

  for (const t of slice) {
    const row = document.createElement("div");
    row.className = "row " + (t.needsReply ? "needs" : t.lastSender === "agent" ? "done" : "unknown");

    const cust = document.createElement("div");
    cust.className = "customer";
    const avatar = document.createElement("span");
    avatar.className =
      "avatar " + (t.needsReply ? "customer" : t.lastSender === "agent" ? "agent" : "unknown");
    avatar.textContent = initials(t.name);
    const who = document.createElement("div");
    who.className = "who";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = t.name || "(no name)";
    name.title = t.name || "";
    const meta = document.createElement("div");
    meta.className = "meta";
    const idc = document.createElement("span");
    idc.className = "id-chip";
    idc.textContent = "#" + t.id;
    meta.appendChild(idc);
    if (isUrgent(t)) {
      const uf = document.createElement("span");
      uf.className = "urgent-flag";
      uf.textContent = "\u26A0 Urgent";
      uf.title = "Urgent keyword detected";
      meta.appendChild(uf);
    }

    if (t.section) {
      const sc = document.createElement("span");
      sc.className = "section-chip";
      sc.textContent = t.section;
      sc.title = t.section;
      meta.appendChild(sc);
    }
    who.append(name, meta);
    cust.append(avatar, who);

    const subjWrap = document.createElement("div");
    subjWrap.className = "subject";
    const subj = document.createElement("div");
    subj.className = "subj";
    subj.textContent = t.subject || t.snippet || "(no subject)";
    subj.title = t.subject || "";
    const preview = document.createElement("div");
    preview.className = "preview";
    preview.textContent = t.lastMessagePreview || t.snippet || "";
    preview.title = t.lastMessagePreview || t.snippet || "";
    subjWrap.append(subj, preview);

    const info = senderInfo(t);
    const sender = document.createElement("div");
    sender.className = "sender " + info.cls;
    sender.textContent = info.label;

    const time = document.createElement("div");
    time.className = "time";
    const rel = t.lastActivityAt ? fmtAgo(t.lastActivityAt) : t.listTimeText || t.lastMessageTimeText || "—";
    time.textContent = rel;
    const ageMs = t.needsReply && t.lastActivityAt ? Date.now() - t.lastActivityAt : 0;
    if (ageMs >= 24 * 3600000) row.classList.add("stale");
    if (ageMs >= 4 * 3600000) {
      const wc = document.createElement("small");
      wc.className = "wait-chip " + (ageMs >= 48 * 3600000 ? "hot" : ageMs >= 24 * 3600000 ? "warm" : "mild");
      wc.textContent = "waiting " + fmtAge(ageMs);
      time.appendChild(wc);
    } else if (t.checkedAt) {
      const sm = document.createElement("small");
      sm.textContent = "checked " + fmtAgo(t.checkedAt);
      time.appendChild(sm);
    }
    time.title = fmtDateTime(t.lastActivityAt || t.checkedAt);

    const open = document.createElement("div");
    open.className = "open";
    const link = ticketLink(t);
    if (link) {
      const a = document.createElement("a");
      a.href = link;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "Open";
      open.appendChild(a);
    }
    const noteBtn = document.createElement("button");
    noteBtn.className = "note-btn";
    noteBtn.type = "button";
    noteBtn.title = "Add note/tag";
    noteBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';
    noteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      editNote(t.id);
    });
    open.appendChild(noteBtn);
    const pinBtn = document.createElement("button");
    pinBtn.className = "note-btn";
    pinBtn.type = "button";
    pinBtn.title = "Pin/Star";
    pinBtn.textContent = isPinned(t.id) ? "\u2605" : "\u2606";
    pinBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pinnedMap[t.id]) delete pinnedMap[t.id]; else pinnedMap[t.id] = 1;
      savePinned();
      render();
      showToast(isPinned(t.id) ? "Pinned" : "Unpinned");
    });
    open.appendChild(pinBtn);
    const snoozeBtn = document.createElement("button");
    snoozeBtn.className = "note-btn";
    snoozeBtn.type = "button";
    snoozeBtn.title = "Snooze";
    snoozeBtn.textContent = "\u23F8";
    snoozeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const choice = window.prompt("Snooze for hours (1/3/24):", "1");
      const h = Number(choice);
      if (!Number.isFinite(h) || h <= 0) return;
      snoozedMap[t.id] = Date.now() + h * 3600000;
      saveSnoozed();
      render();
      showToast("Snoozed for " + h + "h");
    });
    open.appendChild(snoozeBtn);
    const note = notesMap[t.id];
    if (note) {
      const ind = document.createElement("span");
      ind.className = "note-ind";
      ind.title = note;
      ind.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14"><path d="M4 4h16v16H4z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 8h8M8 12h8M8 16h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      open.appendChild(ind);
    }

    const hasPeek = !!((t.recent && t.recent.length) || t.lastMessagePreview || t.snippet);

    row.append(cust, subjWrap, sender, time, open);

    if (!hasPeek) {
      frag.appendChild(row);
      continue;
    }

    row.classList.add("expandable");
    row.tabIndex = 0;
    row.title = "Click to peek last messages";

    const panel = document.createElement("div");
    panel.className = "thread-panel";
    panel.hidden = true;
    let built = false;

    const build = () => {
      if (built) return;
      built = true;
      const list = (t.recent && t.recent.length
        ? t.recent
        : [
            {
              sender: t.lastSender,
              text: t.lastMessagePreview || t.snippet || "",
              timeText: t.lastMessageTimeText || t.listTimeText || "",
            },
          ]
      ).slice(-6);

      const head = document.createElement("div");
      head.className = "thread-head";
      const ht = document.createElement("span");
      ht.textContent = "Last messages";
      const hh = document.createElement("span");
      hh.className = "thread-hint";
      hh.textContent = "Preview without opening ticket";
      head.append(ht, hh);

      const wrap = document.createElement("div");
      wrap.className = "thread-msgs";
      for (const m of list) {
        const kind = m.sender === "agent" ? "agent" : m.sender === "customer" ? "customer" : "unknown";
        const item = document.createElement("div");
        item.className = "thread-msg " + kind;
        const who = document.createElement("span");
        who.className = "thread-who";
        who.textContent = kind === "agent" ? "You" : kind === "customer" ? "Customer" : "Unknown";
        const txt = document.createElement("p");
        txt.className = "thread-text";
        txt.textContent = m.text || "";
        const tm = document.createElement("span");
        tm.className = "thread-time";
        tm.textContent = m.timeText || "";
        item.append(who, txt, tm);
        wrap.appendChild(item);
      }
      panel.append(head, wrap);
    };

    const toggle = () => {
      build();
      panel.hidden = !panel.hidden;
      row.classList.toggle("expanded", !panel.hidden);
    };

    row.addEventListener("click", (e) => {
      if (e.target.closest && e.target.closest("a, button")) return;
      toggle();
    });
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    });

    frag.appendChild(row);
    frag.appendChild(panel);
  }

  rowsEl.appendChild(frag);
  updatePaginationBar(tickets.length, ticketPage, Math.max(1, Math.ceil(tickets.length / PAGE_SIZE)));
}

function updatePaginationBar(total, page, totalPages) {
  const bar = el("load-more-bar");
  if (!bar) return;
  if (total <= PAGE_SIZE) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const info = el("page-info");
  if (info) info.textContent = "Page " + (page + 1) + " of " + totalPages;
  const prev = el("page-prev");
  const next = el("page-next");
  if (prev) prev.disabled = page <= 0;
  if (next) next.disabled = page >= totalPages - 1;
}

function renderBreakdown() {
  const list = el("breakdown-list");
  if (!list) return;
  list.replaceChildren();
  const tickets = (data && data.tickets) || [];
  const map = {};
  for (const t of tickets) {
    if (!t.needsReply) continue;
    const sec = (t.section || "Unknown").trim() || "Unknown";
    map[sec] = (map[sec] || 0) + 1;
  }
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
  if (!entries.length) {
    const p = document.createElement("p"); p.className = "muted"; p.textContent = "No needs-reply tickets."; list.appendChild(p); return;
  }
  const max = entries[0][1];
  for (const [name, count] of entries) {
    const row = document.createElement("div"); row.className = "breakdown-row";
    const nm = document.createElement("span"); nm.className = "breakdown-name"; nm.textContent = name; nm.title = name;
    const bar = document.createElement("div"); bar.className = "breakdown-bar";
    const fill = document.createElement("div"); fill.className = "breakdown-fill"; fill.style.width = Math.round((100 * count) / max) + "%"; bar.appendChild(fill);
    const cnt = document.createElement("span"); cnt.className = "breakdown-count"; cnt.textContent = count;
    row.append(nm, bar, cnt); list.appendChild(row);
  }
}

function renderHome() {
  const tickets = (data && data.tickets) || [];
  const s = stats(tickets);
  const total = s.total || 1;
  const setChart = (key, val) => {
    const bar = document.querySelector("[data-chart=\"" + key + "\"]");
    if (bar) {
      const pct = total ? Math.round((100 * val) / total) : 0;
      bar.style.width = Math.max(val > 0 ? 4 : 0, pct) + "%";
    }
    const v = document.querySelector("[data-chartval=\"" + key + "\"]");
    if (v) v.textContent = val;
  };
  setChart("done", s.done);
  setChart("needs", s.needs);
  setChart("stale", s.stale);
  setChart("unknown", s.unknown);
  if (el("home-total")) el("home-total").textContent = s.total;
  if (el("home-needs")) el("home-needs").textContent = s.needs;
  if (el("home-done")) el("home-done").textContent = s.done;
  const denom = s.done + s.needs;
  const rate = denom ? Math.round((100 * s.done) / denom) : 0;
  if (el("home-rate")) el("home-rate").textContent = rate + "%";
  if (el("mini-total")) el("mini-total").textContent = s.total;
  if (el("mini-rate")) el("mini-rate").textContent = rate + "%";
  const miniFill = el("mini-bar-fill");
  if (miniFill) miniFill.style.width = rate + "%";
  const list = el("home-previews");
  if (list) {
    list.replaceChildren();
    const replied = tickets.filter((t) => t.lastSender === "agent" && !t.needsReply).sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0)).slice(0, 3);
    if (!replied.length) {
      const p = document.createElement("p"); p.className = "muted"; p.textContent = "Kono replied ticket nei."; list.appendChild(p);
    } else {
      for (const t of replied) {
        const card = document.createElement("div"); card.className = "preview-card";
        card.addEventListener("click", () => { const l = ticketLink(t); if (l) window.open(l, "_blank"); });
        const head = document.createElement("div"); head.className = "pc-head";
        const n = document.createElement("span"); n.className = "pc-name"; n.textContent = t.name || "#" + t.id;
        const agentTag = document.createElement("span"); agentTag.className = "pc-agent"; agentTag.textContent = "Agent";
        const tm = document.createElement("span"); tm.className = "pc-time"; tm.textContent = t.lastActivityAt ? fmtAgo(t.lastActivityAt) : "";
        head.append(n, agentTag, tm);
        const m = document.createElement("div"); m.className = "pc-msg"; m.textContent = t.lastMessagePreview || t.snippet || "";
        const openHint = document.createElement("span"); openHint.className = "pc-open"; openHint.textContent = "Open →";
        card.append(head, m, openHint);
        list.appendChild(card);
      }
    }
  }
}

function render() {
  if (window.ADMIN_MODE) {
    renderAdmin();
    return;
  }
  const tickets = (data && data.tickets) || [];
  const s = stats(tickets);

  if (el("stat-total")) el("stat-total").textContent = String(s.total);
  if (el("stat-needs")) el("stat-needs").textContent = String(s.needs);
  if (el("stat-done")) el("stat-done").textContent = String(s.done);
  if (el("stat-unknown")) el("stat-unknown").textContent = String(s.unknown);
  if (el("stat-stale")) el("stat-stale").textContent = String(s.stale);

  // sub labels
  const pct = s.total ? Math.round((100 * s.needs) / s.total) : 0;
  if (el("sub-total")) el("sub-total").textContent = "Mine queue";
  if (el("sub-needs")) el("sub-needs").textContent = pct + "% of queue";
  if (el("sub-done")) el("sub-done").textContent = s.total ? Math.round((100 * s.done) / s.total) + "% coverage" : "0% coverage";
  if (el("sub-stale")) el("sub-stale").textContent = "48h+: " + s.stale48;
  if (el("sub-unknown")) el("sub-unknown").textContent = "Unresolved";

  // health
  const hr = el("health-rate");
  if (hr) {
    if (!s.total) hr.textContent = "No scan data yet";
    else hr.textContent = s.needs + " need reply · " + s.done + " replied";
  }
  const segTotal = s.total || 1;
  const setW = (id, val) => {
    const e = el(id);
    if (e) e.style.width = Math.max(0, Math.round((100 * val) / segTotal)) + "%";
  };
  setW("seg-done", s.done);
  setW("seg-needs", s.needs - s.stale);
  setW("seg-stale", s.stale);
  setW("seg-unknown", s.unknown);
  if (el("leg-done")) el("leg-done").textContent = s.done;
  if (el("leg-needs")) el("leg-needs").textContent = Math.max(0, s.needs - s.stale);
  if (el("leg-stale")) el("leg-stale").textContent = s.stale;
  if (el("leg-unknown")) el("leg-unknown").textContent = s.unknown;

  el("site").textContent = data && data.origin
    ? data.origin.replace(/^https?:\/\//, "")
    : "Steadfast Support Command Center";
  el("sync").textContent = data ? "Live data" : "No data";
  const pill = el("scan-status-pill");
  if (pill) {
    if (data && data.lastScanAt) {
      pill.textContent = "Scanned " + fmtAgo(data.lastScanAt);
      pill.classList.add("ok");
    } else {
      pill.textContent = "Not scanned yet";
      pill.classList.remove("ok");
    }
  }

  // pills counts
  const setPill = (id, v) => { const e = el(id); if (e) e.textContent = v; };
  setPill("pill-all", s.total);
  setPill("pill-needs", s.needs);
  setPill("pill-done", s.done);
  setPill("pill-pinned", tickets.filter((t) => isPinned(t.id)).length);
  setPill("pill-unknown", s.unknown);
  setPill("pill-stale24", s.stale);
  setPill("pill-stale48", s.stale48);
  const newCount = (data && data.lastDiff && data.lastDiff.count) || 0;
  const pillNewBtn = el("pill-new-btn");
  if (pillNewBtn) pillNewBtn.hidden = !newCount;
  setPill("pill-new", newCount);

  refreshSectionOptions(tickets);
  renderRows();
  renderDiff();
  renderBreakdown();
  renderHome();
  updateScanButton();
  renderProgress();
  updateConnStatus();
}

function renderDiff() {
  const banner = el("diff-banner");
  if (!banner) return;
  const diff = data && data.lastDiff;
  const count = (diff && diff.count) || 0;
  const at = (diff && diff.at) || 0;
  if (!count || dismissedDiffAt === at) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  el("diff-count").textContent = String(count);
  el("diff-time").textContent = at ? "· " + fmtAgo(at) : "";
}

function updateScanButton() {
  const btn = el("scan");
  const label = el("scan-label");
  const busy = !!(data && data.scanning);
  if (!btn) return;
  if (!data || !data.scanning) {
    if (label) label.textContent = "Scan all Mine tickets";
    btn.classList.remove("danger");
    btn.disabled = false;
  } else {
    if (label) label.textContent = "Stop scan";
    btn.classList.add("danger");
    btn.disabled = false;
  }
}

function renderProgress() {
  const card = el("progress");
  if (!card) return;
  if (!data || !data.scanning) {
    card.hidden = true;
    card.classList.remove("loading");
    return;
  }
  card.hidden = false;
  const p = data.progress || { done: 0, total: 0, current: "" };

  if (data.preloading) {
    card.classList.add("loading");
    el("progress-title").textContent = "Loading Mine tickets…";
    el("progress-count").textContent = (data.preloadCount || 0) + " found";
    const bar = el("bar");
    if (bar) bar.style.width = "100%";
    el("progress-current").textContent = "Scrolling the list + clicking Load older tickets…";
    if (el("progress-eta")) el("progress-eta").textContent = "";
    return;
  }

  card.classList.remove("loading");
  const total = p.total || 0;
  const done = p.done || 0;
  const pct = total ? Math.round((100 * done) / total) : 0;
  el("progress-title").textContent = "Scanning tickets…";
  el("progress-count").textContent = done + " / " + total + (total ? " · " + pct + "%" : "");
  const bar = el("bar");
  if (bar) bar.style.width = pct + "%";
  el("progress-current").textContent = p.current ? "Current ticket: #" + p.current : "Loading ticket list…";
  if (el("progress-phase")) el("progress-phase").textContent = "Running in background";
  if (el("progress-eta")) {
    // rough eta
    if (data.scanStartedAt && done > 0 && total > done) {
      const elapsed = Date.now() - data.scanStartedAt;
      const per = elapsed / done;
      const remain = Math.round((per * (total - done)) / 1000);
      el("progress-eta").textContent = remain > 0 ? "~" + remain + "s left" : "";
    } else {
      el("progress-eta").textContent = "";
    }
  }
}

/* -------------------------------- actions ------------------------------- */
async function findSupportTabCached() {
  return findSupportTab();
}

async function updateConnStatus() {
  if (!IS_EXT) return;
  const pill = el("conn-pill");
  const text = el("conn-text");
  if (!pill || !text) return;
  pill.classList.remove("online", "scanning", "offline");
  if (data && data.scanning) {
    pill.classList.add("scanning");
    text.textContent = "Scanning…";
    return;
  }
  const tab = await findSupportTab();
  if (tab) {
    pill.classList.add("online");
    text.textContent = "Support tab ready";
  } else {
    pill.classList.add("offline");
    text.textContent = "No support tab";
  }
}

async function openSupportTab() {
  try {
    const res = await chrome.runtime.sendMessage({ type: "sfw:openSupportTab" });
    if (res && res.tabId) {
      // do not force focus; just notify
      showToast("Support panel tab opened.");
      setTimeout(refresh, 600);
    } else {
      const url = (data && data.baseUrl) || DEFAULT_SUPPORT_URL;
      window.open(url, "_blank");
    }
  } catch (e) {
    const url = (data && data.baseUrl) || DEFAULT_SUPPORT_URL;
    window.open(url, "_blank");
  }
}

const toastQueue = [];
let toastShowing = false;
function showToast(msg, type) {
  toastQueue.push({ msg: String(msg == null ? "" : msg), type: type || "" });
  processToastQueue();
}
function processToastQueue() {
  if (toastShowing || !toastQueue.length) return;
  toastShowing = true;
  const t = el("toast");
  if (!t) { toastShowing = false; return; }
  const item = toastQueue.shift();
  t.textContent = item.msg;
  t.className = "toast" + (item.type ? " " + item.type : "");
  // reflow so repeated toasts re-trigger the transition
  void t.offsetWidth;
  t.classList.add("show");
  setTimeout(() => {
    t.classList.remove("show");
    toastShowing = false;
    setTimeout(processToastQueue, 220);
  }, 2600);
}

function showConfirmModal() {
  const m = el("confirm-modal");
  if (m) m.hidden = false;
}

function hideConfirmModal() {
  const m = el("confirm-modal");
  if (m) m.hidden = true;
}

async function doScan(skipConfirm) {
  hideConfirmModal();
  const tab = await findSupportTab();
  // If confirmScan setting true and not skipped, we already handled in dashboard
  try {
    const res = await chrome.runtime.sendMessage({
      type: "sfw:startAction",
      action: "scan",
      skipConfirm: true,
      keepBackground: true,
    });
    if (res && res.ok) {
      stopped = false;
      showToast("Scan shuru hoyeche (" + (res.tabId ? "tab ready" : "") + ")");
      setTimeout(refresh, 800);
      return;
    }
    if (res && res.error) {
      showToast(res.error, "err");
      return;
    }
  } catch (e) {
    // fallback: direct content message
  }
  // fallback if background unavailable
  if (!tab || tab.id == null) {
    const url = (data && data.baseUrl) || DEFAULT_SUPPORT_URL;
    try {
      await chrome.tabs.create({ url });
    } catch (err) {
      window.open(url, "_blank");
    }
    return;
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "sfw:scan", skipConfirm: true });
    setTimeout(refresh, 800);
  } catch (e) {
    try {
      await chrome.tabs.reload(tab.id);
    } catch (err) {
      /* ignore */
    }
    showToast("Support tab-e extension load hoyni. Page refresh hoyeche — abar Scan chapun.", "err");
  }
}

async function startScan() {
  if (!fbUser) {
    showToast("Please log in first.", "err");
    const g = el("login-gate");
    if (g) g.hidden = false;
    return;
  }
  // admin id match check against packzy
  const live = await askLiveState();
  const packzyAdminId = (live && live.adminId) || "";
  const userAdminId = (fbUser && fbUser.adminId) || "";
  if (packzyAdminId && userAdminId && packzyAdminId !== userAdminId) {
    showToast("Admin ID match koreni (packzy: " + packzyAdminId + ", account: " + userAdminId + "). Scan kaj korbe na.", "err");
    return;
  }
  if (data && data.scanning) {
    await stopScan();
    return;
  }
  const confirmScan = getSetting("confirmScan", true);
  if (confirmScan) {
    showConfirmModal();
    return;
  }
  await doScan(true);
}

async function stopScan() {
  stopped = true;
  render();
  for (let i = 0; i < 12; i++) {
    const tab = await findSupportTab();
    if (tab && tab.id != null) {
      try {
        const res = await chrome.tabs.sendMessage(tab.id, { type: "sfw:stop" });
        if (res && res.ok) break;
      } catch (e) {
        /* content script not ready during navigation */
      }
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  setTimeout(refresh, 400);
}

async function quickCheckNow() {
  if (data && data.scanning) return;
  try {
    const res = await chrome.runtime.sendMessage({
      type: "sfw:startAction",
      action: "quick",
      skipConfirm: true,
      keepBackground: true,
    });
    if (res && res.ok) {
      showToast("Quick check shuru hoyeche");
      setTimeout(refresh, 900);
      return;
    }
    if (res && res.error) {
      showToast(res.error, "err");
      return;
    }
  } catch (e) {
    /* fallback */
  }
  const tab = await findSupportTab();
  if (!tab || tab.id == null) {
    const url = (data && data.baseUrl) || DEFAULT_SUPPORT_URL;
    try {
      await chrome.tabs.create({ url });
    } catch (err) {
      window.open(url, "_blank");
    }
    return;
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "sfw:quick" });
    setTimeout(refresh, 900);
  } catch (e) {
    try {
      await chrome.tabs.reload(tab.id);
    } catch (err) {
      /* ignore */
    }
    showToast("Support tab-e extension load hoyni. Page refresh hoyeche — abar Quick check chapun.", "err");
  }
}

function exportCsv() {
  const tickets = visibleTickets();
  if (!tickets.length) {
    showToast("No tickets to export");
    return;
  }
  const cols = ["id", "name", "section", "subject", "lastSender", "lastActivityAt", "checkedAt", "needsReply", "snippet"];
  const rows = [cols.join(",")];
  for (const t of tickets) {
    const vals = cols.map((c) => {
      let v = t[c];
      if (c === "lastActivityAt" || c === "checkedAt") v = v ? new Date(v).toISOString() : "";
      v = v == null ? "" : String(v);
      v = v.replace(/"/g, '""');
      return '"' + v + '"';
    });
    rows.push(vals.join(","));
  }
  const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "ticket-watch-" + new Date().toISOString().slice(0, 10) + ".csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(tickets.length + " tickets exported");
}
function exportTicketsCsv(tickets) {
  if (!tickets || !tickets.length) { showToast("No tickets to export"); return; }
  const cols = ["id", "name", "section", "subject", "lastSender", "lastActivityAt", "checkedAt", "needsReply"];
  const rows = [cols.join(",")];
  for (const t of tickets) {
    const vals = cols.map((c) => {
      let v = t[c];
      if (c === "lastActivityAt" || c === "checkedAt") v = v ? new Date(v).toISOString() : "";
      v = v == null ? "" : String(v);
      v = v.replace(/"/g, "\"\"");
      return "\"" + v + "\"";
    });
    rows.push(vals.join(","));
  }
  const blob = new Blob([rows.join("\\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "user-tickets-" + new Date().toISOString().slice(0, 10) + ".csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(tickets.length + " tickets exported");
}
function exportTicketsTxt(tickets) {
  if (!tickets || !tickets.length) { showToast("No tickets to export"); return; }
  const adminName = (fbUser && fbUser.email) || "Admin";
  const adminId = (fbUser && fbUser.adminId) || "—";
  const lines = [];
  lines.push("========================================");
  lines.push("Steadfast Ticket Watch — Export");
  lines.push("Admin: " + adminName);
  lines.push("Admin ID: " + adminId);
  lines.push("Exported: " + new Date().toLocaleString());
  lines.push("Total tickets: " + tickets.length);
  lines.push("Filter: " + (utFilter === "missed" ? "Missed reply" : "All tickets"));
  lines.push("========================================");
  lines.push("");
  tickets.forEach((t, i) => {
    lines.push("[" + (i + 1) + "] Ticket #" + t.id);
    lines.push("Customer: " + (t.name || "—"));
    lines.push("Subject: " + (t.subject || "—"));
    lines.push("Last sender: " + (t.lastSender || "—"));
    lines.push("Last activity: " + (t.lastActivityAt ? new Date(t.lastActivityAt).toLocaleString() : "—"));
    lines.push("Status: " + (t.needsReply ? "Needs reply" : "Replied"));
    if (t.lastMessagePreview) lines.push("Preview: " + t.lastMessagePreview);
    lines.push("----------------------------------------");
  });
  const blob = new Blob([lines.join("\\n")], { type: "text/plain;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "user-tickets-" + new Date().toISOString().slice(0, 10) + ".txt";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(tickets.length + " tickets exported as TXT");
}



async function refresh() {
  const rowsEl = el("rows");
  const savedScroll = rowsEl ? rowsEl.scrollTop : 0;
  const savedWindow = window.scrollY;
  let live = null;
  let stored = null;
  if (IS_EXT) {
    live = await askLiveState();
    stored = await loadStored();
  } else {
    stored = await loadFromFirebase();
  }
  data = live || stored;
  render();
  renderProgress();
  await updateConnStatus();
  const newRows = el("rows");
  if (newRows) newRows.scrollTop = savedScroll;
  window.scrollTo(0, savedWindow);
}

function renderNotifications() {
  const list = el("notif-list");
  if (!list) return;
  list.replaceChildren();
  const diff = data && data.lastDiff;
  const ids = (diff && diff.ids) || [];
  if (!ids.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "No new customer replies.";
    list.appendChild(p);
    return;
  }
  const tickets = (data && data.tickets) || [];
  const byId = Object.fromEntries(tickets.map((t) => [String(t.id), t]));
  for (const id of ids) {
    const t = byId[String(id)];
    const item = document.createElement("div");
    item.className = "notif-item";
    item.textContent = t ? ("#" + t.id + " " + (t.name || "") + " — customer replied") : ("#" + id + " customer replied");
    list.appendChild(item);
  }
}

function renderPerformance() {
  const tickets = (data && data.tickets) || [];
  const s = stats(tickets);
  const nowMs = Date.now();
  if (el("perf-total")) el("perf-total").textContent = s.total;
  if (el("perf-needs")) el("perf-needs").textContent = s.needs;
  if (el("perf-done")) el("perf-done").textContent = s.done;
  if (el("perf-stale")) el("perf-stale").textContent = s.stale;
  if (el("perf-unknown")) el("perf-unknown").textContent = s.unknown;
  const denom = s.done + s.needs;
  const rate = denom ? Math.round((100 * s.done) / denom) : 0;
  if (el("perf-rate")) el("perf-rate").textContent = rate + "%";
  const waits = tickets.filter((t) => t.needsReply && t.lastActivityAt).map((t) => nowMs - t.lastActivityAt);
  const avg = waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length / 3600000 * 10) / 10 : 0;
  if (el("perf-avgwait")) el("perf-avgwait").textContent = waits.length ? avg + "h" : "\u2014";
  const compliant = tickets.filter((t) => {
    if (t.lastSender === "agent" && !t.needsReply) return true;
    if (t.needsReply && t.lastActivityAt && nowMs - t.lastActivityAt < slaWarn * 3600000) return true;
    return false;
  }).length;
  const slaPct = s.total ? Math.round((100 * compliant) / s.total) : 0;
  if (el("perf-sla")) el("perf-sla").textContent = slaPct + "%";
  const list2 = el("breakdown-list2");
  if (list2) {
    list2.replaceChildren();
    const map = {};
    for (const t of tickets) {
      if (!t.needsReply) continue;
      const sec = (t.section || "Unknown").trim() || "Unknown";
      map[sec] = (map[sec] || 0) + 1;
    }
    const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
    if (!entries.length) {
      const p = document.createElement("p"); p.className = "muted"; p.textContent = "No needs-reply tickets."; list2.appendChild(p);
    } else {
      const max = entries[0][1];
      for (const [name, count] of entries) {
        const row = document.createElement("div"); row.className = "breakdown-row";
        const nm = document.createElement("span"); nm.className = "breakdown-name"; nm.textContent = name; nm.title = name;
        const bar = document.createElement("div"); bar.className = "breakdown-bar";
        const fill = document.createElement("div"); fill.className = "breakdown-fill"; fill.style.width = Math.round((100 * count) / max) + "%"; bar.appendChild(fill);
        const cnt = document.createElement("span"); cnt.className = "breakdown-count"; cnt.textContent = count;
        row.append(nm, bar, cnt); list2.appendChild(row);
      }
    }
  }
}


function loadSettingsForm() {
  if (el("autorefresh2")) el("autorefresh2").value = String(refreshMs);
  if (el("sla-warn")) el("sla-warn").value = slaWarn;
  if (el("sla-hot")) el("sla-hot").value = slaHot;
}

function saveSettingsForm() {
  const a = el("autorefresh2"); if (a) { refreshMs = Number(a.value) || 0; try { localStorage.setItem("sfwRefreshMs", String(refreshMs)); } catch (e) {} setupRefreshTimer(); }
  const w = el("sla-warn"); if (w) { const n = Number(w.value); if (Number.isFinite(n) && n > 0) { slaWarn = Math.round(n); try { localStorage.setItem("sfwSlaWarn", String(slaWarn)); } catch (e) {} } }
  const h = el("sla-hot"); if (h) { const n = Number(h.value); if (Number.isFinite(n) && n > 0) { slaHot = Math.round(n); try { localStorage.setItem("sfwSlaHot", String(slaHot)); } catch (e) {} } }
  render();
  showToast("Settings saved");
}

/* --------------------------------- theme --------------------------------- */
const THEME_KEY = "sfwTheme";
const MOON_SVG = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />';
const SUN_SVG = '<circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />';

function applyTheme(theme) {
  const dark = theme === "dark";
  document.body.classList.toggle("dark", dark);
  const btn = el("theme-toggle");
  if (btn) {
    btn.setAttribute("aria-pressed", String(dark));
    const label = dark ? "Switch to light mode" : "Switch to dark mode";
    btn.title = label;
    btn.setAttribute("aria-label", label);
  }
  const icon = el("theme-icon");
  if (icon) icon.innerHTML = dark ? SUN_SVG : MOON_SVG;
}

function toggleTheme() {
  const dark = document.body.classList.contains("dark");
  const next = dark ? "light" : "dark";
  try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
  applyTheme(next);
}

/* --------------------------------- init --------------------------------- */
function bind() {
  // sidebar view switching
  document.querySelectorAll(".side-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const v = btn.dataset.view;
      document.querySelectorAll(".side-item").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".view").forEach((elv) => elv.classList.toggle("active", elv.dataset.view === v));
      window.scrollTo({ top: 0, behavior: "smooth" });
      if (v === "notifications") renderNotifications();
      if (v === "performance") renderPerformance();
      if (v === "settings") loadSettingsForm();
      if (v === "home") renderHome();
      if (v === "admin") renderAdmin();
      const mt = el("module-title");
      if (mt && btn.dataset.name) mt.textContent = btn.dataset.name;
      const sb = document.querySelector(".sidebar");
      const bd = el("sidebar-backdrop");
      if (sb) sb.classList.remove("open");
      if (sideBackdrop) sideBackdrop.classList.remove("open");
    });
  });

  const searchEl = el("search"); if (searchEl) searchEl.addEventListener("input", (e) => { query = e.target.value; ticketPage = 0; renderRows(); });

  // sort + section filters
  const sortSel = el("sort");
  if (sortSel) {
    // keep DOM in sync with the active sort
    if (![...sortSel.options].some((o) => o.value === sort)) sort = "activity";
    sortSel.value = sort;
    sortSel.addEventListener("change", (e) => { sort = e.target.value; ticketPage = 0; renderRows(); });
  }
  const sectionSel = el("section");
  if (sectionSel) sectionSel.addEventListener("change", (e) => { sectionFilter = e.target.value || "all"; ticketPage = 0; renderRows(); });

  // theme toggle (light / dark)
  const themeBtn = el("theme-toggle");
  if (themeBtn) themeBtn.addEventListener("click", toggleTheme);
  const sidebarToggle = el("sidebar-toggle");
  const sidebar = document.querySelector(".sidebar");
  const sideBackdrop = el("sidebar-backdrop");
  if (sidebarToggle && sidebar) sidebarToggle.addEventListener("click", () => { sidebar.classList.toggle("open"); if (sideBackdrop) sideBackdrop.classList.toggle("open"); });
  const refreshEl = el("refresh"); if (refreshEl) refreshEl.addEventListener("click", refresh);
  const printBtn = el("print");
  if (printBtn) printBtn.addEventListener("click", () => window.print());
  const ar = el("autorefresh");
  if (ar) ar.addEventListener("change", (e) => { refreshMs = Number(e.target.value) || 0; try { localStorage.setItem("sfwRefreshMs", String(refreshMs)); } catch (e) {} setupRefreshTimer(); });
  const slaBtn = el("sla-btn");
  if (slaBtn) slaBtn.addEventListener("click", promptSla);

  // filter pills
  const pills = document.querySelectorAll(".filter-pills .pill");
  pills.forEach((btn) => {
    btn.addEventListener("click", () => {
      filter = btn.dataset.filter || "all";
      const sel = el("filter");
      if (sel) sel.value = filter;
      pills.forEach((b) => b.classList.toggle("active", b === btn));
      ticketPage = 0;
      renderRows();
    });
  });

  // stat KPI clicks
  document.querySelectorAll(".stat[data-kpi]").forEach((btn) => {
    btn.addEventListener("click", () => {
      filter = btn.dataset.kpi;
      const sel = el("filter");
      if (sel) sel.value = filter;
      document.querySelectorAll(".filter-pills .pill").forEach((b) =>
        b.classList.toggle("active", b.dataset.filter === filter)
      );
      ticketPage = 0;
      renderRows();
    });
  });

  const clearEl = el("clear-filters"); if (clearEl) clearEl.addEventListener("click", () => { query=""; filter="all"; sectionFilter="all"; sort="activity"; if (el("search")) el("search").value=""; if (el("section")) el("section").value="all"; if (el("sort")) el("sort").value="activity"; document.querySelectorAll(".filter-pills .pill").forEach((b)=>b.classList.toggle("active", b.dataset.filter==="all")); ticketPage=0; render(); });

  // scan toggle
  const scanEl = el("scan"); if (scanEl) scanEl.addEventListener("click", startScan);
  const progressStop = el("progress-stop");
  if (progressStop) progressStop.addEventListener("click", stopScan);
  if (el("quick")) el("quick").addEventListener("click", quickCheckNow);
  if (el("export")) el("export").addEventListener("click", exportCsv);
  const saveSettings = el("save-settings");
  if (saveSettings) saveSettings.addEventListener("click", saveSettingsForm);
  const openOptions = el("open-options");
  if (openOptions) openOptions.addEventListener("click", () => chrome.runtime.openOptionsPage());
  const homeScan = el("home-scan"); if (homeScan) homeScan.addEventListener("click", startScan);
  const homeQuick = el("home-quick"); if (homeQuick) homeQuick.addEventListener("click", quickCheckNow);
  const seeAll = el("see-all-link");
  if (seeAll) seeAll.addEventListener("click", (e) => { e.preventDefault(); const btn = document.querySelector(".side-item[data-view=\"tickets\"]"); if (btn) btn.click(); });
  document.querySelectorAll(".ut-side").forEach((btn) => { btn.addEventListener("click", () => { utFilter = btn.dataset.ut; document.querySelectorAll(".ut-side").forEach((b) => b.classList.toggle("active", b === btn)); utPage = 0; renderUt(); }); });
  const utExport = el("ut-export"); if (utExport) utExport.addEventListener("click", () => { const filtered = utFilter === "missed" ? utTickets.filter((t) => t.needsReply) : utTickets; exportTicketsCsv(filtered); });
  const utExportTxt = el("ut-export-txt"); if (utExportTxt) utExportTxt.addEventListener("click", () => { const filtered = utFilter === "missed" ? utTickets.filter((t) => t.needsReply) : utTickets; exportTicketsTxt(filtered); });
  const utClose = el("ut-close"); if (utClose) utClose.addEventListener("click", () => { const m = el("user-tickets-modal"); if (m) m.hidden = true; });
  const utBackdrop = el("user-tickets-modal"); if (utBackdrop) utBackdrop.addEventListener("click", (e) => { if (e.target === utBackdrop) utBackdrop.hidden = true; });
  const utPrev = el("ut-prev"); if (utPrev) utPrev.addEventListener("click", () => { utPage = Math.max(0, utPage - 1); renderUt(); });
  const utCopyAll = el("ut-copyall"); if (utCopyAll) utCopyAll.addEventListener("click", () => { const filtered = utFilter === "missed" ? utTickets.filter((t) => t.needsReply) : utTickets; const ids = filtered.map((t) => t.id).join("\\n"); navigator.clipboard.writeText(ids).then(() => showToast(filtered.length + " IDs copied")).catch(() => {}); });
  const utNext = el("ut-next"); if (utNext) utNext.addEventListener("click", () => { utPage++; renderUt(); });
  const backDash = el("back-dashboard"); if (backDash) backDash.addEventListener("click", () => { const url = IS_EXT ? chrome.runtime.getURL("src/dashboard.html") : "dashboard.html"; window.location.href = url; });
  const openAdmin = el("open-admin"); if (openAdmin) { if (isAdmin()) openAdmin.style.display = ""; openAdmin.addEventListener("click", () => { const url = IS_EXT ? chrome.runtime.getURL("src/admin.html") : "admin.html"; window.open(url, "_blank"); }); }
  const openSupport = el("open-support");
  if (openSupport) openSupport.addEventListener("click", openSupportTab);

  if (el("diff-show")) {
  const diffShowEl = el("diff-show"); if (diffShowEl) diffShowEl.addEventListener("click", () => { filter="new"; const sel = el("filter"); if (sel) sel.value="new"; document.querySelectorAll(".filter-pills .pill").forEach((b)=>b.classList.toggle("active", b.dataset.filter==="new")); ticketPage=0; renderRows(); window.scrollTo({top:0,behavior:"smooth"}); });
  }
  if (el("diff-close")) {
  const diffCloseEl = el("diff-close"); if (diffCloseEl) diffCloseEl.addEventListener("click", () => { dismissedDiffAt = (data && data.lastDiff && data.lastDiff.at) || 0; renderDiff(); });
  }
  const settingsBtn = el("settings");
  if (settingsBtn) settingsBtn.addEventListener("click", () => { if (IS_EXT) chrome.runtime.openOptionsPage(); else window.open("https://dash.packzy.com", "_blank"); });
  if (!IS_EXT) {
    ["scan", "quick", "home-scan", "home-quick", "open-support"].forEach((id) => {
      const e = el(id);
      if (e) e.style.display = "none";
    });
    const note = document.createElement("p");
    note.className = "muted";
    note.style.padding = "8px 16px";
    note.textContent = "Scan is done via the Chrome extension. This web view reads synced data from Firebase.";
    const main = document.querySelector(".wrap");
    if (main) main.insertBefore(note, main.firstChild);
  }

  // load more
  const pp = el("page-prev");
  if (pp) pp.addEventListener("click", () => { ticketPage = Math.max(0, ticketPage - 1); renderRows(); });
  const pn = el("page-next");
  if (pn) pn.addEventListener("click", () => { ticketPage++; renderRows(); });
  const lm = el("load-more-btn");
  if (lm) {
    lm.addEventListener("click", () => {
      rowLimit += 150;
      renderRows();
    });
  }
  const sa = el("show-all-btn");
  if (sa) {
    sa.addEventListener("click", () => {
      rowLimit = 100000;
      renderRows();
    });
  }

  // modal
  const modalConfirm = el("modal-confirm");
  const modalCancel = el("modal-cancel");
  const modalSkip = el("modal-skip-next");
  if (modalConfirm) {
    modalConfirm.addEventListener("click", async () => {
      const skip = !!(modalSkip && modalSkip.checked);
      if (skip) {
        // persist skipConfirm preference
        try {
          const cur = await chrome.storage.sync.get(STORE_SETTINGS);
          const s = (cur && cur[STORE_SETTINGS]) || {};
          s.confirmScan = false;
          await chrome.storage.sync.set({ [STORE_SETTINGS]: s });
          if (settings) settings.confirmScan = false;
        } catch (e) {
          /* ignore */
        }
      }
      await doScan(true);
    });
  }
  if (modalCancel) {
    modalCancel.addEventListener("click", hideConfirmModal);
  }
  const backdrop = el("confirm-modal");
  if (backdrop) {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) hideConfirmModal();
    });
  }

  // keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "/") {
      e.preventDefault();
      const s = el("search");
      if (s) s.focus();
      return;
    }
    if (e.key === "Escape") { hideConfirmModal(); return; }
    if (e.key === "?") { showToast("Shortcuts: / search · j/k navigate · Enter open · r refresh · n note · s snooze · p pin · ? this help", 5000); return; }
    if (e.key === "r" || e.key === "R") { refresh(); return; }
    const focused = document.querySelector(".rows .row.kb-focus");
    if ((e.key === "n" || e.key === "N") && focused) {
      // find ticket id from row
      const idChip = focused.querySelector(".id-chip");
      if (idChip) { const id = idChip.textContent.replace("#", "").trim(); editNote(id); }
      return;
    }
    if ((e.key === "p" || e.key === "P") && focused) {
      const idChip = focused.querySelector(".id-chip");
      if (idChip) {
        const id = idChip.textContent.replace("#", "").trim();
        if (pinnedMap[id]) delete pinnedMap[id]; else pinnedMap[id] = 1;
        savePinned(); render(); showToast(isPinned(id) ? "Pinned" : "Unpinned");
      }
      return;
    }
    if ((e.key === "s" || e.key === "S") && focused) {
      const idChip = focused.querySelector(".id-chip");
      if (idChip) {
        const id = idChip.textContent.replace("#", "").trim();
        const choice = window.prompt("Snooze for hours (1/3/24):", "1");
        const h = Number(choice);
        if (Number.isFinite(h) && h > 0) { snoozedMap[id] = Date.now() + h * 3600000; saveSnoozed(); render(); showToast("Snoozed for " + h + "h"); }
      }
      return;
    }
    const rows = [...document.querySelectorAll(".rows .row")];
    if (!rows.length) return;
    let idx = rows.findIndex((r) => r.classList.contains("kb-focus"));
    if (e.key === "ArrowDown" || e.key === "j") {
      e.preventDefault();
      if (idx < 0) idx = 0; else idx = Math.min(rows.length - 1, idx + 1);
      rows.forEach((r, i) => r.classList.toggle("kb-focus", i === idx));
      rows[idx].scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "ArrowUp" || e.key === "k") {
      e.preventDefault();
      if (idx < 0) idx = rows.length - 1; else idx = Math.max(0, idx - 1);
      rows.forEach((r, i) => r.classList.toggle("kb-focus", i === idx));
      rows[idx].scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "Enter") {
      const focused = document.querySelector(".rows .row.kb-focus");
      if (focused) {
        const link = focused.querySelector("a");
        if (link) link.click();
        else focused.click();
      }
      return;
    }
  });

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[STORE_STATE]) return;
      const s = changes[STORE_STATE].newValue;
      if (!s || !Array.isArray(s.tickets)) return;
      const wasScanning = !!(data && data.scanning);
      const prevProgress = data && data.progress;
      const prevPreloading = !!(data && data.preloading);
      const prevPreloadCount = (data && data.preloadCount) || 0;
      data = {
        origin: s.origin || "",
        hostname: s.hostname || "",
        baseUrl: s.baseUrl || "",
        lastScanAt: s.lastScanAt || 0,
        lastQuickAt: s.lastQuickAt || 0,
        lastDiff: s.lastDiff || null,
        savedAt: s.savedAt || 0,
        tickets: s.tickets,
      };
      if (wasScanning) {
        data.scanning = true;
        data.preloading = prevPreloading;
        data.preloadCount = prevPreloadCount;
        data.progress = prevProgress || { done: 0, total: 0, current: "" };
      }
      render();
      renderProgress();
      updateConnStatus();
    });
  } catch (e) {
    /* ignore */
  }

  // poll live state every 3s while data may be scanning
  setInterval(async () => {
    const live = await askLiveState();
    if (live) {
      data = live;
      render();
      renderProgress();
      await updateConnStatus();
    }
  }, 3000);
}

document.addEventListener("DOMContentLoaded", async () => {
  let savedTheme = "light";
  try { savedTheme = localStorage.getItem(THEME_KEY) || "light"; } catch (e) { /* ignore */ }
  applyTheme(savedTheme);
  loadPrefs();
  loadPrefs();
  loadSnoozed();
  loadPinned();
  await loadSettings();
  bind();
  const gate = el("login-gate");
  const authStatus = el("auth-status");

  const showGate = () => { if (gate) gate.hidden = false; };
  const hideGate = () => { if (gate) gate.hidden = true; };

  await fbLoadSession();
  if (fbUser) {
    hideGate();
    updateProfileUI();
    updateAdminVisibility();
    await refresh();
  } else {
    showGate();
    updateProfileUI();
    updateAdminVisibility();
  }
  setupRefreshTimer();
  setInterval(updateConnStatus, 5000);

  const lo = el("login-open");
  if (lo) lo.addEventListener("click", () => {
    const url = (data && data.baseUrl) || DEFAULT_SUPPORT_URL;
    window.open(url, "_blank");
  });

  const spLogout = el("sp-logout");
  if (spLogout) spLogout.addEventListener("click", () => { fbLogout(); updateProfileUI(); const g = el("login-gate"); if (g) g.hidden = false; });
  // auth buttons
  const loginTabBtns = document.querySelectorAll(".auth-tab");
  loginTabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      loginTabBtns.forEach((b) => b.classList.toggle("active", b === btn));
      const tab = btn.dataset.tab;
      const loginForm = el("auth-form-login");
      const signupForm = el("auth-form-signup");
      if (loginForm) loginForm.hidden = tab !== "login";
      if (signupForm) signupForm.hidden = tab !== "signup";
    });
  });
  const loginBtn = el("auth-login");
  const signupBtn = el("auth-signup");
  const emailEl = el("auth-email");
  const passEl = el("auth-pass");
  const adminEl = el("auth-adminid");

  if (loginBtn) loginBtn.addEventListener("click", async () => {
    try {
      if (authStatus) authStatus.textContent = "Logging in...";
      await fbLogin(emailEl.value.trim(), passEl.value);
      if (authStatus) authStatus.textContent = "Login successful"; updateProfileUI(); const g = el("login-gate"); if (g) g.hidden = true; await refresh(); setupRefreshTimer();
    } catch (e) {
      if (authStatus) authStatus.textContent = "Login failed: " + e.message;
    }
  });

  if (signupBtn) signupBtn.addEventListener("click", async () => {
    const email = (el("su-email") && el("su-email").value || "").trim();
    const pass = (el("su-pass") && el("su-pass").value || "");
    const adminId = (el("su-adminid") && el("su-adminid").value || "").trim();
    if (!adminId) { if (authStatus) authStatus.textContent = "Packzy admin ID is required."; return; }
    if (!email || !pass) { if (authStatus) authStatus.textContent = "Email and password are required."; return; }
    if (pass.length < 6) { if (authStatus) authStatus.textContent = "Password must be at least 6 characters."; return; }
    try {
      if (authStatus) authStatus.textContent = "Creating account...";
      await fbSignup(email, pass, adminId);
      if (authStatus) authStatus.textContent = "Account created"; updateProfileUI(); const g = el("login-gate"); if (g) g.hidden = true; await refresh(); setupRefreshTimer();
    } catch (e) {
      if (authStatus) authStatus.textContent = "Signup failed: " + e.message;
    }
  });
});

// debug/test hook
window.__SFW_DASH__ = {
  refresh,
  render,
  setData: (d) => {
    data = d;
    render();
    renderProgress();
  },
};








