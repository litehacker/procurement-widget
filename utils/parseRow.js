/**
 * Parse tender row to extract app_id and key for app_docs fetch.
 * Row: <tr id="A674589" onclick="...ShowApp(674589,'',0,'48552351283ba9424de71009563e54bf')">
 */

/**
 * @param {Element} tr - Table row element (e.g. from list_apps_by_subject)
 * @returns {{ appId: number, key: string } | null}
 */
export function parseRowIds(tr) {
  if (!tr || !tr.id) return null;

  const idMatch = String(tr.id).match(/^A(\d+)$/);
  if (!idMatch) return null;
  const appId = parseInt(idMatch[1], 10);
  if (Number.isNaN(appId)) return null;

  const onclick = tr.getAttribute?.("onclick") || tr.onclick?.toString?.() || "";
  // ShowApp(674589,'',0,'48552351283ba9424de71009563e54bf') - capture 4th argument
  const showAppMatch = onclick.match(/ShowApp\s*\([^)]+\)/);
  if (!showAppMatch) return null;
  const args = showAppMatch[0].replace(/^ShowApp\s*\(|\)\s*$/g, "").split(",").map((s) => s.trim().replace(/^['"]|['"]$/g, ""));
  const key = args.length >= 4 ? args[3] : "";
  if (!key || typeof key !== "string") return null;

  return { appId, key };
}
