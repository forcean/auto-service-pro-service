# AutoService Pro – API

Backend for AutoService Pro, a service-centre management system: customers and
vehicles, appointments, quotations, work orders and tasks, part issues and
stock, purchase orders, billing and payments, warranty claims and accounting.

Built with NestJS, MongoDB (Mongoose) and TypeScript. All routes are served
under `/api`.

- Folder layout and where to put new files: [docs/STRUCTURE.md](docs/STRUCTURE.md)
- Audit reports and owner decisions: [docs/audit/](docs/audit/)
- Audit logging: [docs/observability-audit-logging.md](docs/observability-audit-logging.md)

## Requirements

- Node.js and npm
- MongoDB running as a **replica set**: billing, stock and other flows use
  transactions, which a standalone server refuses. For local work on a
  standalone server, set `MONGO_ALLOW_STANDALONE=true`. Startup then warns
  instead of failing.

## Setup

```bash
npm install
```

Create `.env` in the project root. Startup validates it and refuses to start
when a required value is missing or malformed (`src/config/env.validation.ts`).

| Variable                 | Required | Notes                                                                       |
| ------------------------ | -------- | --------------------------------------------------------------------------- |
| `MONGO_URI`              | yes      | `mongodb://…` or `mongodb+srv://…`                                          |
| `JWT_SECRET`             | yes      | must differ from `JWT_REFRESH_SECRET`; at least 32 characters in production |
| `JWT_REFRESH_SECRET`     | yes      | same rules as `JWT_SECRET`                                                  |
| `NODE_ENV`               | no       | `development`, `test` or `production`                                       |
| `PORT`                   | no       | default `3000`                                                              |
| `TRUST_PROXY`            | no       | set behind a reverse proxy, e.g. `1` for one hop (see below)                |
| `CORS_ORIGINS`           | no       | comma-separated browser origins allowed to call the API                     |
| `SYS_OWNER_CREATE_KEY`   | no       | needed only for the system-owner creation flow; never commit it             |
| `MONGO_ALLOW_STANDALONE` | no       | `true` only for local work without a replica set                            |

## Run

```bash
npm run start:dev    # watch mode
npm run start        # development
npm run build && npm run start:prod   # production
```

## Test and lint

```bash
npm test             # unit tests (test/unit)
npm run test:cov     # unit tests with coverage
npm run test:int     # integration tests on an in-memory MongoDB replica set
npm run test:e2e     # end-to-end tests
npm run lint         # eslint --fix
npm run format       # prettier
```

Unit tests mirror the `src/` layout under `test/unit/`. See
[docs/STRUCTURE.md](docs/STRUCTURE.md#tests).

## Database scripts

`scripts/` holds dated mongosh scripts for indexes, data migrations and role
policies. Each script explains at the top what it changes and how to run it.
Run them against the target database during the matching release:

```bash
mongosh "$MONGO_URI" --file scripts/<folder>/<script>.mongosh.js
```

## AutoService workflows

- STC creates supplier purchase orders. ADM or MNG approves them before STC receives goods. ACC records supplier payments.
- Inventory uses moving average cost for new receipts and part issues. ACC should reconcile the physical stock value with the opening inventory balance at accounting activation.
- ACC activates the ledger on the go-live date and enters balanced opening balances. Transactions before activation are not backfilled. ACC can post manual journals and close past periods; ADM and SO can view accounting reports.
- Set `SYS_OWNER_CREATE_KEY` in the server environment before using the dedicated system-owner creation flow. Do not store its value in the repository.
- `/auth/*` is rate limited per client IP (login: 5 attempts per minute). When the API runs behind a reverse proxy or load balancer, set `TRUST_PROXY` (for example `1` for one proxy hop) so the real client IP is used; otherwise all users share one limit.
- Browser access from another origin needs `CORS_ORIGINS` (comma separated, e.g. `https://app.example.com`). Leave it unset when the client is served from the same origin or through a proxy. Request bodies are limited to 1 MB, except vehicle document uploads (8 MB); larger bodies get 413.
