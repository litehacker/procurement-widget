# Learnings and Implementation

This document summarizes what was built, how it works, and important learnings from implementing the Procurement Tender Watcher extension and its one-click create-request flow.

---

## Overview

The extension runs on [tenders.procurement.gov.ge](https://tenders.procurement.gov.ge/) (Georgian state procurement). It injects a **Post** button into each tender row. When the user is logged into Perapole (test or app), clicking **Post** runs a one-click flow: gather tender data from the row and optional app_docs, fetch Perapole reference data, resolve or create products, and create a purchase request—with a progress overlay. If the user is not logged in, clicking opens a Perapole login popup; after login the cookie is stored and reused for API calls.

- **No changes are made to the Perapole frontend app.** All logic lives in the extension.
- **Perapole base URL** is configurable via `config.json` (`perapoleUrl`, e.g. `https://test.perapole.com`). No hardcoded app/test URLs elsewhere.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  tenders.procurement.gov.ge (content script)                      │
│  - Inject button into #list_apps_by_subject rows (content <td>)  │
│  - Scrape row text (NAT number, buyer, category, value)          │
│  - Parse tr.id (A674589) and onclick ShowApp(..., key)           │
│  - If authed: show overlay, send startOneClickFlow               │
│  - If not: open Perapole login popup                              │
│  - Listen for oneClickProgress / oneClickComplete / oneClickError │
└─────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────┐
│  Background (service worker, type: module)                       │
│  - Auth: read perapole_session_v3 cookie → store in              │
│    chrome.storage.local (perapole_token)                          │
│  - API: perapoleGet, perapolePost, perapolePostFormData           │
│    (origin from config.json, path prefixed with /api)            │
│  - startOneClickFlow: run createRequestFlow, send progress        │
│    to tab (and frameId) via chrome.tabs.sendMessage               │
└─────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────┐
│  utils/createRequestFlow.js                                      │
│  - Fetch app_docs (optional), parse sections + files              │
│  - Fetch refs in parallel (currency, unit, sectors, etc.)         │
│  - tenderDataToProducts(tenderData, appDocs, refs) → 1 product    │
│  - For each product: list by customer_product_id → create if new  │
│  - Build request items, FormData request → POST create-request     │
└─────────────────────────────────────────────────────────────────┘
```

- **Content script** does not use ES modules; it inlines `parseRowIds` and uses a single script.
- **Background** uses `"type": "module"` so it can `import { createRequestFlow } from "./utils/createRequestFlow.js"`. All Perapole URLs come from `getConfig()` / `getPerapoleOrigin()`.

---

## Data Sources

### 1. Table row (list view)

Rows live under `#list_apps_by_subject`. Each row is a `<tr id="A{appId}" onclick="...ShowApp(appId,'',0,'key')">` with two `<td>`s: first for status image, second for text content.

- **Row identifiers:** `tr.id` = `A674589` → `appId = 674589`. The fourth argument of `ShowApp(...)` in `onclick` is `key` (e.g. `48552351283ba9424de71009563e54bf`). These are used for the app_docs request.
- **Scraped from the content td:** tender number (e.g. `NAT260004201`), buyer, category, estimated value (GEL), status/label text. Parsing uses regex on `td.innerText` (e.g. `შემსყიდველი: ...`, `შესყიდვის სავარაუდო ღირებულება: ... ლარი`).

The button is injected **once per row** inside the **content** `<td>` (the one with `p.lbl` / tender number), in a wrapper `div.procurement-watcher-wrapper`, so it appears at the bottom-right of that cell and does not duplicate when the site re-renders, as long as we mark the row with `data-procurement-watcher="1"` and skip already-injected rows.

### 2. App_docs (tender details)

- **URL:** `https://tenders.procurement.gov.ge/public/library/controller.php?action=app_docs&app_id={appId}&key={key}`
- **Response:** HTML containing a `#app_docs` div with many `<section class="question">` blocks. Each has an `id` (e.g. `que50`), a question in `.q span`, and an answer in `.a div`. File links appear in `.answ-file a[href]` (e.g. `library/files.php?mode=que&file=...&code=...`).
- **Parsing:** Done in the background with regex (no DOMParser in service worker). We map known section ids to semantic fields (e.g. `que50` → object_name, `que101` → technical_specs, `que150` → price_table, `que200` → delivery_deadline, `que4500` → contact_info). We also collect file URLs and resolve them to full URLs with base `https://tenders.procurement.gov.ge/public/`.

---

## Perapole API Learnings

- **Auth:** The Next.js app and backend rely on the cookie `perapole_session_v3`. The extension cannot send cookies from a different origin, so we copy the cookie value into a token and send it as a `Cookie` header on every request from the background. Token is stored in `chrome.storage.local` under `perapole_token` and refreshed from the cookie when the user logs in (e.g. in the popup).
- **Create-request endpoint:** The **backend** behind `/api/request/create-request/create` accepts only `multipart/form-data` or `application/x-www-form-urlencoded`. Sending `Content-Type: application/json` causes `500` with message: `Content-Type was not one of "multipart/form-data" or "application/x-www-form-urlencoded".` So the extension must call that endpoint with **FormData**: one field `data` (JSON string of the request payload) and optionally `header` (files). We use `perapolePostFormData` and do **not** set `Content-Type` so `fetch` sets `multipart/form-data` with boundary.
- **Other endpoints:** GET and JSON POST (e.g. products/list, currency, unit) work with the same cookie token and standard JSON headers.

---

## One-Click Flow (createRequestFlow)

1. **Step 1 – Tender documentation:** If `appId` and `key` are present, fetch app_docs HTML and parse into `sections` and `files`. On failure, continue with empty appDocs.
2. **Step 2 – Reference data:** In parallel, GET currency, unit, sectors, departments, statuses, locations (and optionally approvals). Normalize response shapes (array or `data` array).
3. **Step 3 – Resolve products:** Build one product from `tenderDataToProducts(tenderData, appDocs, refs)` (customer_product_id = tender number, short_text from app_docs 1.1 or row, description from 1.2). For each product, POST `products/list` with filter `customer_product_id`; if none found, POST `products/create` with FormData (`data` = JSON product payload).
4. **Step 4 – Create request:** Build request payload (document_name, internal_note, location_id, delivery_date, request_type `"S"`, items from resolved products). POST `request/create-request/create` with FormData (`data` = JSON string). Response includes `global_request_id` and `global_rfx_id`.
5. **Step 5 – Done:** Content script shows success and a link to Perapole (e.g. `{perapoleOrigin}/dashboard/request/giveoffer/{global_rfx_id}`). Origin is sent from background in the `oneClickComplete` message.

Progress is reported via `onProgress(step, message)`; the background forwards this to the tab (and frame) as `oneClickProgress`. Completion and errors are sent as `oneClickComplete` and `oneClickError`.

---

## File Layout

| Path | Purpose |
|------|--------|
| `config.json` | Single source for Perapole base URL (`perapoleUrl`). No app/test URLs hardcoded elsewhere. |
| `manifest.json` | MV3; background with `"type": "module"`; content_scripts on procurement and perapole; host_permissions for both. |
| `background.js` | Auth, cookie→token storage, API helpers (perapoleGet, perapolePost, perapolePostFormData), runOneClickFlow, message handlers (getToken, openPerapole, startOneClickFlow, createRequest, etc.). |
| `content.js` | Row detection, button injection (one per content td), parseRowIds, scrapeTenderData, progress overlay, one-click trigger and message listeners. |
| `popup.html` / `popup.js` | Fallback UI when extension is opened from toolbar: shows “Already logged in” and “Create a request” (uses stored tender from openPerapole or manual createRequest). |
| `utils/parseRow.js` | `parseRowIds(tr)` → `{ appId, key }` from `tr.id` and `onclick` (used by flow; content has an inlined version). |
| `utils/fetchAppDocs.js` | `fetchAppDocs(appId, key)` and `resolveAppDocsFileUrl(href)`. |
| `utils/parseAppDocs.js` | `parseAppDocs(html)` → `{ sections, files }`; section id → field mapping; `getSectionAnswer(parsed, field)`. |
| `utils/tenderToProducts.js` | `tenderDataToProducts(tenderData, appDocs, refs)` → one product payload for create flow. |
| `utils/createRequestFlow.js` | Orchestrates refs → products → request; calls injected `api` and `onProgress`. |
| `docs/instructions-create-request-flow.md` | Step-by-step instructions for refs, product resolve/create, request payload and FormData, used to implement the flow. |

---

## Configuration and env

- **Perapole URL:** Set in `config.json` as `perapoleUrl` (e.g. `https://test.perapole.com`). The extension loads it via `chrome.runtime.getURL("config.json")` in the background. No `.env` is required for the extension at runtime; optional build-time substitution (e.g. from `.env`) can be used to generate `config.json` if desired.

---

## Testing

1. Load the extension: Chrome → `chrome://extensions/` → Developer mode → Load unpacked → select project folder.
2. Go to https://tenders.procurement.gov.ge/ and open a list that has rows with id `A*` (e.g. search or browse so `#list_apps_by_subject` is present).
3. Confirm one **Post** button per row (bottom-right of the content cell), and that it shows “Post” when logged in or “Log in” when not.
4. Log in: click **Post** → Perapole login popup → sign in; popup closes and token is stored. After that, content script should show “Auth state: logged in” and the button label “Post”.
5. One-click flow: click **Post** again → progress overlay (steps 1–5) → success with link to Perapole or an error message. Check DevTools (background + content) and Network for create-request (FormData, no JSON content-type).

---

## Learnings summary

- **Content-Type for create-request:** Backend requires form encoding; sending JSON causes 500. Use FormData with a `data` field.
- **Single config file:** All Perapole URLs come from `config.json`; no hardcoded app/test domains in code.
- **Row structure:** `tr.id` and `onclick` carry `appId` and `key`; the content `td` has the tender text and is the right place for a single button to avoid duplication on re-render.
- **Auth in extension:** Cookie is read from the Perapole origin and stored as a token; requests from the background send it in the `Cookie` header.
- **Progress and iframes:** Background sends progress/completion to `sender.tab.id`; when the click comes from an iframe, we pass `sender.frameId` so messages go to the correct frame.
