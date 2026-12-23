# Backend Template

NestJS backend project template. HTTP kernel is **Fastify** (`@nestjs/platform-fastify`), not Express — use Fastify plugins and types (`NestFastifyApplication`, `app.register(...)`) in `src/main.ts`. Compression (`@fastify/compress`) and cookies (`@fastify/cookie`) are already registered.

## Scripts

```bash
npm run start:dev    # Development with hot reload
npm run start:prod   # Production
npm run build        # Build
npm run lint         # Lint & fix
npm run test         # Unit tests
npm run test:e2e     # E2E tests
```

## Project Structure

```
src/
├── core/
│   ├── config/      # App configuration (env variables)
│   ├── database/    # TypeORM + PostgreSQL connection
│   ├── health/      # Health check endpoints
│   └── app/         # Root module
├── database/        # TypeORM CLI data-source and migrations
├── modules/         # Feature modules
└── main.ts          # Entry point
```

## Database

PostgreSQL and TypeORM are already wired in. Use them for new modules — no extra setup.

- **Local Postgres:** `docker compose up -d` (image and credentials from `.env` / `.env.example`)
- **Connection:** `DatabaseModule` (`src/core/database`) is imported in `AppModule`
- **Entities:** any `*.entity.ts` under `src/` is auto-loaded
- **Repositories:** `TypeOrmModule.forFeature([YourEntity])` in a feature module, then `@InjectRepository(YourEntity)`
- **Transactions:** `@Transactional()` from `typeorm-transactional` (context is initialized in `main.ts`)
- **Schema:** migrations in `src/database/migrations/`. `POSTGRES_SYNCHRONIZE` is `false` by default — do not rely on auto-sync

```bash
npm run migration:generate   # Generate from entity changes
npm run migration:run        # Apply pending migrations
npm run migration:revert     # Roll back the last migration
npm run migration:show       # List applied / pending
```

CLI uses `src/database/data-source.ts`. At runtime, Nest uses the DataSource from `DatabaseModule`. If `POSTGRES_MIGRATIONS_RUN=true`, pending migrations also run on app start.

## Libraries

| Purpose       | Library                  |
|---------------|--------------------------|
| HTTP          | Fastify (`@nestjs/platform-fastify`) |
| Validation    | Joi                      |
| ORM           | TypeORM (`@nestjs/typeorm`) |
| Database      | PostgreSQL (`pg`)        |

## Core Modules

| Purpose       | Module           |
|---------------|-----------------|
| Configuration | `ConfigModule`  |
| Database      | `DatabaseModule` |
| Health Check  | `HealthModule`  |

## File Conversion

| Endpoint | Permission | Notes |
|----------|------------|-------|
| `GET /api/convert/formats` | `transformations@convert` | The 12 text directions |
| `POST /api/convert?to=<csv\|json\|xml\|yaml>&save=true` | `transformations@convert` | Multipart, one file; source format from the file extension; max 10 MB; CSV output max 1,000 columns and 5,000,000 cells (413) |
| `POST /api/images/convert?to=<png\|jpeg>&quality=80&save=true` | `transformations@convert` | Input PNG/JPEG/SVG detected by content, not extension; max 20 MB, max 4096 px per side |
| `GET /api/transformations/history?limit=&cursor=&userId=` | `transformations@history` | Own history; other users' history needs `history_any` |
| `GET /api/transformations/history/:itemId/download` | `transformations@download` | Only for results saved with `save=true`; other users' results need `download_any` |

Decisions:

- **XML shape.** XML is accepted and produced only as a list of records:
  `<rows><row><name>Ann</name><age>30</age></row></rows>`. Attributes are ignored. `DOCTYPE` and entities are rejected with 400 (XXE protection).
- **Nested data in CSV.** CSV is flat: nested objects and arrays are written into the cell as a JSON string.
- **No true streaming.** JSON, YAML and XML can only be parsed as a whole document, so the upload is read from the stream with a hard byte limit (413 when exceeded) and then converted in memory.
- **Worker pool.** Parsing is synchronous and would block every other request, so conversions run in `CONVERT_POOL_SIZE` worker threads. When `CONVERT_QUEUE_MAX` more are already waiting, the answer is 503. Each thread may use `CONVERT_WORKER_HEAP_MB` of heap (413 when exceeded); a 10 MB YAML file needs more than 512 MB.
- **Timeout.** `CONVERT_TIMEOUT_MS` (30 seconds) covers the upload, the queue and the conversion (504). On timeout or client disconnect the thread is killed and replaced.
- **Quota.** `CONVERT_QUOTA_USER_LIMIT` per user and `CONVERT_QUOTA_IP_LIMIT` per IP in each `CONVERT_QUOTA_TTL` window, shared by both routes and separate from the global throttler (429 with `Retry-After`). A user can run one conversion at a time per instance (429).
- **SVG.** It is sanitized by parsing it into a tree: `script`, `foreignObject`, `iframe`, `object`, `embed`, `on*` attributes and external `href`s are removed before rendering.
- **Retention.** Saved results are kept for 90 days. A daily worker marks them `expired` and queues the files for deletion.

## Adding a Module

```bash
nest generate module <name>
nest generate controller <name>
nest generate service <name>
```

## Code Style

- Use `@` aliases for imports (e.g., `@config/config.service`)
- Run `npm run format` before committing
- Follow NestJS module pattern
