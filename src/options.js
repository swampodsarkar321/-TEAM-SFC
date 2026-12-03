/* Steadfast Ticket Watch - options */

const el = (id) => document.getElementById(id);
const KEY = "sfwSettingsV1";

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

const FIELDS = [
  "scanDelayMs",
  "loadTimeoutMs",
  "scanMode",
  "loadAllRows",
  "autoScanOnLoad",
  "quickCheckMinutes",
  "confirmScan",
  "showBadges",
  "liveWatch",
  "notify",
  "openDashboard",
  "customListSelector",
  "customThreadSelector",
];

let statusTimer = 0;

function status(msg, isErr) {
  const s = el("status");
  s.textContent = msg || "";
  s.classList.toggle("err", !!isErr);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    s.textContent = "";
    s.classList.remove("err");
  }, 5000);
}

function domainStatus(msg, isErr) {
  const s = el("domainStatus");
  s.textContent = msg || "";
  s.classList.toggle("err", !!isErr);
}

async function load() {
  let stored = {};
  let customDomain = "";
  try {
    const obj = await chrome.storage.sync.get([KEY, "sfwCustomDomain"]);
    stored = (obj && obj[KEY]) || {};
    customDomain = (obj && obj.sfwCustomDomain) || "";
  } catch (e) {
    /* ignore */
  }
  const v = Object.assign({}, DEFAULTS, stored);

  for (const id of FIELDS) {
    const input = el(id);
    if (!input) continue;
    if (input.type === "checkbox") input.checked = !!v[id];
    else input.value = v[id] == null ? "" : v[id];
  }

  if (customDomain && el("domain")) {
    el("domain").value = customDomain;
    domainStatus("Active custom domain: *://*." + customDomain + "/*", false);
  }
}

async function save() {
  const out = {};
  for (const id of FIELDS) {
    const input = el(id);
    if (!input) continue;
    if (input.type === "checkbox") out[id] = input.checked;
    else if (input.type === "number") {
      const n = Number(input.value);
      out[id] = Number.isFinite(n) ? Math.max(0, Math.round(n)) : DEFAULTS[id];
    } else {
      out[id] = input.value.trim();
    }
  }
  try {
    await chrome.storage.sync.set({ [KEY]: out });
    status("Saved \u2713");
  } catch (e) {
    status("Save fail: " + e.message, true);
  }
}

async function resetData() {
  if (!confirm("Sob scanned ticket data muche felbe. Continue?")) return;
  try {
    await chrome.storage.local.remove(["sfwStateV1"]);
    status("Scanned data reset hoyeche.");
  } catch (e) {
    status("Reset fail: " + e.message, true);
  }
}

async function grantDomain() {
  const raw = el("domain").value.trim();
  if (!raw) {
    domainStatus("Domain likhun.", true);
    return;
  }

  const host = raw
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/^\*\./, "")
    .trim()
    .toLowerCase();

  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) {
    domainStatus("Valid domain din (example: office.example.com).", true);
    return;
  }

  if (/(^|\.)(steadfast\.com(\.bd)?|packzy\.com)$/i.test(host)) {
    domainStatus("Ei domain default-ei enabled ache. Site refresh din.", false);
    return;
  }

  const pattern = "*://*." + host + "/*";

  try {
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      domainStatus("Permission deya hoyni.", true);
      return;
    }

    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: ["sfw-custom"] });
    if (existing && existing.length) {
      await chrome.scripting.unregisterContentScripts({ ids: ["sfw-custom"] });
    }

    await chrome.scripting.registerContentScripts([
      {
        id: "sfw-custom",
        matches: [pattern],
        js: ["src/content.js"],
        css: ["src/content.css"],
        runAt: "document_start",
        allFrames: false,
      },
    ]);

    await chrome.storage.sync.set({ sfwCustomDomain: host });
    domainStatus("Enabled: " + pattern + " \u2014 oi site refresh din.", false);
  } catch (e) {
    domainStatus("Enable fail: " + e.message, true);
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  await load();
  el("save").addEventListener("click", save);
  el("reset").addEventListener("click", resetData);
  el("grant").addEventListener("click", grantDomain);

  el("domain").addEventListener("keydown", (e) => {
    if (e.key === "Enter") grantDomain();
  });
});
