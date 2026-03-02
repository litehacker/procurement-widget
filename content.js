/**
 * Procurement Tender Watcher - Content Script
 * Injects a watcher button into tender rows on tenders.procurement.gov.ge
 */

const INJECTED_ATTR = 'data-procurement-watcher';
const PROGRESS_STEP_LABELS = [
  'Fetching tender documentation...',
  'Fetching reference data...',
  'Resolving products...',
  'Creating request...',
  'Done!',
];

/** Parse app_id and key from row for app_docs fetch */
function parseRowIds(tr) {
  if (!tr || !tr.id) return null;
  const idMatch = String(tr.id).match(/^A(\d+)$/);
  if (!idMatch) return null;
  const appId = parseInt(idMatch[1], 10);
  if (Number.isNaN(appId)) return null;
  const onclick = tr.getAttribute?.('onclick') || tr.onclick?.toString?.() || '';
  const showAppMatch = onclick.match(/ShowApp\s*\([^)]+\)/);
  if (!showAppMatch) return null;
  const args = showAppMatch[0].replace(/^ShowApp\s*\(|\)\s*$/g, '').split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
  const key = args.length >= 4 ? args[3] : '';
  if (!key || typeof key !== 'string') return null;
  return { appId, key };
}

const WATCH_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="10"/>
    <polyline points="12 6 12 12 16 14"/>
  </svg>
`;

const LOCK_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
    <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
  </svg>
`;

function createWatcherButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'procurement-watcher-btn procurement-watcher-btn--checking';
  button.title = 'Checking...';
  button.setAttribute('aria-label', 'Post to Perapole');

  button.innerHTML = `${WATCH_ICON}<span class="procurement-watcher-label">…</span>`;

  button.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const tr = e.target.closest?.('tr');
    const rowIds = tr ? parseRowIds(tr) : null;
    const tenderData = scrapeTenderData(e.target);
    if (rowIds) {
      tenderData.appId = rowIds.appId;
      tenderData.key = rowIds.key;
    }
    console.log('[Procurement Watcher] Button clicked', tenderData);
    chrome.runtime.sendMessage({ type: 'getToken' }, (tokenRes) => {
      const isAuth = tokenRes && !tokenRes.error;
      if (isAuth) {
        showProgressOverlay();
        chrome.runtime.sendMessage(
          { type: 'startOneClickFlow', tenderData, appId: tenderData.appId, key: tenderData.key }
        );
      } else {
        chrome.runtime.sendMessage({ type: 'openPerapole', tenderData }, (res) => {
          const err = chrome.runtime?.lastError?.message || res?.error;
          if (err) console.error('[Procurement Watcher]', err);
          else console.log('[Procurement Watcher] openPerapole response:', res);
        });
      }
    });
  }, true);

  return button;
}

function setButtonAuthState(button, isAuth) {
  button.classList.remove('procurement-watcher-btn--checking', 'procurement-watcher-btn--auth', 'procurement-watcher-btn--unauth');
  button.classList.add(isAuth ? 'procurement-watcher-btn--auth' : 'procurement-watcher-btn--unauth');
  button.title = isAuth ? 'Post to Perapole' : 'Log in to post to Perapole';
  button.innerHTML = isAuth
    ? `${WATCH_ICON}<span class="procurement-watcher-label">Post</span>`
    : `${LOCK_ICON}<span class="procurement-watcher-label">Log in</span>`;
}

function updateButtonsAuthState(doc = document) {
  const buttons = doc.querySelectorAll('.procurement-watcher-btn');
  if (buttons.length === 0) return;
  chrome.runtime.sendMessage({ type: 'getToken' }, (res) => {
    const isAuth = !!(res && !res.error);
    console.log('[Procurement Watcher] Auth state:', isAuth ? 'logged in' : 'not logged in');
    buttons.forEach((btn) => setButtonAuthState(btn, isAuth));
  });
}

/** Scrape tender data from the container td (parent of the button wrapper) */
function scrapeTenderData(button) {
  const wrapper = button.closest('.procurement-watcher-wrapper');
  const td = wrapper?.closest('td');
  if (!td) return null;

  const text = td.innerText || td.textContent || '';

  const natMatch = text.match(/\b(NAT\d{9,})\b/);
  const tenderNumber = natMatch ? natMatch[1] : '';

  const buyerMatch = text.match(/შემსყიდველი:\s*(.+?)(?=\n|$)/);
  const buyer = buyerMatch ? buyerMatch[1].trim() : '';

  const categoryMatch = text.match(/შესყიდვის კატეგორია:\s*(.+?)(?=\n|შესყიდვის სავარაუდო|$)/s);
  const category = categoryMatch ? categoryMatch[1].trim() : '';

  const valueMatch = text.match(/შესყიდვის სავარაუდო ღირებულება:\s*[^\d]*([\d`'\s.,]+)\s*ლარი/);
  const value = valueMatch ? valueMatch[1].replace(/`|'|,/g, '').trim() : '';

  const lblEl = td.querySelector('p.lbl');
  const tenderType = lblEl ? lblEl.textContent.trim() : '';

  return {
    tenderNumber,
    document_name: tenderNumber || 'Procurement Tender',
    title: tenderType || tenderNumber,
    buyer,
    category,
    value,
    internal_note: `From procurement.gov.ge: ${tenderNumber || 'Tender'}. Buyer: ${buyer}. Category: ${category}. Value: ${value} GEL`,
  };
}

let progressOverlayEl = null;

function showProgressOverlay() {
  if (progressOverlayEl) return;
  const overlay = document.createElement('div');
  overlay.id = 'procurement-watcher-progress-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Creating request');
  overlay.innerHTML = `
    <div class="procurement-watcher-overlay-backdrop"></div>
    <div class="procurement-watcher-overlay-panel">
      <h3 class="procurement-watcher-overlay-title">Post to Perapole</h3>
      <ol class="procurement-watcher-overlay-steps">
        ${PROGRESS_STEP_LABELS.map((label, i) =>
          `<li class="procurement-watcher-overlay-step" data-step="${i + 1}">${label}</li>`
        ).join('')}
      </ol>
      <p class="procurement-watcher-overlay-status">Starting...</p>
      <button type="button" class="procurement-watcher-overlay-close" aria-label="Close" style="display:none">Close</button>
    </div>
  `;
  const style = document.createElement('style');
  style.textContent = `
    #procurement-watcher-progress-overlay { position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center; justify-content: center; }
    .procurement-watcher-overlay-backdrop { position: absolute; inset: 0; background: rgba(0,0,0,0.4); }
    .procurement-watcher-overlay-panel { position: relative; background: #fff; border-radius: 8px; padding: 20px; min-width: 320px; max-width: 90vw; box-shadow: 0 4px 20px rgba(0,0,0,0.2); }
    .procurement-watcher-overlay-title { margin: 0 0 12px 0; font-size: 18px; }
    .procurement-watcher-overlay-steps { margin: 0 0 12px 0; padding-left: 20px; }
    .procurement-watcher-overlay-step { margin: 4px 0; color: #666; }
    .procurement-watcher-overlay-step.active { color: #111; font-weight: 600; }
    .procurement-watcher-overlay-step.done { color: #0a0; list-style: none; margin-left: -20px; }
    .procurement-watcher-overlay-step.done::before { content: "✓ "; color: #0a0; }
    .procurement-watcher-overlay-status { margin: 8px 0 0 0; font-size: 13px; color: #444; }
    .procurement-watcher-overlay-close { margin-top: 12px; padding: 8px 16px; cursor: pointer; }
    .procurement-watcher-overlay-panel.error .procurement-watcher-overlay-status { color: #c00; }
    .procurement-watcher-overlay-panel.success .procurement-watcher-overlay-status { color: #0a0; }
  `;
  overlay.appendChild(style);
  const closeBtn = overlay.querySelector('.procurement-watcher-overlay-close');
  closeBtn.addEventListener('click', () => hideProgressOverlay());
  document.body.appendChild(overlay);
  progressOverlayEl = overlay;
}

function updateProgressOverlayStep(step, message) {
  if (!progressOverlayEl) return;
  const steps = progressOverlayEl.querySelectorAll('.procurement-watcher-overlay-step');
  steps.forEach((li, i) => {
    const n = i + 1;
    li.classList.remove('active', 'done');
    if (n < step) li.classList.add('done');
    else if (n === step) li.classList.add('active');
  });
  const status = progressOverlayEl.querySelector('.procurement-watcher-overlay-status');
  if (status) status.textContent = message || PROGRESS_STEP_LABELS[step - 1] || '';
}

function updateProgressOverlaySuccess(result) {
  if (!progressOverlayEl) return;
  const panel = progressOverlayEl.querySelector('.procurement-watcher-overlay-panel');
  panel.classList.add('success');
  panel.classList.remove('error');
  const steps = progressOverlayEl.querySelectorAll('.procurement-watcher-overlay-step');
  steps.forEach((li) => { li.classList.remove('active'); li.classList.add('done'); });
  const status = progressOverlayEl.querySelector('.procurement-watcher-overlay-status');
  const origin = result.perapoleOrigin || '';
  const rfxId = result.global_rfx_id ?? result.global_request_id;
  const link = rfxId && origin ? `${origin.replace(/\/$/, '')}/dashboard/request/giveoffer/${rfxId}` : '';
  status.innerHTML = link
    ? `Request created. <a href="${link}" target="_blank" rel="noopener">Open in Perapole</a>`
    : 'Request created.';
  const closeBtn = progressOverlayEl.querySelector('.procurement-watcher-overlay-close');
  if (closeBtn) { closeBtn.style.display = 'block'; closeBtn.textContent = 'Close'; }
}

function updateProgressOverlayError(err) {
  if (!progressOverlayEl) return;
  const panel = progressOverlayEl.querySelector('.procurement-watcher-overlay-panel');
  panel.classList.add('error');
  panel.classList.remove('success');
  const status = progressOverlayEl.querySelector('.procurement-watcher-overlay-status');
  status.textContent = typeof err === 'string' ? err : (err?.message || 'Something went wrong.');
  const closeBtn = progressOverlayEl.querySelector('.procurement-watcher-overlay-close');
  if (closeBtn) { closeBtn.style.display = 'block'; closeBtn.textContent = 'Close'; }
}

function hideProgressOverlay() {
  if (progressOverlayEl && progressOverlayEl.parentNode) {
    progressOverlayEl.parentNode.removeChild(progressOverlayEl);
    progressOverlayEl = null;
  }
}

/** Get only the content td (with tender details) per row - not the image td */
function getContentTds(doc) {
  const container = doc.getElementById('list_apps_by_subject');
  const rows = container
    ? container.querySelectorAll('tr[id^="A"]')
    : doc.querySelectorAll('tr[id^="A"]');

  const contentTds = [];
  rows.forEach((tr) => {
    if (tr.hasAttribute(INJECTED_ATTR)) return;

    const tds = tr.querySelectorAll('td');
    for (const td of tds) {
      if (
        td.querySelector('p.lbl') ||
        td.textContent.includes('განცხადების ნომერი') ||
        /\bNAT\d{9,}\b/.test(td.textContent)
      ) {
        contentTds.push({ tr, td });
        break;
      }
    }
  });
  return contentTds;
}

let injectDebounceTimer = null;
const INJECT_DEBOUNCE_MS = 400;

function injectWatcherButtons(doc = document) {
  const targets = getContentTds(doc);
  targets.forEach(({ tr, td }) => {
    if (tr.hasAttribute(INJECTED_ATTR)) return;

    const wrapper = document.createElement('div');
    wrapper.className = 'procurement-watcher-wrapper';
    const button = createWatcherButton();
    wrapper.appendChild(button);
    td.appendChild(wrapper);
    tr.setAttribute(INJECTED_ATTR, '1');
  });
  updateButtonsAuthState(doc);
}

function debouncedInject(doc) {
  if (injectDebounceTimer) clearTimeout(injectDebounceTimer);
  injectDebounceTimer = setTimeout(() => {
    injectDebounceTimer = null;
    injectWatcherButtons(doc);
  }, INJECT_DEBOUNCE_MS);
}

function init(doc = document) {
  injectWatcherButtons(doc);

  const target = doc.getElementById('list_apps_by_subject') || doc.body;
  const observer = new MutationObserver(() => {
    debouncedInject(doc);
  });

  observer.observe(target, {
    childList: true,
    subtree: true,
  });

  [500, 1500, 3000].forEach((delay) => {
    setTimeout(() => injectWatcherButtons(doc), delay);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.perapole_token) {
      updateButtonsAuthState(doc);
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'refreshAuth') {
      updateButtonsAuthState(doc);
    } else if (msg?.type === 'oneClickProgress') {
      updateProgressOverlayStep(msg.step, msg.message);
    } else if (msg?.type === 'oneClickComplete') {
      updateProgressOverlaySuccess(msg.result || {});
    } else if (msg?.type === 'oneClickError') {
      updateProgressOverlayError(msg.error || 'Unknown error');
    }
  });

  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'visible') updateButtonsAuthState(doc);
  });
}

function run(doc = document) {
  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', () => init(doc));
  } else {
    init(doc);
  }
}

run();
