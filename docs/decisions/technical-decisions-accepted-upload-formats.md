---
scope_type: ad-hoc
related_phases: [3]
status: decided
date: 2026-12-05
scope_description: "Accepted upload formats for Phase 03 under phase-03-videos/TD-05 C (original served as-is): which containers/codecs are accepted so the original plays in browsers over HTTP Range, and where that restriction is enforced (upload start, worker, or both)."
---

# Technical Decisions — Accepted Upload Formats

_Subprojects in scope:_

- `nestjs-project/` — backend: the upload-start endpoint (phase-03-videos/TD-02) and the video worker's `ffprobe` step (TD-09) are the two places a format restriction can live, and the failure path is TD-11's. The TD below applies here.
- `next-frontend/` — no open decision. The frontend is out of scope for Phase 03. Whatever is decided here reaches a future upload screen as API contract only (accepted types in the upload-start DTO/OpenAPI, the domain error code), not as a separate frontend choice.

---

## TD-01: Accepted Upload Formats and Enforcement Point

**Scope:** Backend

**Capability:** Transversal — covers: Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Processamento automático do vídeo após upload (extração de duração e metadados); Reprodução via streaming (sem necessidade de download completo)

**Context:** phase-03-videos/TD-05 decided **C: serve the original file as-is**, so the bytes a user uploads are the bytes the browser must play. TD-05's own analysis states the consequence: uploads in HEVC, MKV and similar formats will not play in browsers "unless the accepted formats are restricted at upload time". No TD fixes that restriction yet, which validation flagged as MD-1.

Two linked choices remain open: **what** is accepted, and **where** it is checked.
- **Where:** the declared type at upload start (cheap, but client-supplied), the real codecs read by `ffprobe` in the worker (authoritative, but only after up to 10GB has been uploaded), or both.
- **What:** the browser landscape fixes the safe set. H.264 in MP4 is the universal baseline. VP9/AV1 in WebM play in Chromium and Firefox, but Safari support is version-dependent. HEVC is the least portable (licensing; uneven support), and recent iPhones record HEVC `.mov` by default.

The decision is cross-component inside the backend:
- the accepted-type list in the upload-start DTO, published through OpenAPI (`openapi-docs-nestjs/TD-01`);
- the codec allowlist in the worker;
- the `unsupported_format` failure reason in TD-08/TD-11.

**Options:**

### Option A: Two-stage gate — declared type at upload start + `ffprobe` codec check in the worker
- **Upload start** rejects a declared MIME type or extension outside the allowlist through the existing error contract (`phase-02-auth/TD-07`), before any byte is stored. Allowed types: `video/mp4` (`.mp4`/`.m4v`), `video/quicktime` (`.mov`), `video/webm`.
- **Worker:** `ffprobe` then checks the real streams against a codec allowlist: video H.264, VP8, VP9 or AV1; audio AAC, MP3, Opus, Vorbis or none. A mismatch is a *permanent* error (TD-11), so the video goes straight to `failed` with `failure_reason = unsupported_format`.
- **Pros:** Honest declarations are rejected instantly, so nobody uploads 10GB to learn the extension was wrong. The worker check closes the gaps the declaration cannot see: an `.mp4` holding HEVC, a renamed MKV, a corrupt file. It fits TD-11's permanent-error path and TD-08's `failed` + `failure_reason` with no new states, and both lists are constants shared by the DTO and the worker.
- **Cons:** Two places hold the policy, so the declared-type list and the codec list must stay coherent. An upload whose container passes but whose codec does not (typical: iPhone HEVC `.mov`) is still rejected only after the full upload. Strict playability for AV1/VP9 on older Safari is not guaranteed by any server-side check.

### Option B: Declared-type gate only (upload start)
- Upload start validates the declared MIME type and extension against the allowlist. The worker extracts metadata and does not judge codecs.
- **Pros:** The simplest: one check, at the cheapest moment, and the worker stays a pure extractor.
- **Cons:** The declaration is client-controlled and says nothing about codecs. An `.mp4` with HEVC, or a renamed file, reaches `ready` and then fails to play, which breaks the "reprodução via streaming" capability silently instead of with a `failed` state the owner can see.

### Option C: Worker-only validation (`ffprobe` codec allowlist)
- Upload start accepts any video. After `complete` (TD-10), the worker's `ffprobe` decides, and unsupported content becomes `failed` / `unsupported_format`.
- **Pros:** One authoritative check with a single list, and the client cannot bypass it.
- **Cons:** Every rejection costs the full upload (up to 10GB), plus storage and a queue job, even for files obviously out of policy by extension. That is exactly the expensive step TD-11 aims to protect.

**Recommendation:** **Option A (two-stage gate)** — With the original served as-is (TD-05 C), only the worker's `ffprobe` can tell whether the file will play, so a worker check is required. The declared-type gate at upload start costs one DTO validation and spares users a 10GB upload for files plainly out of policy. Keep the allowlist conservative and browser-playable: MP4/MOV/WebM containers; H.264, VP8, VP9, AV1 video; AAC, MP3, Opus, Vorbis or no audio. Leave HEVC out and state that limitation in the API docs, because iPhone HEVC recordings will be rejected unless exported as "Most Compatible" (H.264). If HEVC support becomes a requirement, the answer is to revisit TD-05 (transcoding), not to widen this list. B is unsafe, because it lets unplayable files reach `ready`. C is safe but wastes full uploads on rejections that could be caught at the start.

**Decision:** A: Two-stage gate — declared type at upload start + `ffprobe` codec check in the worker
**Libraries:** —

**Revisions:**
- 2026-12-07 — Failure reason codes finalized: `unsupported_format` is replaced by the `failure_reason` codes `UNREADABLE_MEDIA` (`ffprobe` cannot parse the file), `UNSUPPORTED_CODEC` (container, video codec or audio codec outside the allowlist), `NO_VIDEO_STREAM` (no video stream found) and `PROCESSING_FAILED` (transient error still failing after the last retry, phase-03-videos/TD-11). Final allowlist confirmed: containers MP4 (`video/mp4`, `.mp4`/`.m4v`), MOV (`video/quicktime`, `.mov`) and WebM (`video/webm`, `.webm`); video H.264, VP8, VP9, AV1; audio AAC, MP3, Opus, Vorbis or none; HEVC excluded. Rationale: from the review of phase-03-videos.md (Phase A) — the TD named a single `unsupported_format` reason while the plan needs distinct codes.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Accepted Upload Formats and Enforcement Point | A (two-stage gate: declared type at upload start + `ffprobe` codec check in the worker) | A |
