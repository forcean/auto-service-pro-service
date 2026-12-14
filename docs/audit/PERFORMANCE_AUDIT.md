# Performance and Scalability Audit

No load testing was performed (no running database was available). Items below come from query-pattern analysis and are ranked by how quickly they will hurt as data grows. Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

## Bottlenecks with a clear cause

| # | Issue | Evidence | Why it matters | Recommendation |
|---|---|---|---|---|
| 1 | **Unbounded page size** | `src/common/dto/pagination.dto.ts:13-18` | `?limit=100000` loads entire collections into memory | `@Max(100)` and clamp (F-044) |
| 2 | **N+1 on work-order list**: one task query per work order to compute progress | `src/routes/work-order/services/work-order.service.ts:350-378` (`withProgress` per row) | 1 + N queries per page. Gets worse with a larger limit. | Load tasks for all page work orders with one `$in` query, then group in memory |
| 3 | Ready-to-invoice list maps every candidate work order with async lookups | `src/routes/billing/billing.service.ts:780-830` | Grows with the number of open work orders | Batch lookups (tasks, part issues, invoices) by `$in` |
| 4 | Regex searches with leading wildcard on `sku`, `name`, plates, phones | `stock.repository.ts:221`, `products.repository.ts:159-166`, `customers-vehicle.repository.ts:108-124` | Case-insensitive unanchored regex cannot use indexes, so a full collection scan | Acceptable now. Later: prefix-anchored search, a normalised search field, or Atlas Search. Cap keyword length. |
| 5 | Missing indexes for frequent filters | `work_orders` has only `workOrderNo` and `createdAt` (`work-order.schema.ts:213`); queries filter by `vehicleId`, `status`, `isDeleted`; quotations queried by `workOrderId` + `isLatest`; `token` lookups unindexed (F-055) | Collection scans on hot paths (work-order lists, vehicle history, every authenticated request once F-001 is fixed) | Add `{vehicleId:1, createdAt:-1}`, `{status:1, updatedAt:-1}` on work_orders; `{workOrderId:1, isLatest:1}` on quotations; `{accessToken:1}` on token. Verify with `explain()`. |
| 6 | Sorting on any client-supplied field | `src/common/pipes/parse-sort.pipe.ts:10-27` | Sorting on unindexed fields means in-memory sort (32 MB limit, then an error) | Per-route sort whitelist |
| 7 | Auth middleware runs a user lookup on every request | `src/core/middleware/auth.middleware.ts:19` | One indexed read per request is fine once `publicId` is indexed (F-007). Today it is unindexed. | Unique index on `publicId` |
| 8 | Vehicle documents stored as base64 in MongoDB | `customers-vehicle.service.ts:453-482` | Document size growth, backup size, memory per request | Object storage later (F-053) |
| 9 | Platform overview runs 13 `countDocuments` in parallel | `platform-admin.controller.ts:79-98` | SO-only, low frequency. Acceptable. Use `estimatedDocumentCount` for unfiltered totals. | Optional |
| 10 | Operations dashboard aggregates daily ranges | `src/repository/operations/operations.repository.ts` | Uses date ranges. Needs `createdAt`/`paidAt` indexes, which partly exist. | Verify with `explain()` |

**Status 2026-12-14:**
- #1 fixed (D-1, F-044).
- #2 fixed (D-2, F-058): the list loads tasks for the whole page in one query; the ready-to-invoice list batches its lookups.
- #5 fixed (D-3): `work_orders` gets `{checkInDate: -1}`, `{status: 1, checkInDate: -1}` and `{vehicleId: 1, checkInDate: -1}`, and `quotations` gets `{workOrderId: 1, isLatest: 1}`. `checkInDate` replaces the suggested `updatedAt` because the list and vehicle pages sort on it. The `token` lookups were already indexed. Vehicle history now matches `vehicleId` directly; the old `$expr` fallback for string and embedded ids forced a collection scan, and the ObjectId migration converts those rows. `test/integration/query-indexes.int-spec.ts` checks the plans with `explain()`.
- #6 fixed (C11): per-route sort whitelist.

## Concurrency and `Promise.all`

- `Promise.all` is used only for **independent reads** (list + count, dashboard aggregates, platform counts). This is safe and no change is needed.
- No `Promise.all` over writes was found. Writes inside transactions are sequential, which is correct (MongoDB sessions do not support parallel operations).
- Transaction retries: `withTransaction` retries on transient errors. The quotation service uses manual transactions without retries, so under contention users see errors rather than slowness (ARCHITECTURE A6).

## Memory-intensive operations

- 8 MB JSON body limit on every route (F-053).
- Printable invoice and receipt HTML built in memory (fine at current size).
- Inventory reconciliation and opening-stock aggregate **all** stocks (`stock.repository.ts:129-145`), which is fine for thousands of SKUs. Paginate if the SKU count grows past ~50k.

## Not recommended (no evidence of need)

- Caching layers, read replicas, sharding or queueing: no measurable bottleneck justifies them at present.
- Denormalising progress onto work orders: fixing the N+1 with batching is enough.
