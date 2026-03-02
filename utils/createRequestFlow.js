/**
 * One-click create request flow: fetch refs, resolve products, create request.
 * Uses API methods injected by background (perapoleGet, perapolePost, perapolePostFormData).
 */

import { fetchAppDocs } from "./fetchAppDocs.js";
import { parseAppDocs } from "./parseAppDocs.js";
import { tenderDataToProducts } from "./tenderToProducts.js";

const PROGRESS_STEPS = [
  "Fetching tender documentation...",
  "Fetching reference data...",
  "Resolving products...",
  "Creating request...",
  "Done!",
];

/**
 * @param {{
 *   tenderData: Record<string, unknown>;
 *   appId?: number | null;
 *   key?: string | null;
 *   api: { get: (path: string) => Promise<unknown>; post: (path: string, body: unknown) => Promise<unknown>; postFormData: (path: string, formData: FormData) => Promise<unknown> };
 *   onProgress: (step: number, message: string) => void;
 * }} opts
 * @returns {Promise<{ global_request_id?: number; global_rfx_id?: number; [key: string]: unknown }>}
 */
export async function createRequestFlow(opts) {
  const { tenderData, appId, key, api, onProgress } = opts;

  let appDocs = { sections: [], files: [] };

  onProgress(1, PROGRESS_STEPS[0]);
  if (appId != null && key) {
    try {
      const html = await fetchAppDocs(appId, key);
      appDocs = parseAppDocs(html);
    } catch (err) {
      console.warn("[createRequestFlow] app_docs fetch failed:", err);
    }
  }

  onProgress(2, PROGRESS_STEPS[1]);
  const [currencies, units, sectors, departments, statuses, locations] = await Promise.all([
    api.get("currency").catch(() => []),
    api.get("unit").catch(() => []),
    api.get("sectors").catch(() => []),
    api.get("products/department").catch(() => ({ data: [] })),
    api.get("products/statuses").catch(() => ({ data: [] })),
    api.get("request/create-request/get-active-locations").catch(() => []),
  ]);

  const currencyList = Array.isArray(currencies) ? currencies : (currencies?.data ?? []);
  const unitList = Array.isArray(units) ? units : (units?.data ?? []);
  const sectorList = Array.isArray(sectors) ? sectors : (sectors?.data ?? []);
  const locationList = Array.isArray(locations) ? locations : (locations?.data ?? locations ?? []);
  const firstCurrency = currencyList[0];
  const firstUnit = unitList[0];
  const firstLocation = locationList[0];
  const departmentId = departments?.data?.[0]?.id ?? 0;
  // Backend requires at least one sector_id; use first available (categories are used for our grouping)
  const sectorIds = sectorList.map((s) => s.id ?? s.sector_id).filter((id) => id != null);

  // Categories: fetch top-level; if none or we want a dedicated one, create "Procurement / Tenders"
  let topProductCategoryId = null;
  try {
    const categoryRes = await api.post("product-groups", {
      parent_id: null,
      level: "top",
      page: { page: 1, per_page: 100 },
    });
    const list = categoryRes?.data ?? categoryRes?.categories ?? [];
    const topCategories = Array.isArray(list) ? list : [];
    const existing = topCategories.find(
      (c) => c?.code === "procurement-tenders" || (c?.name && String(c.name).toLowerCase().includes("procurement"))
    );
    if (existing?.id) {
      topProductCategoryId = existing.id;
    } else if (topCategories.length > 0) {
      topProductCategoryId = topCategories[0].id;
    }
  } catch (_) {
    /* ignore list error */
  }

  if (topProductCategoryId == null && departmentId) {
    try {
      const createRes = await api.post("product-groups/create", {
        code: "procurement-tenders",
        name: "Procurement / Tenders",
        department_id: departmentId,
        level: "top",
        parent_id: null,
      });
      const created = createRes?.data ?? createRes;
      if (created?.id) topProductCategoryId = created.id;
    } catch (err) {
      console.warn("[createRequestFlow] create category failed:", err);
    }
  }

  const refs = {
    currencyId: firstCurrency?.id ?? 1,
    unitId: firstUnit?.id ?? 1,
    departmentId: departmentId || null,
    statusId: statuses?.data?.[0]?.id ?? 1,
    topProductCategoryId,
    middleProductCategoryId: null,
    bottomProductCategoryId: null,
    sectorIds,
  };

  onProgress(3, PROGRESS_STEPS[2]);
  const productPayloads = tenderDataToProducts(tenderData, appDocs, refs);
  const resolvedProducts = [];

  for (const payload of productPayloads) {
    const listRes = await api.post("products/list", {
      filter: { customer_product_id: payload.customer_product_id },
      page: { page: 1, per_page: 1, sort_type: "customer_product_id", sort_dir: "asc" },
    });
    const data = listRes?.data ?? listRes;
    const list = Array.isArray(data) ? data : [];
    if (list.length > 0) {
      resolvedProducts.push(list[0]);
      continue;
    }
    const formData = new FormData();
    formData.append("data", JSON.stringify(payload));
    const createRes = await api.postFormData("products/create", formData);
    const created = createRes?.data ?? createRes;
    if (created?.id) resolvedProducts.push(created);
    else throw new Error(createRes?.message || "Product create failed");
  }

  if (resolvedProducts.length === 0) throw new Error("No products resolved");

  const valueNum = tenderData.value
    ? parseFloat(String(tenderData.value).replace(/[\s`',]/g, "")) || null
    : null;
  const defaultShortText = (tenderData.document_name || tenderData.tenderNumber || tenderData.title || "Procurement item").toString().trim().slice(0, 1000) || "Procurement item";
  const requestItems = resolvedProducts.map((p) => {
    const raw = (p.short_text ?? "").toString().trim();
    const short_text = (raw.length > 0 ? raw : defaultShortText).slice(0, 1000);
    return {
      product_id: p.id,
      mpn_id: p.customer_product_id ?? tenderData.tenderNumber,
      short_text,
      quantity: 1,
      unit_id: p.unit_id ?? refs.unitId ?? 1,
      request_price: valueNum != null ? String(valueNum) : null,
      currency_id: p.currency_id ?? refs.currencyId ?? 1,
      sector_id: null,
      description: "",
      attachment_url: "",
      top_product_category_id: p.top_product_category_id ?? null,
      middle_product_category_id: null,
      bottom_product_category_id: null,
    };
  });

  const deliveryDate =
    typeof tenderData.delivery_date === "string"
      ? tenderData.delivery_date
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const documentName =
    (tenderData.document_name || tenderData.tenderNumber || "Procurement Tender").slice(0, 255);
  const internalNote =
    (tenderData.internal_note || `From procurement.gov.ge: ${documentName}`).slice(0, 2000);

  const requestPayload = {
    document_name: documentName,
    internal_note: internalNote,
    location_id: firstLocation?.id ?? firstLocation ?? 1,
    delivery_date: deliveryDate,
    request_type: "S",
    items: requestItems,
  };

  onProgress(4, PROGRESS_STEPS[3]);
  const formData = new FormData();
  formData.append("data", JSON.stringify(requestPayload));
  const createRequestRes = await api.postFormData("request/create-request/create", formData);

  onProgress(5, PROGRESS_STEPS[4]);
  const result = createRequestRes?.data ?? createRequestRes;
  return result;
}
