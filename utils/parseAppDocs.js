/**
 * Parse app_docs HTML into sections (Q&A) and file links.
 * Works in service worker (regex/string-based; no DOMParser dependency).
 */

import { resolveAppDocsFileUrl } from "./fetchAppDocs.js";

/** Section id to semantic field name (known question IDs from procurement.gov.ge) */
export const SECTION_IDS = {
  que50: "object_name",       // 1.1 შესყიდვის ობიექტის დასახელება
  que101: "technical_specs",  // 1.2 ტექნიკური პარამეტრები
  que150: "price_table",      // 1.3 ფასების ცხრილი
  que200: "delivery_deadline", // 1.4 მიწოდების ვადა
  que300: "delivery_place",   // 1.5 ფორმა და ადგილი
  que4500: "contact_info",    // 9.1 საკონტაქტო
};

/**
 * @param {string} html - Full HTML of app_docs response
 * @returns {{ sections: Array<{ id: string, question: string, answer: string, field?: string }>, files: Array<{ url: string, filename: string }> }}
 */
export function parseAppDocs(html) {
  const sections = [];
  const files = [];

  // Extract #app_docs inner content (avoid parsing full page)
  const appDocsMatch = html.match(/<div\s+id=["']?app_docs["']?[^>]*>([\s\S]*?)<\/div>\s*<script/i) ||
    html.match(/<div\s+id=["']?app_docs["']?[^>]*>([\s\S]*)/);
  const inner = (appDocsMatch && appDocsMatch[1]) ? appDocsMatch[1] : html;

  // Sections: <section class="question ..." id="que50"> ... <p class="q"><span>...</span> ... <div class="a">...<div ...>answer</div>
  const sectionRe = /<section\s+class="[^"]*question[^"]*"\s+id="(que\d+)"[^>]*>[\s\S]*?<p\s+class="q"[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>[\s\S]*?<div\s+class="a"[^>]*>[\s\S]*?<div[^>]*>([\s\S]*?)<\/div>/gi;
  let m;
  while ((m = sectionRe.exec(inner)) !== null) {
    const id = m[1];
    const question = stripHtml(m[2]).trim();
    const answer = stripHtml(m[3]).trim();
    sections.push({
      id,
      question,
      answer,
      field: SECTION_IDS[id] || undefined,
    });
  }

  // File links: .answ-file a[href] with text as filename
  const fileLinkRe = /<a[^>]+href=["']([^"']+)["'][^>]*>[\s\S]*?<span[^>]*>[\s\S]*?<\/span>?\s*([\s\S]*?)<\/a>/gi;
  const fileLinkRe2 = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const seenUrls = new Set();
  function addFile(href, filename) {
    const url = resolveAppDocsFileUrl(href);
    if (!url || seenUrls.has(url)) return;
    seenUrls.add(url);
    files.push({ url, filename: stripHtml(filename).trim() || "attachment" });
  }
  while ((m = fileLinkRe.exec(inner)) !== null) addFile(m[1], m[2]);
  fileLinkRe2.lastIndex = 0;
  while ((m = fileLinkRe2.exec(inner)) !== null) {
    if (m[1].includes("files.php") && !seenUrls.has(resolveAppDocsFileUrl(m[1]))) addFile(m[1], m[2]);
  }

  return { sections, files };
}

function stripHtml(html) {
  if (!html) return "";
  return String(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Get a single section answer by field name.
 * @param {{ sections: Array<{ field?: string, answer: string }> }} parsed
 * @param {string} field - One of SECTION_IDS values
 * @returns {string}
 */
export function getSectionAnswer(parsed, field) {
  const sec = parsed.sections.find((s) => s.field === field);
  return sec ? sec.answer : "";
}
