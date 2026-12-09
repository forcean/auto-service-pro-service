# Role and Permission Matrix

**Revised 2026-12-09** using the production `policies` collection supplied by the owner (`autoservice.policies.complete.json`, 7 roles). Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md). Decisions D1–D11 are in [OWNER_DECISIONS.md](OWNER_DECISIONS.md).

## How authorization actually works

1. `AuthMiddleware` loads the active user from the `accessToken` cookie into `req.authUser`.
2. The global `PermissionsGuard` requires every string in `@Permissions(...)` to be in `user.permissions` (copied from `policies` when the user is created or their role changes, F-009). **No decorator means the guard allows the request** (F-010).
3. Many services add **hard-coded role checks** on top, or instead of permissions.

**Key observation (F-061):** policies contain 74 distinct permission strings. **45** are enforced by `@Permissions` in the backend. One more (`purchase-orders`) appears in code only as a name, not as a guard. **28 are never referenced by backend code.** They appear to drive menus and front-end visibility only: `approve:quotation`, `approve:repair`, `approve:expense`, `approve:purchase-order`, `pay:purchase-order`, `create:purchase-order`, `manage:accounting`, `accounting-ledger`, `exempt-vat:quotation`, `view:customer-phone`, `manage:additional-problems`, `manage:appointments`, `view:appointments`, `create:warranty-claim`, `update:warranty-claim`, `manage:stock-count`, `stock-counts`, `platform-status`, `view:operations`, `view:operations-daily`, `view:executive-report`, `view:vehicle-financials`, `view:vehicle-service-history`, `view:internal-note`, `view:my-work-orders`, `view:home`, `notify:customer`, `menu:team-assignment`. For those actions the backend uses hard-coded role lists. Editing these permissions in the database changes the UI but **not** what the API allows.

Legend: ✅ allowed · ❌ denied · 🔶 policy allows but code denies (or the reverse) · **bold** = mismatch with an owner decision

## 1. Permission-gated routes (policy data × code)

| Action | Permission (role check in code) | SO | ADM | MNG | ACC | SAL | STC | MEC |
|---|---|---|---|---|---|---|---|---|
| Create user | `create:user` (+ SO/ADM) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Create System Owner | `create:owner-user` + private key | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Update / reset / deactivate users | `update:user`, `reset:user-password`, `delete:user-account` (+ SO/ADM) | ✅ | ✅ **(incl. SO and ADM targets: violates D11, F-005)** | ❌ | ❌ | ❌ | ❌ | ❌ |
| List / view users | `view:list-users`, `view:user` | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Refresh own permissions | `update:user-permissions` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Products create / update / delete | `create/update/delete:product` (+ SO/ADM) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Products list / detail | `view:list-products`, `view:product-detail` | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ | ✅ |
| Stock view, stock-count view | `view:stock-detail` | ✅ | ✅ | ✅ | ❌ | ❌ | ✅ | ❌ |
| Stock adjust, stock count edit/complete | `update:stock` | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Vehicle catalogue (brands/models), `POST /vehicles` | `create-vehicle` (+ SO/ADM) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Customer vehicle create / update, document upload | `create/update:customer-vehicle` (**+ SO/ADM in code**) | ✅ | ✅ | **🔶 policy ✅, code ❌ (D7 wants ✅)** | ❌ | **🔶 policy ✅, code ❌ (D7 wants ✅)** | ❌ | ❌ |
| Customer vehicle delete | `delete:customer-vehicle` (+ SO/ADM) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Vehicle detail / history / **documents** | `view:customer-vehicle` | ✅ | ✅ | ✅ | **✅ (PDPA: no documents)** | ✅ | ❌ | **✅ (PDPA: no documents)** |
| Customer list / get / create | authenticated only | ✅ | ✅ | ✅ | **✅ create (PDPA: ❌)** | ✅ | **✅ create (PDPA: ❌)** | **✅ create (PDPA: ❌)** |
| Customer update | `update:customer-crm` | **❌ (SO lacks it)** | ✅ | ✅ | **✅ (PDPA: ❌)** | ✅ | ❌ | ❌ |
| Customer CRM view | `view:customer-crm` | **❌ (SO lacks it)** | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Work order create / update / status / pickup | `create/update:work-order` | ✅ | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ |
| Work order → QC_APPROVED | `update:work-order` + ADM/MNG | 🔶 ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Work order delete | `delete:work-order` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Work order list / detail | `view:work-orders` (MEC: assigned only) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ own |
| Quotation create / revise / edit | `create/update:quotation` | ✅ | ✅ | ✅ | **❌ (so VAT exemption is impossible, F-060)** | ✅ | ❌ | ❌ |
| Quotation approve / reject | `update:quotation` (`approve:quotation` unused) | ✅ | ✅ | ✅ | ❌ | ✅ (matches D6) | ❌ | ❌ |
| Quotation VAT-exempt | role ACC (`exempt-vat:quotation` unused) | ❌ | ❌ | ❌ | **🔶 role ✅ but cannot reach the endpoint** | ❌ | ❌ | ❌ |
| Quotation delete / expire | `delete:quotation` / `system:quotation` | ✅/✅ | ✅/❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Task create | `create:tasks` | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Task view / update / status | `view:tasks`, `update:task` (MEC: assigned, execution fields) | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ own |
| Task QC pass/fail, approve/reject additional problem | `update:task` + ADM/MNG (`approve:repair`, `manage:additional-problems` unused) | **🔶 policy has `manage:additional-problems`, code ❌** | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Task delete | `delete:task` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Part issue request | `create:issue` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ **any work order (F-062)** |
| Part issue view | `view:issue` | ✅ | ✅ | ✅ | ❌ | ❌ | ✅ | ✅ |
| Reserve / issue | `issue:issue` | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Return issued parts | `issue:issue` + STC | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Cancel part issue | `cancel:issue` | ✅ | ✅ | ✅ | ❌ | ❌ | ✅ | ❌ |
| Invoice create | `create:invoice` | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ |
| Invoice / payment view | `view:invoices` | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Payment, prepayment, credit transfer | `create:payment` | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ |
| Refund | `create:refund` | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ |
| Void invoice | `void:invoice` (single person, no second approval) | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ |
| Warranty claim view | `view:warranty-claims` + role set | ✅ | ✅ | ✅ | ❌ | ✅ | ❌ | ✅ |
| Quotation presets view / create / update | `view:quotations` / `create:quotation` / `update:quotation` | ✅ | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ |

## 2. Role-gated routes (hard-coded; corresponding policy strings unused)

| Action | Code roles | Policy string (unused) | Consistent? |
|---|---|---|---|
| Platform status / audit logs / overview | SO | `platform-status` (SO) | ✅ |
| Appointments view | all 7 | `view:appointments` (all 7) | ✅ |
| Appointments create / update / check-in | SO, ADM, MNG, SAL | `manage:appointments` (same) | ✅ |
| Warranty create | MNG, SAL, MEC | `create:warranty-claim` (same) | ✅ |
| Warranty approve / reject / close | SO, ADM, MNG | `update:warranty-claim` (same) | ✅ |
| Operations home | all | `view:home` | ✅ |
| Control centre / trend | SO, ADM, MNG | `view:operations` (SO, ADM, MNG, ACC) | 🔶 ACC holds `view:operations` but code denies |
| Daily report / daily close | SO, ADM, MNG, ACC | `view:operations-daily` (SO, ADM, MNG, ACC) | ✅ |
| PO view | SO, ADM, MNG, ACC, STC | `purchase-orders` (same) | ✅ |
| PO create / receive / suppliers | STC | `create:purchase-order` (STC) | ✅ |
| PO approve / reject | ADM, MNG | `approve:purchase-order` (ADM, MNG) | ✅ |
| PO pay | ACC | `pay:purchase-order` (ACC) | ✅ |
| Accounting read | SO, ADM, MNG, ACC | `accounting-ledger` (same) | ✅ |
| Accounting write | ACC | `manage:accounting` (ACC) | ✅ |
| Expense approve / reject (not own) | SO, ADM, MNG | `approve:expense` (same) | ✅ |
| Customer phone visible | SO, ADM, MNG, SAL (hard-coded) | `view:customer-phone` (SO, ADM, MNG, **ACC**, SAL) | 🔶 ACC holds it but code masks. PDPA decision: ACC sees last 4 digits. |

## 3. Mismatches to fix

| # | Mismatch | Fix (policy data vs code) | Finding |
|---|---|---|---|
| 1 | ADM can manage SO and ADM accounts | Code: target-role rule (D11) | F-005 |
| 2 | MNG/SAL hold vehicle create/update permissions, but code allows only SO/ADM | Code: remove hard-coded SO/ADM check for create/update customer vehicle and document upload (D7). Keep SO/ADM for delete and catalogue. | F-041 |
| 3 | Nobody can create a VAT-exempt quotation | Code: allow `exempt-vat:quotation` holders to set exemption. **D12:** dedicated "mark VAT-exempt" action for ACC, SO, ADM, MNG. Policy: add `exempt-vat:quotation` to SO, ADM, MNG. | F-060 |
| 4 | SO lacks `view:customer-crm` and `update:customer-crm` | Policy: add both to SO (D1: highest privilege; D8: SO full access) | F-061 |
| 5 | ACC holds `update:customer-crm` | Policy: remove from ACC (D8: ACC cannot edit customers) | F-061 |
| 6 | Customer create is open to every logged-in role | Code: require SO/ADM/MNG/SAL (D7/D8) | F-041 |
| 7 | ACC and MEC can open vehicle documents via `view:customer-vehicle` | Code: separate check for document list/content (SO/ADM/MNG/SAL, D8) | F-041 |
| 8 | ACC phone visibility | Code: last-4 masking for ACC (D8). Drive phone visibility from `view:customer-phone` instead of a hard-coded list. | F-041 |
| 9 | STC and MEC see full customer names | Code: first name only for STC/MEC (D8) | F-041 |
| 10 | Mechanics can request parts for any work order | Code: MEC must be assigned to the task or work order | F-062 |
| 11 | SO holds `manage:additional-problems`, but code allows only ADM/MNG | **D13:** add SO to the code check | F-061 |
| 12 | ACC holds `view:operations`, but code allows only SO/ADM/MNG | **D14:** ACC denied. Policy: remove `view:operations` from ACC | F-061 |
| 13 | Quotation approval uses `update:quotation`; `approve:quotation` exists but is unused and lacks SAL | **D15:** switch approve/reject to `approve:quotation`; policy: SO, ADM, MNG, SAL hold it | F-031, F-061 |
| 14 | 28 policy strings unenforced; role lists duplicated in code | Long term: enforce via permissions only (single source of truth) | F-010, F-061 |
| 15 | Void, refund and payment by a single ACC with no second approval | **D16:** maker-checker for void and refunds; approvers SO/ADM/MNG, never the requester | F-063 |

## 4. Resource-level (ownership) checks

| Check | Evidence | Status |
|---|---|---|
| Mechanic sees only work orders with an assigned task | `src/routes/work-order/services/work-order.service.ts:141-150, 335-340` | COMPLETE |
| Mechanic updates only assigned tasks, limited fields | `src/routes/task/task.service.ts:139-145, 364-366` | COMPLETE |
| Mechanic part requests limited to own work | `src/routes/part-issue/service/part-issue.service.ts:93-131` (no check) | MISSING (F-062) |
| Expense creator cannot approve or reject own expense | `src/routes/accounting/accounting.service.ts:138-140, 170-172` | COMPLETE |
| Manager scoped to own team | not implemented | Not required by any decision |
| Customer data visibility by role | `src/common/privacy/customer-data.util.ts` | PARTIAL (D8 rules not yet implemented) |

## 5. Suggested permission tests

- Every route without a cookie returns 401.
- For each row in section 1, each role gets the expected allow or deny (generate from this table).
- ADM resets SO → 403. ADM resets ADM → 403.
- SAL creates a customer vehicle → 200.
- ACC creates a customer → 403. ACC opens a vehicle document → 403.
- MEC requests parts on an unassigned work order → 403.
- ACC creates a VAT-exempt quotation → 200 (once F-060 is fixed).
