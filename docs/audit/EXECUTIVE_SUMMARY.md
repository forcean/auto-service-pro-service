# AutoServicePro Backend — Executive Summary

Audit date: 2026-12-09 · Scope: entire NestJS backend (≈35,000 lines, 20 route modules, 39 MongoDB collections, ≈200 endpoints). The audit covered the `develop` branch **including 104 uncommitted modified files and many untracked files**. No source code was changed. All findings are recorded with evidence in [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

> **Immediate housekeeping:** the accounting, purchase-order, platform-admin, audit-log and stock-count modules, plus most tests, are **untracked in git**. They exist only in this working copy. Commit and push them (on a feature branch) before starting any fixes.

## Overall health: **Not production-ready yet, but structurally sound**

The core garage workflow is implemented end to end and is better engineered than typical for its stage: Customer → Vehicle → Work Order → Quotation → Tasks → Part Issue → Invoice → Payment → Delivery → Service History. Money and stock operations mostly run inside MongoDB transactions. Invoices bill actual issued parts at approved quotation prices. Duplicate invoices are blocked by a unique index. A double-entry ledger with idempotent postings is wired into billing, stock and purchasing.

What blocks production is a short list of specific defects, not the architecture:

| Severity | Count | Theme |
|---|---|---|
| **P0** | 2 | An admin can take over the System Owner account (F-005). Returned parts are still billed to the customer (F-019). |
| **P1** | 17 | Session handling (logout and refresh do not work as intended), cancellation leaves stock reserved, vehicles hard-deleted with history, quotations editable after being sent, labour billed above the approved quote, no credit notes, vulnerable dependencies, red build and test pipeline, no production bootstrap (health, config, shutdown), replica-set requirement undocumented. |
| **P2** | 27 | Concurrency hardening, validation gaps, HTTP status codes, pagination limits, data uniqueness. |
| **P3** | 12 | Technical debt and cleanups. |

## Module status at a glance

| Status | Modules |
|---|---|
| Substantially complete | Billing (invoice, payment, void, prepayment, customer credit), Part Issue, Purchase Orders, Accounting ledger, Stock Count, Appointments, Warranty Claims, Operations dashboard / daily close, Task management |
| Partial | Auth (session lifecycle), User Management (role hierarchy, manager validation), Work Order (cancel/delete/edit locks), Quotation (edit control, expiry), Vehicles (delete, ownership history, uniqueness), Products (delete guards), Stock (primitive-level guards) |
| Missing | Credit notes, password self-service and policy, automated quotation expiry, health endpoint, API documentation, rate limiting, CI build/test gate, integration and e2e tests |

## Ten most important actions

1. **Fix SO takeover** — enforce target-role rules on reset, deactivate and update (F-005).
2. **Bill net of returns and block returns after invoicing** (F-019).
3. **Make the pipeline green and gate it in CI** — 1 type error, 2 failing tests, broken lint config, stale e2e (F-052).
4. **Fix session lifecycle** — revoke must invalidate, refresh must verify the refresh token and its expiry (F-001, F-002, F-055).
5. **Upgrade vulnerable dependencies, remove TypeORM** (F-048, F-049).
6. **Single cancel use-case for work orders** that releases reservations and handles prepayments. Fix or remove delete (F-022, F-023).
7. **Lock quotations once sent** — edits only in DRAFT, no workOrderId changes, status-conditional writes (F-028, F-029).
8. **Decide and enforce the labour-overrun policy** (F-032) and **make idempotency keys mandatory for money** (F-033).
9. **Soft-delete vehicles and add uniqueness indexes** (F-038, F-039, F-007).
10. **Production bootstrap** — config validation, health endpoint, shutdown hooks, rate limiting, replica-set check, Dockerfile (F-016, F-050, F-051, F-004).

## Decisions needed from the owner

> **Update 2026-12-09:** most of these are now answered. See [OWNER_DECISIONS.md](OWNER_DECISIONS.md). Still open: credit notes (with the accountant). The PDPA table and the delete guard were confirmed. After reviewing the `policies` data, F-060 to F-062 were added. D12 to D16 (VAT exemption, SO approves additional problems, ACC denied control centre, `approve:quotation`, maker-checker for void/refund) added F-063. Revised counts: 62 findings, P0 2 · P1 15 · P2 31 · P3 14.

1. **What does `SO` mean?** The code treats it as *System Owner* (full platform power). The brief calls it *Service Officer*. If both exist, a new role code is needed (F-012).
2. **Labour overrun:** may the invoice exceed the approved quotation when actual time exceeds the estimate? (F-032)
3. **Corrections after payment:** adopt credit notes (ใบลดหนี้)? What should a refund mean in the ledger? (F-034, accountant input)
4. **Document numbering:** are gaps in tax-invoice numbers acceptable? (F-035, accountant input)
5. **Work-order deletion:** allowed at all, or cancellation only? (F-022)
6. **Who records customer approval of quotations,** and what evidence is stored? (F-031)
7. **Customer data visibility** per role (PDPA scope) (F-041).
8. **Header discount** on partially-billed quotations: fixed or proportional? (F-036)
9. **Admin vs Admin:** may an ADM modify, reset or deactivate another ADM? (F-005)
10. **Multiple active work orders per vehicle:** allowed? (F-025)
11. **Vehicle intake:** only SO/ADM can register or update a customer's vehicle today, so front-desk roles cannot complete intake alone. Which roles should? (ROLE_PERMISSION_MATRIX.md #5)

## Report index

| Document | Content |
|---|---|
| [MODULE_INVENTORY.md](MODULE_INVENTORY.md) | Every module: responsibility, collections, dependencies, endpoints, completeness, tests |
| [ARCHITECTURE_AUDIT.md](ARCHITECTURE_AUDIT.md) | Layering, DI, duplication, error/response consistency |
| [DATABASE_AUDIT.md](DATABASE_AUDIT.md) | Schemas, indexes, atomicity, where transactions are and aren't needed |
| [API_AUDIT.md](API_AUDIT.md) | Validation, pagination, status codes, naming |
| [ROLE_PERMISSION_MATRIX.md](ROLE_PERMISSION_MATRIX.md) | Actual enforcement per route and role |
| [BUSINESS_WORKFLOW_AUDIT.md](BUSINESS_WORKFLOW_AUDIT.md) | Ten end-to-end flows traced |
| [SECURITY_AUDIT.md](SECURITY_AUDIT.md) | Vulnerabilities by severity |
| [PERFORMANCE_AUDIT.md](PERFORMANCE_AUDIT.md) | N+1, unbounded queries, indexes |
| [TEST_COVERAGE_AUDIT.md](TEST_COVERAGE_AUDIT.md) | Test results and missing scenarios |
| [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) | Deploy and operations checklist |
| [GAP_ANALYSIS.md](GAP_ANALYSIS.md) | **Master finding register (all evidence)** |
| [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md) | Phased, dependency-ordered plan |
