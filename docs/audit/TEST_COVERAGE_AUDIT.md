# Test Coverage Audit

Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

## Commands run during the audit (read-only)

| Command | Result |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | **Fails: 1 error.** `src/routes/purchase-order/purchase-order.service.spec.ts(136,7): Type '"CASH"' is not assignable to type 'EPaymentMethod'` |
| `npx jest --silent` | **21/23 suites, 149/151 tests pass. 2 fail:** |
| | • `operations.repository.spec.ts`: "keeps scheduled appointments separate…". The mock chain lacks `.populate` (code added `.populate()` at `operations.repository.ts:180`). |
| | • `work-order.service.spec.ts`: "filters assigned orders before pagination…". The test expects one repository call. The (uncommitted) service now calls it twice with `myOnly`/assigned list. Either the test or the behaviour is out of date. |
| `npx eslint "src/**/*.ts"` (no `--fix`) | **Crashes before linting:** Prettier rejects `endOfLine: "off"` (set via the ESLint Prettier rule options in `eslint.config.mjs`; `.prettierrc` itself is valid). |
| `npm run test:e2e` | Not run (needs a database). By inspection it **cannot pass**: `test/app.e2e-spec.ts` expects `GET /` → `"Hello World!"`, which does not exist. |
| Coverage percentage | Not collected. Coverage % would mislead here (see below). |

No CI workflow runs any of these (`.github/workflows` contains only CodeQL and Discord notification), F-052.

## Existing tests (23 spec files)

| Area | Spec | What it actually verifies |
|---|---|---|
| Money utils | `common/utils/money.util.spec.ts` | Rounding and summing ✓ |
| Billing | `billing.service.spec.ts` (891 lines), `billing.utils.spec.ts`, `billing.controller.spec.ts` | Invoice building from quotation and issued parts, prepayment and credit allocation, idempotent replays, void and refund rules. **Good business-level tests.** |
| Accounting | `accounting.service.spec.ts` (404 lines) | Expense maker-checker, balance checks, period close |
| Purchase order | `purchase-order.service.spec.ts` | Role checks, receipt and payment idempotency |
| Quotation | `quotation.service.spec.ts` (415 lines) | Calculations, approval transitions |
| Task | `task.service.spec.ts` (555 lines) | Mechanic ownership, status machine, additional problems |
| Work order | `work-order.service.spec.ts` (459 lines), progress util | Transitions, delivery preconditions (1 failing) |
| Part issue | `part-issue.service.spec.ts` | Quotation linkage, reservation flow |
| Stock | `stock-management.service.spec.ts`, `moving-average.util.spec.ts` | Moving-average math, adjust guards |
| Appointment, warranty, operations, vehicles, customer/CRM repos, payments repo, service-history schema | 1 spec each | Main paths |

All service tests are **unit tests with mocked repositories**. None run against MongoDB, so transactions, unique indexes, `$inc` guards and concurrency are **untested**.

## Untested areas

| Area | Risk | Finding |
|---|---|---|
| Auth (login, refresh, revoke, middleware) | Both refresh and revoke defects would have been caught | F-001, F-002 |
| User management (target-role rules) | The P0 escalation | F-005 |
| PermissionsGuard and anonymous access | Fail-open design | F-010 |
| Products (SKU generation, delete guards) | — | F-043 |
| Customer controller/service | — | F-041 |
| Controllers (except billing) | Wiring, decorators, status codes | F-011 |
| Part return then invoice | **P0 billing defect** | F-019 |
| Work-order cancel and delete | Reservations leak; delete 500s | F-022, F-023 |
| Quotation edit while pending / workOrderId change | — | F-028 |
| Concurrency (double submit, parallel reserve, parallel approve/edit) | — | F-013, F-021, F-024, F-029, F-033 |
| Integration with a real replica set | Transactions only work there | F-016 |
| e2e smoke | None working | F-052 |

## Prioritised scenarios to add

**Tier 1 (protect money and stock; write before fixing the related defect):**
1. Issue 4 → return 1 → invoice bills 3. Return after invoice is rejected (F-019).
2. ADM cannot reset, deactivate or change role of SO. SO can (F-005).
3. Revoke, then the old cookie gives 401. Refresh after access expiry works. Refresh after refresh-expiry gives 401 (F-001, F-002).
4. Cancel a work order with reserved parts: `stocks.reserved` returns to its prior value (F-023).
5. Two payments with no key are rejected or deduplicated (F-033).
6. Invoice labour does not exceed the approved quotation under the chosen policy (F-032).

**Tier 2 (integration against `mongodb-memory-server` in replica-set mode):**
7. Parallel reserve of the last unit: exactly one succeeds. `available ≥ 0`.
8. Parallel invoice creation for one work order: one invoice.
9. Parallel quotation approve and edit: the approved document is unchanged.
10. Unique indexes: duplicate publicId, duplicate plate+province.
11. Aborted invoice transaction does not leave stock or allocation changes.

**Tier 3 (API contract and permissions):**
12. Every route without a cookie gives 401 (generated from the router).
13. Role matrix allow/deny per ROLE_PERMISSION_MATRIX.md.
14. Malformed ObjectId or sort gives 400, not 500.
15. Response envelope shape for success and error.

**Tier 4 (e2e smoke):** login → customer → vehicle → work order → quotation → approve → task → part issue → invoice → payment → pickup → service history.
