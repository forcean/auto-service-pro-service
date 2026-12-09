# End-to-End Business Workflow Audit

Execution paths traced through controllers, services and repositories. Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md). "Tx" = runs inside a MongoDB transaction.

## Lifecycle overview

```
Customer ─▶ Vehicle ─▶ (Appointment) ─▶ Work Order OPEN ─▶ INSPECTING ─▶ WAITING_QUOTATION
   ─▶ Quotation DRAFT ─▶ PENDING_APPROVAL ─▶ APPROVED ─▶ WO WAITING_ASSIGNMENT ─▶ Tasks ─▶ IN_PROGRESS
   ─▶ Part Issue REQUESTED ─▶ RESERVED ─▶ ISSUED (stock ↓, COGS posted)
   ─▶ Tasks QUALITY_CHECK ─▶ WO WAITING_QC ─▶ QC_APPROVED (ADM/MNG) ─▶ READY_DELIVERY
   ─▶ Invoice ISSUED (AR posted, prepayments/credit applied) ─▶ Payment(s) ─▶ PAID
   ─▶ Pickup appointment completes ─▶ WO COMPLETED ─▶ Service History created
Side paths: additional problem (HOLD / WAITING_ADDITIONAL_APPROVAL ─▶ revision quotation), REWORK, CANCELLED, warranty claim ─▶ billing-exempt warranty WO.
```

## 1. Customer → Vehicle → Work Order

| Aspect | Detail |
|---|---|
| Starting APIs | `POST /api/customers`, `POST /api/vehicles/customer`, `POST /api/work-order` (or `POST /api/appointments/:id/work-order`) |
| Services | CustomerService, CustomersVehicleService, WorkOrderService |
| Collections | customers, customersVehicle, work_orders, counters |
| Validations | Customer phone normalised unique ✓. Vehicle duplicate by plate+province (read-then-insert) ⚠. Advisor must be active ADM/MNG/SO ✓. |
| Permissions | Customer: any authenticated user. **Vehicle: SO/ADM only.** Work order: `create:work-order`. |
| Status | WO `OPEN`, vehicle status → `INSPECTING` |
| Error scenarios | Unknown vehicle: the work order is **already inserted** before `syncVehicleStatus` fails (5007) |
| Rollback | None (no transaction on the direct path) |
| Missing | DB uniqueness for vehicle (F-039). Active-WO-per-vehicle rule (F-025). Ownership history (F-040). Front-desk vehicle intake (ROLE_PERMISSION_MATRIX.md #5). |
| Inconsistency risk | Orphan work order (F-025). Duplicate vehicles under race (F-039). |

## 2. Work Order → Quotation

| Aspect | Detail |
|---|---|
| APIs | `POST /api/quotation`, `PATCH /api/quotation/:no`, `POST /api/quotation/:no/revision` |
| Collections | quotations, work_orders |
| Validations | PART price from product retail ✓. Line discount ≤ line gross ✓. Header discount ≤ subtotal ✓. VAT rate fixed ✓. VAT-exempt ACC only with reason ✓. Revisions keep old versions ✓. |
| Defects | Pending quotations editable; `workOrderId` changeable; unconditional write after an out-of-session read (F-028) |
| Rollback | Manual transaction (no automatic retry, ARCHITECTURE A6) |

## 3. Quotation → Approval

| Aspect | Detail |
|---|---|
| APIs | `PATCH /api/quotation/:no/submit-for-approval`, `/approve`, `/reject` |
| Validations | Only latest PENDING ✓. Work order must be in an approvable status ✓ (**a cancelled or completed WO cannot receive approval**). Additional-repair quotes must link a pending problem ✓. |
| Status transitions | WO `WAITING_QUOTATION → WAITING_APPROVAL → WAITING_ASSIGNMENT` in the same Tx ✓ |
| Defects | Approve and reject writes not status-filtered (F-029). Expired quotations approvable (F-030). Approval permission = edit permission (F-031). |

## 4. Work Order → Technician Tasks

| Aspect | Detail |
|---|---|
| APIs | `POST /api/task`, `PATCH /api/task/:no`, `PATCH /api/task/:no/status`, additional-problem endpoints |
| Validations | Mechanic ownership and field whitelist ✓. Task status machine ✓. Dependencies and parent validation ✓. QC pass/fail ADM/MNG only ✓. Reopen finished task only during REWORK ✓. Pending additional problem freezes tasks ✓. |
| Gaps | Task update/delete do not check WO COMPLETED/CANCELLED/invoiced (labour already billed). `actualMinute` drives invoice labour (F-032). |

## 5. Work Order → Stock Issue (Part Issue)

| Aspect | Detail |
|---|---|
| APIs | `POST /api/part-issues`, `/:no/reserve`, `/:no/issue`, `/:no/return`, `PATCH /:no/cancel` |
| Collections | part_issues, stocks, stock_movements, journal_entries, quotations (read), work_orders (read) |
| Validations | Must use the **current approved quotation** ✓. Requested ≤ remaining quoted ✓ (not atomic, F-021). No issue to a completed/cancelled/invoiced WO ✓. Warranty WOs cannot charge ✓. Duplicate products rejected ✓. Issue ≤ reserved ✓. |
| Tx | reserve, issue, return, cancel: **Tx** ✓. create: no Tx. |
| Defects | Client-supplied sku/name/price (F-020). Returns allowed after invoice and not netted in billing (**F-019, P0**). |

**Q: Can stock be issued twice for the same operation?** Not beyond what was reserved. `issue` validates `issuedQty ≤ reservedQty` inside the transaction, and `consumeReservedStock` requires `reserved ≥ n`. A replayed request after full issue fails with "already fully issued". There is no idempotency key, so a replay of a *partial* issue issues the next reserved units. That is still bounded by the requested quantity.

## 6. Stock Issue → Inventory Balance

| Aspect | Detail |
|---|---|
| Effect | `quantity −n`, `reserved −n`, movement `ISSUE` with `unitCost = averageCost`, journal Dr 5100 COGS / Cr 1300 Inventory |
| Invariant | `available = quantity − reserved` derived, guarded inside Tx ✓. Primitives unsafe outside Tx (F-013). |
| Returns | Stock +n at original issue cost, average cost recomputed, journal reversed ✓. Billing not adjusted ✗ (F-019). |

## 7. Work Order → Invoice

| Aspect | Detail |
|---|---|
| API | `POST /api/billing/invoices/from-work-order/:workOrderId` |
| Preconditions | WO `COMPLETED` or `READY_DELIVERY` ✓. All required tasks FINISHED ✓. No unresolved part issues ✓. Approved current quotation ✓. Not billing-exempt ✓. No existing invoice ✓ (plus partial unique index). |
| Calculation | PART lines = min(quoted, **actually issued**) × quoted price ✓ (but issued not net of returns, F-019). LABOR lines = quoted × actual/estimated time ⚠ (F-032). Header discount applied in full ⚠ (F-036). VAT on (subtotal − discount) ✓. Prepayments then customer credits auto-applied ✓. |
| Tx | Yes: invoice, allocations, WO link, journal (Dr AR, Dr discount / Cr revenue by type, Cr VAT) |
| Snapshots | Billing party, vehicle, prices ✓ |
| Gaps | Invoice number gaps on abort (F-035) |

**Q: Can an invoice be generated twice?** No. There is a service check inside the Tx plus a partial unique index on `workOrderId`. After a void, the same invoice document is reissued rather than duplicated.

## 8. Invoice → Payment

| Aspect | Detail |
|---|---|
| APIs | `POST /api/billing/invoices/:id/payments`, `/refunds`, `PATCH /:id/void`, prepayment endpoints |
| Validations | Amount ≤ outstanding ✓. No payment on VOID/PAID ✓. Void blocked after direct payment ✓. |
| Tx | Yes, with journal Dr cash/bank / Cr AR |
| Defects | Idempotency optional (F-033). Refund reopens AR and there is no credit note (F-034). Precision (F-037). |

**Q: Can a payment be recorded twice?** With the same `idempotencyKey`: no. **Without a key** (it is optional): yes, a retried partial payment is recorded twice, limited only by the outstanding balance (F-033).

## 9. Payment → Work Order Completion

| Aspect | Detail |
|---|---|
| API | `POST /api/appointments/:id/complete-pickup` → `WorkOrderService.deliverWorkOrder` |
| Preconditions | WO `READY_DELIVERY` ✓. Required tasks finished ✓. Part issues resolved ✓. **Invoice PAID** (unless warranty) ✓. Excess prepayments refunded or carried to credit ✓. Matching pickup appointment ✓. |
| Effects | WO → COMPLETED, vehicle → COMPLETED, service history created (idempotent) |
| Gaps | `POST /work-order/:no/close` is a dead endpoint (F-027) |

**Q: Can a completed work order receive additional charges?**
- Part issues: blocked (completed or invoiced).
- Quotation approval: blocked.
- Payments: only up to the invoice balance.
- Work-order fields: still editable (F-026).
- Part *returns* after invoicing: allowed (F-019).

## 10. Completed Work Order → Service History

| Aspect | Detail |
|---|---|
| Effect | One `service_histories` document per WO (unique), lines copied from invoice items (or tasks/parts for warranty), mechanic names, mileage |
| Read APIs | `GET /api/vehicles/customer/:province/:plate/services`, `GET /api/billing/invoices/:id/service-history` |
| Gaps | Vehicle hard delete orphans history (F-038). Customer link derived from current vehicle owner (F-040). |

**Q: Can a vehicle be deleted while it has historical work orders?** **Yes.** `deleteOne` without any check (F-038).

## Cancellation path (cross-cutting)

`PATCH /api/work-order/:no/status {status: CANCELLED}` is allowed from most pre-QC states. It changes only the WO status and vehicle status (F-023):
- Open part issues remain → **reserved stock is never released**.
- Unallocated prepayments remain with no refund prompt (delivery would demand disposition, but a cancelled WO never reaches delivery).
- Pending quotations remain PENDING (approval is then blocked by the WO status check ✓).
- Once READY_DELIVERY (when invoices exist), cancellation is impossible ✓.

## Warranty path

Claim (SAL/MNG/MEC) → approve (SO/ADM/MNG, within warranty window) → billing-exempt warranty WO → part issues with zero price and no charge → delivery without invoice → close claim. Reviewed. No defects found beyond the shared F-019 (returns) and F-023 (cancel).
