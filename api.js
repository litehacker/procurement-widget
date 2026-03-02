/**
 * Perapole API client for the widget.
 * Sends requests via the background (uses stored cookie).
 * All paths are prefixed with /api (e.g. /dashboard -> /api/dashboard).
 */

const perapoleApi = {
  get(path) {
    return send("perapoleGet", { path });
  },

  post(path, body) {
    return send("perapolePost", { path, body });
  },

  put(path, body) {
    return send("perapolePut", { path, body });
  },

  delete(path) {
    return send("perapoleDelete", { path });
  },

  ensureAuth() {
    return send("ensureAuth");
  },

  createRequest() {
    return send("createRequest");
  },
};

function send(type, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...payload }, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (res?.error) reject(new Error(res.error));
      else resolve(res);
    });
  });
}
