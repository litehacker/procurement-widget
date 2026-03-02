/**
 * Build product payload(s) from tender row data and parsed app_docs.
 * One product per tender (aggregated); per instructions Step 2.3.
 * Uses product categories from refs; sector_ids are required by backend so we send at least one when available.
 */

import { getSectionAnswer } from "./parseAppDocs.js";

/**
 * @param {Record<string, unknown>} tenderData - From scrapeTenderData + appId, key
 * @param {{ sections: Array<{ field?: string, answer: string }>, files: Array<{ url: string, filename: string }> }} appDocs - From parseAppDocs
 * @param {{ currencyId?: number, unitId?: number, departmentId?: number, statusId?: number, topProductCategoryId?: number | null, middleProductCategoryId?: number | null, bottomProductCategoryId?: number | null, sectorIds?: number[] }} refs - From reference data (optional)
 * @returns {Array<{ customer_product_id: string, short_text: string, description: string, currency_id: number, unit_id: number, department_id: number | null, status_id: number, sector_ids: Array<{ id: number }>, [key: string]: unknown }>}
 */
export function tenderDataToProducts(tenderData, appDocs, refs = {}) {
  const currencyId = refs.currencyId ?? 1;
  const unitId = refs.unitId ?? 1;
  const departmentId = refs.departmentId ?? null;
  const statusId = refs.statusId ?? 1;
  const topProductCategoryId = refs.topProductCategoryId ?? null;
  const middleProductCategoryId = refs.middleProductCategoryId ?? null;
  const bottomProductCategoryId = refs.bottomProductCategoryId ?? null;
  const sectorIds = Array.isArray(refs.sectorIds) ? refs.sectorIds : [];
  // Next.js /api/products/create expects sector_ids as [{ id: n }, ...]; backend requires at least one
  const sectorIdsForApi = sectorIds.length ? sectorIds.map((id) => ({ id })) : [];

  const objectName = getSectionAnswer(appDocs, "object_name");
  const technicalSpecs = getSectionAnswer(appDocs, "technical_specs");

  const customerProductId = (tenderData.tenderNumber || tenderData.document_name || "PROC-001").trim();
  const shortText = (objectName || tenderData.document_name || tenderData.title || customerProductId).slice(0, 500);
  const description = (technicalSpecs || tenderData.category || "").slice(0, 2000);

  const product = {
    customer_product_id: customerProductId,
    short_text: shortText,
    brand_name: null,
    model_name: null,
    dimensions: null,
    price: null,
    currency_id: currencyId,
    unit_id: unitId,
    vat_percentage: null,
    department_id: departmentId,
    status_id: statusId,
    description: description || "",
    top_product_category_id: topProductCategoryId,
    middle_product_category_id: middleProductCategoryId,
    bottom_product_category_id: bottomProductCategoryId,
    sector_ids: sectorIdsForApi,
    external_code: null,
    external_code_2: null,
  };

  return [product];
}
