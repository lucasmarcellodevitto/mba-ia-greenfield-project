---
scope_type: phase
related_phases: [3]
status: pending
date: 2026-11-29
scope_description: "Phase 03 — video upload (up to 10GB, resumable), draft pre-registration, background processing (metadata + thumbnail) via a queue and an FFmpeg worker, object storage, unique public video URLs, streaming playback and download. Covers backend, the FE↔BE↔storage contracts, and the frontend upload client."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — owns storage integration, upload orchestration endpoints, the queue publisher, the video worker (TD-04), the `videos` entity/state model, failure handling, and media delivery URLs. Covered by TD-01, TD-03, TD-04, TD-10, TD-13, plus every Cross-layer TD.
- `next-frontend/` — owns the upload screen/client, the BFF Route Handlers that broker upload/playback URLs, the processing-status UX, and the `<video>` playback. Covered by TD-11 plus the Cross-layer TDs TD-02, TD-05, TD-06, TD-07, TD-08, TD-09 and TD-12.

> **Inherited constraints (not reopened):**
> - **Strict BFF** — browser calls only same-origin Next.js routes, backend URL is server-only (`next-frontend-config-base/TD-03` A). That TD explicitly anticipated that large media would use object-storage URLs (presigned), not the backend URL.
> - **Object storage is S3-compatible** — the architecture diagram fixes `Object Storage: "S3 or MinIO"`; TD-01 only decides which S3-compatible server runs locally.
> - **Ownership and access** — a video belongs to a channel, and channel ↔ user is 1:1 (`channel.entity.ts` / `user.entity.ts`, `@OneToOne`). The global `JwtAuthGuard` (`auth.module.ts`, `APP_GUARD`; `phase-02-auth/TD-02`) protects upload endpoints by default; only the channel owner may start, complete or inspect an upload. Watching and downloading are anonymous ("qualquer pessoa pode assistir vídeos sem cadastro" — project-plan §1), so those endpoints are `@Public()`.
> - Error contract (`phase-02-auth/TD-07`), validation (`phase-02-auth/TD-06`), config via `registerAs` + Joi (`phase-01-configuracao-base/TD-01..TD-04`) apply unchanged.
>
> **Constraint under tension:** `.claude/skills/testing-guide-nestjs-project/references/external-systems.md` records "Object Storage — Local Filesystem in dev and tests, S3 in production" as a team-confirmed testing strategy. An S3-compatible server in dev/test (TD-01, both options) and presigned uploads (TD-02 A) are incompatible with that strategy as written; deciding TD-01 implies updating the testing guide.

---

## TD-01: Local S3-Compatible Storage Server (dev and tests)

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The architecture diagram fixes the storage as S3-compatible ("S3 or MinIO"), with S3 in production; this is not reopened. What remains open is which S3-compatible server runs in Docker Compose for dev and tests, so that one `@aws-sdk/client-s3` code path (presigned URLs, multipart, Range) is exercised from dev to prod. The diagram names MinIO, but the MinIO Community Edition entered maintenance mode in Dec 2025, stopped publishing official binaries/images, and its GitHub repo was archived on 2026-04-25.

**Options:**

### Option A: MinIO pinned to its last community release
- MinIO service in `compose.yaml`, pinned to a third-party rebuild of `RELEASE.2025-10-15` (the last community tag).
- **Pros:** Literal match with the architecture diagram; zero-config bootstrap via env vars (`MINIO_ROOT_USER`, bucket via `mc`); most examples and tooling target it; supports bucket event notifications.
- **Cons:** Upstream archived — no official images, no security fixes; depends on an unofficial image whose provenance must be trusted; dead end if a future S3 feature is needed.

### Option B: Garage
- Garage service in `compose.yaml`; only endpoint/credentials change between dev and production S3.
- **Pros:** Actively maintained (v2.x); presigned PUT/GET, multipart, CORS and lifecycle (`AbortIncompleteMultipartUpload`, `Expiration`) are implemented.
- **Cons:** Bootstrap step (layout + key + bucket creation by CLI/script, not env vars); bucket notifications are not implemented (relevant to TD-12 B); deviates from the name in the diagram (the diagram would need updating to "S3-compatible (Garage)").

**Recommendation:** **Option B (Garage)** — Both options give the same `@aws-sdk/client-s3` code path, so the deciding factor is maintenance: Garage is maintained and covers every S3 feature the recommended TD-02/TD-06/TD-12 options need (presigned PUT/GET, multipart, CORS, `AbortIncompleteMultipartUpload` lifecycle), whereas Option A pins an archived, unofficially rebuilt image. Storage is S3-compatible in every environment (S3 in production) and the bucket is private (no public-read; see TD-06). Containers reach it by Compose service name (`S3_ENDPOINT=http://<storage-service>:<port>`), while presigned URLs are signed against a separate browser-reachable `S3_PUBLIC_ENDPOINT` whose value is set only in `.env`; both keys go into the Joi env schema and `.env.example`. Deciding this TD also means revising the testing guide's object-storage strategy to a real S3-compatible bucket in Docker. Choose A if strict fidelity to the diagram and zero-config bootstrap outweigh the lack of upstream fixes in a dev-only service.

**Decision:** _[pending]_

---

## TD-02: Large-File Upload Protocol (≤10GB, resumable)

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** "Pontos de Atenção" requires the 10GB upload not to block the system and to be resumable after a connection failure, so a single multipart/form-data request is out. Under strict BFF, bytes that go "through the backend" go browser → Next.js Route Handler → Nest, i.e. two hops of up to 10GB each. Affects the Nest endpoints, the BFF routes and the FE client (TD-11).

**Options:**

### Option A: S3 multipart upload with presigned part URLs (browser → storage direct)
- BFF → API creates the draft + `CreateMultipartUpload`, signs part URLs on demand, and calls `CompleteMultipartUpload`; the browser `PUT`s parts straight to storage. Resume = `ListParts` + upload missing parts.
- **Pros:** Zero media bytes through Next or Nest; parallel parts; resume built into S3 semantics; fits the strict-BFF note (storage URL ≠ backend URL).
- **Cons:** Bucket CORS must allow the frontend origin and expose `ETag`; 5MiB min part / 10,000 parts (10GB → parts ≥ 1MiB is fine, pick ~16–64MiB); size limit must be enforced by the API (declared size + `HeadObject` on complete).

### Option B: tus protocol served by Nest (`@tus/server` 2.x + `@tus/s3-store` / `@tus/file-store`)
- Mount the tus handler on the Express adapter; the client uses `tus-js-client` / `@uppy/tus`. Hooks (`onUploadCreate`, `onUploadFinish`) create the draft and enqueue processing.
- **Pros:** Open resumable standard; upload lifecycle hooks live in the API (completion detection is built in — TD-12 becomes moot).
- **Cons:** Bytes cross Nest — and, under strict BFF, also a streaming proxy Route Handler in Next (two 10GB hops, timeouts, back-pressure) — or the tus endpoint must be exposed publicly, which requires revising `next-frontend-config-base/TD-03`. No official NestJS integration (raw `req/res` wiring).

### Option C: Custom chunked upload through BFF → API
- Fixed-size chunks with an upload-session id; the API appends/assembles and tracks the received offset.
- **Pros:** No new protocol or library; works on any storage.
- **Cons:** Reinvents tus (offset tracking, integrity, retries, assembly); same double-hop cost as B; most code to own and test.

**Recommendation:** **Option A (S3 multipart with presigned part URLs)** — The only option where 10GB never touches the Node processes ("sem impacto na performance") and that does not reopen the strict-BFF decision. Starting an upload is an authenticated call (BFF → API, protected by the global `JwtAuthGuard`) that rejects a declared size above 10GB, creates the video row owned by the caller's channel in `uploading` (TD-08) and opens the multipart upload; part URLs are signed only for the owner of that video. The bucket CORS must allow the frontend origin and expose `ETag`. How the API learns that the upload finished, and the final size check, are decided in TD-12.

**Decision:** _[pending]_

---

## TD-03: Background Job Queue

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture leaves the Message Queue as "TBD". The API publishes a job when an upload completes (trigger in TD-12); the worker (TD-04) consumes it. Needs retries with backoff, concurrency limits (FFmpeg is CPU-heavy), and failure visibility (policy in TD-13).

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- Official Nest integration (`@nestjs/bullmq` 12.0.2, peers `@nestjs/*` ^10–^12, `bullmq` ^6); adds a Redis service.
- **Pros:** Retries/backoff, concurrency, rate limiting, delayed jobs and job events out of the box; the testing guide already sketches BullMQ; Redis can later back `@nestjs/throttler` storage.
- **Cons:** New stateful container (Redis) to operate and persist; job state lives outside Postgres (no transactional enqueue with the `videos` row).

### Option B: pg-boss on the existing PostgreSQL
- Queue tables in Postgres (`pg-boss` 12.x, Node ≥ 22.12); no new infra.
- **Pros:** Zero new services; enqueue can share the DB transaction that moves the video to `processing` (no lost/phantom jobs); retries, expiration and singleton jobs supported.
- **Cons:** No official Nest module (thin custom provider or community package); adds polling load to the main DB; smaller ecosystem/dashboard tooling.

### Option C: RabbitMQ (`@nestjs/microservices` AMQP transport)
- Message broker with acks and dead-letter exchanges.
- **Pros:** Mature broker; good if many heterogeneous consumers appear later.
- **Cons:** Heaviest ops footprint; retries/backoff/delays must be built on DLX/TTL; overkill for one job type.

**Recommendation:** **Option A (BullMQ + Redis)** — Official Nest integration (`@nestjs/bullmq` peers `@nestjs/*` ^11) and the richest job controls for a CPU-bound worker: attempts with backoff for TD-13 and per-worker concurrency limits. Adds a Redis service to `nestjs-project/compose.yaml` that the API and the worker depend on. Option B (pg-boss) is an honest equal if avoiding a new container and getting transactional enqueue matter more than tooling (volume here is low either way).

**Decision:** _[pending]_

---

## TD-04: Video Worker Topology

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The C4 diagram defines a separate "Video Worker (FFmpeg)" container that updates DB and storage. Where its code lives determines whether entities/config are shared, how the Compose file grows, and whether FFmpeg load can starve the API. Depends on TD-03.

**Options:**

### Option A: Same `nestjs-project` codebase, second entrypoint and Compose service
- `src/main.worker.ts` boots `NestFactory.createApplicationContext(WorkerModule)` (no HTTP); a `video-worker` service uses an image with FFmpeg installed.
- **Pros:** Reuses `Video` entity, TypeORM config, storage service and Joi env schema; one lint/test/tsc pipeline; matches the diagram (separate container, scaled independently).
- **Cons:** Worker image carries API dependencies; module boundaries must keep HTTP-only modules out of `WorkerModule`.

### Option B: Separate subproject (`video-worker/`)
- Its own `package.json`, Dockerfile and config.
- **Pros:** Hard isolation; could use another language later.
- **Cons:** Duplicates entity definitions, config validation and storage client, or forces a shared `packages/*` monorepo setup (new repo-wide tooling); two test pipelines.

### Option C: In-process consumer inside the API container
- The BullMQ/pg-boss processor runs in `nestjs-api`.
- **Pros:** Simplest — no new service.
- **Cons:** FFmpeg CPU spikes degrade API latency (violates "sem travar o sistema"); contradicts the architecture diagram; FFmpeg must be installed in the API image.

**Recommendation:** **Option A (Same codebase, second entrypoint and Compose service)** — Honors the diagram's separate container and isolates FFmpeg load while reusing the existing entities/config without introducing monorepo package tooling. Concretely: `src/main.worker.ts` boots `NestFactory.createApplicationContext(WorkerModule)` with no HTTP server and no HTTP-only modules, and a `video-worker` service in `nestjs-project/compose.yaml` is built from an image with FFmpeg (TD-10) and depends on `db`, storage and queue, so it starts with the rest of the backend on `docker compose up -d`.

**Decision:** _[pending]_

---

## TD-05: Playback Format and Transcoding Policy

**Scope:** Cross-layer

**Capability:** Transversal — covers: Reprodução via streaming (sem necessidade de download completo); Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The plan asks only for "extração de duração e metadados" and for playback "sem necessidade de download completo"; it does **not** ask for transcoding. Uploads, however, arrive in arbitrary containers/codecs (MOV, MKV, HEVC, MP4 with `moov` at the end), and what the worker produces defines what the FE player needs and how much CPU each upload costs. Option C is the literal reading of the plan; Options A and B add processing that the plan does not require and are presented as suggestions (origin: browser codec/container compatibility). Affects the worker pipeline and the FE `<video>` element.

**Options:**

### Option A: Progressive MP4 (H.264/AAC, `+faststart`) served with HTTP Range
- _Suggestion beyond the plan._ Worker remuxes when the source is already browser-compatible and transcodes otherwise; FE uses native `<video>`.
- **Pros:** Native playback everywhere; seek via Range without extra libs; one rendition = simple storage; remux path is cheap.
- **Cons:** No adaptive bitrate — slow connections buffer on high-bitrate sources; a full transcode of long 10GB sources is still heavy.

### Option B: HLS with an adaptive bitrate ladder
- _Suggestion beyond the plan._ Worker produces several renditions + `.m3u8` playlists and segments; FE uses `hls.js` (1.7.x) with Safari native fallback.
- **Pros:** Adaptive quality; industry-standard streaming format.
- **Cons:** Several transcodes per upload (much more CPU/time and storage); many objects per video; presigned delivery (TD-06 A) of segment lists needs per-segment signing or a signing proxy.

### Option C: Serve the original file as-is (metadata extraction only)
- _Literal reading of the plan._ No transcoding; play the uploaded bytes via Range. Optionally restrict accepted uploads to browser-playable formats.
- **Pros:** Exactly what the plan asks (only duration/metadata); least CPU; simplest worker.
- **Cons:** Uploads in HEVC, MKV or non-faststart MP4 won't play or seek reliably in browsers — unless the accepted formats are restricted at upload time, which narrows what users can publish.

**Recommendation:** **Option A (Progressive MP4, H.264/AAC with `+faststart`)** — A suggestion beyond the plan: the plan does not require transcoding, but without it "reprodução via streaming" only holds for uploads that are already browser-playable. A is the smallest addition that makes it hold for arbitrary uploads: the worker remuxes compatible sources and transcodes the rest into one playback MP4 stored next to the original, and the FE plays it with native `<video>` over HTTP Range. If the team prefers to stay strictly within the plan, choose C and restrict accepted formats at upload start. HLS (B) stays out of scope for this phase.

**Decision:** _[pending]_

---

## TD-06: Media Delivery Path (Streaming and Download)

**Scope:** Cross-layer

**Capability:** Transversal — covers: Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** Under strict BFF the browser never sees the backend URL. Playback and download of multi-GB files need Range support and must not funnel bytes through Node. Regardless of option, playback/download is only offered for videos whose `processing_status` is `ready` (TD-08); other states return a domain error through the existing error contract. The plan's "visibilidade pública/unlisted" (project-plan §1) is a Phase 04 concern, so delivery should be able to authorize per request without encoding visibility rules now. Depends on TD-01 and TD-05.

**Options:**

### Option A: Short-lived presigned GET URLs issued by the API (via BFF)
- The BFF asks the API for a playback/download URL; the API checks visibility and signs a GET (download adds `response-content-disposition=attachment`).
- **Pros:** Storage serves Range natively; no media bytes through Node; per-request authorization.
- **Cons:** URLs expire — TTL must cover a viewing session (re-fetch on 403); signing needs a browser-reachable storage host (see Notes).

### Option B: Stream through the API with Range handling (and through the BFF)
- Nest reads from storage and pipes ranges; Next proxies the stream.
- **Pros:** Storage stays fully private to the Docker network; full control over auth on every byte.
- **Cons:** Every byte of every view crosses Nest and Next — the opposite of "sem impacto na performance"; Range proxying is error-prone.

### Option C: Public-read bucket with unguessable object keys
- Objects readable without signature; the key is the secret.
- **Pros:** Simplest; no signing step.
- **Cons:** No revocation and no way to block non-`ready` videos or drafts — a leaked key is permanent access; incompatible with the visibility rules the plan introduces in Phase 04.

**Recommendation:** **Option A (Short-lived presigned GET URLs via BFF)** — Matches the C4 relation "Frontend → Object Storage: Streams" and the strict-BFF note, keeps bytes off Node, and keeps per-request authorization available for Phase 04. The playback-URL and download-URL endpoints are `@Public()` (anonymous users can watch, project-plan §1) and are issued only for videos whose `processing_status` is `ready`; any other state returns a domain error through the existing error contract (`phase-02-auth/TD-07`). Download uses the same signed GET with `response-content-disposition=attachment`. URLs are signed against `S3_PUBLIC_ENDPOINT` (TD-01), and the FE requests a fresh URL when storage answers 403 after expiry.

**Decision:** _[pending]_

---

## TD-07: Unique Public Video Identifier (URL)

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** "Pontos de Atenção" asks for a short URL that never conflicts. Internal PKs are `uuid` (`uuid_generate_v4()`); the public id is a separate column shared by DB (unique index), API routes and FE routes (`/watch/{id}`). Unlisted videos (phase 04) must not be enumerable.

**Options:**

### Option A: Random 11-char base64url id from `node:crypto` (64 bits) + unique index + retry
- `randomBytes(8).toString('base64url')`; on the (astronomically rare) unique violation, regenerate.
- **Pros:** YouTube-like short URLs; unguessable; no dependency; DB constraint guarantees "nunca conflite".
- **Cons:** Needs a small retry loop on insert; base64url includes `-`/`_` (URL-safe, but visually ambiguous).

### Option B: `nanoid` with a custom alphabet/length
- Same idea via library.
- **Pros:** Configurable alphabet (e.g. no look-alike chars); well known.
- **Cons:** `nanoid` 6.x declares `engines: ^22 || ^24 || >=26` — the project runs Node 25.6 (outside the range); v5 or an engine override required; adds a dependency for one line of crypto.

### Option C: Sqids encoding of a sequential integer
- Reversible short ids derived from an auto-increment column.
- **Pros:** Shortest ids; collision-free by construction.
- **Cons:** Reversible/enumerable — leaks upload volume and lets anyone walk unlisted videos; requires an extra sequential column.

### Option D: Expose the UUID directly
- `/watch/{uuid}`.
- **Pros:** Zero work; already unique.
- **Cons:** 36-char URLs, contradicts "URL curta"; exposes the internal PK.

**Recommendation:** **Option A (Random 11-char base64url id from `node:crypto`)** — Meets "curta e única" with a DB-enforced guarantee and is non-enumerable for unlisted videos, without a dependency whose engine range excludes the current runtime. The `uuid` PK stays internal; a separate public id column with a UNIQUE index is generated with `randomBytes(8).toString('base64url')` when the row is created, regenerated on unique violation, and used in API and FE routes (`/watch/{id}`).

**Decision:** _[pending]_

---

## TD-08: Video Lifecycle State Model (draft vs processing)

**Scope:** Cross-layer

**Capability:** Transversal — covers: Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The row is created when the upload starts (draft), then moves through upload → processing → ready/failed, written by the API (upload events) and by the worker (TD-04), and read by the FE (TD-09). Phase 04 will add editorial visibility (draft/public/unlisted). The enum values are a contract between DB, worker, API responses and FE.

An `uploading` state is needed because the plan requires the draft to exist "ao iniciar o upload" — i.e. before any byte is stored — so the row must distinguish "bytes still arriving" (resumable for hours, TD-02) from "processing" and from an abandoned upload. Whichever option is chosen, each transition has a single writer:

| Transition | Writer | Trigger |
|---|---|---|
| (none) → `uploading` | API | upload start (TD-02) |
| `uploading` → `processing` | API | upload completion detected (TD-12) + job enqueued (TD-03) |
| `processing` → `ready` | Worker | metadata + thumbnail stored (TD-10) |
| `processing` → `failed` | Worker | permanent error or retries exhausted (TD-13) |
| `failed` → `processing` | API | reprocessing, only if TD-13 allows it |

**Options:**

### Option A: Two orthogonal fields — `processing_status` + editorial `visibility`
- `processing_status`: `uploading | processing | ready | failed` (+ `failure_reason`); `visibility` starts at `draft` (phase 04 adds `public`/`unlisted`).
- **Pros:** Worker only touches processing; phase 04 only touches visibility; "publish" can require `ready` without encoding every combination.
- **Cons:** Two columns to keep in mind; FE must combine both for display.

### Option B: Single lifecycle enum
- e.g. `uploading | processing | draft | published | failed`.
- **Pros:** One field; simple queries in phase 03.
- **Cons:** Phase 04 combinations (unlisted + processing, published + reprocessing) explode the enum; worker and editor writes conflict on the same column.

**Recommendation:** **Option A (Orthogonal `processing_status` + `visibility`)** — Keeps the worker's and the editor's writes independent and lets Phase 04 add visibility without a migration that rewrites lifecycle semantics. `processing_status` is `uploading | processing | ready | failed` (plus `failure_reason`) and `visibility` starts at `draft`; every video references its owning channel (channel ↔ user is 1:1). `uploading` exists because the plan creates the draft "ao iniciar o upload", before any byte is stored. Each transition has a single writer: (none) → `uploading` by the API at upload start (TD-02); `uploading` → `processing` by the API on completion (TD-12), together with the enqueue (TD-03); `processing` → `ready` by the worker once metadata and thumbnail are stored (TD-10); `processing` → `failed` by the worker on a permanent error or exhausted retries; `failed` → `processing` by the API only if TD-13 allows reprocessing.

**Decision:** _[pending]_

---

## TD-09: Processing Status Propagation to the Client

**Scope:** Cross-layer

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** After the upload completes, processing takes seconds to minutes; the user should see when duration/thumbnail are ready or processing failed. Under strict BFF any real-time channel must pass through Next.js. Depends on TD-08.

**Options:**

### Option A: Client polling through the BFF
- The upload screen polls `GET /api/videos/{id}` (BFF → API) every few seconds until `ready | failed`.
- **Pros:** Stateless; trivially fits BFF + MSW tests; no new infra.
- **Cons:** Delay up to the poll interval; some wasted requests (bounded to screens that are open).

### Option B: Server-Sent Events through the BFF
- API emits status events (fed by worker/queue events); a Next Route Handler streams them to the browser.
- **Pros:** Near-instant updates; one-way fits the use case.
- **Cons:** Long-lived connections on both Next and Nest; cross-process fan-out (worker → API) needs Redis pub/sub or DB notifications; harder to test.

### Option C: WebSocket
- Bidirectional socket (e.g. `@nestjs/websockets`).
- **Pros:** Real-time; reusable for future features.
- **Cons:** Bypasses or complicates the strict BFF (Route Handlers don't proxy WebSockets); new auth path; overkill for one status field.

**Recommendation:** **Option A (Client polling through the BFF)** — Status changes a handful of times per upload, so polling is sufficient and keeps the BFF/testing model intact: the upload screen polls the video status route (BFF → API, owner-only) until `ready` or `failed`. SSE can replace it later without changing TD-08.

**Decision:** _[pending]_

---

## TD-10: FFmpeg Integration in the Worker

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The worker needs `ffprobe` (duration, codecs, resolution) and `ffmpeg` (thumbnail frame, remux/transcode per TD-05). The common Node wrapper `fluent-ffmpeg` is now deprecated on npm and archived. No best-practices skill in the project covers this.

**Options:**

### Option A: `node:child_process` spawn with a thin typed wrapper + FFmpeg from Debian apt
- `ffprobe -v error -print_format json -show_format -show_streams`; parse into a typed result. Binaries installed in the worker image (`node:*-slim` is Debian bookworm).
- **Pros:** No unmaintained dependency; full control over args, timeouts and stderr; JSON output is stable.
- **Cons:** Own the arg-building and error mapping (~100 LOC); FFmpeg version tied to the distro (bookworm ships 5.1).

### Option B: `fluent-ffmpeg`
- Fluent API over the same binaries.
- **Pros:** Familiar, many examples.
- **Cons:** Deprecated/archived — no fixes; loose typings; still needs the binaries.

### Option C: `child_process` wrapper + npm-pinned static binaries (`ffmpeg-static` / `ffprobe-static`)
- Same wrapper as A, but binaries come from npm.
- **Pros:** FFmpeg version pinned in the lockfile, independent of the image distro.
- **Cons:** Large binaries in `node_modules` (bind-mounted into the container); third-party static builds; licensing/provenance to review.

**Recommendation:** **Option A (`node:child_process` + FFmpeg from Debian apt)** — Avoids the deprecated `fluent-ffmpeg`, keeps the binary in the worker image where TD-04 isolates it, and Debian's FFmpeg covers `ffprobe` JSON (duration, codecs, resolution), thumbnail frame extraction and H.264/AAC faststart output. An `ffprobe` that cannot parse the file is a permanent error for TD-13. Worker tests use a small fixture video with the real binaries and the real queue.

**Decision:** _[pending]_

---

## TD-11: Frontend Upload Client

**Scope:** Frontend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** The browser must split the file, show progress, retry parts and resume after a reload. `fetch` exposes no upload progress, so XHR or a library is needed. **Depends on TD-02** — options below assume TD-02 A (S3 multipart); if TD-02 B wins, the choice becomes `@uppy/tus` vs `tus-js-client`.

**Options:**

### Option A: Uppy headless (`@uppy/core` + `@uppy/aws-s3` 6.x with multipart)
- Uppy drives part signing via BFF callbacks; UI is built with the project's shadcn components (no Uppy Dashboard).
- **Pros:** Parallel parts, retries, pause/resume and progress solved; resume-after-reload via Golden Retriever; actively maintained.
- **Cons:** New dependency tree; callbacks must be adapted to the BFF routes; MSW tests must stub storage `PUT`s too.

### Option B: Hand-rolled multipart client (XHR + small queue)
- `File.slice()`, XHR `upload.onprogress`, a concurrency-limited queue, state in `localStorage` for resume.
- **Pros:** No dependency; exact control; small surface.
- **Cons:** Owns retries, backoff, ETag collection, abort and resume edge cases — the hardest part of TD-02 A rebuilt by hand.

**Recommendation:** **Option A (Uppy headless with `@uppy/aws-s3`)** — Resumable multipart with retries is precisely what Uppy's S3 plugin implements, and using it headless keeps the existing design system. Its signing and completion callbacks call same-origin BFF routes only (strict BFF), while part bytes go directly to the presigned storage URLs.

**Decision:** _[pending]_

---

## TD-12: Upload Completion Trigger

**Scope:** Cross-layer

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Processing must start automatically once the upload ends. With browser → storage uploads (TD-02 A) the API does not see the bytes, so something must tell it the upload finished, verify the object, move the video `uploading → processing` (TD-08) and enqueue the job (TD-03). Affects the FE client (TD-11), BFF routes, API and storage configuration. Moot if TD-02 B (tus hooks) is chosen.

**Options:**

### Option A: Client-driven completion via BFF → API
- After the last part, the client calls a `complete` route (BFF → API) with the part ETags; the API issues `CompleteMultipartUpload`, checks the object with `HeadObject` (size ≤ 10GB and equal to the declared size), then transitions the video and enqueues the job.
- **Pros:** Works on any S3-compatible server; the API is the single writer of the transition; size violations are rejected synchronously with a domain error; same flow in dev and prod.
- **Cons:** If the browser disappears after the last part, the video stays `uploading` until the client resumes (Uppy re-sends `complete`) or the abandoned-upload cleanup runs.

### Option B: Storage event notifications
- The bucket emits an `ObjectCreated` event (webhook or queue) that the API consumes to trigger processing.
- **Pros:** Independent of the client staying online.
- **Cons:** Not implemented in Garage (TD-01 B) and configured differently in MinIO and AWS S3 (SNS/SQS/EventBridge) — dev/prod divergence; with TD-02 A the API itself issues `CompleteMultipartUpload`, so the event only echoes an action the API already performed; new inbound endpoint to secure.

### Option C: Periodic reconciliation
- A scheduled job lists videos in `uploading` and checks storage for completed objects.
- **Pros:** Catches uploads whose `complete` call was lost.
- **Cons:** Adds latency equal to the schedule interval; extra storage/DB load; still needs the API to issue `CompleteMultipartUpload`, so it cannot be the primary trigger.

**Recommendation:** **Option A (Client-driven completion via BFF → API)** — With presigned multipart the API already performs the completion step, so making it the trigger is the simplest, storage-agnostic path (Garage implements no bucket notifications). On `complete`, the API (owner-only) issues `CompleteMultipartUpload`, checks the object with `HeadObject` (at most 10GB and equal to the declared size, otherwise a domain error), then moves the video to `processing` and enqueues the processing job. Abandoned uploads are handled by cleanup (lifecycle abort of incomplete multipart uploads plus removal of stale drafts), not by a second trigger.

**Decision:** _[pending]_

---

## TD-13: Processing Failure Policy

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The worker can fail permanently (file is not a video, unsupported codec, corrupt container — detected by `ffprobe`, TD-10) or transiently (storage/DB unavailable, worker restart, timeout). The policy defines when a video becomes `failed` (TD-08), what is stored, and what the owner can do next. Both queue options (TD-03) support attempts with backoff (BullMQ `attempts`/`backoff`, pg-boss `retryLimit`/`retryBackoff`).

**Options:**

### Option A: Classified errors + bounded retries + manual reprocess
- Permanent errors → `failed` immediately with `failure_reason`; transient errors → retried (e.g. 3 attempts, exponential backoff) and `failed` only after the last attempt. The original is kept; the channel owner may request reprocessing (`failed → processing`).
- **Pros:** Transient outages never force a 10GB re-upload; invalid files fail fast with a clear reason; failed jobs stay inspectable in the queue.
- **Cons:** Needs error classification in the worker and one extra authenticated endpoint; failed originals keep consuming storage until deleted.

### Option B: Bounded retries, `failed` is terminal
- Same retries as A, but `failed` cannot be reprocessed; the original is deleted and the owner must upload again.
- **Pros:** Simplest state machine; no storage kept for failed videos.
- **Cons:** A transient outage that outlasts the retries costs the user a full re-upload.

### Option C: No automatic retry
- The first error marks the video `failed`; reprocessing is manual only.
- **Pros:** Simplest worker; fully predictable.
- **Cons:** Routine blips (restart, network) fail uploads that would have succeeded a minute later.

**Recommendation:** **Option A (Classified errors + bounded retries + manual reprocess)** — The expensive step for the user is the 10GB upload, so the policy should protect it from transient failures while failing invalid files immediately. Permanent errors (`ffprobe` cannot parse the file, unsupported content) mark the video `failed` at once with a `failure_reason`; transient errors are retried with exponential backoff and mark it `failed` only after the last attempt. The original is kept, and the channel owner can request reprocessing (`failed → processing`) through an authenticated endpoint. Retry counts are tunable values, not structural choices.

**Decision:** _[pending]_

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Local S3-compatible storage server (dev and tests) | B (Garage) | _[pending]_ |
| TD-02 | Cross-layer | Large-file upload protocol | A (S3 multipart, presigned parts, browser → storage) | _[pending]_ |
| TD-03 | Backend | Background job queue | A (BullMQ + Redis) — B (pg-boss) close second | _[pending]_ |
| TD-04 | Backend | Video worker topology | A (same codebase, second entrypoint + service) | _[pending]_ |
| TD-05 | Cross-layer | Playback format and transcoding policy | A (progressive MP4 + faststart) — suggestion beyond the plan; C is the literal reading | _[pending]_ |
| TD-06 | Cross-layer | Media delivery path (streaming and download) | A (short-lived presigned GET via BFF) | _[pending]_ |
| TD-07 | Cross-layer | Unique public video identifier | A (11-char base64url from `node:crypto`) | _[pending]_ |
| TD-08 | Cross-layer | Video lifecycle state model | A (`processing_status` + `visibility`) | _[pending]_ |
| TD-09 | Cross-layer | Processing status propagation | A (polling via BFF) | _[pending]_ |
| TD-10 | Backend | FFmpeg integration in the worker | A (`child_process` + apt FFmpeg) | _[pending]_ |
| TD-11 | Frontend | Frontend upload client | A (Uppy headless + `@uppy/aws-s3`) | _[pending]_ |
| TD-12 | Cross-layer | Upload completion trigger | A (client-driven `complete` via BFF → API) | _[pending]_ |
| TD-13 | Backend | Processing failure policy | A (classified errors + bounded retries + manual reprocess) | _[pending]_ |

## Notes

- **Dependency chain.** TD-04 depends on TD-03; TD-09 on TD-08; TD-11 and TD-12 on TD-02 (both moot under TD-02 B, where tus hooks and `@uppy/tus` take over); TD-13 on TD-03 and TD-08.
- **Testing guide update.** Both TD-01 options put a real S3-compatible bucket in Docker, so `external-systems.md` ("Object Storage — Local Filesystem") must be revised to "real S3-compatible bucket in Docker", mirroring the Postgres strategy; the queue section is already prepared for BullMQ (TD-03 A). Worker tests need a small fixture video and real `ffprobe`/`ffmpeg` in the worker image (TD-10), plus the real queue service from TD-03.
- **Public vs internal storage endpoint (Docker networking).** Presigned URL signatures include the host. The API and worker reach storage via the Compose service name (`S3_ENDPOINT=http://<storage-service>:<port>`, per `CLAUDE.md`), but the browser cannot resolve that name — signing needs a separate, browser-reachable `S3_PUBLIC_ENDPOINT=<host reachable by the browser>`, whose value is set only in `.env`. This does not break the Compose-service-name rule, which governs container-to-container traffic; it is an env-key contract (Joi schema + `.env.example` + compose) to settle in `/plan-build`.
- **Storage costs ("Pontos de Atenção").** A lifecycle rule with `AbortIncompleteMultipartUpload` removes abandoned parts; drafts whose upload never completed need a cleanup job (can reuse the TD-03 queue). Both are implementation items, not TDs.
- **Compose impact (informative, for `/plan-build`).** `nestjs-project/compose.yaml` gains: the storage service (TD-01) with a persistent volume and a bucket bootstrap step; the queue service if TD-03 A or C (none for B); and a `video-worker` service (TD-04 A) built from an image with FFmpeg (TD-10). `nestjs-api` and `video-worker` depend on `db`, storage and queue so the whole backend comes up with `docker compose up -d`.
- **Out of scope for this phase.** HLS/DASH and multiple renditions (TD-05 B), CDN delivery, storage quotas, and Phase 04 visibility rules (public/unlisted) — none is required by the Phase 03 bullets.
- **Risks.** Worker CPU/time on large sources if transcoding is chosen (TD-05 A); storage growth from originals plus any playback copy (TD-05 A) and failed videos kept for reprocessing (TD-13 A); bucket CORS must expose `ETag` to the frontend origin or multipart completion fails silently (TD-02 A).
- **Dropped as implementation details (resolved by `implement`):** storage key layout (`videos/{id}/original`, `.../thumbnail.jpg`), part size, thumbnail frame selection, presigned TTL values, player component (native `<video>` suffices under TD-05 A).
- **Research sources.** The context7 MCP was not available in this session; versions were taken from the npm registry (2026-11-29): `@tus/server` 2.4.7, `@tus/s3-store` 2.1.0, `@nestjs/bullmq` 12.0.2, `bullmq` 6.7.10, `pg-boss` 12.40.0, `@aws-sdk/client-s3` 3.1180.0, `@uppy/aws-s3` 6.3.1, `hls.js` 1.7.4, `nanoid` 6.0.2, `fluent-ffmpeg` 2.1.3 (deprecated). Garage S3 compatibility: garagehq.deuxfleurs.fr reference manual. MinIO status: GitHub `minio/minio` (archived 2026-04-25) and secondary reports. Re-check docs against installed versions via context7 before `/implement`.
- **New library candidates (for `library-refs.md`, filled by `/plan-resolve` once TDs are decided):** backend — `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` (TD-01/02/06), `@nestjs/bullmq` + `bullmq` or `pg-boss` (TD-03); frontend — `@uppy/core`, `@uppy/aws-s3` (TD-11). No new library for TD-07 (`node:crypto`) or TD-10 (`node:child_process` + system FFmpeg). Compatibility with NestJS 11 / Node 25 must be confirmed via context7 at that stage.
