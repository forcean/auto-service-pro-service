# Security Audit

No secrets, tokens or credential values are reproduced in this report. The `.env` file was inspected for **key names only** (`MONGO_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `TEST_KEY`). It is git-ignored (`.gitignore`: `.env`). Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

## Severity summary

| Severity | Findings |
|---|---|
| **Critical** | F-005 Admin → System Owner takeover (password reset, deactivate, role change of SO accounts) |
| **High** | F-001 logout does not invalidate tokens · F-002 refresh validates wrong token / never expires · F-004 enumeration and unlimited login attempts · F-048 vulnerable dependencies (5 critical, 12 high advisories) · F-010 fail-open authorization guard |
| **Medium** | F-003 tokens exposed to JavaScript · F-011 authz denials returned as 400 and not security-logged · F-018 regex injection / ReDoS in search · F-050 no CORS policy, security headers or rate limiting · F-053 8 MB bodies on all routes, MIME trust · F-055 raw tokens stored, no TTL · F-007 no unique login id · F-008 no password policy, reset keeps sessions · F-009 stale permissions after policy change |
| **Low** | F-054 phone number in URL · F-041 broad customer read scope · F-047 500 on malformed ids or sort (error noise) |

## Checklist

| Control | Status | Notes |
|---|---|---|
| Authentication bypass | **Not found.** Every non-auth route checks `authUser` (guard, handler or service). The design is fail-open (F-010). | Route-by-route scan in ROLE_PERMISSION_MATRIX.md |
| Authorization bypass / privilege escalation | **Found:** F-005 | |
| IDOR | Mechanic scoping enforced for work orders and tasks ✓. Other roles can access any record by id/number, which is by design for a single-branch garage. `branchId` exists on schemas but is unused (future multi-branch work will need scoping). | |
| Mass assignment | Mitigated by global `whitelist + forbidNonWhitelisted` ✓. Repository updates spread the DTO (`$set: {...data}`), which is safe only while DTOs stay tight. `updateQuotation` accepts `workOrderId` (F-028). | |
| NoSQL injection | Operator injection blocked by DTO typing (strings, not objects) ✓. `mongoose` version has a known `$nor` sanitizeFilter advisory (F-048). Regex injection in 3 repositories (F-018). | |
| Password storage | bcrypt cost 10 ✓. No policy (F-008). Field named `painTextPassword` (typo, cosmetic). | |
| JWT | HS256 via `jsonwebtoken`. 1 h access, 7 d refresh. Algorithm not pinned in `verify` (pin `algorithms: ['HS256']`). Refresh flow broken (F-002). Revocation ineffective (F-001). | |
| Cookies | `httpOnly`, `secure`, `sameSite=strict` ✓ (good CSRF mitigation). Body also carries tokens (F-003). | |
| Secret management | From env ✓. `SYS_OWNER_CREATE_KEY` required for owner creation ✓. No startup validation of presence (F-051). JWT secret strength not checked. | |
| CORS | Not configured (F-050) | |
| Rate limiting | None (F-004, F-050) | |
| File upload | Base64 data URL, 5 MB decoded cap, MIME allow-list by declared type ✓. No magic-byte check. Global 8 MB body (F-053). | |
| Error leakage | 500s return a generic message ✓. Stack traces not returned ✓. Business messages include internal codes (acceptable). | |
| Audit logging | Every mutation logged with actor, route and changed field *names* (values and sensitive keys excluded) ✓. Security events only for real 401/403 (F-011). | |
| PII | Phone masking per role ✓. Phone in URL (F-054). | |
| CodeQL | Runs on push/PR to main and develop ✓ | `.github/workflows/codeql.yml` |

## Dependency audit (npm audit --omit=dev, 2026-12-09)

Totals: **23 vulnerable packages: 5 critical, 12 high, 5 moderate, 1 low.** No packages were installed or updated during the audit.

| Package | Severity | Direct | Representative advisory |
|---|---|---|---|
| mongoose | critical | yes | `$nor` sanitizeFilter NoSQL injection; prototype pollution via update casting |
| mongodb (driver) | critical | via mongoose | SRV redirect; timeout may expose other replies |
| typeorm | critical | yes (unused, F-049) | SQL injection in orderBy; migration code injection |
| proxy-addr | critical | transitive | IP spoofing via IPv4-mapped IPv6 |
| cross-spawn | critical | transitive (tooling) | Windows command injection |
| @nestjs/core | high | yes | output neutralisation; path-to-regexp ReDoS |
| @nestjs/platform-express | high | yes | multer DoS, path-to-regexp |
| @nestjs/config | high | yes | lodash prototype pollution |
| jws (jsonwebtoken) | high | transitive | improper HMAC verification |
| body-parser, qs | high/moderate | transitive | DoS |
| validator | high | via class-validator | incomplete filtering |
| others | — | — | brace-expansion, glob, minimatch, multer, path-to-regexp, lodash, uuid, file-type, fflate, diff |

Remediation: patch-level upgrades within Nest 11, mongoose 8.x latest, jsonwebtoken latest. Remove typeorm. Add `npm audit --omit=dev --audit-level=high` to CI after F-052.

## Recommended fix order

F-005 → F-001/F-002/F-055 → F-004 + F-050 (throttling) → F-048/F-049 → F-010 → F-011 → F-018 → F-003 → F-008 → F-053.
