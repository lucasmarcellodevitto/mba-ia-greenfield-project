# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO:** `curl -f http://localhost:9000/minio/health/live` (from the host) — expect HTTP `200`

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `mailpit` — SMTP capture for local email: SMTP on port `1025`, web UI on port `8025`
- `minio` — S3-compatible object storage, API on port `9000`, console on port `9001`; data in the `minio-data` volume
- `redis` — backing store of the BullMQ queues; data in the `redis-data` volume
- `video-worker` — second process of the same codebase (`src/main.worker.ts`, `WorkerModule`), no HTTP server; built from `Dockerfile.worker` (adds FFmpeg) and started automatically by `docker compose up -d` with `npm run start:worker:dev`

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db
docker compose logs video-worker

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # already configured
```

**FFmpeg specs run in `video-worker`:** it is the only container with the `ffmpeg`/`ffprobe` binaries. Any spec that shells out to FFmpeg (`src/worker/media/*`, worker processor specs) must run there, and so must the **full** unit + integration suite, which includes them: `docker compose exec video-worker npm test -- --runInBand`. Run in `nestjs-api`, those specs fail fast with a message pointing to `video-worker`. Specs that do not use FFmpeg and the E2E suite may run in either container.

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## Videos (upload, processing, playback)

Phase 03 module. Plan and decisions: `docs/phases/phase-03-videos/phase-03-videos.md` and `docs/decisions/technical-decisions-phase-03-videos.md`.

### Code layout

- `src/videos/` — `VideosModule` (API side): `videos.controller.ts`, `video-upload.service.ts` (draft + multipart upload), `video-media.service.ts` (public metadata, playback and download URLs), `video-lifecycle.service.ts` (status, reprocess), `video-access.service.ts` (ownership check), `processing/video-processing.producer.ts` (enqueues jobs), `domain/` (public id, title, accepted formats, `Content-Disposition`), `entities/video.entity.ts`
- `src/storage/` — `StorageModule` / `StorageService` over AWS SDK v3. Two S3 clients: the server client on `S3_ENDPOINT` (`http://minio:9000`) for every server-side call, and the public client on `S3_PUBLIC_ENDPOINT` only to presign URLs the browser opens. `StorageBootstrapService` (API only) creates `S3_BUCKET` at startup, and applies the CORS/lifecycle rules when `S3_MANAGE_BUCKET_RULES=true`
- `src/queue/` — `QueueModule` (BullMQ on Redis, `REDIS_HOST`/`REDIS_PORT`/`REDIS_DB`) and the queue/job names in `queue.constants.ts`
- `src/worker/` — `WorkerModule` loaded by `src/main.worker.ts`: `video.processor.ts`, `media/` (FFmpeg/ffprobe wrapper, probe, classifier, thumbnail) and `maintenance/` (scheduled jobs)
- Migration: `src/database/migrations/1796746718280-CreateVideos.ts` (`videos` table, FK `channel_id` → `channels`)

### Endpoints (`:id` is always the 11-char `public_id`, never the internal uuid)

| Method & path | Auth | Purpose |
|---|---|---|
| `POST /videos` | Bearer | Create the draft and start the S3 multipart upload (201); max size 10 GiB |
| `POST /videos/:id/upload/parts` | Bearer, owner | Presign upload URLs for part numbers (200) |
| `GET /videos/:id/upload/parts` | Bearer, owner | List parts already uploaded (resume) |
| `POST /videos/:id/upload/complete` | Bearer, owner | Complete the multipart upload, move to `processing`, enqueue the job (202) |
| `GET /videos/:id` | Public | Public metadata of a `ready` video (thumbnail URL included) |
| `GET /videos/:id/playback-url` | Public | Presigned GET of the original file; the browser streams it with HTTP Range (206) |
| `GET /videos/:id/download-url` | Public | Presigned GET with `Content-Disposition: attachment` |
| `GET /videos/:id/status` | Bearer, owner | Status and `failure_reason` |
| `POST /videos/:id/reprocess` | Bearer, owner | Requeue a `processing` video or a `failed` one with `PROCESSING_FAILED` (202) |

The file never passes through the API: the client uploads parts straight to MinIO with the presigned URLs. Public endpoints answer 404 for any status other than `ready`; owner endpoints answer 404 `VIDEO_NOT_FOUND` for a malformed id, an unknown id or another channel's video.

### Status cycle and failures

`draft` → `processing` → `ready` | `failed` (`VideoStatus`), enforced by CHECK constraints. `failure_reason` (`FailureReason`) is set only when `failed`:

- `UNREADABLE_MEDIA`, `UNSUPPORTED_CODEC`, `NO_VIDEO_STREAM` — permanent, no retry (`UnrecoverableError`)
- `PROCESSING_FAILED` — transient errors after `VIDEO_PROCESSING_ATTEMPTS` attempts with exponential backoff (`VIDEO_PROCESSING_BACKOFF_MS`); can be retried with `POST /videos/:id/reprocess`

### Queues and worker

- `video-processing` queue, job `process-video`, `jobId` = video uuid (idempotent). The worker probes the original with ffprobe, extracts a 720p JPEG thumbnail with ffmpeg and marks the video `ready` with duration and metadata. Concurrency: `VIDEO_WORKER_CONCURRENCY`
- `video-maintenance` queue, registered by the worker with `upsertJobScheduler`: `cleanup-stale-drafts` (cron `CLEANUP_CRON`, removes drafts idle for more than `STALE_DRAFT_THRESHOLD_DAYS`, aborting the upload and deleting the objects) and `requeue-stuck-processing` (every `STUCK_PROCESSING_CHECK_INTERVAL_MS`, requeues videos in `processing` for more than `STUCK_PROCESSING_THRESHOLD_MINUTES`)

### Storage keys

Single private bucket `S3_BUCKET`, one prefix per video: `videos/{uuid}/original` and `videos/{uuid}/thumbnail.jpg` (`videos.constants.ts`). Every URL handed to the client is presigned and short-lived (`UPLOAD_PART_URL_TTL_SECONDS`, `MEDIA_URL_TTL_SECONDS`).

### Tests

Tests use Redis logical DB `1` (`test/support/test-env.ts`, a Jest setupFile of both configs) so the running `video-worker` (DB `0`) never consumes jobs enqueued by tests. Test helpers: `src/test/storage.ts`, `src/test/queue.ts`, `src/test/video-seed.ts`, `src/test/media-fixtures.ts`.

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
