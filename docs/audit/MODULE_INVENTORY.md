# Module Inventory

Source layout: `src/routes/<module>` (controller, service, DTOs, enums) → `src/repository/<entity>` (Mongoose schema and repository, all registered in one `RepositoryModule`) → MongoDB connection `autoservice`. Shared code lives in `src/common`. Authentication middleware is in `src/core`.

Endpoint counts include disabled endpoints. "Completeness" uses the gap classification. Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

## Platform and shared

| Component | Responsibility | Files | Notes |
|---|---|---|---|
| Bootstrap | Express body limits, request id, validation pipe, `/api` prefix, cookie parser, exception filter | `src/main.ts`, `src/app.module.ts` | No CORS, helmet, throttling, config validation, shutdown hooks (F-050, F-051) |
| Auth middleware | Reads `accessToken` cookie, verifies JWT, loads active user into `req.authUser` | `src/core/middleware/auth.middleware.ts` | Ignores token store (F-001). `CoreModule` is unused. |
| PermissionsGuard (global) | Requires every listed permission string on `user.permissions` | `src/common/permission/*` | Fails open when there is no decorator (F-010) |
| Response interceptor / exception filter | Envelope `{resultCode, resultSatatus, developerMessage, resultData}` / `{resultCode, resultStatus, developerMessage, data}` | `src/common/response/*`, `src/common/exceptions/*` | Typo and inconsistency (F-045). Status defaults to 400 (F-011). |
| AuditLogModule (global) | Interceptor logs every POST/PUT/PATCH/DELETE (actor, route, changed field names, outcome) | `src/common/audit/*`, `audit_logs` | COMPLETE |
| DocumentNoService | `PREFIX + year + 6-digit` sequence via atomic counters | `src/common/services/document-no.service.ts`, `counters` | Gaps on abort, server timezone (F-035) |
| Utilities | money rounding, pagination, sort pipe, privacy sanitiser, structured logger | `src/common/utils`, `pipes`, `privacy`, `logging` | Pagination lacks max (F-044) |

## Business modules

| Module | Business responsibility | Controllers (endpoints) | Main collections | Depends on | Completeness | Tests |
|---|---|---|---|---|---|---|
| **auth** | Login, refresh, logout | `auth` (3) | `users`, `token` | Users, Token repos | PARTIAL (F-001–F-004, F-055) | none |
| **user-management** | Create users/system owner, update, role/manager, status, reset password, profile, permissions | `users` (11) | `users`, `policies` | Policies repo | PARTIAL (F-005–F-009) | none |
| **menus** | Role-based menu list | `menu` (1) | `menus` | — | COMPLETE (simple) | none |
| **customer** | Customer master (phone-normalised unique) | `customers` (4) | `customers` | Customer repo | PARTIAL (F-041) | repo spec |
| **customer-crm** | Customer overview by phone | `crm/customers` (2) | aggregates customers, vehicles, work orders, invoices | CRM repo | PARTIAL (F-054) | repo spec |
| **vehicles-management** | Vehicle catalogue (brands/models), customer vehicles, overview, services, work orders, documents | `vehicles` (21) | `customersVehicle`, `vehicles`, `vehicleBrands`, `vehicleModels`, `vehicle_documents` | Customer, Work order, Invoice repos | PARTIAL (F-038–F-040, F-053) | customers-vehicle service spec |
| **products** | Product master, SKU generation, categories (tree), brands, compatible vehicles | `products` (15) | `products`, `productCategories`, `productBrands`, `skuCounters` | Stock service | PARTIAL (F-043, F-018) | none |
| **stock-management** | Stock balances, moving-average cost, adjust, movements, stock counts | `stock-management` (10, 4 disabled by design), `stock-management/stock-counts` (7) | `stocks`, `stock_movements`, `stock_counts` | Products repo, Accounting service | PARTIAL (F-013, F-015, F-017) | service spec, moving-average spec |
| **purchase-order** | Suppliers, PO create/approve/reject/receive/pay, lead time, incoming quantities, allocation to part issues | `purchase-orders` (12) | `purchase_orders`, `suppliers` | Stock, Part issue, Accounting | COMPLETE (role separation, idempotent) | service spec |
| **appointment** | Booking, check-in, create work order from appointment, pickup completion (closes WO) | `appointments` (7) | `appointments` | Work order service | COMPLETE | service spec |
| **work-order** | Work order lifecycle, advisor, inspections, status machine, delivery, service-history creation | `work-order` (8) | `work_orders`, `service_histories` | Task repo, Part issue repo, Invoice repo, Payment repo, Vehicle repo | PARTIAL (F-022–F-027) | service spec (1 failing), progress util spec |
| **quotation** | Quotation create/revise/submit/approve/reject/expire/update; PART/LABOR/SERVICE items; VAT | `quotation` (10) | `quotations` | Products, Work order service, Task repo | PARTIAL (F-028–F-031) | service spec |
| **quotation-preset** | Reusable quotation templates | `quotation-presets` (3) | `quotation_presets` | — | COMPLETE (simple) | none |
| **task** | Technician tasks, assignment, status/QC, additional problems (approve/reject), dependencies, group tasks | `task` (11) | `work_order_tasks` | Work order service, Quotation | COMPLETE (ownership enforced). See F-032 for `actualMinute` billing effect. | service spec |
| **part-issue** | Part requests against approved quotation, reserve, issue, return, cancel, availability | `part-issues` (9) | `part_issues` | Stock, Work order, Task, Quotation repo, Accounting | PARTIAL (F-019–F-021) | service spec |
| **billing** | Invoice from work order, payments, void, refunds, prepayments, customer credit, receipts/prints, ready-to-invoice list | `billing/invoices` (17), `billing/payments` (4) | `invoices`, `work_order_payments`, `customer_credits` | Quotation, Work order, Task services; Part issue, Customer repos; Accounting | PARTIAL (F-019, F-032–F-037) | service, controller, utils specs |
| **warranty-claim** | Claims against completed work, approve → warranty work order (billing-exempt), reject, close | `warranty-claims` (5) | `warranty_claims` | Work order service | COMPLETE | service and DTO specs |
| **operations** | Home dashboard, management control centre, trend, daily report, cash-drawer daily close | `operations` (5) | `daily_closings` (+ read-only aggregates) | Operations repo | COMPLETE | service spec, repo spec (1 failing) |
| **accounting** | Chart of accounts, activation with opening stock, manual journals, expenses (maker/checker, payments), period close, trial balance, P&L, balance sheet, tax-invoice profile | `accounting` (20) | `accounts`, `journal_entries`, `accounting_periods`, `accounting_settings`, `accounting_tax_invoice_profiles`, `expense_vouchers` | Stock repo, Document numbering | COMPLETE (ledger mechanics). Credit notes missing (F-034). | service spec |
| **platform-admin** | System status, audit logs, usage overview (SO only) | `platform` (3) | `audit_logs` + counts | AuditLogService, raw connection | COMPLETE. No public health endpoint (F-051). | none |

## Cross-module dependency map (service-level injection)

```
PartIssue ──▶ WorkOrderService, TaskService, StockManagementService, AccountingService, QuotationRepository
Billing   ──▶ QuotationService, WorkOrderService, TaskService, AccountingService, PartIssue/Invoice/Payment/Credit/Customer repos
Quotation ──▶ ProductsService, WorkOrderService, TaskRepository
Task      ──▶ WorkOrderService
Stock     ──▶ AccountingService, ProductsRepository
Products  ──▶ StockManagementService
PurchaseOrder ──▶ StockManagementService, PartIssueService, AccountingService
Appointment / WarrantyClaim ──▶ WorkOrderService
```

No `forwardRef` exists, and the application module graph has no circular imports. Services from other modules are injected directly rather than through narrower interfaces. That is acceptable at this size, but WorkOrderService and AccountingService are now hubs. Changes there have wide impact (see ARCHITECTURE_AUDIT.md).

## Collections without an owning route module

`counters`, `skuCounters` (numbering), `token` (auth), `policies` (permissions, data-managed), `menus` (data-managed), `audit_logs` (common), `service_histories` (written by work order, read by vehicles and billing).
