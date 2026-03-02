/**
 * Background Service Worker - Auth & API for Perapole
 */

import { createRequestFlow } from "./utils/createRequestFlow.js";

const COOKIE_NAME = "perapole_session_v3";
/** Token stored in chrome.storage.local under this key (extension storage, not a cookie) */
const STORAGE_KEY = "perapole_token";
const PENDING_TENDER_KEY = "pending_tender_data";
const POPUP_WIDTH = 420;
const POPUP_HEIGHT = 600;

let configCache = null;

async function getConfig() {
  if (configCache) return configCache;
  const url = chrome.runtime.getURL("config.json");
  const res = await fetch(url);
  const data = await res.json();
  if (!data?.perapoleUrl) {
    throw new Error(
      "config.json must define perapoleUrl (e.g. http://app.perapole.com or http://test.perapole.com)",
    );
  }
  configCache = data;
  return configCache;
}

async function getPerapoleOrigin() {
  const { perapoleUrl } = await getConfig();
  return perapoleUrl.replace(/\/$/, "");
}

// --- Auth ---

/** Read perapole_session_v3 cookie from browser (set when user logs in on perapole.com) */
async function getCookieToken() {
  const origin = await getPerapoleOrigin();
  const base = origin.replace(/^https?:\/\//, "");
  const urls = [`${origin}`, `${origin}/`, `https://${base}`, `https://${base}/`, `http://${base}`, `http://${base}/`];
  for (const url of urls) {
    try {
      const cookie = await chrome.cookies.get({ url, name: COOKIE_NAME });
      if (cookie?.value) return cookie.value;
    } catch (_) {}
  }
  return null;
}

async function getStoredToken() {
  const { [STORAGE_KEY]: token } = await chrome.storage.local.get(STORAGE_KEY);
  return token ?? null;
}

/** Store token in chrome.storage.local (persists across sessions) */
/** Store token in chrome.storage.local (persists across sessions) */
async function storeToken(token) {
  await chrome.storage.local.set({ [STORAGE_KEY]: token });
  notifyTabsToRefreshAuth();
}

async function clearToken() {
  await chrome.storage.local.remove(STORAGE_KEY);
}

async function getValidToken() {
  let token = await getStoredToken();
  if (token) return token;

  token = await getCookieToken();
  if (token) {
    await storeToken(token);
    return token;
  }
  return null;
}

async function openLoginPopup() {
  const origin = await getPerapoleOrigin();
  return new Promise((resolve, reject) => {
    chrome.windows.create(
      {
        url: `${origin}/`,
        type: "popup",
        width: POPUP_WIDTH,
        height: POPUP_HEIGHT,
      },
      (win) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(win.id);
      },
    );
  });
}

async function openWidgetPopup() {
  const popupUrl = chrome.runtime.getURL("popup.html");
  return new Promise((resolve, reject) => {
    chrome.windows.create(
      {
        url: popupUrl,
        type: "popup",
        width: POPUP_WIDTH,
        height: POPUP_HEIGHT,
      },
      (win) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(win.id);
      },
    );
  });
}

async function notifyTabsToRefreshAuth() {
  try {
    const tabs = await chrome.tabs.query({ url: "https://tenders.procurement.gov.ge/*" });
    for (const tab of tabs) {
      if (tab.id) chrome.tabs.sendMessage(tab.id, { type: "refreshAuth" }).catch(() => {});
    }
  } catch (_) {}
}

async function pollForCookie(winId, maxAttempts = 120, intervalMs = 1000) {
  let popupClosed = false;
  for (let i = 0; i < maxAttempts; i++) {
    const token = await getCookieToken();
    if (token) {
      await storeToken(token);
      if (winId) chrome.windows.remove(winId);
      await openWidgetPopup();
      return token;
    }
    if (winId) {
      try {
        await chrome.windows.get(winId);
      } catch {
        popupClosed = true;
        break;
      }
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  const origin = await getPerapoleOrigin();
  throw new Error(
    popupClosed
      ? "Login popup was closed. Log in at " + origin + " and click again."
      : "Login timeout (2 min). Log in at " + origin + " and try again."
  );
}

async function ensureAuth() {
  const token = await getValidToken();
  if (token) return token;

  const winId = await openLoginPopup();
  return pollForCookie(winId);
}

// --- API Client ---

const API_BASE = "/api";
const DEFAULT_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

function resolveApiPath(path) {
  if (path.startsWith("http")) return path;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const base = normalized.startsWith("/api") ? "" : API_BASE;
  return `${base}${normalized}`;
}

async function perapoleFetch(path, options = {}) {
  const token = await getValidToken();
  if (!token) {
    throw new Error("Not authenticated. Call ensureAuth first.");
  }

  const origin = await getPerapoleOrigin();
  const apiPath = resolveApiPath(path);
  const url = `${origin}${apiPath.startsWith("/") ? "" : "/"}${apiPath}`;
  const mergedOptions = {
    ...options,
    headers: {
      Cookie: `${COOKIE_NAME}=${token}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
    credentials: "include",
  };

  let lastError;
  for (let attempt = 1; attempt <= DEFAULT_RETRIES; attempt++) {
    try {
      const res = await fetch(url, mergedOptions);
      if (res.status === 401) {
        await clearToken();
        throw new Error("Session expired. Please log in again.");
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < DEFAULT_RETRIES) {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      }
    }
  }
  throw lastError;
}

async function perapoleGet(path) {
  const res = await perapoleFetch(path, { method: "GET" });
  const text = await res.text();
  if (!res.ok) throw new Error(`Perapole API error: ${res.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function perapolePost(path, body) {
  const res = await perapoleFetch(path, {
    method: "POST",
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Perapole API error: ${res.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function perapolePut(path, body) {
  const res = await perapoleFetch(path, {
    method: "PUT",
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Perapole API error: ${res.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function perapoleDelete(path) {
  const res = await perapoleFetch(path, { method: "DELETE" });
  const text = await res.text();
  if (!res.ok) throw new Error(`Perapole API error: ${res.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function perapolePostJson(path, body) {
  const token = await getValidToken();
  if (!token) throw new Error("Not authenticated. Call ensureAuth first.");

  const origin = await getPerapoleOrigin();
  const apiPath = resolveApiPath(path);
  const url = `${origin}${apiPath.startsWith("/") ? "" : "/"}${apiPath}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Cookie: `${COOKIE_NAME}=${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": "en",
    },
    body: JSON.stringify(body),
    credentials: "include",
  });

  const text = await res.text();
  if (!res.ok) throw new Error(`Perapole API error: ${res.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function perapolePostFormData(path, formData, extraHeaders = {}) {
  const token = await getValidToken();
  if (!token) throw new Error("Not authenticated. Call ensureAuth first.");

  const origin = await getPerapoleOrigin();
  const apiPath = resolveApiPath(path);
  const url = `${origin}${apiPath.startsWith("/") ? "" : "/"}${apiPath}`;

  const mergedOptions = {
    method: "POST",
    headers: {
      Cookie: `${COOKIE_NAME}=${token}`,
      "Accept-Language": "en",
      ...extraHeaders,
    },
    body: formData,
    credentials: "include",
  };

  const res = await fetch(url, mergedOptions);
  const text = await res.text();
  if (!res.ok) throw new Error(`Perapole API error: ${res.status} ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function buildCreateRequestPayload(tenderData) {
  const deliveryDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const docName = tenderData?.document_name || tenderData?.tenderNumber || "Procurement Tender";
  const shortText = tenderData?.title || tenderData?.category || docName;
  const note = tenderData?.internal_note || `From procurement.gov.ge: ${docName}`;

  return {
    internal_note: note,
    document_name: docName,
    location_id: 1,
    delivery_date: deliveryDate,
    items: [
      {
        product_id: 1,
        mpn_id: tenderData?.tenderNumber || "PROC-001",
        short_text: shortText,
        sector_id: null,
        quantity: 1,
        unit_id: 1,
        request_price: tenderData?.value
          ? String(parseFloat(tenderData.value.replace(/[\s`',]/g, "")) || 0)
          : null,
        currency_id: 1,
        description: tenderData?.category || "",
        attachment_url: "",
        top_product_category_id: null,
        middle_product_category_id: null,
        bottom_product_category_id: null,
      },
    ],
    request_type: "S",
  };
}

async function createRequest() {
  const { [PENDING_TENDER_KEY]: tenderData } = await chrome.storage.local.get(PENDING_TENDER_KEY);
  const payload = buildCreateRequestPayload(tenderData);
  return perapolePostJson("request/create-request/create", payload);
}

function runOneClickFlow(tenderData, appId, key, tabId, frameId) {
  const sendToTab = (msg) => {
    if (!tabId) return;
    const options = frameId != null ? { frameId } : {};
    chrome.tabs.sendMessage(tabId, msg, options).catch(() => {});
  };
  const api = {
    get: (path) => perapoleGet(path),
    post: (path, body) => perapolePost(path, body),
    postFormData: (path, formData) => perapolePostFormData(path, formData),
  };
  const onProgress = (step, message) => sendToTab({ type: "oneClickProgress", step, message });
  createRequestFlow({ tenderData, appId, key, api, onProgress })
    .then(async (result) => {
      const origin = await getPerapoleOrigin();
      sendToTab({
        type: "oneClickComplete",
        result: { ...result, perapoleOrigin: origin },
      });
    })
    .catch((err) => {
      sendToTab({
        type: "oneClickError",
        error: err?.message || String(err),
      });
    });
}

// --- Message Handlers ---

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "perapole_login_detected") {
    if (sender.tab?.windowId) {
      getCookieToken().then((token) => {
        if (token) {
          storeToken(token);
          chrome.windows.remove(sender.tab.windowId);
        }
      });
    }
    return false;
  }

  const handlers = {
    ensureAuth: () =>
      ensureAuth()
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message })),
    getToken: () =>
      getValidToken().then((token) => {
        if (token) console.log("[Procurement Watcher] getToken: logged in");
        else console.log("[Procurement Watcher] getToken: not logged in");
        return sendResponse(token);
      }),
    perapoleGet: ({ path }) =>
      perapoleGet(path)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message })),
    perapolePost: ({ path, body }) =>
      perapolePost(path, body)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message })),
    perapolePut: ({ path, body }) =>
      perapolePut(path, body)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message })),
    perapoleDelete: ({ path }) =>
      perapoleDelete(path)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message })),
    openPerapole: (msg, sender) => {
      const popupUrl = chrome.runtime.getURL("popup.html");
      const isInIframe = sender?.frameId != null && sender.frameId !== 0;
      if (msg?.tenderData) {
        chrome.storage.local.set({ [PENDING_TENDER_KEY]: msg.tenderData });
      }
      getValidToken()
        .then(async (token) => {
          if (token) {
            if (isInIframe) {
              chrome.tabs.create({ url: popupUrl });
            } else {
              try {
                await openWidgetPopup();
              } catch (_err) {
                chrome.tabs.create({ url: popupUrl });
              }
            }
          } else {
            return ensureAuth();
          }
        })
        .then(() => sendResponse({ ok: true }))
        .catch((e) => sendResponse({ error: e.message }));
      return true;
    },
    createRequest: () =>
      createRequest()
        .then(sendResponse)
        .catch((e) => sendResponse({ error: e.message })),
    startOneClickFlow: (message, sender) => {
      const tabId = sender.tab?.id;
      const frameId = sender.frameId;
      const tenderData = message.tenderData || {};
      const appId = message.appId ?? tenderData.appId ?? null;
      const key = message.key ?? tenderData.key ?? null;
      sendResponse({ ok: true });
      runOneClickFlow(tenderData, appId, key, tabId, frameId);
      return false;
    },
  };

  const fn = handlers[msg?.type];
  if (fn) {
    fn(msg, sender);
    return true;
  }
  sendResponse({ error: "Unknown message type" });
  return false;
});
