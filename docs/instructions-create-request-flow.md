# Create Request — Implementation Instructions

Follow these instructions to implement the full flow for creating a request and enabling suppliers to submit offers.

---

## Before You Start

- Ensure the customer user is logged in (session cookies are set).
- Ensure `NEXT_PUBLIC_API_SERVER` and `NEXT_PUBLIC_APP_URL` are configured.
- All API calls must include `credentials: "include"` so cookies are sent.

---

## Step 1: Fetch Reference Data

Fetch all reference data in parallel before creating products or requests.

### 1.1 Fetch Currencies

1. Call `GET /api/currency` with `credentials: "include"`.
2. Parse the response as JSON.
3. Store the array of `{ id, name }` for use in product and request items.

### 1.2 Fetch Units

1. Call `GET /api/unit` with `credentials: "include"`.
2. Parse the response as JSON.
3. Store the array of `{ id, name }` for product and request items.

### 1.3 Fetch Categories

1. For top categories: call `POST /api/products/category` with body:
   ```json
   { "parent_id": null, "level": "top", "page": { "page": 1, "per_page": 100 } }
   ```
   Alternatively, use `POST /api/product-groups` with the same body structure to list categories.
2. For each top category you need: call again with `"parent_id": <top_id>`, `"level": "middle"`.
3. For each middle category you need: call again with `"parent_id": <middle_id>`, `"level": "bottom"`.
4. Store the category trees for product creation.
5. If a needed category does not exist, proceed to Step 1.9 to create it.

### 1.4 Fetch Sectors

1. Call `GET /api/sectors` with `credentials: "include"`.
2. Parse the response and store the array of `{ id, sector_id, code }` for product `sector_ids`.

### 1.5 Fetch Departments

1. Call `GET /api/products/department` with `credentials: "include"`.
2. Parse the response and store `data` for product `department_id`.

### 1.6 Fetch Product Statuses

1. Call `GET /api/products/statuses` with `credentials: "include"`.
2. Parse the response and store `data` for product `status_id` (e.g. active).

### 1.7 Fetch Locations

1. Call `GET /api/request/create-request/get-active-locations` with `credentials: "include"`.
2. Parse the response and store the array for request `location_id`.

### 1.8 (Optional) Fetch Approval Flows

1. If the customer uses approval flows, call `GET /api/request/create-request/get-approvals?document-type=request`.
2. Store the result for `approval_rule_id` and `description_for_approver` when creating the request.

### 1.9 Create Custom Category (when needed)

1. If the category you need does not exist in the list from Step 1.3, create it.
2. Call `POST /api/product-groups/create` with `credentials: "include"` and body:
   ```json
   {
     "code": "<unique_code>",
     "name": "<display_name>",
     "department_id": <from_step_1.5_or_0>,
     "level": "top" | "middle" | "bottom",
     "parent_id": null | <parent_category_id>
   }
   ```
3. **For top level**: Set `parent_id: null`, and set `department_id` from Step 1.5 (required).
4. **For middle level**: Set `parent_id` to the top category id, and `department_id: 0`.
5. **For bottom level**: Set `parent_id` to the middle category id, and `department_id: 0`.
6. Use a unique `code` (e.g. slug or short alphanumeric identifier).
7. Parse the response and use `data.id` as the new category id for products.
8. Re-fetch categories if needed, or use the returned id directly.

---

## Step 2: Resolve Each Product

For each product you want in the request, follow these steps.

### 2.1 Check if the Product Exists

1. Call `POST /api/products/list` with body:
   ```json
   {
     "filter": { "customer_product_id": "<product_code>" },
     "page": {
       "page": 1,
       "per_page": 1,
       "sort_type": "customer_product_id",
       "sort_dir": "asc"
     }
   }
   ```
2. Use `credentials: "include"`.
3. Parse the response and inspect `data`.

### 2.2 If Product Exists (`data.length > 0`)

1. Use `data[0]` as the existing product.
2. Read `id`, `customer_product_id`, `short_text`, `unit_id`, `currency_id`, `top_product_category_id`.
3. If you need to update it, call `POST /api/products/edit/[id]` with FormData containing `data` (JSON string) and optional `file` / `attachment_file`.
4. Use this product for the request item.

### 2.3 If Product Does Not Exist (`data.length === 0`)

1. Build a FormData object.
2. Add a `data` field with a JSON string of the product payload, for example:
   ```json
   {
     "customer_product_id": "<code>",
     "short_text": "<name>",
     "brand_name": null,
     "model_name": null,
     "dimensions": null,
     "price": null,
     "currency_id": 1,
     "unit_id": 1,
     "vat_percentage": null,
     "department_id": null,
     "status_id": 1,
     "description": "",
     "top_product_category_id": null,
     "middle_product_category_id": null,
     "bottom_product_category_id": null,
     "sector_ids": [],
     "external_code": null,
     "external_code_2": null
   }
   ```
   Set `top_product_category_id`, `middle_product_category_id`, and `bottom_product_category_id` from the category list in Step 1.3 or from newly created categories in Step 1.9.
3. Map `sector_ids` to sector IDs from Step 1.4.
4. Optionally add `file` and `attachment_file` for images and attachments.
5. Call `POST /api/products/create` with this FormData and `credentials: "include"`.
6. If the response is not OK, throw or handle the error.
7. Parse the response and use `data.id`, `data.customer_product_id`, `data.short_text`, etc. for the request item.

---

## Step 3: Build Request Items

For each resolved product, build an item object:

1. Set `product_id` to the product `id`.
2. Set `mpn_id` to `customer_product_id` or product code.
3. Set `short_text` to the product name.
4. Set `quantity` to the desired quantity.
5. Set `unit_id` from the product or from Step 1.2 (default: 1).
6. Set `request_price` to the target price as a string, or `null`.
7. Set `currency_id` from the product or from Step 1.1 (default: 1).
8. Set `sector_id` to `null`.
9. Set `description` to `""`.
10. Set `attachment_url` to `""`.
11. Set `top_product_category_id` from the product, or `null`.
12. Set `middle_product_category_id` and `bottom_product_category_id` to `null`.

---

## Step 4: Create the Request

1. Build a FormData object.
2. Add a `data` field with a JSON string of the request payload:
   ```json
   {
     "document_name": "<request_name>",
     "internal_note": "<description_for_suppliers>",
     "location_id": <from_step_1.7>,
     "delivery_date": "<YYYY-MM-DD>",
     "request_type": "S",
     "items": [<items_from_step_3>]
   }
   ```
3. Use `request_type: "S"` to submit (suppliers can see it). Use `"D"` for draft.
4. If approval flows exist, add `approval_rule_id` and `description_for_approver`.
5. Optionally add `header` files for attachments.
6. Call `POST /api/request/create-request/create` with this FormData and `credentials: "include"`.
7. If the response is not OK, throw or handle the error.
8. Parse the response and extract from `data`:
   - `global_request_id` — for customer request management
   - `global_rfx_id` — for supplier offer flow

---

## Step 5: Enable Supplier Offers

1. After successful request creation, read `global_rfx_id` from the response `data`.
2. Build the supplier offer URL: `/dashboard/request/giveoffer/{global_rfx_id}`.
3. Suppliers will see the request in their list and can open this URL to submit offers.
4. For revise flow, use `/dashboard/request/revise/{supplier_global_bid_id}`.

---

## Category Flow (when using custom categories)

When a needed category is missing, create it in hierarchy order:

```mermaid
flowchart TD
    subgraph FetchCategories [Step 1.3: Fetch Categories]
        ListTop[List top categories]
        ListMiddle[List middle by parent]
        ListBottom[List bottom by parent]
    end

    subgraph CreateCustom [Step 1.9: Create Custom Category]
        CheckExists{Category exists?}
        CreateTop[Create top: parent_id null, department_id required]
        CreateMiddle[Create middle: parent_id = top id]
        CreateBottom[Create bottom: parent_id = middle id]
    end

    ListTop --> CheckExists
    CheckExists -->|No| CreateTop
    CreateTop --> CreateMiddle
    CreateMiddle --> CreateBottom
    CheckExists -->|Yes| UseExisting[Use existing id]
```

---

## API Quick Reference

| Action          | Method | Route                                              |
| --------------- | ------ | -------------------------------------------------- |
| Currencies      | GET    | `/api/currency`                                    |
| Units           | GET    | `/api/unit`                                        |
| Sectors         | GET    | `/api/sectors`                                     |
| Departments     | GET    | `/api/products/department`                         |
| Statuses        | GET    | `/api/products/statuses`                           |
| Categories      | POST   | `/api/products/category` or `/api/product-groups`  |
| Create category | POST   | `/api/product-groups/create`                       |
| Edit category   | POST   | `/api/product-groups/edit/[id]`                    |
| Locations       | GET    | `/api/request/create-request/get-active-locations` |
| Approvals       | GET    | `/api/request/create-request/get-approvals`        |
| List products   | POST   | `/api/products/list`                               |
| Create product  | POST   | `/api/products/create`                             |
| Update product  | POST   | `/api/products/edit/[id]`                          |
| Create request  | POST   | `/api/request/create-request/create`               |

---

## Notes

- **sector_ids**: When creating a product, pass `sector_ids` as an array of IDs (e.g. `[1, 2]`).
- **Backend response**: The request creation response shape may vary. Check for both `global_rfx_id` and `global_request_id`.
- **Draft vs submit**: Drafts (`"D"`) are not visible to suppliers until submitted (`"S"`).
- **Custom categories**: Create categories before products when the desired category path does not exist. Build the hierarchy from top → middle → bottom (Step 1.9).
- **Category code**: Must be unique per level; use a short alphanumeric identifier.
