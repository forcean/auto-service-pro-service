# Owner Decisions (2026-12-09)

Answers from the system owner to the open questions raised by the audit. Each decision updates the referenced findings in [GAP_ANALYSIS.md](GAP_ANALYSIS.md) and the plan in [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md).

| # | Question | Decision | Effect on findings / work |
|---|---|---|---|
| D1 | Meaning of role `SO` | **System Owner, highest privilege.** There is no separate Service Officer role. | F-012 resolved as a business question. Only a misleading message remains: `validateAdvisor` calls SO a "service officer" (`work-order.service.ts:191-196`). F-012 → INCORRECT / P3. |
| D2 | May the invoice exceed the approved quotation (labour overrun)? | **Yes.** | F-032: current behaviour (labour × actual/estimated time) is accepted. Still recommended (P3): show the quoted vs billed variance on the invoice, and audit-log changes to `actualMinute`, since it affects the bill. F-032 → P3. |
| D3 | Credit notes and refund semantics | **Decide together with the accountant.** | F-034 stays open (P1) until the accountant defines the rules. Roadmap B5 is blocked on that meeting. |
| D4 | Are gaps in tax-invoice numbers acceptable? | **Yes.** | F-035: gaps accepted. Remaining item: compute the document-number year in Asia/Bangkok time. F-035 → P3. Roadmap C6 reduced to the timezone fix. |
| D5 | May work orders be deleted? | **Yes, deletion is allowed.** | F-022 stays P1: the endpoint is broken (always 500). The fix must look up by `workOrderNo` and must not destroy financial history. **Guard confirmed by owner 2026-12-09:** allow delete only when the work order has **no invoice, no payment/prepayment, no issued parts**. Release any reservations and cancel open part issues and quotations in the same transaction. Soft delete (`isDeleted`), as today. |
| D6 | Who records customer approval of a quotation, and what evidence? | **SO, ADM, MNG, SAL.** Keep the existing fields (approver name and approval channel). | F-031: enforce this role list for approve/reject (today any holder of `update:quotation` can approve). No new evidence fields. F-031 stays P2. |
| D7 | Who may register or update a customer's vehicle (intake)? | **SO, ADM, MNG, SAL.** | Change the role check in `customers-vehicle.service.ts:623-630` (today SO/ADM only). Apply the same list to customer create/update (see D8 proposal). New roadmap item B11. |
| D8 | Customer data visibility per role (PDPA) | **Proposal below confirmed by owner 2026-12-09.** | F-041, F-054 |
| D9 | Header discount when fewer parts are billed than quoted | **Proportional.** | F-036 becomes a confirmed defect: the invoice applies the full header discount today (`billing.service.ts:225-226`). F-036 → INCORRECT / P2. Proposed rule: header discount × (invoice subtotal before header discount ÷ quotation subtotal), rounded with `roundMoney`. |
| D10 | Multiple open work orders per vehicle | **Not allowed.** | F-025: add the rule. Reject work-order creation (including from an appointment) when the vehicle has a work order not in COMPLETED/CANCELLED. Enforce in the DB with a partial unique index on `vehicleId` for open statuses, so concurrent requests cannot both pass. |
| D11 | May an ADM manage other ADM accounts? | **No.** | F-005 target-role rule: **only SO may create, update, reset, change role of, or deactivate SO and ADM accounts.** ADM may manage MNG, ACC, SAL, STC, MEC only. |
| D12 | Who may mark a quotation VAT-exempt? | **A dedicated "mark VAT-exempt" action, for ACC, SO, ADM and MNG.** ACC gets no general quotation edit. | F-060. Code: check `exempt-vat:quotation` instead of role ACC. Policy: add `exempt-vat:quotation` to SO, ADM, MNG. |
| D13 | May SO approve additional problems (extra repairs)? | **Yes.** | F-061. Code: add SO to `ensureRepairApprover` (`task.service.ts:922-926`), ideally checking `manage:additional-problems`. |
| D14 | May ACC open the control centre? | **No.** | F-061. Code already denies. Policy: remove `view:operations` from ACC. |
| D15 | Which permission gates quotation approval? | **`approve:quotation`.** | F-031/F-061. Code: approve/reject endpoints require `approve:quotation` instead of `update:quotation`. Policy: `approve:quotation` held by exactly SO, ADM, MNG, SAL (D6). |
| D16 | Second-person approval (maker-checker) for invoice void and refunds? | **Yes.** | New F-063. Approvers: **SO, ADM, MNG** (confirmed 2026-12-09), and never the same user as the requester. |

## D8 proposal: customer data visibility (PDPA)

Principle: each role sees only what its job needs (data minimisation). Contact and tax data go to roles that serve or bill the customer.

| Data | SO | ADM | MNG | SAL | ACC | STC | MEC |
|---|---|---|---|---|---|---|---|
| Customer name | full | full | full | full | full | first name only | first name only |
| Phone | full | full | full | full | last 4 digits (e.g. `xxx-xxx-1234`) | hidden | hidden |
| Tax ID, billing address, branch no. | full | full | full | full | full (needed for tax invoices) | hidden | hidden |
| Licence plate, vehicle details | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Vehicle documents (registration book, ID images) | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| Invoice amounts, spending totals | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| Create / edit customer | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| Search customers by phone | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |

Supporting measures:

1. **Masking stays server-side**, extending the existing `sanitizeCustomerDataForRole` (`src/common/privacy/customer-data.util.ts`). Today ACC and STC lose the phone only. MEC also loses tax id, address and totals.
2. **No phone numbers in URLs.** Move `GET /crm/customers/:phoneNumber` to a lookup by customer id, or to a POST body (F-054).
3. **Access logging:** record reads of full customer detail and vehicle documents in the audit log. Today only changes are logged.
4. **Deletion requests (right to erasure):** anonymise name, phone and address on the customer and vehicle records. Keep the invoice `billingParty` snapshot, because tax records must be retained (Revenue Code: 5 years, up to 7 if extended).
5. **Retention:** define how long to keep audit logs and vehicle documents (proposal: audit logs 2 years, vehicle documents while the vehicle is active plus 1 year).

**Status:** **confirmed by owner 2026-12-09.** A quick legal or DPO check is still recommended before go-live.

**Policy alignment needed (from the `policies` data, see ROLE_PERMISSION_MATRIX.md and F-061):** remove `update:customer-crm` from ACC, add `view:customer-crm` and `update:customer-crm` to SO, and stop granting `view:customer-phone` to ACC (D8 shows ACC only the last 4 digits).
