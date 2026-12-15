> Part of the `testing-guide-nestjs-project` skill (see `../SKILL.md`).

# External System Strategies

How each external system is handled in tests. These strategies were confirmed with the team.

---

## PostgreSQL — Real (Docker)

**Strategy:** Real database via the Docker `db` service (already in `compose.yaml`).

**Connection config for tests:**
```typescript
{
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'streamtube',
  password: process.env.DB_PASSWORD ?? 'streamtube',
  database: process.env.DB_DATABASE ?? 'streamtube',
  synchronize: true, // auto-create tables in test setup
}
```

**Test isolation:**
- Use `dataSource.query('DELETE FROM "table_name"')` to clean tables between tests
- Do NOT use `repository.delete({})` — throws `Empty criteria(s) are not allowed`
- Alternative: `repository.clear()` (truncates the table)
- For complex foreign key chains, delete in reverse dependency order or use `TRUNCATE ... CASCADE`
- Use `beforeEach` for cleanup to ensure each test starts with a clean state

**Entity setup:**
- Use `synchronize: true` in test DataSource to auto-create tables from entities
- For integration tests, import only the entities needed by the test — not all entities
- For E2E tests, import `AppModule` which includes all entities via their domain modules

---

## Object Storage — Real MinIO (Docker)

**Strategy:** Real S3-compatible bucket via a MinIO service in `compose.yaml` in development and tests; AWS S3 in production. Same client code path in every environment (`phase-03-videos/TD-01`, `s3-client-library/TD-01`). Do not mock the S3 client in integration tests and do not use a local-filesystem adapter.

**Image:** the official `minio/minio` and `quay.io/minio/minio` images are no longer pullable. Use the community build pinned in `phase-03-videos/TD-01` (`pgsty/minio:RELEASE.2026-08-04T00-00-00Z`, pinned by digest as well).

**MinIO limits verified on 2026-12-05.** Tests must not depend on these features:
- `PutBucketCors` returns `NotImplemented`. MinIO's default already answers preflight for the request origin and exposes `ETag`, so no CORS setup is needed locally.
- A lifecycle rule `AbortIncompleteMultipartUpload` is rejected with `InvalidArgument`. Abandoned multipart uploads are aborted by the cleanup job via `AbortMultipartUpload` (`phase-03-videos/TD-10`), and that path is what tests exercise.

**Client config for tests.** Values come from `.env`, and the endpoint uses the Compose service name, never `localhost`:
```typescript
import { S3Client } from '@aws-sdk/client-s3';

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT, // e.g. http://<storage-service>:9000
  region: process.env.S3_REGION,
  forcePathStyle: true, // required by MinIO
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY!,
    secretAccessKey: process.env.S3_SECRET_KEY!,
  },
  // SDK >= 3.729 adds CRC32 checksums by default. Community reports tie this to
  // SignatureDoesNotMatch on presigned PUT/UploadPart against S3-compatible
  // endpoints, so the clients opt out (s3-client-library/TD-01). Against
  // pgsty/minio with SDK 3.1185.0 both settings passed the presigned test
  // below (checked 2026-12-05); keep the opt-out and keep the test.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});
```
The exact env key names come from the Joi schema defined by the phase plan. The snippet above only shows the shape.

**Test isolation:**
- The bucket is created by the app's bootstrap step. Tests must not create or delete the bucket itself.
- Each test file writes under a unique key prefix (e.g., `test/${randomUUID()}/`). In `afterAll`, delete every object under that prefix (`ListObjectsV2Command` + `DeleteObjectsCommand`) and abort any multipart upload still open under it (`ListMultipartUploadsCommand` + `AbortMultipartUploadCommand`).
- Call `s3.destroy()` in `afterAll` so Jest does not hang on open sockets.

**Presigned URL test (mandatory).** This is the contract `s3-client-library/TD-01` asks CI to protect. A future SDK default change must fail here, not in the browser.
```typescript
import {
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

it('uploads a part through a presigned URL and reads it back with a presigned GET', async () => {
  const key = `${prefix}/original`;
  const { UploadId } = await s3.send(
    new CreateMultipartUploadCommand({ Bucket: bucket, Key: key }),
  );

  const partUrl = await getSignedUrl(
    s3,
    new UploadPartCommand({ Bucket: bucket, Key: key, UploadId, PartNumber: 1 }),
    { expiresIn: 300 },
  );
  const put = await fetch(partUrl, { method: 'PUT', body: Buffer.from('payload') });
  expect(put.status).toBe(200);
  const etag = put.headers.get('etag');

  await s3.send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      UploadId,
      MultipartUpload: { Parts: [{ ETag: etag!, PartNumber: 1 }] },
    }),
  );

  const getUrl = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn: 300 },
  );
  const ranged = await fetch(getUrl, { headers: { Range: 'bytes=0-2' } });
  expect(ranged.status).toBe(206); // streaming relies on HTTP Range (TD-05/TD-06)
  expect(await ranged.text()).toBe('pay');
});
```

**Key points:**
- In tests, sign URLs with a client pointed at `S3_ENDPOINT` (reachable from the test container). SigV4 signs the `Host` header, so a URL signed for `S3_PUBLIC_ENDPOINT` cannot be rewritten afterwards. The public-endpoint split is covered by a unit test of the presign client factory, not by fetching the URL.
- A single part may be smaller than 5MB because it is also the last part. Multi-part tests need parts of at least 5MB except the last one.
- Service-level tests (e.g., the upload-completion flow) assert on real objects (`HeadObjectCommand` for size) rather than on mocked SDK calls.
- Unit tests of services that depend on storage mock the project's own storage service at the module boundary (`references/mock-health-rules.md`), not the AWS SDK.

---

## Message Queue — BullMQ + Redis (Docker)

**Strategy:** Real BullMQ queues backed by the Redis service in `compose.yaml` (`phase-03-videos/TD-03`, `@nestjs/bullmq`). Never mock the queue in integration tests.

**Connection config for tests.** The host is the Compose service name, read from `.env`:
```typescript
import { BullModule } from '@nestjs/bullmq';

BullModule.forRoot({
  connection: {
    host: process.env.REDIS_HOST, // e.g. the Redis Compose service name
    port: Number(process.env.REDIS_PORT),
  },
}),
BullModule.registerQueue({ name: 'video-processing' }),
```
The queue names and env key names come from the phase plan. The snippet only shows the shape.

**Test isolation:**
- Before each test, empty the queue so jobs from previous tests never leak: `await queue.obliterate({ force: true })`.
- Close every `Queue`/`Worker` and the Nest module in `afterAll`, or Jest hangs on the Redis connection (`references/gotchas.md`).

**Producer test (integration):** call the service that enqueues and assert the job in Redis.
```typescript
it('enqueues a processing job when the upload completes', async () => {
  await videosService.completeUpload(videoId, ownerId);

  const queue = module.get<Queue>(getQueueToken('video-processing'));
  const jobs = await queue.getJobs(['waiting', 'delayed']);
  expect(jobs).toHaveLength(1);
  expect(jobs[0].data).toEqual(expect.objectContaining({ videoId }));
});
```

**Processor test (integration):** call the processor's `process()` with a real job payload and real dependencies (DB, MinIO, FFmpeg), then assert the side effects: the status transition in the DB, the thumbnail object in the bucket and the extracted metadata. Branch logic, such as permanent vs transient error classification (`phase-03-videos/TD-11`), is also covered by unit tests with mocked collaborators.

**Retry / failure policy:** assert the job options the producer sets (`attempts`, `backoff`), and that a permanent error moves the video to `failed` with a `failure_reason` without retrying (throw BullMQ's `UnrecoverableError`, or whatever mechanism the plan specifies). Do not wait for real backoff delays in tests.

**Repeatable cleanup job:** test the cleanup handler directly. Seed a stale `draft` with an open multipart upload in MinIO, run the handler, and assert that the multipart upload was aborted (`ListMultipartUploadsCommand` returns none for that key) and that the row and objects are gone. A fresh draft must be kept. Assert the repeatable schedule is registered, but do not wait for it to fire.

---

## Video Worker — FFmpeg (Real binaries)

**Strategy:** the worker is a second entrypoint of `nestjs-project` (`NestFactory.createApplicationContext(WorkerModule)`, no HTTP server; `phase-03-videos/TD-04`). It runs the real `ffprobe`/`ffmpeg` installed from Debian apt (`phase-03-videos/TD-09`). Do not mock `child_process` in integration tests.

**Fixtures:**
- Commit a small video fixture (a few seconds, low resolution, H.264 + AAC in MP4) under `test/fixtures/`. Also commit one fixture outside the allowlist (e.g., HEVC) and one corrupt file, to exercise the `unsupported_format` and permanent-error paths (`accepted-upload-formats/TD-01`, `phase-03-videos/TD-11`).
- Upload the fixture to MinIO in `beforeAll` under the test prefix. The processor reads it from storage, exactly as in production.

**What to test:**
- **FFmpeg wrapper (integration):** `ffprobe` returns duration, codecs and resolution for the valid fixture; the codec allowlist check rejects the HEVC fixture; the corrupt file raises the error classified as permanent; thumbnail extraction produces a JPEG.
- **Worker module (unit, compilation):** `Test.createTestingModule({ imports: [WorkerModule] }).compile()` resolves the processor and its queue/DB/storage dependencies without HTTP-only modules (`artifacts/modules.md`).
- **End-to-end processing (integration):** enqueue a job for a seeded video, run the processor, and assert `processing → ready` with duration/metadata stored and a thumbnail object present.

**Key points:**
- The image that runs these tests must have `ffmpeg`/`ffprobe` installed. Tests that need the binaries fail if they run in an image without them; they must not be skipped silently.
- Keep fixtures tiny so the suite stays fast. The 10GB limit is a size check in the API (`phase-03-videos/TD-10`), not something to exercise with real bytes.

---

## Email — Mailpit (Real SMTP Capture)

**Strategy:** Mailpit — a local SMTP server that captures all emails for inspection via its API. No emails are actually delivered.

**Setup:**
- Add Mailpit to `compose.yaml`:
```yaml
mailpit:
  image: axllent/mailpit
  ports:
    - "1025:1025"   # SMTP
    - "8025:8025"   # Web UI / API
```

**NestJS configuration:**
```typescript
// In mail module or config
{
  transport: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: Number(process.env.SMTP_PORT ?? 1025),
  },
}
```

**Integration test:**
```typescript
describe('MailService (integration)', () => {
  beforeEach(async () => {
    // Clear all captured emails via Mailpit API
    await fetch('http://localhost:8025/api/v1/messages', { method: 'DELETE' });
  });

  it('should send confirmation email', async () => {
    await mailService.sendConfirmation('user@test.com', 'token-123');

    // Query Mailpit API for captured emails
    const response = await fetch('http://localhost:8025/api/v1/messages');
    const data = await response.json();

    expect(data.messages).toHaveLength(1);
    expect(data.messages[0].To[0].Address).toBe('user@test.com');
    expect(data.messages[0].Subject).toContain('confirm');
  });
});
```

**Key points:**
- Mailpit captures ALL emails — no mocking, no side effects
- Use Mailpit's REST API (`http://localhost:8025/api/v1/messages`) to inspect sent emails
- Clear captured emails in `beforeEach` to ensure test isolation
- Web UI at `http://localhost:8025` for manual debugging
- Tests the full SMTP transport path — if the SMTP config is wrong, the test fails
