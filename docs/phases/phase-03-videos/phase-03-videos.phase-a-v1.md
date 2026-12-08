---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-07T22:38:58-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-07T22:38:54-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-05T19:10:46-03:00"
  docs/decisions/technical-decisions-s3-client-library.md: "2026-12-05T18:01:09-03:00"
  docs/decisions/technical-decisions-accepted-upload-formats.md: "2026-12-05T17:42:53-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-10-26T22:42:32-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar no `nestjs-project` o upload de vídeos de até 10GB sem impacto na performance, com pré-cadastro automático do vídeo como rascunho ao iniciar o upload, armazenamento de arquivos (vídeos e thumbnails), processamento automático em segundo plano (filas) com extração de duração e metadados e geração de thumbnail a partir de um frame, URL única por vídeo, reprodução via streaming e download do vídeo pelo usuário — de forma que upload de até 10GB, processamento automático, streaming e URLs únicas estejam funcionando.

---

## Step Implementations

<!-- SIs will be written in Phase B -->

---

## Technical Specifications

### Data Model

#### Video

Table `videos` (per phase-03-videos/TD-07, TD-08).

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated — internal only, never exposed in routes; storage keys derive from it (phase-03-videos/TD-01, TD-07) |
| public_id | varchar(11) | unique, not null — `randomBytes(8).toString('base64url')`, regenerated on unique violation; used in API routes (phase-03-videos/TD-07) |
| channel_id | uuid | FK → `channels.id`, not null — owning channel (channel ↔ user is 1:1) (phase-03-videos/TD-08) |
| status | enum `video_status` (`draft`, `processing`, `ready`, `failed`) | not null, default `draft` (phase-03-videos/TD-08) |
| failure_reason | varchar(64) | nullable — set only when `status = failed`; values from Error Catalog → Processing failure reasons (phase-03-videos/TD-08, TD-11) |
| upload_id | varchar(1024) | nullable — S3 multipart upload id while the upload is open; cleared once completed (phase-03-videos/TD-08, TD-10) |
| original_filename | varchar(255) | not null — declared at upload start; used for the download `Content-Disposition` (phase-03-videos/TD-06) |
| content_type | varchar(64) | not null — declared type, one of the accepted-format allowlist (accepted-upload-formats/TD-01) |
| declared_size | bigint | not null, `> 0` and `<= 10737418240` (10 GiB) (phase-03-videos/TD-02, TD-10) |
| size_bytes | bigint | nullable — actual object size from `HeadObject` at completion (phase-03-videos/TD-10) |
| duration_seconds | numeric(12,3) | nullable — from `ffprobe` (phase-03-videos/TD-09) |
| width | integer | nullable — from `ffprobe` (phase-03-videos/TD-09) |
| height | integer | nullable — from `ffprobe` (phase-03-videos/TD-09) |
| video_codec | varchar(32) | nullable — from `ffprobe` (phase-03-videos/TD-09, accepted-upload-formats/TD-01) |
| audio_codec | varchar(32) | nullable — `null` when the file has no audio (accepted-upload-formats/TD-01) |
| last_upload_activity_at | timestamptz | not null, default now() — bumped on upload start and every part-URL signing; read by the stale-draft cleanup (phase-03-videos/TD-10 revision) |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now(), auto-updated |

**Relations:** `Channel` has many `Video` (one-to-many); `Video` many-to-one `Channel` via `channel_id`.
**Indexes:** unique on `public_id`; btree on `channel_id`; btree on (`status`, `last_upload_activity_at`) for the cleanup query.
**Status transitions (single writer each, phase-03-videos/TD-08):** (none) → `draft` by the API at upload start; `draft` → `processing` by the API on completion, in the same unit of work as the enqueue; `processing` → `ready` by the worker; `processing` → `failed` by the worker; `failed` → `processing` by the API on reprocess (phase-03-videos/TD-11). Every transition is a conditional update (`WHERE status = <expected>`), so a repeated request cannot apply it twice.
**Storage keys (not columns, phase-03-videos/TD-01):** `videos/{id}/original`, `videos/{id}/thumbnail.jpg` in the single private bucket.

### API Contracts

All errors use the inherited envelope `{ statusCode, error, message }` (phase-02-auth/TD-07). `:id` is always the video `public_id` (phase-03-videos/TD-07). Authenticated endpoints rely on the global `JwtAuthGuard` (`Authorization: Bearer <access_token>`); anonymous endpoints are marked `@Public()`. Each endpoint carries explicit OpenAPI decorators (`@ApiOperation`, `@ApiResponse` per status, `@ApiParam`, `@ApiBody`) per openapi-docs-nestjs/TD-01 revision.

#### POST /videos (SI-03.5)

Starts an upload: creates the `draft` video owned by the caller's channel and opens the S3 multipart upload (phase-03-videos/TD-02, TD-08).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- filename: string, required — 1–255 characters
- size: integer, required — bytes, `>= 1` and `<= 10737418240` (10 GiB)
- content_type: string, required — one of `video/mp4`, `video/quicktime`, `video/webm` (accepted-upload-formats/TD-01)

**Response 201:**
- id: string (public id, 11 chars)
- status: `draft`
- part_size: integer (bytes) — size of every part except the last
- part_count: integer — `ceil(size / part_size)`

**Error responses:**
- 415 UNSUPPORTED_FORMAT: `content_type` (or the filename extension) is outside the allowlist
- 400 validation error: body fails validation (including `size` above 10 GiB)
- 401: missing or invalid access token

---

#### POST /videos/:id/upload/parts (SI-03.6)

Signs presigned `UploadPart` URLs for the requested parts, against `S3_PUBLIC_ENDPOINT` (phase-03-videos/TD-02, s3-client-library/TD-01). Bumps `last_upload_activity_at`.

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1–100 unique values, each `>= 1` and `<= part_count`

**Response 200:**
- parts: `{ part_number: integer, url: string }[]`
- expires_in: integer (seconds)

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 409 INVALID_VIDEO_STATUS: video is not `draft` or has no open upload
- 400 validation error: `part_numbers` fails validation
- 401: missing or invalid access token

---

#### GET /videos/:id/upload/parts (SI-03.6)

Lists the parts already stored, so the client can resume (`ListParts`, s3-client-library/TD-01).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- parts: `{ part_number: integer, etag: string, size: integer }[]` — ascending by `part_number`

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 409 INVALID_VIDEO_STATUS: video is not `draft` or has no open upload
- 401: missing or invalid access token

---

#### POST /videos/:id/upload/complete (SI-03.7)

Completes the multipart upload, checks the object with `HeadObject`, moves the video to `processing` and enqueues the processing job (phase-03-videos/TD-10, TD-03, TD-08).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- parts: `{ part_number: integer, etag: string }[]`, required — 1–10000 items, unique ascending `part_number`

**Response 202:**
- id: string
- status: `processing`

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 409 INVALID_VIDEO_STATUS: video is not `draft` or has no open upload
- 400 INVALID_UPLOAD_PARTS: storage rejects the part list (missing part, wrong ETag, wrong order)
- 422 UPLOAD_SIZE_MISMATCH: stored object is not equal to `declared_size`; the object is deleted and the draft is left without an open upload, to be removed by the cleanup job
- 400 validation error: `parts` fails validation
- 401: missing or invalid access token

---

#### GET /videos/:id (SI-03.11)

Public metadata of a playable video (`@Public()`, phase-03-videos/TD-06).

**Response 200:**
- id: string
- status: `ready`
- duration_seconds: number
- width: integer
- height: integer
- thumbnail_url: string — short-lived presigned GET for `videos/{id}/thumbnail.jpg` (phase-03-videos/TD-01, TD-06)
- created_at: string (ISO-8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id
- 409 VIDEO_NOT_READY: video exists but `status != ready`

---

#### GET /videos/:id/playback-url (SI-03.11)

Short-lived presigned GET of the original, played by the browser over HTTP Range (`@Public()`, phase-03-videos/TD-05 C, TD-06).

**Response 200:**
- url: string
- expires_in: integer (seconds)

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id
- 409 VIDEO_NOT_READY: video exists but `status != ready`

---

#### GET /videos/:id/download-url (SI-03.11)

Same signed GET with `ResponseContentDisposition: attachment; filename="<original_filename>"` (`@Public()`, phase-03-videos/TD-06).

**Response 200:**
- url: string
- expires_in: integer (seconds)

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id
- 409 VIDEO_NOT_READY: video exists but `status != ready`

---

#### GET /videos/:id/status (SI-03.12)

Owner view of the processing lifecycle, for any status (phase-03-videos/TD-08).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- id: string
- status: `draft` | `processing` | `ready` | `failed`
- failure_reason: string | null
- updated_at: string (ISO-8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 401: missing or invalid access token

---

#### POST /videos/:id/reprocess (SI-03.12)

Owner-requested reprocessing of a failed video, `failed → processing` plus enqueue (phase-03-videos/TD-11).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 202:**
- id: string
- status: `processing`

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 409 INVALID_VIDEO_STATUS: video is not `failed`
- 401: missing or invalid access token

---

#### Validation Rules — videos

- `filename`: required string, 1–255 characters, extension `.mp4`, `.mov` or `.webm` (case-insensitive)
- `size`: required integer, 1 to 10737418240
- `content_type`: required, in {`video/mp4`, `video/quicktime`, `video/webm`}; must agree with the extension (`.mp4` ↔ `video/mp4`, `.mov` ↔ `video/quicktime`, `.webm` ↔ `video/webm`)
- `part_numbers`: required array, 1–100 unique integers, each 1 to `part_count`
- `parts`: required array, 1–10000 items; `part_number` integer ≥ 1, unique, ascending; `etag` non-empty string
- `:id`: 11-character base64url string; anything else is answered as 404 VIDEO_NOT_FOUND

### Authorization Matrix

Owner = authenticated user whose channel is the video's `channel_id`. A non-owner gets 404 VIDEO_NOT_FOUND on owner-only endpoints, so drafts and failures are not revealed (phase-03-videos/TD-02, TD-06, TD-11).

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ | ✓ | — (creates the owned video) |
| POST /videos/:id/upload/parts | ✗ | ✗ | ✓ |
| GET /videos/:id/upload/parts | ✗ | ✗ | ✓ |
| POST /videos/:id/upload/complete | ✗ | ✗ | ✓ |
| GET /videos/:id | ✓ (`ready` only) | ✓ (`ready` only) | ✓ (`ready` only) |
| GET /videos/:id/playback-url | ✓ (`ready` only) | ✓ (`ready` only) | ✓ (`ready` only) |
| GET /videos/:id/download-url | ✓ (`ready` only) | ✓ (`ready` only) | ✓ (`ready` only) |
| GET /videos/:id/status | ✗ | ✗ | ✓ |
| POST /videos/:id/reprocess | ✗ | ✗ | ✓ (`failed` only) |

### Error Catalog

New domain exceptions extend `DomainException` and are rendered by the existing `DomainExceptionFilter` (phase-02-auth/TD-07).

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VIDEO_NOT_FOUND | 404 | Unknown `public_id`, malformed `:id`, or caller is not the owner on an owner-only endpoint |
| VIDEO_NOT_READY | 409 | Public read endpoint on a video whose `status != ready` (phase-03-videos/TD-06) |
| INVALID_VIDEO_STATUS | 409 | Upload operation on a video that is not `draft` with an open upload; reprocess on a video that is not `failed` |
| UNSUPPORTED_FORMAT | 415 | Declared `content_type` or filename extension outside the allowlist at upload start (accepted-upload-formats/TD-01) |
| INVALID_UPLOAD_PARTS | 400 | `CompleteMultipartUpload` rejects the part list (`InvalidPart`, `InvalidPartOrder`, `NoSuchUpload`) |
| UPLOAD_SIZE_MISMATCH | 422 | `HeadObject` size after completion differs from `declared_size` (phase-03-videos/TD-10) |

#### Processing failure reasons (`videos.failure_reason`, not HTTP)

| failure_reason | Kind (phase-03-videos/TD-11) | Trigger |
|----------------|------------------------------|---------|
| UNREADABLE_MEDIA | permanent | `ffprobe` cannot parse the file (phase-03-videos/TD-09) |
| UNSUPPORTED_CODEC | permanent | Container, video codec or audio codec outside the allowlist: MP4/MOV/WebM; H.264, VP8, VP9, AV1; AAC, MP3, Opus, Vorbis or no audio — HEVC is rejected (accepted-upload-formats/TD-01) |
| NO_VIDEO_STREAM | permanent | `ffprobe` finds no video stream |
| PROCESSING_FAILED | transient, retries exhausted | Storage, database or FFmpeg error still failing after the last attempt |

### Events/Messages

Queues run on BullMQ + Redis through `@nestjs/bullmq` (phase-03-videos/TD-03). Producers live in the API; consumers live only in the worker process (phase-03-videos/TD-04).

#### Job `process-video` (queue `video-processing`)

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoProcessingProducer` in the API, called on upload completion and on reprocess (per phase-03-videos/TD-10, TD-11)
**Consumer:** `VideoProcessor` (`@Processor('video-processing')`, `WorkerHost`) in the worker (per phase-03-videos/TD-04, TD-09)
**Trigger:** after the conditional update `draft → processing` (completion) or `failed → processing` (reprocess) commits.
**Delivery semantics:** at-least-once (per phase-03-videos/TD-03). The job carries `attempts` with `backoff: { type: 'exponential', delay }` (tunable values, phase-03-videos/TD-11). Permanent errors throw `UnrecoverableError` and fail the job at once. The processor is idempotent: it re-reads the video, returns without work unless `status = processing`, and overwrites metadata and the thumbnail on a rerun. On a permanent error, or on a transient error at the last attempt, the worker sets `status = failed` with the matching `failure_reason`. Completed jobs are removed (`removeOnComplete`); failed jobs are kept with a bounded count (`removeOnFail`).

#### Job `cleanup-stale-drafts` (queue `video-maintenance`)

**Payload:**

```json
{}
```

**Producer:** repeatable job scheduler registered at worker bootstrap (per phase-03-videos/TD-10 revision)
**Consumer:** `StaleDraftCleanupProcessor` in the worker (per phase-03-videos/TD-04)
**Trigger:** on a fixed schedule (tunable; daily by default). Selects `draft` videos whose `last_upload_activity_at` is older than the threshold (tunable, 7 days by default). For each one it calls `AbortMultipartUpload` with the stored `upload_id` (when set), deletes the `videos/{id}/` objects, then deletes the row.
**Delivery semantics:** at-least-once; every step tolerates "already gone" (`NoSuchUpload`, missing object, missing row), so a rerun is safe. Separate queue so cleanup never waits behind video processing.

---

<!-- phase-a-complete -->

## Dependency Map

<!-- Dep Map will be written in Phase B -->

---

## Deliverables

<!-- Deliverables will be written in Phase B -->
