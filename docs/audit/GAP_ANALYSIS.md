# Gap Analysis — Master Finding Register

Audit date: 2026-12-09 · Branch: `develop` (HEAD `dad4481`) **plus 104 uncommitted modified files (+8,172 / −956 lines) and a large set of untracked files that are not in git at all**. The untracked set includes the entire accounting, purchase-order, platform-admin, audit-log and stock-count modules, the customer-credit, supplier and money utilities, and most spec files. All evidence refers to the working tree at audit time. Line numbers can move once this work is committed. **Until it is committed and pushed, those modules exist only on one machine.**

This register is the single source of truth. The other audit documents summarise these findings by area and refer to them by ID.

## Classification key

| Classification | Meaning |
|---|---|
| COMPLETE | Implemented correctly, with evidence |
| PARTIAL | Implemented but missing important behaviour |
| MISSING | Required functionality does not exist |
| INCORRECT | Exists but behaves wrongly (confirmed defect) |
| RISK | Potential technical, security or business risk (not a confirmed defect today) |
| NOT_APPLICABLE | Not relevant to this repository |

| Priority | Meaning |
|---|---|
| P0 | Critical security, data loss or financial integrity issue |
| P1 | Essential functionality or major business workflow issue |
| P2 | Important improvement |
| P3 | Optimisation or technical debt |

**Confirmed defect vs. risk.** A finding classified INCORRECT was traced through the code path and fails as described. RISK means the code permits a bad outcome under conditions (concurrency, configuration, future change) that were not reproduced at runtime. "Needs owner decision" marks findings where the right behaviour is a business choice.

## Summary

| Priority | Count | IDs |
|---|---|---|
| P0 | 2 | F-005, F-019 |
| P1 | 15 | F-001, F-002, F-004, F-010, F-016, F-022, F-023, F-028, F-033, F-034, F-038, F-048, F-051, F-052, F-056 |
| P2 | 31 | F-003, F-006, F-007, F-008, F-009, F-011, F-013, F-015, F-018, F-020, F-021, F-024, F-025, F-026, F-029, F-030, F-031, F-036, F-039, F-040, F-043, F-044, F-045, F-047, F-050, F-053, F-055, F-060, F-061, F-062, F-063 |
| P3 | 14 | F-012, F-017, F-027, F-032, F-035, F-037, F-041, F-042, F-046, F-049, F-054, F-057, F-058, F-059 |
| **Total** | **62** | IDs F-001 to F-063. F-014 was merged into F-013 during the audit and is not used. |

By classification: INCORRECT 22 · MISSING 9 · PARTIAL 4 · RISK 27.

**Revised 2026-12-09 after owner decisions** ([OWNER_DECISIONS.md](OWNER_DECISIONS.md)):
- F-012 P1 → P3: SO = System Owner confirmed; only a misleading message remains.
- F-032 P1 → P3: labour overrun accepted.
- F-035 P2 → P3: numbering gaps accepted.
- F-036 P3 → P2 and RISK → INCORRECT: proportional discount required.
- Scope changed for F-005, F-022, F-025, F-031, F-041.

---

## Authentication and session management

### F-001 — Logout does not revoke the access token
- **Module:** Auth / Core middleware
- **Classification:** INCORRECT · **Priority:** P1
- **Problem:** `POST /api/auth/revoke` deletes the token row, but the auth middleware only checks the JWT signature and the user's `activeFlag`. It never looks at the token store. A copied or stolen access token stays valid for up to one hour after logout.
- **Evidence:** `src/core/middleware/auth.middleware.ts:14-23` (verify plus user lookup only); `src/routes/auth/auth.service.ts:122-124`; `src/repository/token/token.repository.ts:34-36`.
- **Business impact:** A shared workstation (front desk, workshop tablet) stays usable after logout.
- **Technical impact:** The token collection is write-only from a security standpoint.
- **Recommended solution:** In the middleware, also require that the token exists in `token` (or keep a denylist keyed by `jti`). Index `token.accessToken`.
- **Dependencies:** F-002, F-055.
- **Status 2026-12-09:** FIXED. The middleware also requires the access token to belong to a live session in `token` (indexed hash lookup) and pins HS256. Logout deletes the session by access or refresh cookie, so it also works after the access token expired. Tests: `auth.middleware.spec.ts`.
- **Suggested tests:** Log in, revoke, then call a protected route with the old cookie: expect 401.

### F-002 — Refresh flow validates the wrong token and never expires
- **Module:** Auth
- **Classification:** INCORRECT · **Priority:** P1
- **Problem:** `createNewAccessToken` verifies the access token with `JWT_SECRET`, which fails with `TokenExpiredError` once the access token has expired, the exact moment a refresh is needed. The refresh token is never verified with `JWT_REFRESH_SECRET`. `refreshTokenExpiresDt` is copied forward but never compared with now. The refresh token is not rotated. Net effect: refresh only works while the access token is still valid. A client that refreshes every hour keeps a session forever, regardless of the 7-day refresh lifetime.
- **Evidence:** `src/routes/auth/auth.service.ts:84-114`; `src/repository/token/token.repository.ts:20-27`.
- **Business impact:** Users are logged out unexpectedly, or sessions never end.
- **Technical impact:** `JWT_REFRESH_SECRET` is effectively unused for verification.
- **Recommended solution:** Verify the refresh token with the refresh secret. Look it up by refresh token. Reject if it is past `refreshTokenExpiresDt`. Rotate on each use. Allow an expired access token in the request.
- **Dependencies:** F-001.
- **Status 2026-12-09:** FIXED. Refresh verifies the refresh token with `JWT_REFRESH_SECRET` (HS256 only), reads it from the body or the httpOnly cookie, needs no access token, and rotates both tokens in one atomic update. The session still ends 7 days after login. Unknown, reused, revoked or expired refresh tokens get `4014` (HTTP 401). Tests: `auth.service.spec.ts`.
- **Suggested tests:** Refresh after the access token expires: expect success. Refresh after the refresh token expires: expect 401. Reuse a rotated refresh token: expect 401.

### F-003 — Tokens returned in the JSON body despite httpOnly cookies
- **Module:** Auth
- **Classification:** RISK · **Priority:** P2
- **Problem:** Login and refresh set httpOnly cookies but also return `accessToken`/`refreshToken` in the body, and refresh requires both in the body. Front-end JavaScript must therefore hold the tokens, which cancels the XSS protection of httpOnly cookies.
- **Evidence:** `src/routes/auth/auth.controller.ts:29-43, 54-73`; `src/routes/auth/dtos/token.dto.ts`.
- **Business impact:** Account takeover if any XSS exists in the front end.
- **Technical impact:** Two parallel token transport mechanisms.
- **Recommended solution:** Read the refresh token from the cookie. Stop returning tokens in the body (coordinate with the front end, since this changes the API contract).
- **Dependencies:** F-002.
- **Suggested tests:** The login response body contains no token. Refresh works with cookies only.

### F-004 — Login allows user enumeration and unlimited guessing
- **Module:** Auth
- **Classification:** RISK · **Priority:** P1
- **Problem:** Unknown users get `4040 User not found`, wrong passwords get `4010 Invalid password`. There is no rate limiting, lockout or delay. Deactivated users still receive tokens (the middleware rejects them later).
- **Evidence:** `src/routes/auth/auth.service.ts:26-35`; no throttler anywhere (`grep Throttler|rateLimit` returns no matches).
- **Business impact:** Staff accounts can be brute-forced over the internet.
- **Technical impact:** No protection layer at all.
- **Recommended solution:** Return one generic error. Add `@nestjs/throttler` (or a reverse-proxy limit) on `/api/auth/*`. Reject inactive users at login.
- **Dependencies:** F-050.
- **Status 2026-12-09:** FIXED. One answer (`4010`, HTTP 401) for unknown user, wrong password and inactive account; bcrypt always runs so timing does not reveal accounts. `@nestjs/throttler` on `/auth/*`: 20 requests per minute per IP, login 5 per minute. `TRUST_PROXY` env for deployments behind a proxy. Tests: `auth.service.spec.ts`, `auth.controller.spec.ts`. Throttle counters are in memory, so the limit is per instance.
- **Suggested tests:** The unknown-user and wrong-password responses are identical. The N+1th attempt within the window gets 429. An inactive user gets 401.

## User management and authorization

### F-005 — Admin can take over System Owner accounts (privilege escalation)
- **Module:** User management
- **Classification:** INCORRECT · **Priority:** P0
- **Problem:** `resetPassword`, `setUserActiveStatus` and `updateUserByUserId` check only the **actor's** role (ADM or SO). They never check the **target's** role. An ADM can reset an SO's password and log in as SO, deactivate other SOs (down to the last one), or change an SO's role/manager. Only assigning the role `SO` is blocked.
- **Evidence:** `src/routes/user-management/user-manage.service.ts:253-278` (reset), `:88-105` (status), `:151-194` (update).
- **Business impact:** The highest-privilege account (platform status, audit logs, user creation) can be captured by any admin.
- **Technical impact:** The role hierarchy is not enforced.
- **Recommended solution:** Add a target-role rule. **Owner decision D11:** only SO may create, update, reset, change role of, or deactivate **SO and ADM** accounts. ADM manages MNG, ACC, SAL, STC, MEC only.
- **Dependencies:** none (D1 and D11 decided).
- **Status 2026-12-09:** FIXED. Target-role rule in `user-manage.service.ts` (`assertCanManageRole`, `assertCanUpdateUser`) applied to create, update, reset, activate/deactivate. ADM may still edit own name/email/phone. Tests: `user-manage.service.spec.ts`.
- **Suggested tests:** ADM resets an SO password: expect 403. ADM resets another ADM: expect 403. ADM deactivates an SO: expect 403. ADM promotes a user to ADM: expect 403. SO resets an ADM: OK. ADM resets a MEC: OK.

### F-006 — `managerId` is never validated
- **Module:** User management
- **Classification:** MISSING · **Priority:** P2
- **Problem:** `managerId` is any string. Nothing checks that the user exists, is active or has a manager role, that it isn't the user themselves, or that it doesn't form a cycle. The list filter uses it as an unescaped `$regex`.
- **Evidence:** `src/routes/user-management/dtos/user-manage.dto.ts:35-37, 62-64`; `src/routes/user-management/user-manage.service.ts:163-186`; `src/repository/users/users.repository.ts:127-129`.
- **Business impact:** Broken reporting lines. Manager-based views show wrong or empty data.
- **Technical impact:** Orphaned references and possible regex errors or ReDoS.
- **Recommended solution:** Validate that it is an ObjectId, exists, is active and has an allowed manager role (owner decision: MNG only, or ADM too). Reject self-reference. Use exact match in the filter.
- **Dependencies:** none.
- **Suggested tests:** Nonexistent id gives 400. Mechanic as manager gives 400. Self as manager gives 400.
- **Status 2026-12-14:** FIXED. `managerId` must be an ObjectId (DTO) for an active SO, ADM or MNG user, not the user themselves, and not a line that leads back to them. Existing stored values are not checked.

### F-007 — No database uniqueness for `publicId` (login id) or email
- **Module:** User management
- **Classification:** RISK · **Priority:** P2
- **Problem:** Uniqueness is a read-then-insert check in the service. The schema has no unique index. Email duplicates are not checked at all (see the TODO comment).
- **Evidence:** `src/repository/users/users.schema.ts:13-20`; `src/routes/user-management/user-manage.service.ts:26-29, 180`.
- **Business impact:** Two accounts with one login id: login picks an arbitrary one.
- **Technical impact:** Race-prone.
- **Recommended solution:** Add a unique index on `publicId` (and on email if it must be unique). Check for existing duplicates before building the index.
- **Status 2026-12-11:** FIXED in code (C3) for `publicId`: unique index `uniq_user_public_id`; a concurrent duplicate insert answers `4090` instead of "failed to create user". Email stays non-unique until the owner decides. **Before deploy:** run `scripts/indexes/2026-12-11-unique-indexes.mongosh.js` (dry run, then `APPLY = true`).
- **Dependencies:** a data-cleanup script.
- **Suggested tests:** Concurrent register with the same publicId: exactly one succeeds.

### F-008 — No password policy, no self-service password change, reset does not end sessions
- **Module:** User management
- **Classification:** MISSING · **Priority:** P2
- **Problem:** Passwords only need `IsNotEmpty`. There is no endpoint for a user to change their own password. An admin reset does not invalidate existing tokens.
- **Evidence:** `src/routes/user-management/dtos/user-manage.dto.ts:10-12`; `src/routes/user-management/user-manage.service.ts:253-278`; controller has no change-password route.
- **Business impact:** Weak credentials. A compromised session survives a reset.
- **Technical impact:** —
- **Recommended solution:** Minimum length and complexity rule, change-own-password endpoint, and on reset delete the user's token rows (once F-001 makes them authoritative).
- **Dependencies:** F-001.
- **Suggested tests:** Short password gives 400. After reset, the old token gives 401.
- **Status 2026-12-14:** FIXED. New passwords need 8–72 characters with a letter and a digit (register, reset, change); login still accepts older passwords. `PATCH /users/profile/password` lets a user change their own password and ends their other sessions. An admin reset ends every session of the user.

### F-009 — Permissions are copied onto each user and go stale
- **Module:** Authorization
- **Classification:** RISK · **Priority:** P2
- **Problem:** Role permissions are copied from `policies` into `users.permissions` at create or role change. The guard reads the copy. Editing a policy does not affect existing users until each user calls `PATCH /users/update/userPermissions`, which refreshes only the caller.
- **Evidence:** `src/routes/user-management/user-manage.service.ts:33-39, 280-294`; `src/common/permission/permission.guard.ts:34-40`.
- **Business impact:** Revoking a permission from a role does not take effect.
- **Technical impact:** Two sources of truth.
- **Recommended solution:** Resolve permissions from `policies` by role at request time (cache briefly), or bulk-update users when a policy changes.
- **Status 2026-12-11:** FIXED in code. `AuthMiddleware` sets `authUser.permissions` from the role's policy on every request through `RolePermissionsService` (30-second cache per role, failed reads not cached, a role without a policy gets no permissions). `GET /users/permissions` returns the same live list. A policy change reaches signed-in users within 30 seconds, without logging in again. `users.permissions` and `PATCH /users/update/userPermissions` remain but no longer affect authorization.
- **Dependencies:** F-010.
- **Suggested tests:** Remove a permission from a policy: the next request from that role gets 403.

### F-010 — Authorization fails open and uses three different mechanisms
- **Module:** Core / Authorization
- **Classification:** RISK · **Priority:** P1
- **Problem:** The global `PermissionsGuard` returns `true` for any route without `@Permissions(...)` (including `@Permissions()` with no arguments). Protection then depends on each handler remembering to check `authUser` or each service checking roles. Three patterns coexist: permission strings, controller role sets (appointments, warranty), and service role checks (accounting, purchase orders, operations). A route-by-route scan found **no currently unauthenticated business route** (only `/auth/*` is public). But any new route is public by default.
- **Evidence:** `src/common/permission/permission.guard.ts:22-25`; examples: `src/routes/accounting/accounting.controller.ts:14-104` (no decorators, checks in `accounting.service.ts:672-683`), `src/routes/purchase-order/purchase-order.service.ts:383-387`, `src/routes/appointment/appointment.controller.ts:30-31`.
- **Business impact:** One forgotten check exposes data. Role responsibilities can't be audited from one place.
- **Technical impact:** Duplicated role lists. Permission strings and role lists can disagree.
- **Recommended solution:** Make authentication default-deny (a global guard requiring `authUser`, with an explicit `@Public()` for auth routes). Standardise on one mechanism (permission strings from `policies`) and keep service-level checks only for resource ownership rules.
- **Status 2026-12-11:** PARTIAL. Authentication is default-deny: a global `AuthenticationGuard` (before `PermissionsGuard`) answers 401 with resultCode `4013` when no session user exists, and `@Public()` opens a route. Only `POST /auth/login`, `/auth/refresh` and `/auth/revoke` are public; `src/common/auth/public-routes.spec.ts` scans every controller and fails on any other public route. Role checks now use `EUserRole` everywhere (`AuthUser.role` is typed `EUserRole`; the unused duplicate `ERoleUser` enum is removed). Still open: one authorization mechanism. Role lists in services (accounting, purchase orders, stock counts, appointments, products) remain and should move to permission strings once the policies hold matching entries.
- **Dependencies:** F-009, F-011, F-012.
- **Suggested tests:** A test that boots the app and calls every route without a cookie: all except `/auth/login`, `/auth/refresh` return 401.

### F-011 — Business errors always return HTTP 400
- **Module:** Common / Exceptions
- **Classification:** INCORRECT · **Priority:** P2
- **Problem:** `BusinessException` defaults to `HttpStatus.BAD_REQUEST`. Codes such as `4013` (no auth user), `4030` (forbidden), `4040` (not found) and `4090` (conflict) are sent with HTTP 400. The exception filter logs security events only for real 401/403, so role denials raised as `BusinessException('4030')` are not logged as security events.
- **Evidence:** `src/common/exceptions/business.exception.ts:7`; `src/common/exceptions/http-exception.filter.ts:20-40`.
- **Business impact:** Denied-access attempts are invisible in security monitoring.
- **Technical impact:** Clients and proxies cannot rely on status codes. Retries and alerts misbehave.
- **Recommended solution:** Derive the HTTP status from the result code prefix (401x→401, 403x→403, 404x→404, 409x→409), keeping `resultCode` unchanged so the front end is not broken.
- **Dependencies:** none (status-code change must be announced to front end).
- **Suggested tests:** Role-denied request returns 403 and emits `security_access_denied`.
- **Status 2026-12-11:** FIXED (C2). When the caller gives no status, `BusinessException` now derives one from the result code:
  - 403x → 403, 404x → 404, 409x → 409.
  - 4013 → 401. The rest of the 401x family stays 400, because 4011 and 4012 are also used for failed writes ("Failed to create user", "Failed to delete product"), and a 401 there would make the front end log the user out.
  - Everything else stays 400, including the 500x "failed to …" codes. Whether those should be 500 is a separate decision.
  - An explicit status still wins, and `resultCode` in the body is unchanged.
  - **Front end:** these codes now arrive with non-400 statuses, so handlers that only expect 400 must also handle 401/403/404/409. Most affected: 4013 (110 call sites), 4040–4042 and 4090/4091.
  - Tests: `src/common/exceptions/business.exception.spec.ts`.

### F-012 — Meaning of role `SO` is inconsistent
- **Module:** Authorization / Business
- **Classification:** INCORRECT · **Priority:** P3 (was RISK/P1) · **Decided D1: SO = System Owner, highest privilege. No Service Officer role exists.** The only remaining defect is the misleading "service officer" wording in `validateAdvisor`.
- **Problem:** The audit brief defines `SO` as *Service Officer*. The code defines `SO` as `EUserRole.SystemOwner`, gives it platform powers (status, audit logs, overview), and blocks normal creation of SO users. Yet `validateAdvisor` describes SO as a "service officer" eligible to be a work-order advisor.
- **Evidence:** `src/common/dto/roles.enum.ts:2`; `src/routes/platform-admin/platform-admin.controller.ts:120-123`; `src/routes/user-management/user-manage.service.ts:22-24`; `src/routes/work-order/services/work-order.service.ts:191-196`.
- **Business impact:** If real service officers are given `SO`, they receive full platform-owner power. If not, there is no service-officer role at all.
- **Technical impact:** Every role list that includes `SO` must be re-reviewed once this is decided.
- **Recommended solution:** Owner decides. If both roles are needed, add a distinct code (for example `SVO` for service officer) and keep `SO` for system owner.
- **Dependencies:** F-005, F-010, ROLE_PERMISSION_MATRIX.md.
- **Status 2026-12-14:** FIXED. D1 settled the meaning (SO = System Owner); the last "service officer" wording, in `validateAdvisor`, now reads "Advisor must be an active admin, manager or system owner". The rule itself is unchanged. Test: `work-order.service.spec.ts`.
- **Suggested tests:** Covered by the role matrix tests after the decision.

## Inventory

### F-013 — Reservation primitives are not safe on their own
- **Module:** Stock
- **Classification:** RISK · **Priority:** P2
- **Problem:** `reserveStock` reads stock, checks `available`, then calls `increaseReserved`, which has **no** `quantity - reserved >= n` guard, and ignores its boolean result. `decreaseStock` only checks `quantity >= n` and ignores reservations. `releaseReservation` ignores the result of `decreaseReserved`. Movement `beforeQty`/`afterQty` come from the earlier read. Today every caller runs inside a MongoDB transaction (part issue, PO receipt, stock count), where a write conflict aborts and retries the loser, so no over-reservation was found. Any future caller without a session can drive `available` negative.
- **Evidence:** `src/repository/stock/stock.repository.ts:298-387`; `src/routes/stock-management/stock-management.service.ts:413-488, 548-605, 649-663`.
- **Business impact:** Potential overselling of parts and negative availability.
- **Technical impact:** The invariant `available = quantity − reserved ≥ 0` is enforced by convention, not by the database.
- **Recommended solution:** Put the guard in the update filter (`$expr: { $gte: [{ $subtract: ['$quantity','$reserved'] }, n] }`). Check every update's result and throw on 0 modified. Compute before/after from the updated document (`findOneAndUpdate` with `new: true`).
- **Status 2026-12-11:** FIXED in code (C4). Every stock primitive checks its invariant in the update filter and returns the balance after the update (`findOneAndUpdate`, `new: true`), or null when refused: reserve and direct issue need `quantity − reserved ≥ n`; release and consume need `reserved ≥ n`; a count adjustment needs `reserved ≤ counted` (new `setCountedQuantity`, returns the balance before). The service throws on null (`4002` insufficient stock, `4003` reservation too small, `4001` count below reservations) and takes movement before/after from the database result, not the earlier read.
- **Dependencies:** none.
- **Suggested tests:** Two concurrent reserves for the last unit without a transaction: exactly one succeeds. A movement record matches the final balance.

### F-015 — Initial stock at product creation has no movement record
- **Module:** Products / Stock
- **Classification:** INCORRECT · **Priority:** P2
- **Problem:** When accounting is not active, `createProduct` with `stockInfo.quantity > 0` creates a stock balance via `createStock`, which writes no stock movement. The movement ledger then does not add up to the balance.
- **Evidence:** `src/routes/products/products.service.ts:122-131`; `src/routes/stock-management/stock-management.service.ts:107-130`.
- **Business impact:** Stock history cannot explain the opening quantity. Audits and reconciliations fail.
- **Technical impact:** Balance and ledger diverge.
- **Recommended solution:** Write an `OPENING`/`RECEIVE` movement when a stock record is created with quantity > 0, or force zero-quantity creation always.
- **Status 2026-12-11:** FIXED in code (C4). Creating a stock record with quantity > 0 writes a RECEIVE movement (reference `INITIAL_STOCK`, 0 → quantity, unit cost = average cost) in the same session. A new record always starts with `reserved: 0`; reservations come only from part issues.
- **Dependencies:** none.
- **Suggested tests:** Create a product with quantity 10: one movement with afterQty 10 exists.

### F-016 — Transactions require a MongoDB replica set; not documented or checked
- **Module:** Infrastructure
- **Classification:** RISK · **Priority:** P1
- **Problem:** Stock, part issue, billing, quotation, accounting and purchase orders all use `session.withTransaction` / `startTransaction`. MongoDB rejects transactions on a standalone server. Nothing in config, README or startup checks this.
- **Evidence:** for example `src/routes/stock-management/stock-management.service.ts:180-191`; `src/routes/billing/billing.service.ts:81-84`; `src/routes/part-issue/service/part-issue.service.ts:148-153`.
- **Business impact:** Every money and stock operation fails if production is deployed to a single-node MongoDB.
- **Technical impact:** Deployment blocker.
- **Recommended solution:** Document the replica-set requirement (Atlas or a 1-node replica set is fine). Fail fast at startup if `hello.setName` is absent.
- **Status 2026-12-11:** FIXED in code (E3). `MongoTopologyCheck` runs MongoDB `hello` at startup and refuses to start unless the server is a replica set member (`setName`) or a mongos router. `MONGO_ALLOW_STANDALONE=true` downgrades this to a warning for local work and is rejected when `NODE_ENV=production`. Still open: documenting the requirement in a README (E4) and an integration test on a replica set (E2).
- **Dependencies:** F-051.
- **Suggested tests:** Integration test against a replica-set container (`mongodb-memory-server` replSet).

### F-017 — Stock list sorts by a field that is never stored
- **Module:** Stock
- **Classification:** INCORRECT · **Priority:** P3
- **Problem:** `getStocks` sorts by `updatedDt`, and updates `$set: { updatedDt }`. The schema uses `timestamps: true` (`updatedAt`) and has no `updatedDt` path, so Mongoose strict mode drops it. The sort order is effectively arbitrary.
- **Evidence:** `src/repository/stock/stock.repository.ts:192-194, 260-264`; `src/repository/stock/stock.schema.ts:14-17`.
- **Business impact:** The stock list order looks random.
- **Technical impact:** Dead writes.
- **Recommended solution:** Sort by `updatedAt`. Remove the `updatedDt` writes.
- **Dependencies:** none.
- **Status 2026-12-14:** FIXED (D-4). `getStocks` sorts by `updatedAt` (with `_id` as tie-break). The dead `updatedDt` and `createdDt` writes are removed from `stock.repository.ts`; Mongoose timestamps keep `createdAt`/`updatedAt`. Tests: `test/integration/stock-list-order.int-spec.ts`.
- **Suggested tests:** The most recently changed stock appears first.

## Part issue

### F-019 — Returned parts are still billed; returns allowed after invoicing
- **Module:** Part issue / Billing
- **Classification:** INCORRECT · **Priority:** P0
- **Problem:** `returnIssuedParts` puts parts back in stock and increments `returnedQty`, but `aggregateBillableIssuedParts` (used to build the invoice) sums `issuedQty` only and ignores `returnedQty`. `returnIssuedParts` also does not check work-order status or whether an invoice exists. Parts returned before invoicing are billed to the customer. Parts returned after invoicing change stock and cost of goods sold but not the invoice.
- **Evidence:** `src/routes/billing/billing.utils.ts:25-57`; `src/routes/billing/billing.service.ts:148-151`; `src/routes/part-issue/service/part-issue.service.ts:446-511` (no work-order/invoice check).
- **Business impact:** The customer is overcharged for parts they did not receive, and the invoice no longer agrees with stock.
- **Technical impact:** Stock, COGS journal and invoice disagree.
- **Recommended solution:** Bill `issuedQty − returnedQty`. Block returns once the work order has an invoice (or route them through a credit-note flow, F-034). Apply the same net quantity in `getQuotationPartAvailability`.
- **Dependencies:** F-034.
- **Status 2026-12-09:** FIXED. Invoice bills `issuedQty − returnedQty`; a fully returned part is skipped without blocking the invoice. Returns are rejected while the work order has a non-void invoice. Quotation availability frees returned quantity (new `returnedQty` field in the response, additive). Tests: `billing.utils.spec.ts`, `part-issue.service.spec.ts`.
- **Suggested tests:** Issue 4, return 1, invoice: billed quantity is 3. Return after invoice: rejected.

### F-020 — Part-issue line data trusted from the client
- **Module:** Part issue
- **Classification:** INCORRECT · **Priority:** P2
- **Problem:** `createIssue` stores `sku`, `productName` and `unitPrice` exactly as sent. `productId` is not checked against the product catalogue. The invoice uses `actual.description` (the part-issue `productName`) as the tax-invoice line description.
- **Evidence:** `src/routes/part-issue/service/part-issue.service.ts:106-118`; `src/routes/billing/billing.service.ts:175`.
- **Business impact:** An incorrect or tampered description can appear on a tax invoice.
- **Technical impact:** Denormalised data that is not validated.
- **Recommended solution:** Look up the product by `productId` and snapshot `sku`/`name` server-side. Take `unitPrice` from the quotation line. Use the quotation description on invoices.
- **Dependencies:** none.
- **Suggested tests:** Send a mismatched sku/productName: stored values come from the product.
- **Status 2026-12-11:** FIXED (C7).
  - `createIssue` loads the products in the transaction (`ProductsRepository.getProductSnapshotsByIds`) and copies `sku`/`productName` from the catalogue. An unknown or deleted product is refused with 4040.
  - `unitPrice` is the approved quotation's price. It is 0 for billing-exempt work and for complimentary additional parts.
  - The DTO still accepts `sku`, `productName` and `unitPrice` so current clients keep working, but ignores them.
  - Invoices now prefer the quotation line description over the part-issue name.
  - Part issues created before this change keep the values they were stored with.
  - Tests:
    - Unit: tampered values are replaced, and an unknown product gives 4040.
    - Invoice: uses the quotation description.
    - Integration: the stored snapshot on a real database.

### F-021 — Part-issue creation is not transactional
- **Module:** Part issue
- **Classification:** RISK · **Priority:** P2
- **Problem:** The quotation-remaining-quantity check and the insert are separate steps with no session. Two concurrent requests can each pass the check and together exceed the approved quotation quantity. Invoicing later caps billed parts at the quoted quantity, so the surplus is issued but not billed.
- **Evidence:** `src/routes/part-issue/service/part-issue.service.ts:93-131, 762-772`.
- **Business impact:** Parts consumed beyond the approved quotation without being billed.
- **Technical impact:** TOCTOU (time-of-check to time-of-use) race.
- **Recommended solution:** Run validation and insert in one transaction that also writes a per-work-order "requested quantity" counter (or the quotation document), so concurrent creates conflict.
- **Status 2026-12-11:** FIXED in code (C5). `createIssue` runs in one transaction: it loads the work order, bumps its new `partIssueRevision` counter, then reads the quotation and existing issues and inserts the issue, all in the session. Two concurrent creations for one work order both write that counter, so the second hits a write conflict, is retried by `withTransaction`, and then sees the first issue in its quantity check (`4009`). The mechanic task check stays outside the session (not part of the quantity invariant). Needs a replica set, like every other transaction (F-016).
- **Dependencies:** none.
- **Suggested tests:** Two concurrent creates for the full remaining quantity: one fails.

## Work orders

### F-022 — Deleting a work order always fails, and would be unguarded if fixed
- **Module:** Work order
- **Classification:** INCORRECT · **Priority:** P1
- **Problem:** `deleteWorkOrder(workOrderNo)` calls `softDelete(workOrderNo)`, which runs `findByIdAndUpdate(id)`. A work order number is not an ObjectId, so Mongoose throws a CastError and the endpoint returns 500. If the cast were fixed, there is still no check for status, invoices, payments, part issues or reservations.
- **Evidence:** `src/routes/work-order/services/work-order.service.ts:309-327`; `src/repository/work-order/work-order.repository.ts:290-301`.
- **Business impact:** The feature does not work. A naive fix would allow deleting financial history.
- **Technical impact:** 500 errors.
- **Recommended solution:** **Owner decision D5: deletion is allowed.** Look up by `workOrderNo`. Allow only when there is no invoice, no payment/prepayment and no issued parts (guard to be confirmed). In the same transaction, release reservations and cancel open part issues and quotations. Keep it a soft delete.
- **Dependencies:** F-023 (shared cleanup logic).
- **Status 2026-12-09:** FIXED. Looks up by `workOrderNo` in one transaction. Refused with `4090` (HTTP 409) for a completed order, or when any part was ever issued, any invoice exists (including voided), or any prepayment was recorded; the message points to cancelling instead. Otherwise the same cleanup as cancel runs (open part issues and reservations, unapproved quotations), then soft delete and vehicle status sync. Tests: `work-order.service.spec.ts`.
- **Suggested tests:** Delete an OPEN empty work order: OK. Delete one with a prepayment: 409.

### F-023 — Cancelling a work order does no cleanup
- **Module:** Work order
- **Classification:** INCORRECT · **Priority:** P1
- **Problem:** Cancellation goes through the generic `PATCH /work-order/:no/status` with `CANCELLED`. `updateStatus` only validates the transition table. It does not cancel open part issues, release reserved stock, handle prepayments, or cancel pending quotations. The dedicated `cancelWorkOrder` method exists but is never called. After a cancel: reserved stock stays reserved indefinitely, prepayments stay held, and the vehicle shows `CANCELLED` status. (Invoiced work orders cannot be cancelled, because `READY_DELIVERY` has no outgoing transitions, which is correct.)
- **Evidence:** `src/routes/work-order/services/work-order.service.ts:200-268, 383-452, 763-796` (`cancelWorkOrder` unused, as grep shows no callers).
- **Business impact:** Phantom stock shortages and customer money held with no prompt to refund.
- **Technical impact:** Orphaned reservations.
- **Recommended solution:** One cancel use-case inside a transaction: reject if any part was issued (or require return first), cancel part issues (release reservations), cancel or expire open quotations, and require prepayment disposition, mirroring the delivery checks at `work-order.service.ts:650-672`.
- **Dependencies:** F-019, F-034.
- **Status 2026-12-09:** FIXED. `PATCH /work-order/:no/status` with `CANCELLED` now runs `cancelWorkOrder` in one transaction. Refused (`4009`) while parts are issued and not returned, an invoice is active, or a prepayment is not refunded or credited. Otherwise open part issues are cancelled with their reservations released, DRAFT/WAITING_APPROVAL/PENDING_APPROVAL quotations are cancelled, and the vehicle status is synced. Tests: `work-order.service.spec.ts` (cancel).
- **Suggested tests:** Reserve 2 units then cancel the work order: stock reserved goes back to 0. Cancel with a prepayment: blocked or refunded.

### F-024 — Work-order status writes are not conditional on the current status
- **Module:** Work order
- **Classification:** RISK · **Priority:** P2
- **Problem:** `updateStatus` validates against a status read earlier, then writes with `findByIdAndUpdate(id, { status })` and no expected-status filter. Concurrent transitions (for example QC approve and cancel) can both pass validation.
- **Evidence:** `src/repository/work-order/work-order.repository.ts:172-186`; `src/routes/work-order/services/work-order.service.ts:206-245`.
- **Business impact:** Invalid status sequences under concurrent use.
- **Technical impact:** Race condition.
- **Recommended solution:** Filter on `{ _id, status: currentStatus }` and treat a null result as 409.
- **Dependencies:** none.
- **Status 2026-12-14:** FIXED (C8). `WorkOrderRepository.updateStatus` writes with the filter `{ _id, status: <status the caller validated>, isDeleted: false }`; status changes and cancellations answer 4090 (HTTP 409) "Work order <no> status changed; refresh and retry" when another request changed it first. Tests: `work-order.service.spec.ts`, `test/integration/work-order-status.int-spec.ts`.
- **Suggested tests:** Two concurrent transitions from the same state: one gets 409.

### F-025 — Work-order creation can leave an orphan record
- **Module:** Work order
- **Classification:** INCORRECT · **Priority:** P2
- **Problem:** `POST /work-order` calls `createWorkOrder` without a session. The work order is inserted first, and only then does `syncVehicleStatus` discover a missing vehicle and throw `5007`. The work order remains with a dangling `vehicleId`. There is also no check for an existing active work order on the same vehicle.
- **Evidence:** `src/routes/work-order/work-order.controller.ts:38-53`; `src/routes/work-order/services/work-order.service.ts:54-95`.
- **Business impact:** Ghost work orders and duplicate active jobs per car.
- **Technical impact:** Referential integrity.
- **Recommended solution:** Validate the vehicle before the insert and wrap create and vehicle-status sync in one transaction. **Owner decision D10: only one open work order per vehicle.** Reject creation (including from appointments) when the vehicle has a work order not COMPLETED/CANCELLED. Back this with a partial unique index on `vehicleId` for open statuses, so concurrent requests cannot both succeed.
- **Status 2026-12-09:** FIXED. `createWorkOrder` runs in one transaction (its own, or the caller's session from appointments and warranty claims). It checks the vehicle first (4040, HTTP 404, nothing inserted) and refuses a vehicle that already has an open work order (4090, HTTP 409, with the open work-order number). The partial unique index `uniq_open_work_order_per_vehicle` on `vehicleId` (open statuses, `isDeleted: false`) stops concurrent requests, and its duplicate-key error is mapped to 409. The index needs MongoDB 6.0 or newer, and it is not built while the data already has duplicate open work orders: check before deploying. The work-order number is still generated outside the transaction, so a failed create skips a number.
- **Dependencies:** F-016.
- **Suggested tests:** Create with an unknown vehicle: 404 and no work-order row.

### F-026 — Work-order details editable after completion or cancellation
- **Module:** Work order
- **Classification:** PARTIAL · **Priority:** P2
- **Problem:** `updateWorkOrder` has no status check, so a COMPLETED or CANCELLED work order can still have mileage, diagnosis, inspections and advisor changed. It writes `updatedBy: user.id` where the rest of the codebase uses `publicId`.
- **Evidence:** `src/routes/work-order/services/work-order.service.ts:153-177`; `src/repository/work-order/work-order.repository.ts:122-126`.
- **Business impact:** Historical records (mileage on the invoice or service history) can be altered.
- **Technical impact:** Inconsistent audit fields.
- **Recommended solution:** Freeze edits after COMPLETED/CANCELLED (or allow only a note field). Use `publicId` consistently.
- **Status 2026-12-09:** FIXED for the freeze. `updateWorkOrder` refuses COMPLETED and CANCELLED work orders (4090, HTTP 409), and the write also filters out closed statuses, so an order that closes during the edit is not changed. `updatedBy` was **not** switched to `publicId`: in the work-order schema it is an ObjectId reference to users, so `user.id` is correct there. The mix with the string `diagnosisUpdatedBy`/`inspectionDataUpdatedBy` fields is a schema-wide question for later.
- **Dependencies:** none.
- **Suggested tests:** PATCH on a completed work order: 409.

### F-027 — Dead endpoint and dead code in the work-order module
- **Module:** Work order
- **Classification:** INCORRECT · **Priority:** P3
- **Problem:** `POST /work-order/:no/close` always throws (closure happens through pickup appointments). `cancelWorkOrder` is unused.
- **Evidence:** `src/routes/work-order/work-order.controller.ts:129-144`; `src/routes/work-order/services/work-order.service.ts:540-549, 763-796`.
- **Business impact:** Confusing API.
- **Technical impact:** Maintenance noise.
- **Recommended solution:** Remove or document as deprecated (after front-end confirmation).
- **Status 2026-12-14:** FIXED. `cancelWorkOrder` is used (F-023). `POST /work-order/:no/close`, which always threw, is removed: the front end never called it, and work orders close through the vehicle-pickup appointment.
- **Dependencies:** F-023 (reuse `cancelWorkOrder`).
- **Suggested tests:** n/a.

## Quotations

### F-028 — Quotations can be changed after the customer saw them, or moved to another work order
- **Module:** Quotation
- **Classification:** INCORRECT · **Priority:** P1
- **Problem:** `updateQuotation` allows editing while `PENDING_APPROVAL`, without sending it back to DRAFT. It accepts `payload.workOrderId` and writes it, so a quotation can be re-pointed at a different work order. It reads the quotation **outside** the transaction session, and the repository update has no status filter, so an update racing an approval can overwrite an `APPROVED` quotation.
- **Evidence:** `src/routes/quotation/services/quotation.service.ts:818-893` (read at `:828-829` without session; `workOrderId` at `:859`); `src/repository/quotation/quotation.repository.ts:~318-330` (`findByIdAndUpdate` by id only).
- **Business impact:** The customer approves one price and a different one is stored. A quotation could be attached to another customer's job.
- **Technical impact:** No revision control on pending quotations.
- **Recommended solution:** Allow edits only in DRAFT (pending gets a new revision, which `createRevision` already supports). Ignore or forbid changing `workOrderId`. Read inside the session and filter writes by `{ _id, status }`.
- **Status 2026-12-09:** FIXED. Only DRAFT quotations can be edited (otherwise 4090, HTTP 409; a pending quotation is changed through a revision). A different `workOrderId` is refused with 400 and the repository no longer writes the field. The quotation is read inside the session and the write is filtered by `{ _id, status: DRAFT }`; if the status changed in between, the call returns 409.
- **Dependencies:** none.
- **Suggested tests:** Edit a PENDING quotation: 409. Change workOrderId: 400. Concurrent approve and edit: the approved quotation stays unchanged.

### F-029 — Approve and reject writes are not status-conditional
- **Module:** Quotation
- **Classification:** RISK · **Priority:** P2
- **Problem:** `approveQuotation`/`rejectQuotation` repository calls are `findByIdAndUpdate` by id only. `rejectQuotation` reads outside its session.
- **Evidence:** `src/repository/quotation/quotation.repository.ts:~164-170, ~287-295`; `src/routes/quotation/services/quotation.service.ts:791`.
- **Business impact:** A quotation could be both approved and rejected by concurrent users.
- **Technical impact:** Race condition.
- **Recommended solution:** Filter by `status: PENDING_APPROVAL, isLatest: true`.
- **Status 2026-12-09:** FIXED. Approve and reject write with the filter `{ _id, status: PENDING_APPROVAL, isLatest: true }`; the losing request gets 4090 (HTTP 409). Reject now reads inside its session and also requires the latest version.
- **Dependencies:** F-028.
- **Suggested tests:** Concurrent approve and reject: exactly one wins.

### F-030 — Quotation expiry is manual only
- **Module:** Quotation
- **Classification:** PARTIAL · **Priority:** P2
- **Problem:** Expiry runs only when someone calls `PATCH /quotation/expire` (permission `system:quotation`). There is no scheduler (`@nestjs/schedule` is not installed). Approval does not re-check `validUntil`.
- **Evidence:** `src/routes/quotation/quotation.controller.ts:129-137`; `src/repository/quotation/quotation.repository.ts:~191-205`; `package.json` (no scheduler).
- **Business impact:** Expired prices can be approved.
- **Technical impact:** —
- **Recommended solution:** Reject approval when `validUntil < now`, and add a scheduled job (or an external cron that calls the endpoint).
- **Status 2026-12-14:** FIXED. Approval is refused with 4090 (HTTP 409) once `validUntil` has passed. `QuotationExpiryScheduler` marks overdue quotations awaiting approval as EXPIRED at startup and every 15 minutes (idempotent, safe with several instances); `PATCH /quotation/expire` stays for a manual run. Tests: `quotation-expiry.scheduler.spec.ts`.
- **Dependencies:** none.
- **Suggested tests:** Approving an expired quotation: 409.

### F-031 — Approval uses the same permission as editing
- **Module:** Quotation
- **Classification:** RISK · **Priority:** P2 · **Needs owner decision**
- **Problem:** Submit, approve, reject and edit all require `update:quotation`. The user who prepares a quotation can record the customer's approval. Nothing records how the customer approved (signature, channel).
- **Evidence:** `src/routes/quotation/quotation.controller.ts:57-110, 188-200`.
- **Business impact:** Disputes about what the customer agreed to.
- **Technical impact:** —
- **Recommended solution:** **Owner decision D6:** only SO, ADM, MNG, SAL may record approval or rejection. Keep the existing evidence fields (approver name and channel), with no new fields. Enforce the role list in the approve and reject paths.
- **Status 2026-12-09:** FIXED in code (D6, D15). `PATCH /quotation/:no/approve` and `/reject` require `approve:quotation` instead of `update:quotation`. **Needs a policy update in the database before deploy:** grant `approve:quotation` to SO, ADM, MNG and SAL (today SAL lacks it, so SAL would lose approval). Users must log in again to pick up the new permission (F-009).
- **Dependencies:** F-010.
- **Suggested tests:** Role without approve permission gets 403.

## Billing and payments

### F-032 — Invoice labour can exceed the approved quotation
- **Module:** Billing
- **Classification:** RISK · **Priority:** P3 (was P1) · **Decided D2: the invoice may exceed the approved quotation. Current behaviour accepted.** Remaining recommendation: show the quoted vs billed labour variance on the invoice, and audit-log changes to `actualMinute`.
- **Problem:** Invoice LABOR quantity = quoted quantity × (Σ actual minutes ÷ Σ estimated minutes). If the work takes twice as long, the customer is billed twice the approved labour, with no re-approval. Mechanics can set `actualMinute` on their own tasks. Line discounts scale with the same factor.
- **Evidence:** `src/routes/billing/billing.service.ts:117, 190-210`; `src/routes/billing/billing.utils.ts:59-71`; `src/routes/task/task.service.ts:141` (mechanic may edit `actualMinute`).
- **Business impact:** Customer disputes and possible consumer-protection exposure. A mechanic's time entry changes the bill.
- **Technical impact:** Invoice total is not bounded by the approved quotation.
- **Recommended solution:** Owner decision: bill as quoted (cap the factor at 1), or require an additional quotation for overruns. At minimum, cap at the approved amount and surface the variance.
- **Dependencies:** F-028.
- **Suggested tests:** actual = 2 × estimate: labour billed does not exceed quoted (under the chosen policy).

### F-033 — Payments without an idempotency key can be recorded twice
- **Module:** Billing
- **Classification:** RISK · **Priority:** P1
- **Problem:** `idempotencyKey` is optional on payments, refunds and credit transfers. A double-click or network retry of a partial payment creates two payments (only the outstanding-balance guard limits it).
- **Evidence:** `src/routes/billing/dtos/billing.dto.ts:25-28, 52-55, 70-73`; `src/repository/invoice/invoice.repository.ts:128-137`.
- **Business impact:** Cash drawer and receivables are wrong. A customer receives two receipts.
- **Technical impact:** —
- **Recommended solution:** Make `idempotencyKey` required for all money-moving endpoints (front-end change: generate a UUID per submit).
- **Status 2026-12-11:** FIXED in code (B10). `idempotencyKey` (UUID) is required on every money or stock request: invoice payments, work-order prepayments, refund requests, customer credit transfers, journal entries, purchase-order receipts and purchase-order payments (expense vouchers and expense payments already required it). A refund run on approval uses the key `billing-approval:<request id>`, so retrying an approval cannot post it twice. **Front end must send a new UUID per submit and reuse it on retry**; requests without one now get 400.
- **Dependencies:** front end.
- **Suggested tests:** Same request twice with no key: 400. Same key twice: one payment.

### F-034 — No credit note; a refund re-opens the receivable
- **Module:** Billing / Accounting
- **Classification:** MISSING · **Priority:** P1 · **D3: to be defined together with the accountant (pending)**
- **Problem:** An invoice with any direct payment cannot be voided. The only path is a refund, which posts Dr 1200 (Accounts Receivable) / Cr Cash and moves the invoice back to `PARTIALLY_PAID`/`ISSUED`. Revenue and VAT stay as invoiced, and the customer appears to owe the money again. There is no credit note to reduce an issued tax invoice.
- **Evidence:** `src/routes/billing/billing.service.ts:841-848` (void blocked), `:895-972` (refund journal at `:937-945`).
- **Business impact:** Wrong revenue/VAT reporting after goodwill refunds or billing corrections, and false receivables.
- **Technical impact:** The ledger cannot represent common corrections.
- **Recommended solution:** Add a credit-note document (Thai tax: ใบลดหนี้) that reverses revenue and VAT proportionally, then refunds against it. Keep the existing refund for payment reversals.
- **Dependencies:** F-019.
- **Suggested tests:** Credit note of 100 on a paid invoice: revenue −100, VAT reversed, refund 100, AR = 0.

### F-035 — Document numbers have gaps and use server-local year
- **Module:** Common / Document numbering
- **Classification:** RISK · **Priority:** P3 (was P2) · **Decided D4: numbering gaps are acceptable.** Remaining item: compute the year in Asia/Bangkok.
- **Problem:** `DocumentNoService.generate` increments the counter outside the caller's transaction. Any aborted invoice or payment transaction leaves a gap. The year comes from `new Date().getFullYear()` (server timezone), not Asia/Bangkok, so 00:00–07:00 on 1 January (Bangkok time) can still carry last year's prefix on a UTC server.
- **Evidence:** `src/common/services/document-no.service.ts:13-19`; `src/repository/counters/counter.repository.ts:14-31`; callers such as `src/routes/billing/billing.service.ts:262-264`.
- **Business impact:** Tax-invoice numbering gaps may need explanation during a Revenue Department audit.
- **Technical impact:** —
- **Recommended solution:** Pass the session into the counter update for tax documents, and compute the year in Asia/Bangkok.
- **Dependencies:** F-016.
- **Status 2026-12-14:** FIXED for the remaining item (C6). `DocumentNoService.generate` takes the year from `businessYear()`, the calendar year in Asia/Bangkok, so a number issued at 01:30 on 1 January Bangkok time carries the new year on a UTC server. Gaps stay accepted (D4). Tests: `document-no.service.spec.ts`.
- **Suggested tests:** Abort an invoice transaction: the next invoice number has no gap.

### F-036 — Header discount is not prorated when fewer parts are billed
- **Module:** Billing
- **Classification:** INCORRECT · **Priority:** P2 (was RISK/P3) · **Decided D9: the header discount must be proportional.** Current behaviour violates the decision.
- **Problem:** The invoice applies the quotation's full header `discountAmount` even when the billed parts quantity is lower than quoted. Line discounts are prorated.
- **Evidence:** `src/routes/billing/billing.service.ts:165-168, 225-226`.
- **Business impact:** The discount can be large relative to a smaller invoice.
- **Technical impact:** —
- **Recommended solution:** Decide whether the header discount is fixed or proportional. Document it.
- **Status 2026-12-09:** FIXED (D9). `createInvoice` uses `prorateHeaderDiscount` in `billing.utils.ts`: header discount × (invoice subtotal ÷ quotation subtotal), rounded to satang. The share is capped at 1, so a labour overrun never raises the discount above what was quoted, and the discount never exceeds the invoice subtotal. Invoices already issued are not recalculated.
- **Dependencies:** F-032.
- **Suggested tests:** Under the chosen rule.

### F-037 — Money amounts accept more than 2 decimals
- **Module:** Billing
- **Classification:** RISK · **Priority:** P3
- **Problem:** Payment and refund `amount` use `@IsNumber() @Min(0.01)` with no decimal limit. `paidAmount` is rounded with `toFixed(2)` while the payment line and journal use the raw value.
- **Evidence:** `src/routes/billing/dtos/billing.dto.ts:30-32, 57-59`; `src/routes/billing/billing.service.ts:1353-1355, 1376-1379`.
- **Business impact:** Satang rounding differences between receipt and ledger.
- **Technical impact:** —
- **Recommended solution:** `@IsNumber({ maxDecimalPlaces: 2 })` on every money field. Reuse `money.util`.
- **Dependencies:** none.
- **Status 2026-12-14:** FIXED (C11). `@IsNumber({ maxDecimalPlaces: 2 })` on billing payment, refund and credit amounts, quotation line price and discounts, quotation presets and product cost/retail/wholesale (accounting and purchase orders already had it). The client rounds the invoice balance it proposes. Test: `billing-money.dto.spec.ts`.
- **Suggested tests:** amount 10.005 gives 400.

## Customers and vehicles

### F-038 — Vehicles are hard-deleted even with history
- **Module:** Vehicles
- **Classification:** INCORRECT · **Priority:** P1
- **Problem:** Deleting a vehicle runs `deleteOne({ licensePlate, province })` with no check for work orders, invoices, appointments, warranty claims or service history. Those documents keep a `vehicleId` that no longer resolves.
- **Evidence:** `src/repository/customers-vehicle/customers-vehicle.repository.ts:80-89`; `src/routes/vehicles-management/services/customers-vehicle.service.ts:140-175`.
- **Business impact:** Loss of service history. Work-order and invoice screens break for that car.
- **Technical impact:** Orphaned references (the platform overview even counts `isDeleted` on this collection, which never exists).
- **Recommended solution:** Soft delete (deactivate). Block if any work order exists.
- **Status 2026-12-11:** FIXED in code (B8). Delete is a soft delete (`isDeleted`, `deletedAt`, `deletedBy`) and answers 409 (`4090`) when the vehicle has a non-deleted work order or service history. Deleted vehicles are hidden from lookup by plate, update, the vehicle list, the dashboard, the customer's vehicle list, and work-order creation (`existsById`). Joins from old documents still resolve. A deleted plate can be registered again, so the F-039 unique index must be partial on `isDeleted: false`. Remaining gap: the history check and the soft delete are not one transaction, so a work order opened in the same instant can slip through.
- **Dependencies:** F-040.
- **Suggested tests:** Delete a vehicle with a work order: 409, and the record still exists.

### F-039 — No database uniqueness for licence plate + province (or VIN)
- **Module:** Vehicles
- **Classification:** RISK · **Priority:** P2
- **Problem:** Duplicate detection is read-then-insert. There is no unique compound index on `(licensePlate, province)`, and no VIN uniqueness. Province is correctly part of the lookup.
- **Evidence:** `src/repository/customers-vehicle/customers-vehicle.schema.ts:72-76` (no index); `src/routes/vehicles-management/services/customers-vehicle.service.ts:43-51`.
- **Business impact:** Duplicate car records split the service history.
- **Technical impact:** Race-prone.
- **Recommended solution:** Unique index on normalised `(licensePlate, province)`. Check for existing duplicates first. Decide on VIN uniqueness.
- **Status 2026-12-11:** FIXED in code (C3). Unique index `uniq_active_vehicle_plate` on `(licensePlate, province)` for vehicles with `isDeleted: false`, so a deleted plate can be registered again (F-038). Plate keys are normalised on write and lookup (plate trimmed, province trimmed and upper-cased). A duplicate on create or update answers 409 (`4090`), the same as the existing pre-check, which now also uses HTTP 409. VIN stays non-unique until the owner decides. **Before deploy:** run `scripts/indexes/2026-12-11-unique-indexes.mongosh.js`: it reports duplicates (with the work-order count of each copy), and with `APPLY = true` backfills `isDeleted: false` on legacy rows, normalises plate keys and builds both indexes; it changes nothing while duplicates remain.
- **Dependencies:** a data-cleanup script.
- **Suggested tests:** Concurrent creates with the same plate: one succeeds.

### F-040 — No vehicle ownership history
- **Module:** Vehicles / Customers
- **Classification:** PARTIAL · **Priority:** P2
- **Problem:** A vehicle stores only its current `customerId` plus owner snapshot fields. Changing the owner overwrites them. Work orders reach the customer through the vehicle, so old work orders now show the new owner. Invoices are protected by their `billingParty` snapshot.
- **Evidence:** `src/repository/customers-vehicle/customers-vehicle.schema.ts:48-70`; `src/routes/vehicles-management/services/customers-vehicle.service.ts:106-130`; invoice snapshot at `src/routes/billing/billing.service.ts:303-314`.
- **Business impact:** Previous owners' jobs appear under the new owner, which is a privacy issue.
- **Technical impact:** —
- **Recommended solution:** Snapshot `customerId` on the work order at creation, and keep an ownership-history array.
- **Status 2026-12-11:** FIXED in code (B8). A new work order stores `ownerSnapshot` (customer id, name, phone, billing fields) from the vehicle at creation. Work-order detail, list and billing reads show that owner once the vehicle's `customerId` differs; while the owner is unchanged they show live vehicle data. Invoices and customer-credit carry-forward therefore bill the owner the job was opened for. Changing a vehicle's owner appends the outgoing owner to `ownershipHistory` (`until`, `changedBy`). Not covered: work orders created before this change (no snapshot), and joins in tasks, payments and operations, which still read the vehicle's current owner.
- **Dependencies:** none.
- **Suggested tests:** Change owner: an old work order still shows the old customer.

### F-041 — Customer records readable and creatable by every role
- **Module:** Customers
- **Classification:** RISK · **Priority:** P3 · **Needs owner decision**
- **Problem:** `GET/POST /customers` require only authentication. Phones are masked for non-front-office roles, and mechanics lose tax data, but names and records are visible to all roles, and any role (including MEC, STC, ACC) may create customers.
- **Evidence:** `src/routes/customer/customer.controller.ts:19-45`; `src/common/privacy/customer-data.util.ts:1-25`.
- **Business impact:** Privacy (PDPA) exposure is broader than needed.
- **Technical impact:** —
- **Recommended solution:** **Decision D7:** customer and vehicle create/update limited to SO, ADM, MNG, SAL. The read scope proposal (PDPA) is in [OWNER_DECISIONS.md](OWNER_DECISIONS.md#d8-proposal-customer-data-visibility-pdpa) and awaits confirmation.
- **Status 2026-12-09:** PARTIAL. Write side done (D7): customer create/update and customer-vehicle create, update and document upload are limited to SO, ADM, MNG, SAL by `assertIntakeRole` (`src/common/permission/intake-roles.ts`); other roles get 4030. Vehicle delete and document delete stay SO/ADM. Customer update still also needs `update:customer-crm`, which SO lacks in the policies (see F-061). The read scope (D8 PDPA table) is not done yet.
- **Status 2026-12-09 (read side):** FIXED per the D8 table. `sanitizeCustomerDataForRole` now applies a per-role policy: SO/ADM/MNG/SAL full; ACC phone masked to `xxx-xxx-1234`, tax data and amounts kept; STC/MEC first name only, no phone, tax data or invoice/spending amounts (MEC also loses `customerId`); unknown roles get the most restricted view. Phone search is ignored for ACC/STC/MEC in customer, CRM and vehicle lists. Vehicle documents (list and content) are refused for ACC/STC/MEC (403). Reads of customer detail, CRM detail, vehicle detail and vehicle documents are written to the audit log via `@AuditRead()`. Still open from D8: anonymisation on erasure requests and retention periods (measures 4 and 5).
- **Dependencies:** F-010.
- **Suggested tests:** MEC POST /customers gives 403 (if decided).

### F-042 — Platform overview counts a field that does not exist
- **Module:** Platform admin
- **Classification:** INCORRECT · **Priority:** P3
- **Problem:** The overview counts `customersVehicle` with `isDeleted: { $ne: true }`, but vehicles are hard-deleted and have no `isDeleted` field. Harmless today, but misleading.
- **Evidence:** `src/routes/platform-admin/platform-admin.controller.ts:90`.
- **Business impact:** None today.
- **Technical impact:** Confusing.
- **Recommended solution:** Align with F-038's soft-delete decision.
- **Status 2026-12-11:** FIXED by F-038: vehicles now carry `isDeleted`, so the overview count is correct.
- **Dependencies:** F-038.
- **Suggested tests:** n/a.

## Products

### F-043 — Products can be deleted while stock or documents reference them
- **Module:** Products
- **Classification:** PARTIAL · **Priority:** P2
- **Problem:** `deleteProduct` soft-deletes by SKU with no check of stock quantity or reservations, open quotations, or part issues. (The stock record itself requires zero quantity before deletion: `stock-management.service.ts:153-157`.)
- **Evidence:** `src/routes/products/products.service.ts:146-175`.
- **Business impact:** Stock with value attached to a hidden product. Quotations fail to rebuild.
- **Technical impact:** Inconsistent catalogue.
- **Recommended solution:** Block if stock quantity or reserved > 0, or if open quotations or part issues reference the product.
- **Dependencies:** none.
- **Status 2026-12-14:** FIXED (B9). `deleteProduct` returns 409 (`4091`) while the stock record has quantity or reserved > 0, while the latest live quotation (not rejected, expired or cancelled) of an open work order lists the product, or while a part issue in REQUESTED, PARTIAL or RESERVED lists it. Tests: `products.service.spec.ts`, `test/integration/product-references.int-spec.ts`.
- **Suggested tests:** Delete a product with quantity 5: 409.

## API and validation

### F-018 — Unescaped user input in regular-expression queries
- **Module:** Repositories (stock, products, users, customer)
- **Classification:** RISK · **Priority:** P2
- **Problem:** Raw user input goes into `$regex` in stock search, product search and the users `managerId` filter. Other repositories escape correctly (customers-vehicle, invoice, task, customer, stock-movement, purchase-order, audit-log). Inputs such as `(a+)+$` can cause slow queries, and characters like `[` cause 500 errors.
- **Evidence:** `src/repository/stock/stock.repository.ts:221`; `src/repository/products/products.repository.ts:159-160`; `src/repository/users/users.repository.ts:128`.
- **Business impact:** Search breaks on ordinary characters. Possible database slowdowns.
- **Technical impact:** ReDoS-style risk.
- **Recommended solution:** Use one shared `escapeRegex` helper (it already exists in 5 private copies, see F-057) and a max keyword length.
- **Dependencies:** F-057.
- **Status 2026-12-14:** FIXED (C11). One shared helper, `src/common/utils/regex.util.ts` (`escapeRegex`, `searchPattern`, `searchRegExp`), replaces the private copies and inline escapes in 12 repositories; search text is escaped and cut to 100 characters. Stock and product search, previously raw, now use it. The users `managerId` filter is an exact match, not a pattern. Tests: `regex.util.spec.ts`.
- **Suggested tests:** Search `"[abc"` returns 200 with 0 results.

### F-044 — No maximum page size
- **Module:** Common / Pagination
- **Classification:** RISK · **Priority:** P2
- **Problem:** `limit` has `@Min(1)` only. `?limit=1000000` loads entire collections, and work-order lists also run a task query per row (F-058).
- **Evidence:** `src/common/dto/pagination.dto.ts:13-18`; `src/common/utils/pagination.util.ts:1-8`.
- **Business impact:** Slow pages or an outage as data grows.
- **Technical impact:** Unbounded memory.
- **Recommended solution:** `@Max(100)` and a clamp in `getPagination`.
- **Dependencies:** none.
- **Status 2026-12-14:** FIXED (D-1). `PaginationQuery.limit` has `@Max(100)` (`MAX_PAGE_SIZE`), so `?limit=1000` gets 400. `getPagination` also clamps to 100 for callers that skip the DTO. The client's "load all vehicles" helper now pages 100 at a time. Tests: `pagination.util.spec.ts`.
- **Suggested tests:** limit=1000 gives 400 or is clamped.

### F-045 — Success and error envelopes differ
- **Module:** Common / Response
- **Classification:** INCORRECT · **Priority:** P2
- **Problem:** Success responses use `resultSatatus` (typo) with a string `resultCode`. Errors use `resultStatus` with a number `resultCode` (or a string when it comes from a business exception).
- **Evidence:** `src/common/response/response.interceptor.ts:43-47`; `src/common/exceptions/http-exception.filter.ts:52-59`.
- **Business impact:** Front-end parsing quirks.
- **Technical impact:** API contract inconsistency.
- **Recommended solution:** Announce, then emit both spellings for one release, then remove the typo. Standardise `resultCode` as a string.
- **Dependencies:** front end.
- **Status 2026-12-14:** DONE. Success responses carry only `resultStatus: 'Success'`; the misspelled `resultSatatus` is removed. Error `resultCode` is always a string (HTTP errors send the status as a string, e.g. `"403"`). Tests: `response-envelope.spec.ts`.
- **Suggested tests:** Contract test on both envelopes.

### F-046 — No API documentation, versioning or REST naming conventions
- **Module:** API
- **Classification:** MISSING · **Priority:** P3
- **Problem:** No Swagger/OpenAPI. No version prefix. Verb-style routes (`POST .../delete`, `GET users/getListUsers`, `PATCH products/update/:sku`, `GET products/listProducts`).
- **Evidence:** `src/main.ts:31` (prefix `api` only); routes in `src/routes/*/*.controller.ts`.
- **Business impact:** Slower front-end and partner integration.
- **Technical impact:** —
- **Recommended solution:** Add `@nestjs/swagger` for documentation first. Do not rename routes without a migration plan.
- **Dependencies:** none.
- **Suggested tests:** n/a.

### F-047 — Malformed ids cause 500 errors
- **Module:** Several
- **Classification:** INCORRECT · **Priority:** P2
- **Problem:** Some lookups pass path parameters straight to `_id` queries (for example `users/:id/detail`, `users/corps/:userId`, invoices `:id`). A malformed id raises a Mongoose CastError and returns 500. Others validate correctly (accounting `requireExpenseId`, warranty claims). Likewise, `ParseSortPipe` responds to an invalid `?sort=` with `throw Error` (the constructor, not an HttpException), which also returns 500. It also accepts any field name, with no whitelist.
- **Evidence:** `src/repository/users/users.repository.ts:173-177`; `src/routes/user-management/user-manage.controller.ts:144-152`; `src/common/pipes/parse-sort.pipe.ts:30-37`; compare `src/routes/accounting/accounting.service.ts:620-622`.
- **Business impact:** Noisy 500s that look like outages in monitoring.
- **Technical impact:** —
- **Recommended solution:** A shared `ParseObjectIdPipe` on id parameters.
- **Dependencies:** none.
- **Status 2026-12-14:** FIXED (C11). `ParseObjectIdPipe` answers 400 (4000 "Invalid id") on the invoice, work-order-for-invoice, user, customer and quotation-availability id parameters. As a fallback, the exception filter maps any Mongoose `CastError` on an ObjectId or `BSONError` to 400. `ParseSortPipe` answers 400 for a malformed sort and, on the quotation, product, work-order, part-issue, task and invoice lists, for a field outside `SORTABLE_FIELDS` (the vehicle and stock-movement lists already map their fields). Tests: `parse-object-id.pipe.spec.ts`, `parse-sort.pipe.spec.ts`, `response-envelope.spec.ts`.
- **Suggested tests:** GET /users/abc/detail gives 400.

## Security, dependencies and operations

### F-048 — Vulnerable dependencies
- **Module:** Dependencies
- **Classification:** RISK · **Priority:** P1
- **Problem:** `npm audit --omit=dev` reports 23 vulnerable packages: 5 critical, 12 high, 5 moderate, 1 low. Directly used: `mongoose` (critical: `$nor` sanitizeFilter injection, prototype pollution), `mongodb` driver (critical), `@nestjs/core`/`platform-express`/`config` (high), `jws`/`jsonwebtoken` chain (HMAC verification, high), `body-parser`/`qs` (DoS). `typeorm` (critical) is installed but unused (F-049).
- **Evidence:** `npm audit` run on 2026-12-09 (no packages were changed). Summary in SECURITY_AUDIT.md.
- **Business impact:** Known, exploitable classes of bugs in the request path.
- **Technical impact:** —
- **Recommended solution:** Upgrade Nest 11.x patch levels, mongoose/mongodb and jsonwebtoken. Remove typeorm. Re-run tests (fix F-052 first so tests are trustworthy).
- **Dependencies:** F-049, F-052.
- **Status 2026-12-09:** PARTIAL. `npm audit fix` (no `--force`): NestJS 11.2.12, mongoose 8.24.13 (all mongoose advisories closed), multer 2.5.0, jws 3.2.3, handlebars 4.7.10; minimums raised in `package.json`. 61 → 29 vulnerable packages. Still open: MongoDB driver 6.20 (critical SRV validation, needs driver ≥ 7.8, i.e. mongoose 9; high timeout leak, fixed in 6.22 but mongoose 8 pins ~6.20) and dev-only tooling (jest, typescript-eslint, @nestjs/cli: moderate, 1 high in brace-expansion).
- **Suggested tests:** Full suite plus `npm audit` gate in CI.

### F-049 — Unused TypeORM dependency and imports
- **Module:** Dependencies
- **Classification:** INCORRECT · **Priority:** P3
- **Problem:** `typeorm` and `@nestjs/typeorm` are installed and imported (`TypeOrmModule`, `Unique`, `ObjectId` from typeorm) but no TypeORM connection exists.
- **Evidence:** `src/app.module.ts:5`; `src/repository/repository.module.ts:4`; `src/routes/auth/dtos/auth.dto.ts:2`; `src/routes/user-management/interfaces/user-management.interface.ts:1`; `src/routes/vehicles-management/interfaces/vehicles.interface.ts:1`.
- **Business impact:** Carries a critical-severity package for no benefit.
- **Technical impact:** Wrong `ObjectId` type in interfaces.
- **Recommended solution:** Remove and use `mongoose.Types.ObjectId`.
- **Dependencies:** none.
- **Status 2026-12-09:** FIXED. `typeorm` and `@nestjs/typeorm` removed; the two interfaces that used its `ObjectId` type now use mongoose `Types.ObjectId`.
- **Suggested tests:** Build passes.

### F-050 — No CORS policy, security headers or rate limiting
- **Module:** Bootstrap
- **Classification:** MISSING · **Priority:** P2
- **Problem:** `main.ts` configures no CORS, no helmet-style headers and no throttling. Without CORS, browsers block cross-origin calls, which works only if the front end is served from the same origin or through a proxy (not verifiable from this repo).
- **Evidence:** `src/main.ts:12-35`; no matches for `enableCors|helmet|Throttler`.
- **Business impact:** Brute force (F-004) and clickjacking/MIME-sniffing exposure.
- **Technical impact:** —
- **Recommended solution:** Explicit CORS allow-list from env, `helmet`, `@nestjs/throttler` (strict on auth).
- **Dependencies:** F-051 (config).
- **Status 2026-12-14:** FIXED (C10). `helmet` sets security headers on every response. CORS is an allow-list from `CORS_ORIGINS` (comma separated, with credentials); unset means no CORS headers, as before, so other origins stay blocked by the browser. Rate limiting stays on `/auth/*` (F-004); no global throttle. Code: `src/common/http/http-hardening.ts`. Tests: `http-hardening.spec.ts`.
- **Suggested tests:** Response has security headers. A foreign origin is rejected.

### F-051 — Production bootstrap gaps
- **Module:** Bootstrap / Operations
- **Classification:** MISSING · **Priority:** P1
- **Problem:**
  - No environment validation: `MONGO_URI!` is non-null-asserted, and JWT secrets are checked only at request time.
  - No `enableShutdownHooks` (in-flight transactions are cut on deploy).
  - No unauthenticated liveness/readiness endpoint (`/platform/status` needs an SO login).
  - No Dockerfile or deployment config.
  - 33 `console.log/error` calls bypass the structured logger.
  - `bootstrap()` promise is unhandled.
- **Evidence:** `src/app.module.ts:16-18`; `src/main.ts:34-36`; `src/routes/platform-admin/platform-admin.controller.ts:20-23`; repo root has no Dockerfile.
- **Business impact:** Hard-to-diagnose outages and failed deploys.
- **Technical impact:** —
- **Recommended solution:** `ConfigModule.forRoot({ validate })`, `app.enableShutdownHooks()`, a public `/api/health` (liveness) plus DB readiness, Dockerfile, and replace `console.*` with `Logger`.
- **Status 2026-12-11:** PARTIAL (E3). Done: `ConfigModule` validates the environment at startup (`src/config/env.validation.ts`: `MONGO_URI` format, both JWT secrets present and different, 32+ characters in production, `PORT` range), Mongoose reads the URI through `ConfigService`, `enableShutdownHooks()`, `bootstrap()` failures are logged and exit with code 1, public `GET /api/health` (liveness) and `GET /api/health/ready` (database ping, 503 when down), and every `console.*` call is replaced by a Nest `Logger`. Still open: Dockerfile and runbook (E4).
- **Dependencies:** F-016.
- **Suggested tests:** Start without `MONGO_URI`: exits with a clear message. GET /api/health without auth gives 200.

### F-052 — Build, lint and test pipeline is red and not run in CI
- **Module:** Tooling / CI
- **Classification:** INCORRECT · **Priority:** P1
- **Problem:**
  - `tsc --noEmit` fails: `purchase-order.service.spec.ts:136` assigns `'CASH'` to `EPaymentMethod`.
  - `jest`: 2 of 151 tests fail (`operations.repository.spec.ts` mock lacks `.populate`; `work-order.service.spec.ts` expectation is out of date with the "myOnly" behaviour).
  - `eslint` crashes on startup: Prettier `endOfLine: "off"` is invalid (the value comes from the ESLint config, not `.prettierrc`).
  - `test/app.e2e-spec.ts` expects `GET / → "Hello World!"`, a route that does not exist.
  - CI workflows run only CodeQL and Discord notifications: no build, lint or test.
- **Evidence:** command output captured during the audit (see TEST_COVERAGE_AUDIT.md); `.github/workflows/codeql.yml`, `discord-notify.yml`; `eslint.config.mjs`.
- **Business impact:** Regressions reach `develop` unnoticed.
- **Technical impact:** No quality gate.
- **Recommended solution:** Fix the 4 tooling issues, then add a CI job: `npm ci && npm run build && npx tsc --noEmit && npm test && eslint` (no `--fix` in CI).
- **Status 2026-12-09:** PARTIAL. Fixed: spec type error, both failing tests (164/164 pass), ESLint config (`endOfLine: "auto"`), new `.github/workflows/ci.yml` (type check, build, unit tests). Still open: ESLint reports 4,336 errors (3,801 are Prettier formatting) so lint is not yet in CI; e2e test still targets a non-existent route and needs a database.
- **Dependencies:** none (do first).
- **Suggested tests:** The CI job itself.

### F-053 — Large request bodies on every route; documents stored inline
- **Module:** Bootstrap / Vehicle documents
- **Classification:** RISK · **Priority:** P2
- **Problem:** The 8 MB JSON limit is global, although only vehicle-document upload needs it. Documents are base64 data URLs stored in MongoDB. Type checking trusts the declared MIME type plus the data-URL prefix and does not sniff magic bytes.
- **Evidence:** `src/main.ts:13-14, 28-29`; `src/routes/vehicles-management/services/customers-vehicle.service.ts:453-482`.
- **Business impact:** Memory-exhaustion DoS surface. Database growth.
- **Technical impact:** 16 MB per-document BSON limit and large backups.
- **Recommended solution:** Apply the large limit only to the upload route (small default elsewhere). Verify magic bytes. Plan object storage (S3/GCS) later.
- **Dependencies:** none.
- **Status 2026-12-14:** PARTIAL (C10). Bodies are limited to 1 MB; only `POST /api/vehicles/customer/:province/:licensePlate/documents` keeps 8 MB. Too-large and malformed bodies answer 413 and 400 in the error envelope instead of Express's HTML page. Still open: magic-byte check and moving documents to object storage, deferred until GCP or S3 is chosen. Tests: `http-hardening.spec.ts`.
- **Suggested tests:** 2 MB body on a non-upload route gives 413. A PDF renamed as an image is rejected.

### F-054 — Customer phone number in URL path
- **Module:** Customer CRM
- **Classification:** RISK · **Priority:** P3
- **Problem:** `GET /crm/customers/:phoneNumber` places PII in URLs, which ends up in proxy and access logs.
- **Evidence:** `src/routes/customer-crm/customer-crm.controller.ts:29-31`.
- **Business impact:** PDPA exposure in logs.
- **Technical impact:** —
- **Recommended solution:** Look up by customer id, or use a POST body or query with log redaction.
- **Status 2026-12-09:** FIXED. The route is now `GET /crm/customers/:customerId` and rejects anything that is not an ObjectId (400). The old `:phoneNumber` name was misleading: the value was always passed to `findById`, so phone numbers already returned 404.
- **Dependencies:** none.
- **Suggested tests:** n/a.

### F-055 — Token store grows forever and keeps raw tokens
- **Module:** Auth
- **Classification:** RISK · **Priority:** P2
- **Problem:** The `token` collection has no TTL or index and stores raw JWTs. Every login adds a row, and only refresh/revoke delete rows.
- **Evidence:** `src/repository/token/token.schema.ts:1-27`.
- **Business impact:** A database read leaks live tokens.
- **Technical impact:** Unbounded growth. Lookups unindexed once F-001 is fixed.
- **Recommended solution:** TTL index on `refreshTokenExpiresDt`. Store a SHA-256 hash instead of the token. Index the lookup fields.
- **Dependencies:** F-001, F-002.
- **Status 2026-12-09:** FIXED. Only SHA-256 hashes are stored, with unique sparse indexes and a TTL index on `refreshTokenExpiresDt`. Old rows holding raw tokens no longer match and are removed by the TTL index. Tests: `token.repository.spec.ts`.
- **Suggested tests:** An expired row disappears. A DB row never equals the cookie value.

### F-056 — Major areas have no tests
- **Module:** Testing
- **Classification:** MISSING · **Priority:** P1
- **Problem:** No tests for auth, user management, the permission guard, products, customers, vehicles service (other than customers-vehicle), or any controller other than billing. No integration tests against a real MongoDB (replica set), no concurrency tests, and no working e2e test.
- **Evidence:** 23 spec files (list in TEST_COVERAGE_AUDIT.md); `test/app.e2e-spec.ts`.
- **Business impact:** The P0/P1 defects above were not caught by tests.
- **Technical impact:** —
- **Recommended solution:** See TEST_COVERAGE_AUDIT.md for a prioritised scenario list.
- **Status 2026-12-11:** PARTIAL (E2). Integration tests now run on a real MongoDB one-node replica set (`mongodb-memory-server`, `npm run test:int`, also in CI). They use the production `RepositoryModule`, so schemas, guards and indexes are the real ones. Covered: concurrent stock reservations without a transaction (one of ten wins the last unit), reservations protected from direct issue, movement ledger matches the balance, transaction rollback when a later step fails, unique `publicId`, unique active plate (normalised, deleted plate reusable), one open work order per vehicle, and concurrent part-issue creation never exceeding the quoted quantity (verified to fail when the work-order lock is removed). Still missing: controller and HTTP-level tests, auth and user management, products, and a working e2e test (E7).
- **Dependencies:** F-052.
- **Suggested tests:** —

## Architecture and maintainability

### F-057 — Duplicated helpers and item mappers
- **Module:** Common
- **Classification:** RISK · **Priority:** P3
- **Problem:**
  - `escapeRegex` is implemented privately in 5 repositories.
  - The part-issue item-copy block is repeated 6 times in one service.
  - Role lists are repeated as string literals across ~15 places.
- **Evidence:** `src/repository/{customers-vehicle,customer,invoice,work-order-task}/*.repository.ts` (escape helpers), `src/repository/stock-movement/stock-movement.repository.ts:200`; `src/routes/part-issue/service/part-issue.service.ts:169-181, 251-263, 331-364, 460-472, 663-677`.
- **Business impact:** Fixes applied in one copy only (F-018 is exactly this).
- **Technical impact:** —
- **Recommended solution:** `common/utils/regex.util.ts`, a `toPartIssueItem()` mapper, and use `EUserRole` everywhere.
- **Dependencies:** none.
- **Suggested tests:** Unit test for the shared helper.

### F-058 — Oversized services and N+1 queries
- **Module:** Billing, Work order, Task, Billing summary
- **Classification:** RISK · **Priority:** P3
- **Problem:**
  - `billing.service.ts` is 1,822 lines and also renders printable HTML.
  - `getWorkOrdersWithPagination` runs one task query per work order (`withProgress`).
  - `getReadyToInvoiceWorkOrders` maps every work order with async lookups.
  - 52 `any` casts in billing.
- **Evidence:** `src/routes/billing/billing.service.ts` (whole file; `:780-830`); `src/routes/work-order/services/work-order.service.ts:350-378`.
- **Business impact:** Slower lists as data grows. Harder safe change.
- **Technical impact:** —
- **Recommended solution:** Batch task loading with `$in` (one query per page). Move print rendering to a separate provider. Type financial records.
- **Dependencies:** F-044.
- **Status 2026-12-14:** PARTIAL (D-2). N+1 removed: the work-order list loads tasks for the whole page in one `$in` query, and `getReadyToInvoiceWorkOrders` loads invoices, tasks, quotations and part issues once for the whole list (4 queries in parallel, not 4 per work order). Still open: `findBillingCandidates` returns every COMPLETED/READY_DELIVERY work order ever, including invoiced ones, so the list grows without bound; print rendering and `any` in billing (F3, F5). Tests: `billing.service.spec.ts`, `work-order.service.spec.ts`, `test/integration/billing-batch-lookups.int-spec.ts`.
- **Suggested tests:** Work-order list issues ≤ 3 queries per page.

### F-059 — No-op try/catch wrappers and console logging
- **Module:** Several
- **Classification:** RISK · **Priority:** P3
- **Problem:** Many methods wrap their body in `try { … } catch (e) { throw e }` or `console.log` and rethrow. This adds noise and can log the same failure twice.
- **Evidence:** `src/routes/work-order/services/work-order.service.ts:159-176, 206-267, 310-327`; `src/routes/user-management/user-manage.service.ts` (every method).
- **Business impact:** none.
- **Technical impact:** Readability. Unstructured logs.
- **Recommended solution:** Remove when touching those files.
- **Dependencies:** F-051.
- **Suggested tests:** n/a.

## Findings added after reviewing the `policies` data (2026-12-09)

### F-060 — No one can create a VAT-exempt quotation
- **Module:** Quotation / Authorization
- **Classification:** INCORRECT · **Priority:** P2
- **Problem:** `prepareQuotation` allows `includeVat: false` only for role ACC. Every path that calls it (create, revision, update) requires `create:quotation` or `update:quotation`, and the ACC policy holds neither. The policy grants ACC `exempt-vat:quotation`, but no code checks that string. The VAT-exempt feature is unreachable for every role.
- **Evidence:** `src/routes/quotation/services/quotation.service.ts:67, 158-160, 725, 856`; `src/routes/quotation/quotation.controller.ts:40-42, 111-113, 188-190`; ACC policy (no `create:quotation`/`update:quotation`).
- **Business impact:** Tax-exempt customers (for example organisations entitled to VAT exemption) cannot be quoted or invoiced correctly.
- **Technical impact:** Role check and permission data contradict each other.
- **Recommended solution:** Base the check on the `exempt-vat:quotation` permission instead of the ACC role. Then either grant ACC quotation edit, or add a dedicated "mark VAT-exempt" action for ACC on a DRAFT quotation (owner choice).
- **Dependencies:** F-028 (edit lock), F-061.
- **Owner decision (D12):** a dedicated "mark VAT-exempt" action, allowed to ACC, SO, ADM and MNG (holders of `exempt-vat:quotation`). ACC does not get general quotation edit.
- **Status 2026-12-09:** FIXED in code (D12). New `PATCH /quotation/:no/vat-exemption` (`{ exempt, reason }`), guarded by `exempt-vat:quotation`, works on DRAFT only (409 otherwise) and recalculates only VAT and grand total. Create, edit and revision check the permission instead of the ACC role (403 without it); keeping an exemption that the previous version already had needs no permission, and an edit that omits the VAT fields keeps the draft's setting. **Policy:** add `exempt-vat:quotation` to SO, ADM, MNG (script `scripts/policies/2026-12-09-owner-decisions.mongosh.js`).
- **Suggested tests:** User holding `exempt-vat:quotation` saves an exempt quotation with a reason: 200. SAL tries: 403.

### F-061 — Policy data and code disagree
- **Module:** Authorization
- **Classification:** RISK · **Priority:** P2
- **Problem:**
  - 28 of the 74 permission strings in `policies` are never checked by the backend, so editing them changes menus and UI but not API access.
  - Specific conflicts:
    - SO lacks `view:customer-crm` and `update:customer-crm`, so it cannot view CRM or edit customers, despite D1 (highest privilege).
    - ACC holds `update:customer-crm`, which contradicts D8 (ACC cannot edit customers).
    - SO holds `manage:additional-problems`, but code allows ADM/MNG only.
    - ACC holds `view:operations`, but code allows SO/ADM/MNG only.
    - ACC holds `view:customer-phone`, but code masks phones for ACC.
    - `approve:quotation` exists but is unused (approval uses `update:quotation`).
- **Evidence:** policy data supplied by owner; ROLE_PERMISSION_MATRIX.md §1–§3; `src/routes/task/task.service.ts:922-926`; `src/routes/operations/operations.service.ts:131-135`; `src/common/privacy/customer-data.util.ts:1`.
- **Business impact:** Admins believe they control access through policies, but the API does not follow them.
- **Technical impact:** Two sources of truth.
- **Recommended solution:**
  - Short term: fix the policy data (add customer-crm permissions to SO, remove `update:customer-crm` from ACC) and align the conflicting rows by owner choice.
  - Long term: enforce these actions via permissions instead of hard-coded role lists (F-010).
- **Dependencies:** F-009, F-010.
- **Owner decisions:** D13 SO may approve additional problems (add SO to the code check). D14 ACC may not open the control centre (remove `view:operations` from ACC). D15 quotation approve/reject uses `approve:quotation`, held by SO, ADM, MNG, SAL.
- **Status 2026-12-09:** PARTIAL. Code: D13 done (SO, ADM, MNG approve and reject additional problems; QC decisions stay ADM/MNG), D15 done (F-031), D12 done (F-060). Policy data: script `scripts/policies/2026-12-09-owner-decisions.mongosh.js` applies D8, D12, D14 and D15; **not yet run**. The long-term move from role lists to permissions (F-010) is open.
- **Suggested tests:** Permission matrix test generated from ROLE_PERMISSION_MATRIX.md.

### F-062 — Mechanics can request parts for any work order
- **Module:** Part issue
- **Classification:** MISSING · **Priority:** P2
- **Problem:** MEC holds `create:issue`. `createIssue` checks that the task belongs to the work order, but not that the mechanic is assigned to that task or work order. Work-order and task reads are already scoped for mechanics, but part requests are not.
- **Evidence:** `src/routes/part-issue/part-issue.controller.ts:43-55`; `src/routes/part-issue/service/part-issue.service.ts:93-131, 704-733`; compare `src/routes/task/task.service.ts:928-933` (`ensureAssignedMechanic`).
- **Business impact:** Parts reserved against jobs the mechanic is not working on.
- **Technical impact:** Missing resource-level check.
- **Recommended solution:** For MEC, require `taskNo` and reuse the assigned-mechanic check.
- **Status 2026-12-09:** FIXED. `createIssue` resolves the task with `taskService.getTaskForUser`, which applies the assigned-mechanic check for MEC (4030). `taskNo` was already required by the DTO.
- **Dependencies:** none.
- **Suggested tests:** MEC requests parts on an unassigned task: 403. On an assigned task: 200.

### F-063 — Invoice void and refunds need a second approver
- **Module:** Billing
- **Classification:** MISSING · **Priority:** P2
- **Problem:** A single user holding `void:invoice` or `create:refund` voids an invoice or refunds a payment or prepayment immediately. There is no request/approve step. The owner requires maker-checker for these actions (D16). Expenses already use maker-checker in the accounting module.
- **Evidence:** `src/routes/billing/billing.controller.ts:126-144` (prepayment refund), `170-182` (void), `185-197` (payment refund); expense maker-checker in `accounting.service.ts` for comparison.
- **Business impact:** One person can reverse revenue or pay money out without oversight (fraud and error risk).
- **Technical impact:** Void and refund post to the ledger immediately; a pending state is needed before posting.
- **Recommended solution:**
  - Step 1: the request creates a pending void or refund with a reason. No ledger or stock effect.
  - Step 2: a different user with an approve permission approves (post) or rejects.
  - Reuse the expense maker-checker pattern rather than building a new framework.
  - Approvers: SO, ADM, MNG (owner confirmed, D16). Never the requester.
- **Dependencies:** F-034 (credit notes, may change the void flow), D16.
- **Status 2026-12-09:** FIXED (D16). `PATCH /billing/invoices/:id/void`, `POST /billing/invoices/:id/refunds` and `POST /billing/invoices/work-orders/:no/prepayments/:paymentNo/refunds` now only validate and record a PENDING request in `billing_approval_requests` (number `BA…`); nothing touches the invoice, payment or ledger. New `GET /billing/approval-requests` (`view:invoices`), `POST /billing/approval-requests/:id/approve` and `/reject`: SO, ADM, MNG only, never the requester (403). Approval marks the request with a status-conditional update and runs the original void/refund logic in the same transaction, then stores the produced refund or invoice number; a second approval gets 409 and posts nothing. A partial unique index allows one pending request per invoice or prepayment. Not done: the requester cannot withdraw a pending request (an approver rejects it instead), and there is no notification to approvers.
- **Suggested tests:** Requester approves own request: 403. A different approver: posted once. Rejecting: no ledger entry. Double approval: idempotent.

---

## Findings added by the integration tests (2026-12-11)

### F-064 — ObjectId fields declared as `Types.ObjectId` are stored as Mixed
- **Module:** Repository / schemas (all modules)
- **Classification:** INCORRECT · **Priority:** P1
- **Problem:** About 60 schema paths in 20 schemas declare `@Prop({ type: Types.ObjectId })`. `Types.ObjectId` is the BSON class, not a Mongoose schema type, so Mongoose builds these paths as `Mixed` (checked on the production build: `StockMovementSchema.path('productId').instance === 'Mixed'`). Mixed paths store whatever they are given and cast nothing. Where the code passes a string, MongoDB stores a string; queries that pass `new Types.ObjectId(...)` then miss those documents. Example: stock movements store `productId` as a string (`createMovementRecord` passes `stock.productId.toString()`), while `getNetOnHandMovement` and `getAverageIssuedUnitCost` query by ObjectId, so a returned part can fall back to the current average cost instead of its issue cost, and accounting's net on-hand total can miss movements. Affected paths include `stock_movements.productId`, `stocks.productId`, `part_issues.items.productId`, `quotations.items.productId`, `work_orders.vehicleId/currentQuotationId/invoiceId/advisorId`, `invoices.workOrderId`, `service_history.vehicleId`, `warranty_claims.*Id` and `customersVehicle.customerId`. Many writers convert to ObjectId explicitly, so the stored type differs from writer to writer.
- **Evidence:** `src/repository/stock-movement/stock-movement.schema.ts:18-24`; `src/routes/stock-management/stock-management.service.ts` (`createMovementRecord`); `src/repository/stock-movement/stock-movement.repository.ts:41-90`; `test/integration/stock-guards.int-spec.ts` (`it.failing` case). The unmerged branch `fix/mongoose-enum-schema-types` fixes the same class of mistake for enum fields.
- **Business impact:** Silent wrong numbers: part-return cost, stock ledger totals, and any report that joins or filters on these ids.
- **Technical impact:** Mixed type ids; `$lookup` and `$in` joins behave differently per document.
- **Recommended solution:** Declare these paths as `MongooseSchema.Types.ObjectId`. First run a migration that converts string values that are valid ObjectIds to ObjectId in every affected collection (dry run, report, then apply), because after the schema change Mongoose casts query values to ObjectId and would stop matching stored strings. Deploy migration and schema change together.
- **Dependencies:** none (do before go-live).
- **Suggested tests:** Turn the `it.failing` test in `stock-guards.int-spec.ts` into a normal test; add a schema test asserting no `Mixed` path whose name ends in `Id`.
- **Status 2026-12-11:** FIXED in code; the data migration must still run before deploy.
  - Every reference path is now `MongooseSchema.Types.ObjectId`: 60 paths in 20 collections. This includes `work_orders.invoiceId`, whose type had been commented out.
  - Seven user audit fields hold the acting user's `publicId`, which is free text, not an ObjectId. Casting them would throw, so they are now `String`:
    - `quotations.createdBy`, `quotations.updatedBy` and `quotations.approvalHistory.approvedBy`.
    - `work_orders.createdBy` and `work_orders.updatedBy`.
    - `part_issues.requestedBy` and `part_issues.issuedBy`.
  - The work-order repository and two quotation writers that stored `user.id` now store `user.publicId`, like every other writer.
  - Migration `scripts/migrations/2026-12-11-objectid-fields.mongosh.js`:
    - Dry run by default; `APPLY = true` changes data. Stop the app before applying.
    - Converts 24-hex strings, and embedded documents that have an `_id`, to ObjectId. Values it cannot convert are reported and left alone.
    - Maps ObjectId audit values to the user's `publicId`.
  - Tests:
    - `src/repository/schema-types.spec.ts` fails on any Mixed path outside an allowlist of 6 free-form paths. It also checks that the script's path list matches the schemas, and runs the script against fake collections.
    - The `it.failing` integration test is now a normal test.
  - Readers were checked: id comparisons go through `toString()`/`String()`, and aggregates already use `$toString`/`$convert`.
  - Still open: product `vehicles`/`media` arrays are Mixed because their classes have no schema. These are not ids, so they are left for a separate fix.

## Verified as COMPLETE (with evidence)

These were checked and found correct. They are listed so they are not re-audited unnecessarily.

| Area | Evidence |
|---|---|
| Duplicate invoice per work order prevented (service check plus partial unique index on `workOrderId`) | `billing.service.ts:117-125`; `invoice.schema.ts:270-273` |
| Invoices bill **actual issued** part quantity at the **approved quotation price** (capped at quoted quantity); unissued quoted parts are rejected | `billing.service.ts:153-213` |
| Payment cannot exceed outstanding balance; payment, invoice update and journal in one transaction; idempotency enforced when a key is sent | `billing.service.ts:1312-1405`; `invoice.repository.ts:128-150`; `invoice.schema.ts:279-285` |
| Void blocked once direct payments or refunds exist; void releases prepayment and credit allocations and reverses the journal | `billing.service.ts:834-893` |
| Quotation cannot be approved for a cancelled or completed work order | `quotation.service.ts:445-459` |
| Quotation PART price taken server-side from product retail price; VAT rate fixed; VAT exemption limited to ACC with a reason | `quotation.service.ts:150-170, 237-254` |
| Quotation revisions keep old versions (`isLatest` flag, new document per revision) | `quotation.service.ts:529-560` |
| Part issue cannot issue more than reserved; reserve/issue/cancel are transactional; cancel releases reservations | `part-issue.service.ts:147-235, 308-444, 613-698, 867-913` |
| Stock cannot go below reserved on adjustment; stock record deletion requires zero quantity and zero reserved | `stock-management.service.ts:153-157, 372-374` |
| Manual stock receive/reserve/release/return endpoints disabled in favour of document flows | `stock-management.controller.ts:88-170` |
| Work-order transition table; delivery requires finished tasks, resolved part issues, a PAID invoice and prepayment disposition | `work-order.service.ts:383-452, 580-689` |
| Service history created once per work order on delivery (unique) | `work-order.service.ts:691-761`; `service-history.schema.ts:26` |
| Mechanics restricted to assigned tasks and execution fields; QC decisions limited to ADM/MNG | `task.service.ts:139-145, 364-372, 923-933` |
| Accounting: double-entry balance check, closed periods locked, expense maker-checker, idempotent postings (`sourceType+sourceId` unique) | `accounting.service.ts:124-142, 501-525, 596-612`; `accounting.schema.ts:59` |
| Purchase orders: role separation (STC create/receive, ADM/MNG approve, ACC pay), idempotent receipt and payment | `purchase-order.service.ts:40-387` |
| Atomic document-number counters | `counter.repository.ts:14-31` |
| Global validation pipe with whitelist and forbidNonWhitelisted (mass assignment blocked at DTO level) | `app-validation.pipe.ts:10-17` |
| Audit-log interceptor records every mutating request without sensitive field values | `audit-log.interceptor.ts:19-80`; `audit-log.module.ts:12` |

## Could not be verified

- ~~Actual permission strings per role~~: **resolved 2026-12-09.** The owner supplied the `policies` data. See ROLE_PERMISSION_MATRIX.md and F-060 to F-062.
- **Runtime behaviour against MongoDB.** No database was available during the audit. Concurrency findings are from code reading.
- **Front-end origin and deployment topology** (affects CORS and cookie `secure` behaviour).
- **Backup, restore and monitoring.** No configuration exists in the repo.
