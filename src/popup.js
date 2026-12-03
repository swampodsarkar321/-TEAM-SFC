/* Steadfast Ticket Watch - popup (connection status only) */

const el = (id) => document.getElementById(id);

function isSupportHost(hostname, customDomain) {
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

async function findSupportTab() {
  let customDomain = "";
  try {
    const cfg = await chrome.storage.sync.get("sfwCustomDomain");
    customDomain = (cfg && cfg.sfwCustomDomain) || "";
  } catch (e) { /* ignore */ }
  try {
    const tabs = await chrome.tabs.query({});
    const matching = [];
    for (const t of tabs) {
      if (!t.url) continue;
      let u;
      try { u = new URL(t.url); } catch (e) { continue; }
      if (isSupportHost(u.hostname, customDomain)) {
        matching.push({ tab: t, isSupportPath: /support/i.test(u.pathname + u.search) });
      }
    }
    const sup = matching.find((m) => m.isSupportPath);
    if (sup) return sup.tab;
    if (matching.length) return matching[0].tab;
  } catch (e) { /* ignore */ }
  return null;
}

function getAdminIdFromTab(tab) {
  // best-effort: scrape from tab title/url not possible; return ""
  return "";
}

async function main() {
  const statusEl = el("conn-status");
  const detailEl = el("conn-detail");
  const tab = await findSupportTab();
  if (!tab) {
    if (statusEl) { statusEl.textContent = "Not connected"; statusEl.className = "conn-badge off"; }
    if (detailEl) detailEl.textContent = "Support tab not found. Open dash.packzy.com and log in.";
    return;
  }
  // read dashboard session
  let session = null;
  try {
    const obj = await chrome.storage.local.get("sfwFbSession");
    session = obj && obj.sfwFbSession;
  } catch (e) { /* ignore */ }
  if (!session || !session.adminId) {
    if (statusEl) { statusEl.textContent = "Not connected"; statusEl.className = "conn-badge off"; }
    if (detailEl) detailEl.textContent = "Dashboard login required. Open dashboard and log in.";
    return;
  }
  // try to get admin id from support tab via content script
  let packzyAdminId = "";
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "sfw:getState" });
    if (res && res.adminId) packzyAdminId = res.adminId;
  } catch (e) { /* ignore */ }
  if (packzyAdminId && packzyAdminId !== session.adminId) {
    if (statusEl) { statusEl.textContent = "Mismatch"; statusEl.className = "conn-badge warn"; }
    if (detailEl) detailEl.textContent = "Admin ID mismatch (packzy: " + packzyAdminId + ", account: " + session.adminId + "). Scan will not work.";
    return;
  }
  if (statusEl) { statusEl.textContent = "Connected"; statusEl.className = "conn-badge on"; }
  if (detailEl) detailEl.textContent = "Admin ID: " + session.adminId + " · " + (session.email || "");
}

  const btn = document.getElementById("open-dashboard");
  if (btn) btn.addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("src/dashboard.html") });
    window.close();
  });

document.addEventListener('DOMContentLoaded', main);
