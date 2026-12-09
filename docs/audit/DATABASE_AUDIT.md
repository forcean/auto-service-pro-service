# Database and Data Integrity Audit

MongoDB via Mongoose 8, single named connection `autoservice`, 39 collections. Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

## 1. Deployment prerequisite

Transactions are used for every stock, billing, quotation, accounting and purchasing write. **A replica set is mandatory.** A standalone `mongod` rejects every transaction (F-016).

## 2. Uniqueness and indexes

| Collection | Present | Missing / issue |
|---|---|---|
| users | — | **No unique on `publicId`** (login id), none on email (F-007) |
| token | — | No index on lookup fields, no TTL, raw tokens stored (F-055) |
| customers | unique `phoneNumberNormalized` | — |
| customersVehicle | `customerId` | **No unique `(licensePlate, province)`**, none on VIN (F-039) |
| work_orders | unique `workOrderNo`, `createdAt` | Index on `vehicleId`, `status` for lists and active-WO lookup (PERFORMANCE_AUDIT.md) |
| quotations | unique `quotationNo`, `version`, `isLatest`, `createdAt` | Compound `{workOrderId, isLatest}` is what the queries use. Single-field `version`/`isLatest` indexes have low selectivity. |
| part_issues | unique `issueNo` plus 4 indexes | — |
| stocks | unique `productId`, `sku`, `warehouseId`, `isDeleted` | `isDeleted` alone is low-selectivity |
| invoices | unique `invoiceNo`; **partial unique `workOrderId` (isDeleted:false)**; unique payment/refund idempotency keys | Good |
| work_order_payments | unique `paymentNo`, idempotency keys | Good |
| journal_entries | **unique `(sourceType, sourceId)`**, idempotency key | Good: makes postings idempotent |
| stock_counts | partial unique `status: OPEN` (one open count) | Good |
| appointments | sparse unique on check-in link | Good |
| service_histories | unique `workOrderId` | Good |
| products | unique `sku` | — |

## 3. Referential integrity

| Reference | Risk | Finding |
|---|---|---|
| work_orders.vehicleId → customersVehicle | Vehicle hard delete orphans work orders, invoices, history | F-038 |
| work_orders.vehicleId on create | Work order inserted before vehicle validated (no session) | F-025 |
| users.managerId | Free string, unvalidated | F-006 |
| part_issues.items.productId/sku/name | Client-supplied, not checked against products | F-020 |
| products ← stocks, quotations, part issues | Product soft delete with live references | F-043 |
| Customer of a historic work order | Resolved through vehicle's *current* owner | F-040 |

Snapshots that **do** preserve history correctly: invoice `billingParty`, `vehicleSnapshot`, line `unitPrice`/`description`; quotation line prices; stock-movement `unitCost`.

## 4. Soft delete strategy

Mixed: `isDeleted` flags on products, stocks, work orders, tasks, invoices, payments, vehicle documents. **Hard delete** on customer vehicles (F-038) and token rows. The work-order soft delete is broken (F-022). Queries consistently filter `isDeleted: { $ne: true }` where the flag exists. Recommendation: soft delete for every business entity that other documents reference.

## 5. Timestamps

Most schemas use `timestamps: true`. Some code still writes legacy fields (`createdDt`, `updatedDt`) that strict mode silently drops where the schema lacks them (stocks: F-017). Users use manual `createdDt`/`updatedDt` without `timestamps`.

## 6. Atomicity: where transactions are needed and where they are not

| Operation | Current | Assessment |
|---|---|---|
| Part issue reserve / issue / cancel / return (stock + part issue + journal) | `withTransaction` | **Required and present.** Multi-document invariant. |
| Invoice create (invoice + prepayment allocation + credit allocation + WO link + journal) | `withTransaction` | **Required and present** |
| Payment / refund (invoice + journal) | `withTransaction` | Required (journal is a second document). Present. |
| PO receive (PO + stock + movement + allocation + journal) | `withTransaction` | Required and present |
| Quotation approve (quotation + WO status) | manual transaction (no retry) | Required. Use `withTransaction` (ARCHITECTURE A6). |
| Quotation update | transaction, but the **read happens outside the session**, write unfiltered | Defective (F-028) |
| Work-order status change (WO + vehicle status) | **no transaction** from the controller path | Needs either a transaction or a conditional single write plus idempotent vehicle sync (F-024) |
| Work-order create (WO + vehicle status) | **no transaction** | Needs validation before insert and a transaction (F-025) |
| Work-order cancel | single write; no cleanup | Needs a transaction with part-issue cancellation (F-023) |
| Part-issue create (validate against quotation + insert) | none | Needs a transaction or a counter document (F-021) |
| Document number counter | atomic `$inc` upsert, **outside** caller's transaction | Atomic, but gaps on abort (F-035) |
| User create / status / reset | single-document writes | Single-document atomicity is enough, once unique indexes exist (F-007) |
| Stock adjust | `withTransaction` | Present. Absolute set based on read is safe inside a transaction. |
| Reservation primitives | rely on caller's transaction | Add guards in the filter so they are safe stand-alone (F-013) |

**Rule of thumb applied:** a single-document conditional update (`findOneAndUpdate` with the invariant in the filter) is preferred and sufficient when only one document changes. Transactions are required only where two or more documents must change together (stock + ledger, invoice + allocation).

## 7. Inventory invariant `available = quantity − reserved`

- `available` is **derived**, never stored, which is good: it cannot drift.
- Schema `min: 0` on `quantity` and `reserved` is **not** enforced for `$inc` updates (Mongoose validators do not run on `updateOne` by default). Non-negativity relies on filter guards:
  - `decreaseStock`: `quantity ≥ n` ✓, but ignores reserved ✗
  - `consumeReservedStock`: `quantity ≥ n ∧ reserved ≥ n` ✓
  - `decreaseReserved`: `reserved ≥ n` ✓
  - `increaseReserved`: **no guard** ✗ → `reserved > quantity` possible outside transactions (F-013)
- Adjustment guards `actualQuantity ≥ reserved` ✓.
- Movements record before/after from a prior read. Inside transactions these are consistent. Outside they can be stale (F-013).
- Opening quantity at product creation has no movement (F-015).

## 8. Financial data integrity

- Rounding: `roundMoney`/`sumMoney` in quotations and invoices. `toFixed(2)` mixed in billing. Raw `dto.amount` in journals (F-037).
- Invoice totals are recomputed from items at creation and stored. Historical prices are preserved.
- Returned parts not netted on invoices (F-019, **P0**).
- Ledger: double entry balanced before posting, unique source key prevents double posting, closed periods locked (COMPLETE).

## 9. Data-cleanup prerequisites before adding unique indexes

Run read-only duplicate checks first:
```js
db.users.aggregate([{ $group: { _id: "$publicId", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])
db.customersVehicle.aggregate([{ $group: { _id: { p: "$licensePlate", v: "$province" }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])
```
