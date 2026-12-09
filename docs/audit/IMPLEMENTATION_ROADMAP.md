# Implementation Roadmap

Ordered by risk and dependency. Each item names its findings (see [GAP_ANALYSIS.md](GAP_ANALYSIS.md)), what it depends on, and whether an owner decision is needed first. Items inside a phase are listed in recommended order. Effort is a rough estimate: S ≤ 1 day, M 2–4 days, L 1–2 weeks.

**Before Phase A:** commit and push the 104 modified files and the untracked modules (accounting, purchase-order, platform-admin, audit-log, stock-count, specs). Today they exist only in one working copy. Fixes then apply to a known, recoverable baseline.

## Phase 0: Decisions (no code; unblocks later phases)

**Status 2026-12-09:** D1, D2, D4, D5, D6, D7 (intake), D8 (header discount and one open WO per vehicle) and the ADM-vs-ADM rule are **decided**. See [OWNER_DECISIONS.md](OWNER_DECISIONS.md). Still open: **D3** (credit notes, with the accountant) and the **PDPA visibility proposal** (awaiting owner confirmation). Effects on the items below:
- B3 shrinks to "show labour variance" (P3).
- C6 shrinks to the Bangkok-year fix.
- B2 implements guarded deletion.
- B6 adds the one-open-WO rule plus a partial unique index.
- B7 makes the header discount proportional.
- New **B12** (policy data, no code): add `view:customer-crm`, `update:customer-crm` to SO; remove `update:customer-crm`, `view:customer-phone`, `view:operations` from ACC; add `exempt-vat:quotation` to SO/ADM/MNG; ensure `approve:quotation` is held by SO/ADM/MNG/SAL. Do together with the matching code changes (D12, D13, D15) so nothing breaks in between.
- New **B13** (code): "mark VAT-exempt" action (F-060), SO in repair approver (D13), approve/reject gated by `approve:quotation` (D15), MEC ownership on part requests (F-062).
- New **C-item** F-063: maker-checker for invoice void and refunds (after F-034 credit-note decision).
- New **B11**: allow SO/ADM/MNG/SAL to register and update customer vehicles and customers, and enforce SO/ADM/MNG/SAL for quotation approve/reject.

| # | Decision | Blocks |
|---|---|---|
| D1 | Meaning of `SO` (System Owner vs Service Officer); need for a separate role (F-012) | A1, C1 |
| D2 | Labour-overrun billing policy (F-032) | B3 |
| D3 | Credit notes and refund semantics, with the accountant (F-034) | B5 |
| D4 | Whether work-order deletion is allowed (F-022) | B2 |
| D5 | Who may record quotation approval; evidence to store (F-031) | B4 |
| D6 | Tax-invoice number gaps acceptable? (F-035) | C6 |
| D7 | Who performs vehicle intake; customer data scope (F-041, role matrix #5) | C1 |
| D8 | Header discount on partial billing (F-036); multiple active WOs per vehicle (F-025) | B6, B7 |

## Phase A: Critical fixes

| # | Item | Findings | Depends on | Effort |
|---|---|---|---|---|
| A0 | Make the pipeline green: fix spec type error, 2 failing tests, ESLint config, stale e2e. Add CI build, type check, test, lint. | F-052 | — | S |
| A1 | Target-role rules for user reset, status and update (only SO manages SO) | F-005 | D1, A0 | S |
| A2 | Bill parts net of returns; block part returns after invoice | F-019 | A0 | S |
| A3 | Session lifecycle: authoritative token store in middleware, correct refresh verification, expiry and rotation, hashed tokens with TTL | F-001, F-002, F-055 | A0 | M |
| A4 | Upgrade vulnerable dependencies, remove TypeORM | F-048, F-049 | A0 (tests as safety net) | M |
| A5 | Login: generic error, inactive check, throttling on `/auth/*` | F-004 | — | S |

## Phase B: Business logic completion

| # | Item | Findings | Depends on | Effort |
|---|---|---|---|---|
| B1 | Single transactional work-order cancel: cancel part issues (release reservations), close pending quotations, require prepayment disposition | F-023, F-027 | A2 | M |
| B2 | Fix or remove work-order delete per decision | F-022 | D4, B1 | S |
| B3 | Implement labour-overrun policy in invoicing | F-032 | D2 | S |
| B4 | Quotation edit lock (DRAFT only), forbid workOrderId change, status-conditional approve/reject/update, `withTransaction`, reject expired on approval | F-028, F-029, F-030 | D5 | M |
| B5 | Credit-note document and ledger postings; refund semantics | F-034 | D3, A2 | L |
| B6 | Work-order create: validate vehicle first, transaction, active-WO rule; freeze edits after completion | F-025, F-026 | D8 | S |
| B7 | Header-discount rule | F-036 | D8 | S |
| B8 | Vehicle soft delete with history guard; ownership snapshot on work order and ownership history | F-038, F-040, F-042 | — | M |
| B9 | Product delete guards | F-043 | — | S |
| B10 | Mandatory idempotency keys for all money endpoints (with front end) | F-033 | — | S |

## Phase C: Security and data integrity

| # | Item | Findings | Depends on | Effort |
|---|---|---|---|---|
| C1 | Default-deny authentication guard with `@Public()`; consolidate role lists to `EUserRole`; resolve permissions from policies at request time | F-010, F-009, F-041 | D1, D7 | M |
| C2 | Map business codes to correct HTTP status (announce to front end) | F-011 | C1 | S |
| C3 | Unique indexes: users.publicId (and email if decided), (licensePlate, province); duplicate-cleanup script first | F-007, F-039 | — | S |
| C4 | Guarded stock primitives (availability in the update filter, check results, before/after from the updated doc); opening-stock movement | F-013, F-015 | — | M |
| C5 | Transactional part-issue creation | F-021 | C4 | S |
| C6 | Document numbers in the caller's session for tax documents; Bangkok year | F-035 | D6 | S |
| C7 | Server-side part snapshot (sku/name/price) on part issues | F-020 | — | S |
| C8 | Conditional work-order status writes | F-024 | B1 | S |
| C9 | Validate managerId; password policy; change-own-password; end sessions on reset | F-006, F-008 | A3 | M |
| C10 | CORS allow-list, helmet, per-route body limits, upload magic-byte check | F-050, F-053 | — | S |
| C11 | Shared regex escape plus keyword length cap; `ParseObjectIdPipe`; sort whitelist and 400 on bad sort; money `maxDecimalPlaces` | F-018, F-047, F-037, F-057 | — | S |
| C12 | Move customer CRM lookup off phone-in-URL | F-054 | front end | S |
| C13 | Pin JWT algorithm in verify | SECURITY_AUDIT.md | A3 | S |

## Phase D: Performance and scalability

| # | Item | Findings | Depends on | Effort |
|---|---|---|---|---|
| D-1 | `@Max(100)` page size | F-044 | — | S |
| D-2 | Batch task loading for work-order list and ready-to-invoice | F-058 | — | S |
| D-3 | Indexes: work_orders `{vehicleId, createdAt}`, `{status, updatedAt}`; quotations `{workOrderId, isLatest}`; token lookup; verify with `explain()` | PERFORMANCE_AUDIT.md #5 | C3 | S |
| D-4 | Fix stock list sort field | F-017 | — | S |

## Phase E: Testing and production readiness

| # | Item | Findings | Depends on | Effort |
|---|---|---|---|---|
| E1 | Tier-1 regression tests (write with or before Phase A/B fixes) | F-056 | A0 | M |
| E2 | Integration tests on a replica-set `mongodb-memory-server` (concurrency, unique indexes, rollback) | F-016, F-056 | C3, C4 | M |
| E3 | Config validation, `enableShutdownHooks`, public health/readiness, replica-set startup check, replace `console.*` | F-051, F-016 | — | S |
| E4 | Dockerfile, env documentation, seed scripts for `policies`/`menus`, README runbook | PRODUCTION_READINESS.md | E3 | M |
| E5 | Error monitoring and alerts; backup/PITR confirmation | PRODUCTION_READINESS.md | E4 | S |
| E6 | Permission matrix tests generated from routes | F-010 | C1 | M |
| E7 | e2e smoke of the full workflow | F-056 | E2 | M |
| E8 | `npm audit` gate in CI | F-048 | A4 | S |

## Phase F: Technical debt and maintainability

| # | Item | Findings | Effort |
|---|---|---|---|
| F1 | Unify response envelope (`resultStatus`), coordinated with front end | F-045 | S |
| F2 | Swagger/OpenAPI from DTOs | F-046 | M |
| F3 | Extract print rendering from BillingService; part-issue item mapper | F-058, F-057 | M |
| F4 | Remove no-op try/catch, dead code (`CoreModule`, `closeWorkOrder`, commented `issueStock`) | F-059, F-027 | S |
| F5 | Type financial records; reduce `any` in billing | ARCHITECTURE A8 | M |
| F6 | Plan REST-style route renames with a front-end release | F-046 | L |

## Dependency graph (critical path)

```
A0 ─┬─▶ A1 (needs D1)
    ├─▶ A2 ─▶ B1 ─▶ B2 (needs D4) ─▶ C8
    │        └─▶ B5 (needs D3)
    ├─▶ A3 ─▶ C9, C13
    ├─▶ A4 ─▶ E8
    └─▶ E1 ─▶ E2 (needs C3, C4) ─▶ E7
D1, D7 ─▶ C1 ─▶ C2, E6
C4 ─▶ C5
E3 ─▶ E4 ─▶ E5
```

Suggested sequencing: Phase 0 decisions in parallel with A0–A5 (about 2 weeks). Then B and C interleaved by module (about 3–4 weeks). D and E run alongside. F is opportunistic.
