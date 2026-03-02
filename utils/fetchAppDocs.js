/**
 * Fetch app_docs HTML from procurement.gov.ge for a given tender.
 * Used in background (service worker); requires host_permissions for tenders.procurement.gov.ge.
 */

const APP_DOCS_BASE = "https://tenders.procurement.gov.ge/public";

/**
 * @param {number} appId - Tender app id (e.g. 674589)
 * @param {string} key   - Key from row onclick (e.g. 48552351283ba9424de71009563e54bf)
 * @returns {Promise<string>} HTML string of #app_docs content
 */
export async function fetchAppDocs(appId, key) {
  const url = `${APP_DOCS_BASE}/library/controller.php?action=app_docs&app_id=${encodeURIComponent(appId)}&key=${encodeURIComponent(key)}`;
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) throw new Error(`app_docs fetch failed: ${res.status} ${res.statusText}`);
  return res.text();
}

/**
 * Resolve a relative file href from app_docs to full URL.
 * @param {string} href - e.g. "library/files.php?mode=que&file=2012394&code=1772449915"
 * @returns {string}
 */
export function resolveAppDocsFileUrl(href) {
  if (!href || typeof href !== "string") return "";
  const trimmed = href.trim();
  if (trimmed.startsWith("http")) return trimmed;
  const base = APP_DOCS_BASE.replace(/\/$/, "");
  return trimmed.startsWith("/") ? `${base}${trimmed}` : `${base}/${trimmed}`;
}
