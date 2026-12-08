---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-07T23:24:53-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T23:23:12-03:00"
  docs/decisions/technical-decisions-s3-client-library.md: "2026-12-07T23:23:12-03:00"
  docs/decisions/technical-decisions-accepted-upload-formats.md: "2026-12-07T23:14:50-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-07T23:24:43-03:00"
issues:
  - id: IC-1
    status: resolved
    summary: "TD-05 decided C, but its Recommendation prose prescribes A (playback MP4)"
    resolved_by: phase-03-videos/TD-05
  - id: IC-2
    status: resolved
    summary: "TD-09 Recommendation assumes H.264/AAC faststart output, contradicting TD-05 C"
    resolved_by: phase-03-videos/TD-09
  - id: IC-3
    status: resolved
    summary: "TD-03 and s3-client-library/TD-01 name libraries but Libraries field is empty"
    resolved_by: phase-03-videos/TD-03, s3-client-library/TD-01
  - id: AMB-1
    status: resolved
    summary: "Cleanup of abandoned uploads and stale drafts has no mechanism or threshold"
    resolved_by: phase-03-videos/TD-10
  - id: AMB-2
    status: resolved
    summary: "TD-08 'draft' status overlaps Phase 04's rascunho → publicação flow"
    resolved_by: clarification
  - id: DG-1
    status: resolved
    summary: "Testing guide lacks MinIO storage and queue/worker strategies TD-01 requires"
    resolved_by: clarification
  - id: IC-4
    status: resolved
    summary: "TD-09 presigns with the S3_ENDPOINT client; TD-01/s3 TD-01 reserve presign to public"
    resolved_by: s3-client-library/TD-01, phase-03-videos/TD-01
  - id: IC-5
    status: resolved
    summary: "TD-10 lets reprocess re-enqueue a processing video; TD-11 allows it only for failed"
    resolved_by: phase-03-videos/TD-11
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._ _(UI inventory deferred for this phase — check not applicable.)_

## Resolved Issues

- **IC-1** _(resolved_by phase-03-videos/TD-05)_ — TD-05 decided C, but its Recommendation prose prescribed A. Revision appended to TD-05: original served as-is; the worker only extracts metadata and a thumbnail; no playback rendition; playability guaranteed by accepted-upload-formats/TD-01.
- **IC-2** _(resolved_by phase-03-videos/TD-09)_ — TD-09's Recommendation assumed H.264/AAC faststart output, contradicting TD-05 C. Revision appended to TD-09 (still option A): FFmpeg limited to `ffprobe` (metadata plus the accepted-upload-formats/TD-01 codec allowlist check) and thumbnail frame extraction; no playback output.
- **IC-3** _(resolved_by phase-03-videos/TD-03, s3-client-library/TD-01)_ — `**Libraries:**` filled: TD-03 → `@nestjs/bullmq, bullmq`; s3-client-library/TD-01 → `@aws-sdk/client-s3, @aws-sdk/s3-request-presigner`.
- **AMB-1** _(resolved_by phase-03-videos/TD-10)_ — Revision appended to TD-10: bucket lifecycle `AbortIncompleteMultipartUpload` (e.g., 7 days) plus a repeatable BullMQ job deleting `draft` videos idle for 7 days (DB row and objects); thresholds tunable.
- **AMB-2** _(resolved_by clarification)_ — In Phase 03 every `ready` video is playable and downloadable anonymously by its public id (TD-06). TD-08's `status` describes only the processing lifecycle. Phase 04 adds publication/visibility as a separate column, so `draft` does not collide with Phase 04's rascunho → publicação.
- **DG-1** _(resolved_by clarification)_ — Prerequisite recorded: update `testing-guide-nestjs-project` (real MinIO bucket in Docker; checklist rows for queue producer/processor and the worker entrypoint) before `/plan-build 03`, then rerun `/plan-context 03`.
- **IC-4** _(resolved_by s3-client-library/TD-01, phase-03-videos/TD-01)_ — TD-09 presigned the worker's internal URL with the `S3_ENDPOINT` client while TD-01 and s3-client-library/TD-01 said every presigned URL uses `S3_PUBLIC_ENDPOINT`. Revision appended to both: the public client signs only URLs handed to browsers; URLs consumed inside the Compose network (worker `ffprobe`/`ffmpeg`) are presigned with the server client on `S3_ENDPOINT`.
- **IC-5** _(resolved_by phase-03-videos/TD-11)_ — TD-10 let reprocess re-enqueue a `processing` video while TD-11 allowed reprocess only for `failed`. Revision appended to TD-11: reprocess accepts `failed` with `PROCESSING_FAILED` (transition plus enqueue) and `processing` (re-enqueue only, idempotent by `jobId`); any other state or reason is refused.
