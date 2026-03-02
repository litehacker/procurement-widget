# Procurement Tender Watcher

A Chrome extension that adds a watcher button to tender rows on [tenders.procurement.gov.ge](https://tenders.procurement.gov.ge/) and integrates with [Perapole](http://app.perapole.com/).

## Features

- Injects a watch icon button into each tender row
- Clicking opens a small popup: "Already logged in" + "Create a request" (or Perapole login if not authenticated)
- "Create a request" triggers POST to `/api/request/create-request/create` with mock data (supplier offers as Customer)
- Stores `perapole_session_v3` cookie for authenticated API requests
- Robust Perapole API client with retries and session handling

## Installation

1. Open Chrome and go to `chrome://extensions/`
2. Enable **Developer mode** (toggle in top-right)
3. Click **Load unpacked**
4. Select the `procurement-widget` folder

## Perapole API (from the widget)

Use `perapoleApi` in content scripts. Paths are prefixed with `/api` (e.g. `dashboard` → `http://app.perapole.com/api/dashboard`).

```javascript
// GET
const data = await perapoleApi.get("/dashboard");
const tenders = await perapoleApi.get("/tenders");

// POST
await perapoleApi.post("/tenders/watch", { tenderId: "NAT260004201" });

// PUT
await perapoleApi.put("/tenders/123", { status: "watched" });

// DELETE
await perapoleApi.delete("/tenders/123");

// Ensure auth (opens login popup if needed)
await perapoleApi.ensureAuth();
```

Or via raw messages:

```javascript
chrome.runtime.sendMessage({ type: "perapoleGet", path: "/dashboard" }, callback);
chrome.runtime.sendMessage({ type: "perapolePost", path: "/tenders", body: {...} }, callback);
```

The background service worker handles:

- Cookie storage and reuse (token in `chrome.storage.local` key `perapole_token`; reads `perapole_session_v3` cookie from perapole.com when needed)
- Retries (3 attempts with 1s delay)
- 401 handling (clears stored token)

## Configuration

The Perapole URL (app vs test) is configurable:

**Option 1: Edit `config.json` directly**
```json
{
  "perapoleUrl": "http://app.perapole.com"
}
```
Use `http://test.perapole.com` for the test environment.

**Option 2: Use `.env` and build**
```bash
cp .env.example .env
# Edit .env: PERAPOLE_URL=http://test.perapole.com
pnpm run build:config
```

## Files

- `manifest.json` - Extension manifest (Manifest V3)
- `config.json` - Perapole URL (app/test)
- `background.js` - Auth, cookie handling, Perapole API client, createRequest
- `popup.html` / `popup.js` - Widget popup (logged-in state, Create a request)
- `content.js` - Watcher button injection on procurement site
- `perapole-auth.js` - Login detection on *.perapole.com
- `styles.css` - Button styling
