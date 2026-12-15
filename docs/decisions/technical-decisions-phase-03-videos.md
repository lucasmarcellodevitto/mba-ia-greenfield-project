---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-11-29
scope_description: "Phase 03 — video upload (up to 10GB, resumable), draft pre-registration, background processing (metadata + thumbnail) via a queue and an FFmpeg worker, object storage (MinIO locally, S3 in production), unique public video URLs, streaming playback and download. Covers the backend and the API↔storage contracts consumed by clients; the frontend is out of scope for this phase."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — owns storage integration, upload orchestration endpoints, the queue publisher, the video worker (TD-04), the `videos` entity/state model, failure handling, and media delivery URLs. Covered by every TD in this document (TD-01 to TD-11).
- `next-frontend/` — **out of scope for this phase** ("a interface de vídeo não faz parte do escopo desta fase" — Desafio 05 statement, recorded in `docs/project-plan.md`, Fase 03 "Escopo" note). No frontend TD is decided here; this document only defines the HTTP contract that clients (including the existing BFF) will consume.

> **Inherited constraints (not reopened):**
> - **Strict BFF** — browser calls only same-origin Next.js routes, backend URL is server-only (`next-frontend-config-base/TD-03` A). No frontend work happens in this phase, but the API contract defined here must stay consumable under that rule; the TD explicitly anticipated that large media would use object-storage URLs (presigned), not the backend URL.
> - **Object storage is S3-compatible** — the architecture diagram fixes `Object Storage: "S3 or MinIO"`: MinIO runs locally in Docker and S3 in production. The storage itself is not reopened; TD-01 only decides how buckets, object keys and access are organized.
> - **Ownership and access** — a video belongs to a channel, and channel ↔ user is 1:1 (`channel.entity.ts` / `user.entity.ts`, `@OneToOne`). The global `JwtAuthGuard` (`auth.module.ts`, `APP_GUARD`; `phase-02-auth/TD-02`) protects upload endpoints by default; only the channel owner may start, complete or inspect an upload. Watching and downloading are anonymous ("qualquer pessoa pode assistir vídeos sem cadastro" — project-plan §1), so those endpoints are `@Public()`.
> - Error contract (`phase-02-auth/TD-07`), validation (`phase-02-auth/TD-06`), config via `registerAs` + Joi (`phase-01-configuracao-base/TD-01..TD-04`) apply unchanged.
>
> **Constraint under tension:** `.claude/skills/testing-guide-nestjs-project/references/external-systems.md` records "Object Storage — Local Filesystem in dev and tests, S3 in production" as a team-confirmed testing strategy. A real MinIO bucket in dev/test (TD-01) and presigned uploads (TD-02 A) are incompatible with that strategy as written; deciding TD-01 implies updating the testing guide.

---

## TD-01: Object Storage Organization and Access

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The architecture diagram fixes the storage as S3-compatible ("S3 or MinIO"): MinIO in Docker Compose for dev and tests, S3 in production. This is not reopened. What remains open is how buckets, object keys and access are organized so that one `@aws-sdk/client-s3` code path (presigned URLs, multipart, Range) is exercised from dev to prod. Research note: the MinIO Community Edition entered maintenance mode in Dec 2025, stopped publishing official binaries/images, and its GitHub repo was archived on 2026-04-25. This does not change the storage choice, but the MinIO image must be pinned to an explicit release tag (the last community release is `RELEASE.2025-10-15`); the risk is recorded in Notes.

**Options:**

### Option A: Single private bucket with per-video prefixes
- One private bucket; keys derived from the internal video `uuid`: `videos/{videoId}/original`, `videos/{videoId}/thumbnail.jpg` (plus the playback file if TD-05 A is chosen).
- **Pros:** One bucket to bootstrap, one CORS and one lifecycle configuration; keys never depend on title or original filename; all objects of a video share a prefix (simple cleanup).
- **Cons:** Lifecycle rules must be scoped by prefix; originals and thumbnails share bucket-level policies.

### Option B: Two private buckets (videos and thumbnails)
- Separate buckets for source/playback files and for thumbnails, same key derivation.
- **Pros:** Independent policies and lifecycle per object type.
- **Cons:** Two buckets to bootstrap, configure (CORS) and test; more env keys; cleanup of a video spans two buckets.

### Option C: Public-read bucket
- Objects readable without signature; uploads still go through presigned URLs.
- **Pros:** No signing step for reads.
- **Cons:** No revocation and no way to block non-`ready` videos or drafts (see TD-06 C); incompatible with the visibility rules the plan introduces in Phase 04.

**Recommendation:** **Option A (Single private bucket with per-video prefixes)** — The simplest layout that keeps every object private and portable between MinIO and S3: keys are derived from the internal `uuid` (`videos/{videoId}/original`, `videos/{videoId}/thumbnail.jpg`), so they never change with title edits, and a single bucket needs one bootstrap step, one CORS rule (allowing the client origin and exposing `ETag`, TD-02) and one lifecycle configuration. The bucket is private (no public-read; see TD-06). Containers reach MinIO by Compose service name (`S3_ENDPOINT=http://<storage-service>:<port>`), while presigned URLs are signed against a separate browser-reachable `S3_PUBLIC_ENDPOINT` whose value is set only in `.env`; both keys go into the Joi env schema and `.env.example`. The MinIO service in `nestjs-project/compose.yaml` is pinned to an explicit release tag, with a persistent volume and a bucket bootstrap step. Deciding this TD also means revising the testing guide's object-storage strategy to a real MinIO bucket in Docker. Choose B if independent lifecycle policies per object type outweigh the extra bootstrap and configuration.

**Decision:** A: Single private bucket with per-video prefixes
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-05 — MinIO image pinned to the community build `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` (digest `sha256:b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372`), because the official `minio/minio` and `quay.io/minio/minio` images are no longer pullable. CORS split by environment: locally no bucket CORS rule (MinIO rejects `PutBucketCors` with `NotImplemented`; its default already answers preflight for the request origin and exposes `ETag`; restrict with `MINIO_API_CORS_ALLOW_ORIGIN` if needed), and the bucket CORS rule (client origin + expose `ETag`) applies only on AWS S3. Rationale: tested on 2026-12-05 against `pgsty/minio` and `cgr.dev/chainguard/minio` (same results); third-party image provenance is a known risk, consistent with the Community Edition maintenance-mode note in Context.
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (`PutBucketCors`/`PutBucketLifecycleConfiguration` for the bucket bootstrap, and the presigning client on `S3_PUBLIC_ENDPOINT`). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.
- 2026-12-07 — Endpoint rule scoped: the public client (`S3_PUBLIC_ENDPOINT`) signs only the presigned URLs handed to browsers (part uploads, playback, download, thumbnail). URLs consumed inside the Compose network — the worker's `ffprobe`/`ffmpeg` reading the original (phase-03-videos/TD-09) — are presigned with the server client on `S3_ENDPOINT`, because the public endpoint is generally not reachable from inside the containers. Rationale: resolves IC-4 — TD-09's internal presigned URL contradicted the literal rule that every presigned URL is signed against `S3_PUBLIC_ENDPOINT`.

---

## TD-02: Large-File Upload Protocol (≤10GB, resumable)

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** "Pontos de Atenção" requires the 10GB upload not to block the system and to be resumable after a connection failure, so a single multipart/form-data request is out. Under strict BFF, bytes that go "through the backend" go browser → Next.js Route Handler → Nest, i.e. two hops of up to 10GB each. Affects the Nest endpoints and the HTTP contract consumed by clients.

**Options:**

### Option A: S3 multipart upload with presigned part URLs (client → storage direct)
- The API creates the draft + `CreateMultipartUpload`, signs part URLs on demand, and calls `CompleteMultipartUpload`; the client `PUT`s parts straight to storage. Resume = `ListParts` + upload missing parts.
- **Pros:** Zero media bytes through Next or Nest; parallel parts; resume built into S3 semantics; fits the strict-BFF note (storage URL ≠ backend URL).
- **Cons:** Bucket CORS must allow the client origin and expose `ETag`; S3 limits of 5MiB min part / 10,000 parts (pick parts of ~16–64MiB for 10GB); size limit must be enforced by the API (declared size + `HeadObject` on complete).

### Option B: tus protocol served by Nest (`@tus/server` 2.x + `@tus/s3-store` / `@tus/file-store`)
- Mount the tus handler on the Express adapter; clients use a tus client (`tus-js-client` / `@uppy/tus`). Hooks (`onUploadCreate`, `onUploadFinish`) create the draft and enqueue processing.
- **Pros:** Open resumable standard; upload lifecycle hooks live in the API (completion detection is built in — TD-10 becomes moot).
- **Cons:** Bytes cross Nest — and, under strict BFF, also a streaming proxy Route Handler in Next (two 10GB hops, timeouts, back-pressure) — or the tus endpoint must be exposed publicly, which requires revising `next-frontend-config-base/TD-03`. No official NestJS integration (raw `req/res` wiring).

### Option C: Custom chunked upload through the API
- Fixed-size chunks with an upload-session id; the API appends/assembles and tracks the received offset.
- **Pros:** No new protocol or library; works on any storage.
- **Cons:** Reinvents tus (offset tracking, integrity, retries, assembly); same double-hop cost as B; most code to own and test.

**Recommendation:** **Option A (S3 multipart with presigned part URLs)** — The only option where 10GB never touches the Node processes ("sem impacto na performance") and that does not reopen the strict-BFF decision. Starting an upload is an authenticated API call (protected by the global `JwtAuthGuard`) that rejects a declared size above 10GB, creates the video row owned by the caller's channel in `draft` (TD-08) and opens the multipart upload; part URLs are signed only for the owner of that video. The bucket CORS must allow the client origin and expose `ETag` (TD-01). How the API learns that the upload finished, and the final size check, are decided in TD-10.

**Decision:** A: S3 multipart upload with presigned part URLs (client → storage direct)
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (`CreateMultipartUpload`, `ListParts` and presigned `UploadPart` URLs). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.

---

## TD-03: Background Job Queue

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture leaves the Message Queue as "TBD". The API publishes a job when an upload completes (trigger in TD-10); the worker (TD-04) consumes it. Needs retries with backoff, concurrency limits (FFmpeg is CPU-heavy), and failure visibility (policy in TD-11).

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

**Recommendation:** **Option A (BullMQ + Redis)** — Official Nest integration (`@nestjs/bullmq` peers `@nestjs/*` ^11) and the richest job controls for a CPU-bound worker: attempts with backoff for TD-11 and per-worker concurrency limits. Adds a Redis service to `nestjs-project/compose.yaml` that the API and the worker depend on. Option B (pg-boss) is an honest equal if avoiding a new container and getting transactional enqueue matter more than tooling (volume here is low either way).

**Decision:** A: BullMQ + Redis (`@nestjs/bullmq`)
**Libraries:** @nestjs/bullmq, bullmq

**Revisions:**
- 2026-12-07 — Enqueue is idempotent: the `process-video` job uses `jobId = videoId`. Because BullMQ ignores an `add` whose `jobId` already exists (library-refs.md → bullmq), a job left in the failed set is removed before the same video is enqueued again (reprocess), and completed jobs are removed on completion. Recovery of a lost enqueue is defined in TD-10. Rationale: from the review of phase-03-videos.md (Phase A) — an enqueue that failed after the status commit left the video stuck in `processing`.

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

**Recommendation:** **Option A (Same codebase, second entrypoint and Compose service)** — Honors the diagram's separate container and isolates FFmpeg load while reusing the existing entities/config without introducing monorepo package tooling. Concretely: `src/main.worker.ts` boots `NestFactory.createApplicationContext(WorkerModule)` with no HTTP server and no HTTP-only modules, and a `video-worker` service in `nestjs-project/compose.yaml` is built from an image with FFmpeg (TD-09) and depends on `db`, storage and queue, so it starts with the rest of the backend on `docker compose up -d`.

**Decision:** A: Same `nestjs-project` codebase, second entrypoint and Compose service
---

## TD-05: Playback Format and Transcoding Policy

**Scope:** Backend

**Capability:** Transversal — covers: Reprodução via streaming (sem necessidade de download completo); Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The plan asks only for "extração de duração e metadados" and for playback "sem necessidade de download completo"; it does **not** ask for transcoding. Uploads, however, arrive in arbitrary containers/codecs (MOV, MKV, HEVC, MP4 with `moov` at the end), and what the worker produces defines what clients need to play it and how much CPU each upload costs. Option C is the literal reading of the plan; Options A and B add processing that the plan does not require and are presented as suggestions (origin: browser codec/container compatibility). Affects the worker pipeline and the delivery contract (TD-06).

**Options:**

### Option A: Progressive MP4 (H.264/AAC, `+faststart`) served with HTTP Range
- _Suggestion beyond the plan._ Worker remuxes when the source is already browser-compatible and transcodes otherwise; the result plays in a native browser `<video>` element.
- **Pros:** Native playback everywhere; seek via Range without extra libs; one rendition = simple storage; remux path is cheap.
- **Cons:** No adaptive bitrate — slow connections buffer on high-bitrate sources; a full transcode of long 10GB sources is still heavy.

### Option B: HLS with an adaptive bitrate ladder
- _Suggestion beyond the plan._ Worker produces several renditions + `.m3u8` playlists and segments; clients need `hls.js` (1.7.x) with Safari native fallback.
- **Pros:** Adaptive quality; industry-standard streaming format.
- **Cons:** Several transcodes per upload (much more CPU/time and storage); many objects per video; presigned delivery (TD-06 A) of segment lists needs per-segment signing or a signing proxy.

### Option C: Serve the original file as-is (metadata extraction only)
- _Literal reading of the plan._ No transcoding; play the uploaded bytes via Range. Optionally restrict accepted uploads to browser-playable formats.
- **Pros:** Exactly what the plan asks (only duration/metadata); least CPU; simplest worker.
- **Cons:** Uploads in HEVC, MKV or non-faststart MP4 won't play or seek reliably in browsers — unless the accepted formats are restricted at upload time, which narrows what users can publish.

**Recommendation:** **Option A (Progressive MP4, H.264/AAC with `+faststart`)** — A suggestion beyond the plan: the plan does not require transcoding, but without it "reprodução via streaming" only holds for uploads that are already browser-playable. A is the smallest addition that makes it hold for arbitrary uploads: the worker remuxes compatible sources and transcodes the rest into one playback MP4 stored next to the original (TD-01 prefix), and browsers play it natively over HTTP Range. If the team prefers to stay strictly within the plan, choose C and restrict accepted formats at upload start. HLS (B) stays out of scope for this phase.

**Decision:** C: Serve the original file as-is (metadata extraction only)
**Libraries:** —

**Revisions:**
- 2026-12-05 — Prose aligned with the decided option C: the original file is served as-is, the worker only extracts metadata (`ffprobe`) and a thumbnail, and no playback rendition is produced; playability in browsers is guaranteed by the accepted-format policy in accepted-upload-formats/TD-01. Rationale: resolves IC-1 — the Recommendation prose still described option A.

---

## TD-06: Media Delivery Path (Streaming and Download)

**Scope:** Backend

**Capability:** Transversal — covers: Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** Under strict BFF the browser never sees the backend URL. Playback and download of multi-GB files need Range support and must not funnel bytes through Node. Regardless of option, playback/download is only offered for videos whose `status` is `ready` (TD-08); other states return a domain error through the existing error contract. The plan's "visibilidade pública/unlisted" (project-plan §1) is a Phase 04 concern, so delivery should be able to authorize per request without encoding visibility rules now. Depends on TD-01 and TD-05.

**Options:**

### Option A: Short-lived presigned GET URLs issued by the API
- A client (under strict BFF, the frontend's server side) asks the API for a playback/download URL; the API checks the video state and signs a GET (download adds `response-content-disposition=attachment`).
- **Pros:** Storage serves Range natively; no media bytes through Node; per-request authorization.
- **Cons:** URLs expire — TTL must cover a viewing session (re-fetch on 403); signing needs a browser-reachable storage host (see Notes).

### Option B: Stream through the API with Range handling (and through the BFF)
- Nest reads from storage and pipes ranges; under strict BFF, Next also proxies the stream.
- **Pros:** Storage stays fully private to the Docker network; full control over auth on every byte.
- **Cons:** Every byte of every view crosses Nest (and Next) — the opposite of "sem impacto na performance"; Range proxying is error-prone.

### Option C: Public-read bucket with unguessable object keys
- Objects readable without signature; the key is the secret.
- **Pros:** Simplest; no signing step.
- **Cons:** No revocation and no way to block non-`ready` videos or drafts — a leaked key is permanent access; incompatible with the visibility rules the plan introduces in Phase 04.

**Recommendation:** **Option A (Short-lived presigned GET URLs issued by the API)** — Matches the C4 relation "Frontend → Object Storage: Streams" and the strict-BFF note, keeps bytes off Node, and keeps per-request authorization available for Phase 04. The playback-URL and download-URL endpoints are `@Public()` (anonymous users can watch, project-plan §1) and are issued only for videos whose `status` is `ready`; any other state returns a domain error through the existing error contract (`phase-02-auth/TD-07`). Download uses the same signed GET with `response-content-disposition=attachment`. URLs are signed against `S3_PUBLIC_ENDPOINT` (TD-01), and clients request a fresh URL when storage answers 403 after expiry.

**Decision:** A: Short-lived presigned GET URLs issued by the API
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-07 — In Phase 03 every `ready` video is playable and downloadable anonymously by its public id. TD-08's `status` describes only the processing lifecycle; Phase 04 adds publication/visibility as a separate column, so `draft` does not collide with Phase 04's rascunho → publicação. Public endpoints (`GET /videos/:id`, `/playback-url`, `/download-url`) return 404 VIDEO_NOT_FOUND for any video whose `status != ready`, for every caller including the owner, so drafts and failures are not revealed; the owner follows progress through `GET /videos/:id/status`. Rationale: resolves AMB-2 (clarification) — the resolution existed only in validation.md.
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (presigned `GetObject` URLs, with `ResponseContentDisposition` for download). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.

---

## TD-07: Unique Public Video Identifier (URL)

**Scope:** Backend

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** "Pontos de Atenção" asks for a short URL that never conflicts. Internal PKs are `uuid` (`uuid_generate_v4()`); the public id is a separate column enforced by the DB (unique index) and used in API routes (and, in a later phase, frontend routes such as `/watch/{id}`). Unlisted videos (phase 04) must not be enumerable.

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
- `/videos/{uuid}`.
- **Pros:** Zero work; already unique.
- **Cons:** 36-char URLs, contradicts "URL curta"; exposes the internal PK.

**Recommendation:** **Option A (Random 11-char base64url id from `node:crypto`)** — Meets "curta e única" with a DB-enforced guarantee and is non-enumerable for unlisted videos, without a dependency whose engine range excludes the current runtime. The `uuid` PK stays internal; a separate public id column with a UNIQUE index is generated with `randomBytes(8).toString('base64url')` when the row is created, regenerated on unique violation, and used in the API routes.

**Decision:** A: Random 11-char base64url id from `node:crypto` (64 bits) + unique index + retry

---

## TD-08: Video Lifecycle State Model

**Scope:** Backend

**Capability:** Transversal — covers: Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The Phase 03 scope defines the cycle **rascunho → processando → pronto/erro**, reflected in the database. The row is created as a draft when the upload starts (before any byte is stored), then moves to processing, then to ready or failed. It is written by the API (upload events) and by the worker (TD-04), and read by API clients through an owner-only status endpoint. Phase 04 will add editorial visibility (public/unlisted, project-plan §1). The enum values are a contract between DB, worker and API responses.

Whichever option is chosen, each transition has a single writer:

| Transition | Writer | Trigger |
|---|---|---|
| (none) → `draft` | API | upload start (TD-02) |
| `draft` → `processing` | API | upload completion detected (TD-10) + job enqueued (TD-03) |
| `processing` → `ready` | Worker | metadata + thumbnail stored (TD-09) |
| `processing` → `failed` | Worker | permanent error or retries exhausted (TD-11) |
| `failed` → `processing` | API | reprocessing, only if TD-11 allows it |

**Options:**

### Option A: Single status field following the plan's cycle
- `status`: `draft | processing | ready | failed` (`failed` = "erro"), plus `failure_reason`. While `draft`, the row also keeps the multipart upload id (TD-02) and its creation time, so an upload in progress is resumable and an abandoned one can be identified by age. Phase 04 adds visibility as its own column.
- **Pros:** Literal match with the cycle required by the plan (rascunho → processando → pronto/erro); one field to query and assert in tests; each value has a single writer.
- **Cons:** `draft` covers both "bytes still arriving" and "abandoned upload" — distinguishing them relies on the upload id and age (cleanup in Notes); Phase 04 must add a separate visibility column instead of extending this enum.

### Option B: Separate `uploading` state plus an orthogonal `visibility` field
- `processing_status`: `uploading | processing | ready | failed`; `visibility` starts at `draft` (Phase 04 adds `public`/`unlisted`).
- **Pros:** Explicit upload-in-progress state; Phase 04 only touches visibility.
- **Cons:** Departs from the cycle defined in the plan — "rascunho" stops being a status and becomes a visibility value, so "rascunho → processando → pronto/erro" is no longer reflected in one column; adds a column whose only Phase 03 value is constant.

**Recommendation:** **Option A (Single status field following the plan's cycle)** — It reflects in the database exactly the cycle the plan requires. `status` is `draft | processing | ready | failed` (with `failed` standing for "erro") plus `failure_reason`, and every video references its owning channel (channel ↔ user is 1:1). The draft exists from upload start, before any byte is stored, and keeps the multipart upload id so the upload can be resumed; stale drafts are handled by cleanup (Notes). Each transition has a single writer: (none) → `draft` by the API at upload start (TD-02); `draft` → `processing` by the API on completion (TD-10), together with the enqueue (TD-03); `processing` → `ready` by the worker once metadata and thumbnail are stored (TD-09); `processing` → `failed` by the worker on a permanent error or exhausted retries; `failed` → `processing` by the API only if TD-11 allows reprocessing. Visibility (public/unlisted) is left to Phase 04 as a separate column.

**Decision:** A: Single status field following the plan's cycle
**Libraries:** —

**Revisions:**
- 2026-12-07 — `status` describes only the processing lifecycle (`draft | processing | ready | failed`) and does not indicate publication; publication/visibility is a separate column added in Phase 04. Rationale: resolves AMB-2 (clarification) — the resolution existed only in validation.md.
- 2026-12-07 — The `videos` entity gains `title` (optional at upload start; defaults to the filename without its extension), `storage_key` (object key of the original, `videos/{id}/original`) and `thumbnail_key` (object key of the thumbnail, `videos/{id}/thumbnail.jpg`) as columns. Rationale: the challenge statement (enunciado do Desafio 05) requires the video entity to carry a title and the storage keys of the file and of the thumbnail; gap found in the review of phase-03-videos.md (Phase A).

---

## TD-09: FFmpeg Integration in the Worker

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

**Recommendation:** **Option A (`node:child_process` + FFmpeg from Debian apt)** — Avoids the deprecated `fluent-ffmpeg`, keeps the binary in the worker image where TD-04 isolates it, and Debian's FFmpeg covers `ffprobe` JSON (duration, codecs, resolution), thumbnail frame extraction and H.264/AAC faststart output. An `ffprobe` that cannot parse the file is a permanent error for TD-11. Worker tests use a small fixture video with the real binaries and the real queue.

**Decision:** A: `node:child_process` spawn with a thin typed wrapper + FFmpeg from Debian apt
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-05 — FFmpeg scope limited to what TD-05 C requires: `ffprobe` JSON (duration, codecs, resolution, plus the codec allowlist check from accepted-upload-formats/TD-01) and the thumbnail frame extraction; no H.264/AAC faststart or any other playback output is produced. Rationale: resolves IC-2 — the Recommendation prose still assumed TD-05 option A's playback rendition.
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (presigned internal `GetObject` URL read by `ffprobe`/`ffmpeg`, and the upload of the thumbnail object). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.
- 2026-12-07 — `ffprobe` and `ffmpeg` read the original through an internal presigned GET URL signed with the server client (`S3_ENDPOINT`), using HTTP Range requests, so the worker never downloads the whole file (up to 10GB) to its disk. Rationale: from the review of phase-03-videos.md (Phase A) — downloading the original to the worker disk made disk use and time grow with the file size.

---

## TD-10: Upload Completion Trigger

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Processing must start automatically once the upload ends. With client → storage uploads (TD-02 A) the API does not see the bytes, so something must tell it the upload finished, verify the object, move the video `draft → processing` (TD-08) and enqueue the job (TD-03). Affects the API contract and the storage configuration. Moot if TD-02 B (tus hooks) is chosen.

**Options:**

### Option A: Client-driven completion via the API
- After the last part, the client calls a `complete` endpoint on the API with the part ETags; the API issues `CompleteMultipartUpload`, checks the object with `HeadObject` (size ≤ 10GB and equal to the declared size), then transitions the video and enqueues the job.
- **Pros:** Works on any S3-compatible server; the API is the single writer of the transition; size violations are rejected synchronously with a domain error; same flow in dev and prod.
- **Cons:** If the client disappears after the last part, the video stays `draft` until the client resumes and re-sends `complete`, or the abandoned-upload cleanup runs.

### Option B: Storage event notifications
- The bucket emits an `ObjectCreated` event (webhook or queue) that the API consumes to trigger processing.
- **Pros:** Independent of the client staying online.
- **Cons:** Configured differently in MinIO and AWS S3 (SNS/SQS/EventBridge) — dev/prod divergence; with TD-02 A the API itself issues `CompleteMultipartUpload`, so the event only echoes an action the API already performed; new inbound endpoint to secure.

### Option C: Periodic reconciliation
- A scheduled job lists videos in `draft` with an open multipart upload and checks storage for completed objects.
- **Pros:** Catches uploads whose `complete` call was lost.
- **Cons:** Adds latency equal to the schedule interval; extra storage/DB load; still needs the API to issue `CompleteMultipartUpload`, so it cannot be the primary trigger.

**Recommendation:** **Option A (Client-driven completion via the API)** — With presigned multipart the API already performs the completion step, so making it the trigger is the simplest, storage-agnostic path (bucket notifications would diverge between MinIO and AWS S3). On `complete`, the API (owner-only) issues `CompleteMultipartUpload`, checks the object with `HeadObject` (at most 10GB and equal to the declared size, otherwise a domain error), then moves the video to `processing` and enqueues the processing job. Abandoned uploads are handled by cleanup (abort of incomplete multipart uploads plus removal of stale drafts), not by a second trigger.

**Decision:** A: Client-driven completion via the API
**Libraries:** @aws-sdk/client-s3

**Revisions:**
- 2026-12-05 — Cleanup of abandoned uploads defined: a bucket lifecycle rule `AbortIncompleteMultipartUpload` (e.g., 7 days) plus a repeatable BullMQ job that deletes `draft` videos with no upload activity for 7 days (DB row and storage objects); thresholds are tunable values. Rationale: resolves AMB-1 — the cleanup mechanism and threshold were unspecified.
- 2026-12-05 — Abandoned multipart uploads are aborted by the cleanup job itself: for each stale `draft`, it calls `AbortMultipartUpload` with the `uploadId` stored on the draft (TD-08), then deletes the storage objects and the DB row. The `AbortIncompleteMultipartUpload` bucket lifecycle rule becomes an optional safety net applied only on AWS S3. Rationale: tested on 2026-12-05 — MinIO (`pgsty/minio`, `cgr.dev/chainguard/minio`) rejects that lifecycle rule with `InvalidArgument` while accepting a plain `Expiration` rule, and `ListMultipartUploads`/`AbortMultipartUpload` work as expected; aborting via the job behaves the same on MinIO and S3.
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (`CompleteMultipartUpload`, `HeadObject`, `AbortMultipartUpload` and object deletion; no URL is presigned here). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.
- 2026-12-07 — Lost-enqueue recovery: the status transition commits before the enqueue, so if the enqueue fails, `complete` and `reprocess` re-enqueue (same `jobId = videoId`, TD-03) whenever they find the video already in `processing`, and answer as if the transition had just happened. The maintenance job also re-enqueues `processing` videos that have no active job. Rationale: from the review of phase-03-videos.md (Phase A) — a failed enqueue after the commit left the video in `processing` forever.
- 2026-12-07 — On 422 UPLOAD_SIZE_MISMATCH the stored objects and the DB row are deleted at once, so no orphan draft is left for the cleanup job. `complete` is idempotent: if `CompleteMultipartUpload` returns `NoSuchUpload` and the `original` object exists, an earlier call already completed the upload, so the API proceeds to `HeadObject` and the transition; `upload_id` is cleared only after that transition commits. Rationale: from the review of phase-03-videos.md (Phase A) — the plan left a draft without an open upload behind on size mismatch, and a retried `complete` after a lost response failed with `NoSuchUpload`.

---

## TD-11: Processing Failure Policy

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The worker can fail permanently (file is not a video, unsupported codec, corrupt container — detected by `ffprobe`, TD-09) or transiently (storage/DB unavailable, worker restart, timeout). The policy defines when a video becomes `failed` (TD-08), what is stored, and what the owner can do next. Both queue options (TD-03) support attempts with backoff (BullMQ `attempts`/`backoff`, pg-boss `retryLimit`/`retryBackoff`).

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

**Decision:** A: Classified errors + bounded retries + manual reprocess
**Libraries:** —

**Revisions:**
- 2026-12-07 — Reprocess is allowed only when `failure_reason = PROCESSING_FAILED` (transient errors that exhausted their retries); the permanent reasons (`UNREADABLE_MEDIA`, `UNSUPPORTED_CODEC`, `NO_VIDEO_STREAM`) would fail again on the same original and are refused. The `failed → processing` transition clears `failure_reason`. Rationale: from the review of phase-03-videos.md (Phase A) — reprocessing a permanent failure only repeats it.
- 2026-12-07 — Reprocess accepts two states: `failed` with `failure_reason = PROCESSING_FAILED` (transition `failed → processing`, clearing `failure_reason`, then enqueue) and `processing` (re-enqueue only, idempotent by `jobId = videoId` per TD-03, recovering a lost enqueue per TD-10). Any other state or failure reason is refused. Rationale: resolves IC-5 — TD-10 let reprocess re-enqueue a `processing` video while TD-11 allowed reprocess only for `failed`.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Object storage organization and access (MinIO local, S3 prod) | A (single private bucket, per-video prefixes) | **A** (single private bucket, per-video prefixes) |
| TD-02 | Backend | Large-file upload protocol | A (S3 multipart, presigned parts, client → storage) | **A** (S3 multipart, presigned parts, client → storage) |
| TD-03 | Backend | Background job queue | A (BullMQ + Redis) — B (pg-boss) close second | **A** (BullMQ + Redis) |
| TD-04 | Backend | Video worker topology | A (same codebase, second entrypoint + service) | **A** (same codebase, second entrypoint + service) |
| TD-05 | Backend | Playback format and transcoding policy | A (progressive MP4 + faststart) — suggestion beyond the plan; C is the literal reading | **C** (serve the original as-is, metadata extraction only) — diverges from the recommendation; follows the literal reading of the plan |
| TD-06 | Backend | Media delivery path (streaming and download) | A (short-lived presigned GET issued by the API) | **A** (short-lived presigned GET issued by the API) |
| TD-07 | Backend | Unique public video identifier | A (11-char base64url from `node:crypto`) | **A** (11-char base64url from `node:crypto`) |
| TD-08 | Backend | Video lifecycle state model | A (single `status`: `draft → processing → ready / failed`) | **A** (single `status`: `draft → processing → ready / failed`) |
| TD-09 | Backend | FFmpeg integration in the worker | A (`child_process` + apt FFmpeg) | **A** (`child_process` + apt FFmpeg) |
| TD-10 | Backend | Upload completion trigger | A (client-driven `complete` via the API) | **A** (client-driven `complete` via the API) |
| TD-11 | Backend | Processing failure policy | A (classified errors + bounded retries + manual reprocess) | **A** (classified errors + bounded retries + manual reprocess) |

## Notes

- **Dependency chain.** TD-04 depends on TD-03; TD-10 on TD-02 (moot under TD-02 B, where tus hooks take over); TD-11 on TD-03 and TD-08.
- **Testing guide update.** TD-01 puts a real MinIO bucket in Docker, so `external-systems.md` ("Object Storage — Local Filesystem") must be revised to "real S3-compatible bucket (MinIO) in Docker", mirroring the Postgres strategy; the queue section is already prepared for BullMQ (TD-03 A). Worker tests need a small fixture video and real `ffprobe`/`ffmpeg` in the worker image (TD-09), plus the real queue service from TD-03.
- **Public vs internal storage endpoint (Docker networking).** Presigned URL signatures include the host. The API and worker reach storage via the Compose service name (`S3_ENDPOINT=http://<storage-service>:<port>`, per `CLAUDE.md`), but the browser cannot resolve that name — signing needs a separate, browser-reachable `S3_PUBLIC_ENDPOINT=<host reachable by the browser>`, whose value is set only in `.env`. This does not break the Compose-service-name rule, which governs container-to-container traffic; it is an env-key contract (Joi schema + `.env.example` + compose) to settle in `/plan-build`.
- **Storage costs ("Pontos de Atenção").** Abandoned multipart parts must be aborted (S3 lifecycle `AbortIncompleteMultipartUpload`; confirm the equivalent MinIO mechanism via context7 in `/plan-resolve`); drafts whose upload never completed need a cleanup job (can reuse the TD-03 queue). Both are implementation items, not TDs.
- **Compose impact (informative, for `/plan-build`).** `nestjs-project/compose.yaml` gains: the MinIO service (TD-01) pinned to an explicit release tag, with a persistent volume and a bucket bootstrap step; the queue service if TD-03 A or C (none for B); and a `video-worker` service (TD-04 A) built from an image with FFmpeg (TD-09). `nestjs-api` and `video-worker` depend on `db`, storage and queue so the whole backend comes up with `docker compose up -d`.
- **Out of scope for this phase.** The frontend (upload screen, upload client, processing-status UX and player) — the video interface is explicitly outside Phase 03 per the Desafio 05 statement (see `docs/project-plan.md`, Fase 03 "Escopo" note); HLS/DASH and multiple renditions (TD-05 B), CDN delivery, storage quotas, and Phase 04 visibility rules (public/unlisted) — none is required by the Phase 03 bullets.
- **Risks.** MinIO Community Edition is archived upstream (no new official images or security fixes) — acceptable for a dev/test-only service, mitigated by pinning the release tag and recording the image source; production uses S3. Worker CPU/time on large sources if transcoding is chosen (TD-05 A); storage growth from originals plus any playback copy (TD-05 A) and failed videos kept for reprocessing (TD-11 A); bucket CORS must expose `ETag` to the client origin or multipart completion fails silently (TD-02 A).
- **Dropped as implementation details (resolved by `implement`):** part size, thumbnail frame selection, presigned TTL values.
- **Research sources.** The context7 MCP was not available in this session; versions were taken from the npm registry (2026-11-29): `@tus/server` 2.4.7, `@tus/s3-store` 2.1.0, `@nestjs/bullmq` 12.0.2, `bullmq` 6.7.10, `pg-boss` 12.40.0, `@aws-sdk/client-s3` 3.1180.0, `hls.js` 1.7.4, `nanoid` 6.0.2, `fluent-ffmpeg` 2.1.3 (deprecated). MinIO status: GitHub `minio/minio` (archived 2026-04-25) and secondary reports. Re-check docs against installed versions via context7 before `/implement`.
- **New library candidates (for `library-refs.md`, filled by `/plan-resolve` once TDs are decided):** backend — `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` (TD-01/02/06), `@nestjs/bullmq` + `bullmq` or `pg-boss` (TD-03). No new library for TD-07 (`node:crypto`) or TD-09 (`node:child_process` + system FFmpeg). Compatibility with NestJS 11 / Node 25 must be confirmed via context7 at that stage.