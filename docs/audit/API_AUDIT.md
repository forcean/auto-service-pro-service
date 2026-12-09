# API and Validation Audit

All routes are prefixed `/api`. About 200 endpoints in 22 controllers. Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

## 1. Cross-cutting

| Topic | Status | Evidence / finding |
|---|---|---|
| DTO validation | COMPLETE. Global pipe with whitelist, forbid unknown fields, transform. | `src/common/pipes/app-validation.pipe.ts` |
| Pagination | PARTIAL. No upper bound on `limit`. | F-044 |
| Sorting | PARTIAL. `ParseSortPipe` accepts any `\w+` field name (no per-route whitelist, so sorting on unindexed fields is allowed). An invalid pattern does `throw Error` (throws the constructor itself, not an HttpException), so the response is **500** instead of 400. | `src/common/pipes/parse-sort.pipe.ts:10-37`; F-047 |
| Search | Unescaped regex in 3 repositories | F-018 |
| ObjectId params | Not validated in several routes, so 500 errors | F-047 |
| HTTP status codes | Business errors always 400 | F-011 |
| Response envelope | Inconsistent keys and types (`resultSatatus` typo) | F-045 |
| Swagger / OpenAPI | MISSING | F-046 |
| Versioning | MISSING (`/api` only) | F-046 |
| Money precision | No `maxDecimalPlaces` on amounts | F-037 |
| Body size | 8 MB for every route | F-053 |
| Internal fields | Most responses map documents. Some return raw lean documents (`_id`, `__v`, audit arrays), e.g. invoices and part issues. Average cost is deliberately hidden from stock responses (`stock-management.service.ts:683`). | — |

## 2. Naming and HTTP methods

Non-REST patterns (keep until a coordinated migration, F-046):

| Route | Issue |
|---|---|
| `POST /products/:skuId/delete`, `POST /work-order/:no/delete`, `POST /quotation/:no/delete`, `POST /task/:no/delete`, `POST /vehicles/customer/:p/:plate` (delete) | Deletes via POST |
| `POST /users/corps/:userId` | Deactivates a user. The name does not say so. |
| `GET /users/getListUsers`, `GET /products/listProducts`, `PATCH /products/update/:sku`, `PATCH /users/update/userPermissions` | Verbs in paths, mixed casing |
| `GET /products/:sku/detail` vs `GET /work-order/:no` | Inconsistent detail style |
| `DELETE /stock-management/stocks/:sku` | Uses SKU while sibling routes use `:productId` |
| `POST /work-order/:no/close` | Always errors (F-027) |
| `PATCH /quotation/expire` | System action exposed as user endpoint (F-030) |
| `POST /stock-management/stocks/:productId/{receive,reserve,release,return}` | Intentionally disabled. They return errors that direct users to document flows. Document as deprecated. |

## 3. Endpoint-level validation findings

| Endpoint | Problem | Finding |
|---|---|---|
| `POST /auth/refresh` | Requires tokens in body; verifies wrong token | F-002, F-003 |
| `POST /users/corps/register` | No password policy; `managerId` free text | F-006, F-008 |
| `PATCH /users/:id/update` | Admin may modify SO; id unvalidated | F-005, F-047 |
| `GET /users/getListUsers?managerId=` | Raw regex | F-006, F-018 |
| `PATCH /quotation/:no` | Edits pending quotations; accepts `workOrderId` change | F-028 |
| `POST /part-issues` | Trusts `sku`/`productName`/`unitPrice` | F-020 |
| `POST /billing/invoices/:id/payments` (and refunds, prepayments, credit transfers) | `idempotencyKey` optional; amount precision | F-033, F-037 |
| `POST /vehicles/customer/:province/:licensePlate` (delete) | Hard delete with history | F-038 |
| `POST /work-order/:no/delete` | Always 500 | F-022 |
| `PATCH /work-order/:no/status` with `CANCELLED` | No cleanup | F-023 |
| `GET /stock-management/stocks?keyword=`, `GET /products/listProducts?sku=` | Raw regex | F-018 |
| `GET /crm/customers/:phoneNumber` | PII in path | F-054 |
| All list endpoints | `limit` unbounded | F-044 |

## 4. Endpoints that return excessive data

- `GET /billing/invoices/:id` returns the full invoice including `auditEvents`, `payments`, `refunds` (acceptable for back office, heavy for lists).
- `GET /part-issues/:issueNo` returns the raw document.
- `GET /platform/overview`: 13 parallel counts, SO only, acceptable.

## 5. Recommendations (ordered, contract-safe first)

1. Add `ParseObjectIdPipe`, `@Max(100)` on limit, `maxDecimalPlaces: 2` on money, and the shared regex escape. These have no contract change.
2. Map business codes to correct HTTP status (contract change; announce first).
3. Make `idempotencyKey` required on money endpoints (front end must send a UUID).
4. Add Swagger generation from existing DTOs.
5. Plan route renames only together with a front-end release.
