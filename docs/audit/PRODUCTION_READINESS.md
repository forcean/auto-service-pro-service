# Production Readiness

Status legend: ✅ ready · ⚠️ partial · ❌ missing / blocking. Finding IDs refer to [GAP_ANALYSIS.md](GAP_ANALYSIS.md).

| Area | Status | Detail | Finding |
|---|---|---|---|
| Build | ⚠️ | `nest build` uses `tsconfig.build.json` (excludes specs) and was not run. `tsc --noEmit` on the full project fails on one spec file. | F-052 |
| Lint | ❌ | ESLint crashes on an invalid Prettier `endOfLine` option | F-052 |
| Tests | ⚠️ | 149/151 unit tests pass. No integration or e2e. | F-052, F-056 |
| CI/CD | ❌ | Only CodeQL and Discord notifications. No build, test, lint, audit or deploy pipeline. | F-052 |
| Environment configuration | ❌ | `MONGO_URI!` non-null-asserted. JWT secrets checked only at request time. No schema validation. `TEST_KEY` present in `.env` but unused in code. | F-051 |
| Database topology | ❌ (if standalone) | **Replica set required** for transactions. Not documented or checked. | F-016 |
| Startup behaviour | ⚠️ | `bootstrap()` promise unhandled. No fail-fast on missing config. | F-051 |
| Health checks | ❌ | Only `GET /api/platform/status` (requires SO login). Orchestrators/load balancers need an unauthenticated liveness and readiness endpoint. | F-051 |
| Graceful shutdown | ❌ | No `enableShutdownHooks()`. In-flight transactions are cut on SIGTERM. | F-051 |
| Logging | ⚠️ | Structured JSON logger and request ids ✓. Audit log ✓. 33 `console.*` calls bypass it. | F-051, F-059 |
| Error monitoring | ❌ | No Sentry or APM integration. 5xx events are only logged. | — |
| Security hardening | ❌ | No CORS policy, security headers or rate limiting | F-050, F-004 |
| Dependencies | ❌ | 23 vulnerable packages (5 critical) | F-048 |
| Docker / deployment config | ❌ | No Dockerfile, compose or deployment manifests in repo | F-051 |
| Migrations and seeds | ❌ | `policies` (permissions) and `menus` are data-driven, but no seed or migration scripts exist in the repo (`scripts/` is empty). A fresh environment cannot be built reproducibly. Index changes (F-007, F-039) need a migration with duplicate cleanup. | — |
| Backup and recovery | ❌ (not verifiable) | Nothing in repo. Financial data (invoices, journals) needs point-in-time recovery. Atlas PITR or `mongodump` plus oplog. | — |
| Data retention / PDPA | ⚠️ | Phone masking per role ✓. No retention policy for audit logs or tokens (F-055). Vehicle documents stored in the DB. | F-053, F-055 |
| Time zone | ⚠️ | Business dates use Asia/Bangkok in operations and accounting ✓. Document-number year uses server time zone. | F-035 |
| README | ⚠️ | Mostly the Nest starter. A short workflow section exists. No env-var list, replica-set note or runbook. | — |

## Go-live blockers (must fix)

1. F-005 SO takeover · 2. F-019 returned parts billed · 3. F-001/F-002 session lifecycle · 4. F-016 replica set · 5. F-048 dependencies · 6. F-051 config validation, health and shutdown · 7. F-052 green pipeline in CI · 8. F-004/F-050 login throttling · 9. Seed scripts for `policies` and `menus`.

## Minimal deployment checklist

- [ ] MongoDB replica set (or Atlas) with PITR backups enabled
- [ ] Env validated at boot: `MONGO_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET` (≥32 random bytes), `SYS_OWNER_CREATE_KEY`, `PORT`, `CORS_ORIGINS`
- [ ] TLS terminated in front of the app (cookies are `secure`)
- [ ] `/api/health` (liveness) and `/api/health/ready` (DB ping) public endpoints
- [ ] `enableShutdownHooks()` and a container stop grace period of at least 30 s
- [ ] Policies and menus seeded. First SO created via `x-private-key`, then key rotated or removed.
- [ ] Indexes created after duplicate checks (DATABASE_AUDIT.md §9)
- [ ] CI: build, type check, test, lint, `npm audit --audit-level=high`
- [ ] Error monitoring and alert on 5xx rate and `security_access_denied` spikes
