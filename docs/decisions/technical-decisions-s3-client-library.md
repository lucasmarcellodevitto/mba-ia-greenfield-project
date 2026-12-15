---
scope_type: ad-hoc
related_phases: [3]
status: decided
date: 2026-12-05
scope_description: "S3 API client library used by the NestJS API and the video worker to talk to object storage (MinIO locally, S3 in production): multipart lifecycle, presigned part/GET URLs, object inspection and bucket bootstrap."
---

# Technical Decisions — S3 Client Library for Object Storage

_Subprojects in scope:_

- `nestjs-project/` — backend: the API and the video worker (phase-03-videos/TD-04) are the only processes that call the S3 API. The TD below applies here.
- `next-frontend/` — no open decision. The frontend is out of scope for Phase 03. Even when it consumes these flows, the browser only issues plain HTTP `PUT`/`GET` requests against presigned URLs (phase-03-videos/TD-02, TD-06), so it needs no S3 SDK.

---

## TD-01: S3 API Client Library

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails); Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** The decided Phase 03 TDs fix *what* the backend does against object storage but not *which client* does it. The calls involved are:
- create, complete and abort a multipart upload, and list parts to resume one (phase-03-videos/TD-02, TD-08, TD-10);
- presign `UploadPart` URLs (TD-02) and `GetObject` URLs, including `response-content-disposition=attachment` for downloads (TD-06);
- `HeadObject` for the final size check (TD-10);
- in the worker, read the original for `ffprobe` and write the thumbnail (TD-09);
- the bucket bootstrap, lifecycle and CORS setup (TD-01).

The same code must run against MinIO locally (path-style addressing, Compose service name as endpoint) and AWS S3 in production. Presigned URLs must be signed against `S3_PUBLIC_ENDPOINT` while server calls use `S3_ENDPOINT` (TD-01). `nestjs-project` has no S3 dependency today and runs on Node 25.6 (`node:25.6.0-slim`). Every TD listed above records `**Libraries:** —`, which validation flagged as MD-2.

Side note for TD-01, outside this decision: open-source MinIO's S3 compatibility page lists `PutBucketCors` as unsupported (only AIStor documents it). The "one CORS rule" from TD-01 may therefore have to be MinIO's global `MINIO_API_CORS_ALLOW_ORIGIN` setting locally and a bucket CORS rule only on S3. No client library changes that.

**Options:**

### Option A: AWS SDK for JavaScript v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
- The modular official SDK. Each S3 operation is a typed command (`CreateMultipartUploadCommand`, `UploadPartCommand`, `CompleteMultipartUploadCommand`, `ListPartsCommand`, `HeadObjectCommand`, `GetObjectCommand`, `PutBucketLifecycleConfigurationCommand`…), and `getSignedUrl()` presigns any of them. MinIO works through `endpoint` + `forcePathStyle: true`. Presigning is a local computation, so a second client configured with `S3_PUBLIC_ENDPOINT` signs browser-facing URLs without network access to that host.
- **Pros:** It is the reference client for the production target (AWS S3), so the behavior verified against MinIO in integration tests matches production. Every operation required by TD-01/02/06/09/10 is a public, typed command, including `ListParts` for resume and `ResponseContentDisposition` on presigned GET. `aws-sdk-client-mock` supports unit tests of storage-dependent services, while integration tests use a real MinIO (TD-01). It is actively maintained and supports current Node versions.
- **Cons:** Since v3.729.0 the SDK adds CRC32 checksums to uploads by default. Community reports show this breaks presigned `PUT`/`UploadPart` URLs (SignatureDoesNotMatch) on S3-compatible endpoints unless the client sets `requestChecksumCalculation: 'WHEN_REQUIRED'` (and `responseChecksumValidation: 'WHEN_REQUIRED'` for GET). This must be set on both clients and covered by an integration test against MinIO. It also brings a larger dependency tree and a fast release cadence (pin the version range).

### Option B: MinIO JavaScript client (`minio` v8)
- MinIO's own S3-compatible SDK, written in TypeScript in v8, distributed as a single package. `presignedUrl(method, bucket, object, expires, reqParams)` can sign arbitrary requests, including `PUT` with `partNumber`/`uploadId`. The package also has helpers for `statObject`, `fGetObject`/`putObject` and bucket lifecycle.
- **Pros:** It is one package, tuned for the local stack (MinIO), and its API surface is smaller and simpler for single-object operations. It also works against AWS S3.
- **Cons:** TD-02 needs the client-driven multipart flow, and in v8 that is not a public API: `initiateNewMultipartUpload` is marked internal in the published typings, and multipart is otherwise hidden behind `putObject`'s automatic upload. The flow would depend on internal methods. Presigning resolves the bucket region with a network call unless `region` is pinned in the constructor, which matters when the presign client points at a browser-only `S3_PUBLIC_ENDPOINT`. Production would run on a secondary client for AWS S3, and there is no equivalent of `aws-sdk-client-mock`.

### Option C: Minimal SigV4 signer (`aws4fetch`) + hand-written S3 REST calls
- Uses a small SigV4 library to sign `fetch` requests and query-string presigns, and implements the needed S3 operations directly over HTTP, parsing the XML responses of `CreateMultipartUpload`, `CompleteMultipartUpload` and `ListParts` by hand.
- **Pros:** A tiny dependency with full control over every header, so no implicit checksum behavior.
- **Cons:** The backend would own an S3 protocol client: XML request and response handling, error-code mapping into the domain errors (`phase-02-auth/TD-07`), retries and edge cases (e.g., `CompleteMultipartUpload` returning 200 with an error body). That adds more code to test, plus drift risk against S3/MinIO behavior, for a problem two maintained SDKs already solve.

**Recommendation:** **Option A (AWS SDK v3)** — production runs on AWS S3, and this is its reference client. All operations the decided Phase 03 TDs rely on are public, typed commands, including `ListParts` for resumable uploads, which B exposes only through internal methods. Running against MinIO costs `forcePathStyle: true` plus `requestChecksumCalculation`/`responseChecksumValidation: 'WHEN_REQUIRED'` on the clients. Keep one client for server calls (`S3_ENDPOINT`) and one for presigning (`S3_PUBLIC_ENDPOINT`), and cover presigned `UploadPart` and `GET` with an integration test against the pinned MinIO image so a future SDK default change fails in CI rather than in the browser. B would be reasonable only if the upload were server-driven, which TD-02 rules out. C trades a dependency for an in-house protocol client and is not worth it here.

**Decision:** A: AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-07 — Endpoint rule scoped: the public client (`S3_PUBLIC_ENDPOINT`) signs only the presigned URLs handed to browsers (part uploads, playback, download, thumbnail). URLs consumed inside the Compose network — the worker's `ffprobe`/`ffmpeg` reading the original (phase-03-videos/TD-09) — are presigned with the server client on `S3_ENDPOINT`, because the public endpoint is generally not reachable from inside the containers. Rationale: resolves IC-4 — TD-09's internal presigned URL contradicted the literal rule that every presigned URL is signed against `S3_PUBLIC_ENDPOINT`.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | S3 API Client Library | A (AWS SDK v3 `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`) | A |
