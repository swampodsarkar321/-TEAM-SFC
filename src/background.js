/* Steadfast Ticket Watch - background service worker */

const DEFAULT_SUPPORT_URL = "https://dash.packzy.com/admin/support";
const STORE_STATE = "sfwStateV1";
const STORE_CUSTOM_DOMAIN = "sfwCustomDomain";

let dashboardTabId = null;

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

async function getCustomDomain() {
  try {
    const obj = await chrome.storage.sync.get(STORE_CUSTOM_DOMAIN);
    return obj && obj[STORE_CUSTOM_DOMAIN] ? String(obj[STORE_CUSTOM_DOMAIN]).trim() : "";
  } catch (e) {
    return "";
  }
}

async function getSavedBaseUrl() {
  try {
    const obj = await chrome.storage.local.get(STORE_STATE);
    const s = obj && obj[STORE_STATE];
    if (s && s.baseUrl && /^https?:\/\//i.test(s.baseUrl)) return s.baseUrl;
  } catch (e) {
    /* ignore */
  }
  return "";
}

async function findSupportTab() {
  const customDomain = await getCustomDomain();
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
      if (isSupportHost(u.hostname, customDomain)) {
        matching.push({ tab: t, isSupportPath: /support/i.test(u.pathname + u.search) });
      }
    }
    const supportTab = matching.find((m) => m.isSupportPath);
    if (supportTab) return supportTab.tab;
    if (matching.length) return matching[0].tab;
  } catch (e) {
    /* ignore */
  }
  return null;
}

async function openDashboardTab() {
  const url = chrome.runtime.getURL("src/dashboard.html");

  try {
    const existing = await chrome.tabs.query({ url });
    if (existing && existing.length) {
      const tab = existing[0];
      dashboardTabId = tab.id;
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId != null) {
        try {
          await chrome.windows.update(tab.windowId, { focused: true });
        } catch (e) {
          /* ignore */
        }
      }
      return tab;
    }
  } catch (e) {
    /* ignore */
  }

  if (dashboardTabId != null) {
    try {
      const tab = await chrome.tabs.get(dashboardTabId);
      if (tab) {
        await chrome.tabs.update(dashboardTabId, { active: true });
        if (tab.windowId != null) {
          try {
            await chrome.windows.update(tab.windowId, { focused: true });
          } catch (e) {
            /* ignore */
          }
        }
        return tab;
      }
    } catch (e) {
      dashboardTabId = null;
    }
  }

  try {
    const tab = await chrome.tabs.create({ url });
    dashboardTabId = tab && tab.id != null ? tab.id : null;
    return tab;
  } catch (e) {
    return null;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        chrome.tabs.onUpdated.removeListener(onUpdated);
      } catch (e) {
        /* ignore */
      }
      resolve(ok);
    };

    const onUpdated = (id, info) => {
      if (id === tabId && info && info.status === "complete") {
        finish(true);
      }
    };

    const timer = setTimeout(() => finish(false), timeoutMs || 18000);
    chrome.tabs.onUpdated.addListener(onUpdated);

    chrome.tabs.get(tabId).then(
      (t) => {
        if (t && t.status === "complete") finish(true);
      },
      () => finish(false)
    );
  });
}

async function sendMessageWithRetry(tabId, payload, attempts) {
  const max = attempts || 10;
  for (let i = 0; i < max; i++) {
    try {
      const res = await chrome.tabs.sendMessage(tabId, payload);
      if (res && typeof res === "object") return res;
      return { ok: true };
    } catch (e) {
      await sleep(350);
    }
  }
  return null;
}

async function startSupportAction(opts) {
  const action = opts && opts.action === "quick" ? "quick" : "scan";
  const skipConfirm = opts && opts.skipConfirm !== false;
  const keepBackground = opts && opts.keepBackground !== false;
  const msgType = action === "quick" ? "sfw:quick" : "sfw:scan";
  const payload = { type: msgType, skipConfirm };

  let tab = await findSupportTab();
  let openedTab = false;

  if (!tab || tab.id == null) {
    const savedBase = await getSavedBaseUrl();
    const customDomain = await getCustomDomain();
    const targetUrl =
      savedBase ||
      (customDomain ? "https://" + customDomain + "/admin/support" : DEFAULT_SUPPORT_URL);

    try {
      tab = await chrome.tabs.create({ url: targetUrl, active: !keepBackground });
      openedTab = true;
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : "Could not open support tab" };
    }

    if (!tab || tab.id == null) {
      return { ok: false, error: "Support tab created without id" };
    }

    await waitForTabComplete(tab.id, 20000);
    await sleep(700);
    const res = await sendMessageWithRetry(tab.id, payload, 12);
    if (!res || res.ok === false) {
      return {
        ok: false,
        tabId: tab.id,
        openedTab,
        error: (res && res.error) || "Support page load howar por login/permission check korun.",
      };
    }
    return { ok: true, tabId: tab.id, openedTab, started: true };
  }

  if (!keepBackground) {
    try {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId != null) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
    } catch (e) {
      /* ignore */
    }
  }

  try {
    const res = await chrome.tabs.sendMessage(tab.id, payload);
    if (res && res.ok === false) {
      return { ok: false, tabId: tab.id, openedTab: false, error: res.error || "Action failed" };
    }
    return { ok: true, tabId: tab.id, openedTab: false, started: true };
  } catch (e) {
    // Content script not injected (e.g. tab open before install/reload) -> reload & auto-start
    try {
      await chrome.tabs.reload(tab.id);
      await waitForTabComplete(tab.id, 18000);
      await sleep(700);
      const res = await sendMessageWithRetry(tab.id, payload, 12);
      if (res && res.ok !== false) {
        return { ok: true, tabId: tab.id, openedTab: false, reloaded: true, started: true };
      }
    } catch (err) {
      /* ignore */
    }
    return {
      ok: false,
      tabId: tab.id,
      error: "Support tab-e extension connect hoyni. Page logged-in ache kina check korun.",
    };
  }
}

async function openSupportTab() {
  const tab = await findSupportTab();
  if (tab && tab.id != null) {
    try {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId != null) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return { ok: true, tabId: tab.id };
    } catch (e) {
      /* ignore */
    }
  }
  const savedBase = await getSavedBaseUrl();
  const customDomain = await getCustomDomain();
  const url =
    savedBase ||
    (customDomain ? "https://" + customDomain + "/admin/support" : DEFAULT_SUPPORT_URL);
  try {
    const created = await chrome.tabs.create({ url, active: true });
    return { ok: true, tabId: created && created.id };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : "Could not open support tab" };
  }
}

chrome.action.onClicked.addListener(() => {
  openDashboardTab();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "sfw:openDashboard") {
    openDashboardTab().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "sfw:startAction") {
    startSupportAction(msg).then(sendResponse);
    return true;
  }

  if (msg.type === "sfw:openSupportTab") {
    openSupportTab().then(sendResponse);
    return true;
  }

  if (msg.type === "sfw:supportStatus") {
    findSupportTab().then((tab) => {
      sendResponse({
        ok: true,
        hasTab: !!(tab && tab.id != null),
        tabId: tab ? tab.id : null,
        tabUrl: tab ? tab.url || "" : "",
      });
    });
    return true;
  }

  if (msg.type === "sfw:notify") {
    try {
      chrome.notifications.create("sfw-" + Date.now(), {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: String(msg.title || "Customer replied"),
        message: String(msg.message || "").slice(0, 220),
        priority: 1,
      });
    } catch (err) {
      // notifications may be blocked by OS settings; ignore
    }
    sendResponse({ ok: true });
    return true;
  }
});
