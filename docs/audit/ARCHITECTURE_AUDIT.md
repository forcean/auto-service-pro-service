# Architecture Audit

Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

## What works well (keep)

| Practice | Evidence |
|---|---|
| Clear Controller → Service → Repository layering; controllers stay thin | e.g. `src/routes/billing/billing.controller.ts`, `src/routes/part-issue/part-issue.controller.ts` |
| Repositories isolate Mongoose. Services do not touch models directly (except platform-admin counts). | `src/repository/*/*.repository.ts` |
| DTO validation is global and strict (`whitelist`, `forbidNonWhitelisted`), which blocks mass assignment | `src/common/pipes/app-validation.pipe.ts:10-17` |
| Money helpers are centralised (`roundMoney`, `sumMoney`, `multiplyMoney`, `toMinorUnits`) and used in quotation, billing and accounting | `src/common/utils/money.util.ts` |
| Business rules are expressed as explicit guards with domain error codes | e.g. `src/routes/work-order/services/work-order.service.ts:383-452` |
| Pure, unit-tested helpers extracted for billing and progress logic | `src/routes/billing/billing.utils.ts`, `src/routes/work-order/utils/work-order-progress.util.ts` |
| No circular module dependencies (`forwardRef` count = 0) | repository-wide grep |
| Cross-cutting audit logging via a global interceptor | `src/common/audit/audit-log.module.ts:12` |

## Issues

### A1. Authorization is spread across three mechanisms (F-010, F-012)
Permission strings via `@Permissions`, role sets in controllers (appointments, warranty claims), and role checks in services (accounting, purchase orders, operations, users, products). The same role lists are repeated as string literals in about 15 places, and some places use `EUserRole`, others raw `'ADM'`. Recommendation: authentication default-deny, permission strings as the single coarse gate, and service-level checks only for resource-specific rules (ownership, maker-checker, target-role).

### A2. Hub services with wide fan-in
`WorkOrderService` is injected by Part Issue, Billing, Quotation, Task, Appointment and Warranty Claim. `AccountingService` by Stock, Part Issue, Billing and Purchase Order. This is acceptable now, but:
- Billing reads work orders through `WorkOrderService.getWorkOrderById` **without a session** inside its transaction (`src/routes/billing/billing.service.ts:85-86`). Hub methods should accept an optional session consistently.
- Do not split these into micro-abstractions. Do make every hub read used inside a transaction session-aware.

### A3. Oversized services (F-058)
| File | Lines | Concern |
|---|---|---|
| `src/routes/billing/billing.service.ts` | 1,822 | Invoicing, payments, refunds, prepayments, credit, receipts **and HTML print rendering** (`:992-1150`, `:1585+`) |
| `src/routes/task/task.service.ts` | 1,160 | Task CRUD plus status machine plus additional-problem workflow |
| `src/routes/part-issue/service/part-issue.service.ts` | 914 | Acceptable. It is repetitive rather than multi-purpose (A4). |

Recommendation: move print rendering out of BillingService into a `BillingPrintService`. Consider splitting prepayment and customer-credit flows into their own provider. Do this only when those areas are next changed, not as a standalone refactor.

### A4. Duplication (F-057)
- `escapeRegex` has 5 private copies, and three repositories forgot it (F-018).
- The part-issue line mapper is copied 6 times in one file.
- The "available prepayment" formula (`amount − allocated − refunded − credited`) appears in both `billing.service.ts:242-246` and `work-order.service.ts:660-669`.
- Role-set literals are repeated (A1).

### A5. Error handling and response consistency (F-011, F-045)
- `BusinessException` always maps to HTTP 400, regardless of the 401x/403x/404x/409x code.
- Success and error envelopes use different key spellings and types.
- Domain codes are reused with different meanings (`4001` is used for validation, state conflicts and authorization-like failures).
- Many methods have no-op `try { … } catch (e) { throw e }` wrappers and `console.log` (F-059).

### A6. Transaction style is inconsistent
Some services use `session.withTransaction` (automatic retry on transient errors: billing, part issue, stock, accounting). Quotation uses manual `startTransaction/commitTransaction` (`src/routes/quotation/services/quotation.service.ts:427-524`), which **does not retry** on `TransientTransactionError` or write conflicts, so concurrent quotation operations fail rather than retry. Recommendation: standardise on `withTransaction`.

### A7. Asynchronous handling
- `bootstrap()` promise is not handled (`src/main.ts:36`).
- `Promise.all` usage was reviewed. It is used only for independent reads (list + count, dashboard aggregates), which is safe. No `Promise.all` over writes inside a transaction was found. Good.
- Sequential `await` inside loops in transactions (reserve/issue per line) is correct. Parallelising writes inside one session is not supported by MongoDB.

### A8. Type safety
`noImplicitAny: false` and 52 explicit `any` in billing (financial code). Interfaces import `ObjectId` from **typeorm** (F-049). Recommendation: type invoice, work-order and quotation records first, since that is where most money logic lives.

### A9. Dead or misleading code
`CoreModule` (imports a middleware as a module, never used), the commented-out `issueStock` path, `closeWorkOrder` endpoint that always throws, unused `cancelWorkOrder` (F-027), and the stock-repository writes to `updatedDt` that strict mode drops (F-017).

## Over-engineering check

No unnecessary abstraction layers were found. No generic base repository, CQRS or event bus is needed for the current scale. Recommendations above are limited to consolidation, not new layers.
