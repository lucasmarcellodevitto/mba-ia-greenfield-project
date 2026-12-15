---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-01T23:08:40-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T23:23:12-03:00"
  docs/decisions/technical-decisions-s3-client-library.md: "2026-12-07T23:23:12-03:00"
  docs/decisions/technical-decisions-accepted-upload-formats.md: "2026-12-07T23:14:50-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-10-26T22:42:32-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-10-26T22:42:32-03:00"
  docs/phases/phase-02-auth/context.md: "2026-10-26T22:42:32-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-10-26T22:42:32-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-05T19:13:54-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-07T23:24:43-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** "Escopo: somente backend — a interface de vídeo não faz parte do escopo desta fase (definido no enunciado do Desafio 05)." (blockquote under the phase heading; the plan has no explicit "Fora do escopo:" line)

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project` (inferred from "Escopo: somente backend"; the section names no subproject path)

**Deferred subprojects:** `next-frontend` (inferred from "a interface de vídeo não faz parte do escopo desta fase")

**Sequencing notes:** "Depende de: Fase 01, Fase 02". No other ordering sentences beyond the backend-only scope note.

**Neighbors (for boundary detection only):**

- **Phase 02:** Fase 02 — Cadastro, Login e Gerenciamento de Conta: "Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha."
- **Phase 04:** Fase 04 — Gerenciamento de Vídeos e Canal (Depende de: Fase 02, Fase 03): "Edição das informações do vídeo, fluxo de rascunho e publicação, painel de administração do canal e página pública."

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Object Storage Organization and Access | decided | A: Single private bucket with per-video prefixes | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-07 — Endpoint rule scoped: the public client (S3_PUBLIC_ENDPOINT) signs only the presigned URLs handed to… | | | | | | |
| phase-03-videos/TD-02 | phase | Backend | Large-File Upload Protocol (≤10GB, resumable) | decided | A: S3 multipart upload with presigned part URLs (client → storage direct) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 … | | | | | | |
| phase-03-videos/TD-03 | phase | Backend | Background Job Queue | decided | A: BullMQ + Redis (@nestjs/bullmq) | @nestjs/bullmq, bullmq |
|     └─ Last revision: 2026-12-07 — Enqueue is idempotent: the process-video job uses jobId = videoId. Because BullMQ ignores an add who… | | | | | | |
| phase-03-videos/TD-04 | phase | Backend | Video Worker Topology | decided | A: Same nestjs-project codebase, second entrypoint and Compose service | — |
| phase-03-videos/TD-05 | phase | Backend | Playback Format and Transcoding Policy | decided | C: Serve the original file as-is (metadata extraction only) | — |
|     └─ Last revision: 2026-12-05 — Prose aligned with the decided option C: the original file is served as-is, the worker only extracts… | | | | | | |
| phase-03-videos/TD-06 | phase | Backend | Media Delivery Path (Streaming and Download) | decided | A: Short-lived presigned GET URLs issued by the API | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 … | | | | | | |
| phase-03-videos/TD-07 | phase | Backend | Unique Public Video Identifier (URL) | decided | A: Random 11-char base64url id from node:crypto (64 bits) + unique index + retry | — |
| phase-03-videos/TD-08 | phase | Backend | Video Lifecycle State Model | decided | A: Single status field following the plan's cycle | — |
|     └─ Last revision: 2026-12-07 — The videos entity gains title (optional at upload start; defaults to the filename without its extens… | | | | | | |
| phase-03-videos/TD-09 | phase | Backend | FFmpeg Integration in the Worker | decided | A: node:child_process spawn with a thin typed wrapper + FFmpeg from Debian apt | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-07 — ffprobe and ffmpeg read the original through an internal presigned GET URL signed with the server cl… | | | | | | |
| phase-03-videos/TD-10 | phase | Backend | Upload Completion Trigger | decided | A: Client-driven completion via the API | @aws-sdk/client-s3 |
|     └─ Last revision: 2026-12-07 — On 422 UPLOAD_SIZE_MISMATCH the stored objects and the DB row are deleted at once, so no orphan draf… | | | | | | |
| phase-03-videos/TD-11 | phase | Backend | Processing Failure Policy | decided | A: Classified errors + bounded retries + manual reprocess | — |
|     └─ Last revision: 2026-12-07 — Reprocess accepts two states: failed with failure_reason = PROCESSING_FAILED (transition failed → pr… | | | | | | |
| accepted-upload-formats/TD-01 | ad-hoc | Backend | Accepted Upload Formats and Enforcement Point | decided | A: Two-stage gate — declared type at upload start + ffprobe codec check in the worker | — |
|     └─ Last revision: 2026-12-07 — Failure reason codes finalized: unsupported_format is replaced by the failure_reason codes UNREADABL… | | | | | | |
| s3-client-library/TD-01 | ad-hoc | Backend | S3 API Client Library | decided | A: AWS SDK v3 (@aws-sdk/client-s3 + @aws-sdk/s3-request-presigner) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-07 — Endpoint rule scoped: the public client (S3_PUBLIC_ENDPOINT) signs only the presigned URLs handed to… | | | | | | |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])
- accepted-upload-formats — `docs/decisions/technical-decisions-accepted-upload-formats.md` (scope_type: ad-hoc, related_phases: [3])
- s3-client-library — `docs/decisions/technical-decisions-s3-client-library.md` (scope_type: ad-hoc, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-01, s3-client-library/TD-01 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-03 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02, s3-client-library/TD-01, accepted-upload-formats/TD-01 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-08 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-08, phase-03-videos/TD-09, phase-03-videos/TD-10, phase-03-videos/TD-11, accepted-upload-formats/TD-01 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-09 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-07 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-05, phase-03-videos/TD-06, s3-client-library/TD-01, accepted-upload-formats/TD-01 |
| Download do vídeo pelo usuário | phase-03-videos/TD-06, s3-client-library/TD-01 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** The simplest layout that keeps every object private and portable between MinIO and S3: keys are derived from the internal `uuid` (`videos/{videoId}/original`, `videos/{videoId}/thumbnail.jpg`), so they never change with title edits, and a single bucket needs one bootstrap step, one CORS rule (allowing the client origin and exposing `ETag`, TD-02) and one lifecycle configuration. The bucket is private (no public-read; see TD-06). Containers reach MinIO by Compose service name (`S3_ENDPOINT=http://<storage-service>:<port>`), while presigned URLs are signed against a separate browser-reachable `S3_PUBLIC_ENDPOINT` whose value is set only in `.env`; both keys go into the Joi env schema and `.env.example`. The MinIO service in `nestjs-project/compose.yaml` is pinned to an explicit release tag, with a persistent volume and a bucket bootstrap step. Deciding this TD also means revising the testing guide's object-storage strategy to a real MinIO bucket in Docker. Choose B if independent lifecycle policies per object type outweigh the extra bootstrap and configuration.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-05 — MinIO image pinned to the community build `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` (digest `sha256:b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372`), because the official `minio/minio` and `quay.io/minio/minio` images are no longer pullable. CORS split by environment: locally no bucket CORS rule (MinIO rejects `PutBucketCors` with `NotImplemented`; its default already answers preflight for the request origin and exposes `ETag`; restrict with `MINIO_API_CORS_ALLOW_ORIGIN` if needed), and the bucket CORS rule (client origin + expose `ETag`) applies only on AWS S3. Rationale: tested on 2026-12-05 against `pgsty/minio` and `cgr.dev/chainguard/minio` (same results); third-party image provenance is a known risk, consistent with the Community Edition maintenance-mode note in Context.
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (`PutBucketCors`/`PutBucketLifecycleConfiguration` for the bucket bootstrap, and the presigning client on `S3_PUBLIC_ENDPOINT`). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.
- 2026-12-07 — Endpoint rule scoped: the public client (`S3_PUBLIC_ENDPOINT`) signs only the presigned URLs handed to browsers (part uploads, playback, download, thumbnail). URLs consumed inside the Compose network — the worker's `ffprobe`/`ffmpeg` reading the original (phase-03-videos/TD-09) — are presigned with the server client on `S3_ENDPOINT`, because the public endpoint is generally not reachable from inside the containers. Rationale: resolves IC-4 — TD-09's internal presigned URL contradicted the literal rule that every presigned URL is signed against `S3_PUBLIC_ENDPOINT`.

### phase-03-videos/TD-02

**Recommendation:** The only option where 10GB never touches the Node processes ("sem impacto na performance") and that does not reopen the strict-BFF decision. Starting an upload is an authenticated API call (protected by the global `JwtAuthGuard`) that rejects a declared size above 10GB, creates the video row owned by the caller's channel in `draft` (TD-08) and opens the multipart upload; part URLs are signed only for the owner of that video. The bucket CORS must allow the client origin and expose `ETag` (TD-01). How the API learns that the upload finished, and the final size check, are decided in TD-10.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (`CreateMultipartUpload`, `ListParts` and presigned `UploadPart` URLs). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.

### phase-03-videos/TD-03

**Recommendation:** Official Nest integration (`@nestjs/bullmq` peers `@nestjs/*` ^11) and the richest job controls for a CPU-bound worker: attempts with backoff for TD-11 and per-worker concurrency limits. Adds a Redis service to `nestjs-project/compose.yaml` that the API and the worker depend on. Option B (pg-boss) is an honest equal if avoiding a new container and getting transactional enqueue matter more than tooling (volume here is low either way).
**Libraries:** @nestjs/bullmq, bullmq

**Revisions:**
- 2026-12-07 — Enqueue is idempotent: the `process-video` job uses `jobId = videoId`. Because BullMQ ignores an `add` whose `jobId` already exists (library-refs.md → bullmq), a job left in the failed set is removed before the same video is enqueued again (reprocess), and completed jobs are removed on completion. Recovery of a lost enqueue is defined in TD-10. Rationale: from the review of phase-03-videos.md (Phase A) — an enqueue that failed after the status commit left the video stuck in `processing`.

### phase-03-videos/TD-04

**Recommendation:** Honors the diagram's separate container and isolates FFmpeg load while reusing the existing entities/config without introducing monorepo package tooling. Concretely: `src/main.worker.ts` boots `NestFactory.createApplicationContext(WorkerModule)` with no HTTP server and no HTTP-only modules, and a `video-worker` service in `nestjs-project/compose.yaml` is built from an image with FFmpeg (TD-09) and depends on `db`, storage and queue, so it starts with the rest of the backend on `docker compose up -d`.
**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** A suggestion beyond the plan: the plan does not require transcoding, but without it "reprodução via streaming" only holds for uploads that are already browser-playable. A is the smallest addition that makes it hold for arbitrary uploads: the worker remuxes compatible sources and transcodes the rest into one playback MP4 stored next to the original (TD-01 prefix), and browsers play it natively over HTTP Range. If the team prefers to stay strictly within the plan, choose C and restrict accepted formats at upload start. HLS (B) stays out of scope for this phase.
**Libraries:** —

**Revisions:**
- 2026-12-05 — Prose aligned with the decided option C: the original file is served as-is, the worker only extracts metadata (`ffprobe`) and a thumbnail, and no playback rendition is produced; playability in browsers is guaranteed by the accepted-format policy in accepted-upload-formats/TD-01. Rationale: resolves IC-1 — the Recommendation prose still described option A.

### phase-03-videos/TD-06

**Recommendation:** Matches the C4 relation "Frontend → Object Storage: Streams" and the strict-BFF note, keeps bytes off Node, and keeps per-request authorization available for Phase 04. The playback-URL and download-URL endpoints are `@Public()` (anonymous users can watch, project-plan §1) and are issued only for videos whose `status` is `ready`; any other state returns a domain error through the existing error contract (`phase-02-auth/TD-07`). Download uses the same signed GET with `response-content-disposition=attachment`. URLs are signed against `S3_PUBLIC_ENDPOINT` (TD-01), and clients request a fresh URL when storage answers 403 after expiry.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-07 — In Phase 03 every `ready` video is playable and downloadable anonymously by its public id. TD-08's `status` describes only the processing lifecycle; Phase 04 adds publication/visibility as a separate column, so `draft` does not collide with Phase 04's rascunho → publicação. Public endpoints (`GET /videos/:id`, `/playback-url`, `/download-url`) return 404 VIDEO_NOT_FOUND for any video whose `status != ready`, for every caller including the owner, so drafts and failures are not revealed; the owner follows progress through `GET /videos/:id/status`. Rationale: resolves AMB-2 (clarification) — the resolution existed only in validation.md.
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (presigned `GetObject` URLs, with `ResponseContentDisposition` for download). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.

### phase-03-videos/TD-07

**Recommendation:** Meets "curta e única" with a DB-enforced guarantee and is non-enumerable for unlisted videos, without a dependency whose engine range excludes the current runtime. The `uuid` PK stays internal; a separate public id column with a UNIQUE index is generated with `randomBytes(8).toString('base64url')` when the row is created, regenerated on unique violation, and used in the API routes.
**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** It reflects in the database exactly the cycle the plan requires. `status` is `draft | processing | ready | failed` (with `failed` standing for "erro") plus `failure_reason`, and every video references its owning channel (channel ↔ user is 1:1). The draft exists from upload start, before any byte is stored, and keeps the multipart upload id so the upload can be resumed; stale drafts are handled by cleanup (Notes). Each transition has a single writer: (none) → `draft` by the API at upload start (TD-02); `draft` → `processing` by the API on completion (TD-10), together with the enqueue (TD-03); `processing` → `ready` by the worker once metadata and thumbnail are stored (TD-09); `processing` → `failed` by the worker on a permanent error or exhausted retries; `failed` → `processing` by the API only if TD-11 allows reprocessing. Visibility (public/unlisted) is left to Phase 04 as a separate column.
**Libraries:** —

**Revisions:**
- 2026-12-07 — `status` describes only the processing lifecycle (`draft | processing | ready | failed`) and does not indicate publication; publication/visibility is a separate column added in Phase 04. Rationale: resolves AMB-2 (clarification) — the resolution existed only in validation.md.
- 2026-12-07 — The `videos` entity gains `title` (optional at upload start; defaults to the filename without its extension), `storage_key` (object key of the original, `videos/{id}/original`) and `thumbnail_key` (object key of the thumbnail, `videos/{id}/thumbnail.jpg`) as columns. Rationale: the challenge statement (enunciado do Desafio 05) requires the video entity to carry a title and the storage keys of the file and of the thumbnail; gap found in the review of phase-03-videos.md (Phase A).

### phase-03-videos/TD-09

**Recommendation:** Avoids the deprecated `fluent-ffmpeg`, keeps the binary in the worker image where TD-04 isolates it, and Debian's FFmpeg covers `ffprobe` JSON (duration, codecs, resolution), thumbnail frame extraction and H.264/AAC faststart output. An `ffprobe` that cannot parse the file is a permanent error for TD-11. Worker tests use a small fixture video with the real binaries and the real queue.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-05 — FFmpeg scope limited to what TD-05 C requires: `ffprobe` JSON (duration, codecs, resolution, plus the codec allowlist check from accepted-upload-formats/TD-01) and the thumbnail frame extraction; no H.264/AAC faststart or any other playback output is produced. Rationale: resolves IC-2 — the Recommendation prose still assumed TD-05 option A's playback rendition.
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (presigned internal `GetObject` URL read by `ffprobe`/`ffmpeg`, and the upload of the thumbnail object). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.
- 2026-12-07 — `ffprobe` and `ffmpeg` read the original through an internal presigned GET URL signed with the server client (`S3_ENDPOINT`), using HTTP Range requests, so the worker never downloads the whole file (up to 10GB) to its disk. Rationale: from the review of phase-03-videos.md (Phase A) — downloading the original to the worker disk made disk use and time grow with the file size.

### phase-03-videos/TD-10

**Recommendation:** With presigned multipart the API already performs the completion step, so making it the trigger is the simplest, storage-agnostic path (bucket notifications would diverge between MinIO and AWS S3). On `complete`, the API (owner-only) issues `CompleteMultipartUpload`, checks the object with `HeadObject` (at most 10GB and equal to the declared size, otherwise a domain error), then moves the video to `processing` and enqueues the processing job. Abandoned uploads are handled by cleanup (abort of incomplete multipart uploads plus removal of stale drafts), not by a second trigger.
**Libraries:** @aws-sdk/client-s3

**Revisions:**
- 2026-12-05 — Cleanup of abandoned uploads defined: a bucket lifecycle rule `AbortIncompleteMultipartUpload` (e.g., 7 days) plus a repeatable BullMQ job that deletes `draft` videos with no upload activity for 7 days (DB row and storage objects); thresholds are tunable values. Rationale: resolves AMB-1 — the cleanup mechanism and threshold were unspecified.
- 2026-12-05 — Abandoned multipart uploads are aborted by the cleanup job itself: for each stale `draft`, it calls `AbortMultipartUpload` with the `uploadId` stored on the draft (TD-08), then deletes the storage objects and the DB row. The `AbortIncompleteMultipartUpload` bucket lifecycle rule becomes an optional safety net applied only on AWS S3. Rationale: tested on 2026-12-05 — MinIO (`pgsty/minio`, `cgr.dev/chainguard/minio`) rejects that lifecycle rule with `InvalidArgument` while accepting a plain `Expiration` rule, and `ListMultipartUploads`/`AbortMultipartUpload` work as expected; aborting via the job behaves the same on MinIO and S3.
- 2026-12-07 — Libraries linked: this TD's storage operations use the AWS SDK v3 chosen in s3-client-library/TD-01 (`CompleteMultipartUpload`, `HeadObject`, `AbortMultipartUpload` and object deletion; no URL is presigned here). Rationale: closes the gap left by MD-2 — s3-client-library/TD-01 chose the client, but the phase TDs still recorded `**Libraries:** —`, which validation would flag again as in IC-3.
- 2026-12-07 — Lost-enqueue recovery: the status transition commits before the enqueue, so if the enqueue fails, `complete` and `reprocess` re-enqueue (same `jobId = videoId`, TD-03) whenever they find the video already in `processing`, and answer as if the transition had just happened. The maintenance job also re-enqueues `processing` videos that have no active job. Rationale: from the review of phase-03-videos.md (Phase A) — a failed enqueue after the commit left the video in `processing` forever.
- 2026-12-07 — On 422 UPLOAD_SIZE_MISMATCH the stored objects and the DB row are deleted at once, so no orphan draft is left for the cleanup job. `complete` is idempotent: if `CompleteMultipartUpload` returns `NoSuchUpload` and the `original` object exists, an earlier call already completed the upload, so the API proceeds to `HeadObject` and the transition; `upload_id` is cleared only after that transition commits. Rationale: from the review of phase-03-videos.md (Phase A) — the plan left a draft without an open upload behind on size mismatch, and a retried `complete` after a lost response failed with `NoSuchUpload`.

### phase-03-videos/TD-11

**Recommendation:** The expensive step for the user is the 10GB upload, so the policy should protect it from transient failures while failing invalid files immediately. Permanent errors (`ffprobe` cannot parse the file, unsupported content) mark the video `failed` at once with a `failure_reason`; transient errors are retried with exponential backoff and mark it `failed` only after the last attempt. The original is kept, and the channel owner can request reprocessing (`failed → processing`) through an authenticated endpoint. Retry counts are tunable values, not structural choices.
**Libraries:** —

**Revisions:**
- 2026-12-07 — Reprocess is allowed only when `failure_reason = PROCESSING_FAILED` (transient errors that exhausted their retries); the permanent reasons (`UNREADABLE_MEDIA`, `UNSUPPORTED_CODEC`, `NO_VIDEO_STREAM`) would fail again on the same original and are refused. The `failed → processing` transition clears `failure_reason`. Rationale: from the review of phase-03-videos.md (Phase A) — reprocessing a permanent failure only repeats it.
- 2026-12-07 — Reprocess accepts two states: `failed` with `failure_reason = PROCESSING_FAILED` (transition `failed → processing`, clearing `failure_reason`, then enqueue) and `processing` (re-enqueue only, idempotent by `jobId = videoId` per TD-03, recovering a lost enqueue per TD-10). Any other state or failure reason is refused. Rationale: resolves IC-5 — TD-10 let reprocess re-enqueue a `processing` video while TD-11 allowed reprocess only for `failed`.

### accepted-upload-formats/TD-01

**Recommendation:** With the original served as-is (TD-05 C), only the worker's `ffprobe` can tell whether the file will play, so a worker check is required. The declared-type gate at upload start costs one DTO validation and spares users a 10GB upload for files plainly out of policy. Keep the allowlist conservative and browser-playable: MP4/MOV/WebM containers; H.264, VP8, VP9, AV1 video; AAC, MP3, Opus, Vorbis or no audio. Leave HEVC out and state that limitation in the API docs, because iPhone HEVC recordings will be rejected unless exported as "Most Compatible" (H.264). If HEVC support becomes a requirement, the answer is to revisit TD-05 (transcoding), not to widen this list. B is unsafe, because it lets unplayable files reach `ready`. C is safe but wastes full uploads on rejections that could be caught at the start.
**Libraries:** —

**Revisions:**
- 2026-12-07 — Failure reason codes finalized: `unsupported_format` is replaced by the `failure_reason` codes `UNREADABLE_MEDIA` (`ffprobe` cannot parse the file), `UNSUPPORTED_CODEC` (container, video codec or audio codec outside the allowlist), `NO_VIDEO_STREAM` (no video stream found) and `PROCESSING_FAILED` (transient error still failing after the last retry, phase-03-videos/TD-11). Final allowlist confirmed: containers MP4 (`video/mp4`, `.mp4`/`.m4v`), MOV (`video/quicktime`, `.mov`) and WebM (`video/webm`, `.webm`); video H.264, VP8, VP9, AV1; audio AAC, MP3, Opus, Vorbis or none; HEVC excluded. Rationale: from the review of phase-03-videos.md (Phase A) — the TD named a single `unsupported_format` reason while the plan needs distinct codes.

### s3-client-library/TD-01

**Recommendation:** production runs on AWS S3, and this is its reference client. All operations the decided Phase 03 TDs rely on are public, typed commands, including `ListParts` for resumable uploads, which B exposes only through internal methods. Running against MinIO costs `forcePathStyle: true` plus `requestChecksumCalculation`/`responseChecksumValidation: 'WHEN_REQUIRED'` on the clients. Keep one client for server calls (`S3_ENDPOINT`) and one for presigning (`S3_PUBLIC_ENDPOINT`), and cover presigned `UploadPart` and `GET` with an integration test against the pinned MinIO image so a future SDK default change fails in CI rather than in the browser. B would be reasonable only if the upload were server-driven, which TD-02 rules out. C trades a dependency for an in-house protocol client and is not worth it here.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-07 — Endpoint rule scoped: the public client (`S3_PUBLIC_ENDPOINT`) signs only the presigned URLs handed to browsers (part uploads, playback, download, thumbnail). URLs consumed inside the Compose network — the worker's `ffprobe`/`ffmpeg` reading the original (phase-03-videos/TD-09) — are presigned with the server client on `S3_ENDPOINT`, because the public endpoint is generally not reachable from inside the containers. Rationale: resolves IC-4 — TD-09's internal presigned URL contradicted the literal rule that every presigned URL is signed against `S3_PUBLIC_ENDPOINT`.

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger
**Revisions:**

- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## UI Inventory

_No screen inventory — UI↔API sync deferred. Run /screen-inventory 03 and then rerun /plan-context 03 to activate UI checks._

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or real MinIO bucket |
| Queue producer (service that enqueues) | Integration: real BullMQ/Redis — assert job data and options |
| Queue processor / job handler | Unit: branch logic (mock deps) + Integration: real DB, MinIO, FFmpeg |
| Repeatable / scheduled job (e.g., cleanup) | Integration: run the handler against seeded state; assert schedule registration |
| Worker entrypoint module | Unit: compilation test (no HTTP-only modules) |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |

### next-frontend

_Deferred subproject — out of scope for Phase 03 (backend only); testing requirements will be applied when a phase brings the video interface into scope._
