# Project structure

This guide shows where code and tests live, and where to put new files.

## Top level

```text
.
├── src/                 application code
├── test/
│   ├── unit/            unit tests, same layout as src/
│   ├── integration/     tests against a real MongoDB (in-memory replica set)
│   └── app.e2e-spec.ts  end-to-end test
├── scripts/             one-off mongosh scripts (indexes, migrations, policies)
└── docs/                design notes and audit reports
```

## `src/`

```text
src/
├── main.ts              bootstrap: global prefix /api, security headers, CORS, body limits
├── app.module.ts        root module: config, MongoDB connection, global guards
├── config/              environment validation, MongoDB topology check
├── core/middleware/     auth middleware (runs on every route)
├── common/              shared code that is not tied to one feature
├── repository/          Mongoose schemas and data access, one folder per collection
├── routes/              HTTP features: controllers, services, DTOs
└── types/               global type declarations (*.d.ts)
```

### `src/routes/` (features)

Each feature folder keeps **only its controllers and its module** at the root.
Every other file goes into a subfolder for its type:

```text
src/routes/billing/
├── billing.controller.ts
├── billing-approval.controller.ts
├── billing-payment.controller.ts
├── billing.module.ts
├── services/        *.service.ts, *.scheduler.ts
├── utils/           *.util.ts, *.utils.ts (pure helpers)
├── constants/       *.constant.ts, *.constants.ts
├── dtos/            *.dto.ts (request validation)
├── enums/           *.enum.ts
├── interfaces/      *.interface.ts
└── mapper/          *.mapper.ts
```

Create only the subfolders a feature needs. `route.module.ts` imports every
feature module except `health`, which `app.module.ts` imports directly.

### `src/repository/` (data access)

One folder per collection. Each folder holds the schema and its repository
side by side. All repositories are registered in `repository.module.ts`.

```text
src/repository/work-order/
├── work-order.schema.ts
└── work-order.repository.ts
```

Services in `routes/` read and write data through these repositories, not
through Mongoose models directly.

### `src/common/` (shared code)

Grouped by concern, not by file type: each folder holds what one concern needs.

| Folder                                                | Contents                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------- |
| `audit/`                                              | audit log module, service, interceptor, `@AuditRead`           |
| `auth/`                                               | authentication guard, `@Public`                                |
| `permission/`                                         | permission guard and decorator, role permissions, intake roles |
| `response/`                                           | response envelope interceptor and decorator                    |
| `exceptions/`                                         | `BusinessException`, HTTP exception filter                     |
| `pipes/`                                              | validation, ObjectId and sort parsing pipes                    |
| `http/`                                               | security hardening (headers, CORS, body limits)                |
| `privacy/`                                            | customer data masking (PDPA)                                   |
| `services/`                                           | shared services, such as document numbers                      |
| `utils/`                                              | money, pagination, regex, cookie, token hash, Mongo errors     |
| `dto/`, `enums/`, `constants/`, `helper/`, `logging/` | shared types and helpers                                       |

## Tests

### Unit tests: `test/unit/`

`test/unit/` uses the same folders as `src/`. The spec for a file sits at the
same path with `.spec.ts`:

```text
src/routes/billing/services/billing.service.ts
test/unit/routes/billing/services/billing.service.spec.ts
```

- Import application code through the `src/...` alias, not relative paths:
  `import { BillingService } from 'src/routes/billing/services/billing.service';`
  The same applies to `jest.mock('src/...')`.
- Tests that read files from disk build the path from `__dirname` back to
  `src/` (see `test/unit/repository/schema-types.spec.ts`).
- Run with `npm test`. Jest finds `test/unit/**/*.spec.ts` and collects
  coverage from `src/`.

### Integration tests: `test/integration/`

`*.int-spec.ts` files run against a one-node in-memory MongoDB replica set
(`database.ts`), using the production `RepositoryModule`, so schemas, indexes
and transactions behave as in production. Run with `npm run test:int`.

### End-to-end tests: `test/`

`*.e2e-spec.ts`, run with `npm run test:e2e`.

## Scripts

`scripts/` holds mongosh scripts that change data or indexes in an existing
database. Each file is dated and explains at the top what it does and how to
run it, for example:

```bash
mongosh "$MONGO_URI" --file scripts/indexes/2026-12-11-unique-indexes.mongosh.js
```

| Folder        | Purpose                                              |
| ------------- | ---------------------------------------------------- |
| `indexes/`    | build indexes, after cleaning conflicting data       |
| `migrations/` | change stored data to match schema changes           |
| `policies/`   | update role permissions in the `policies` collection |

## Adding a feature

1. Create `src/routes/<feature>/` with `<feature>.controller.ts` and
   `<feature>.module.ts`. Put services, DTOs and other files in their type
   subfolders.
2. Import the module in `src/routes/route.module.ts`.
3. If it needs a new collection, add `src/repository/<collection>/` with the
   schema and repository, and register them in `repository.module.ts`.
4. Add tests at the matching paths under `test/unit/`.
