---
libs:
  "@nestjs/bullmq":
    version: "^12.0.2"
    context7_id: "/nestjs/docs.nestjs.com"
    fetched_at: "2026-12-07T22:38:30-03:00"
  "bullmq":
    version: "^6.7.13"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-07T22:38:30-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1186.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-07T22:38:30-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1186.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-07T22:38:30-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T23:23:12-03:00"
  docs/decisions/technical-decisions-s3-client-library.md: "2026-12-07T23:23:12-03:00"
---

# Library References

Distilled excerpts from current official docs (Context7), limited to the surfaces the decided TDs use. None of these packages is installed in `nestjs-project/package.json` yet; the versions above are the latest on npm at fetch time and are the ranges to install.

### @nestjs/bullmq

Used by: `phase-03-videos/TD-03` (queue), `TD-04` (worker entrypoint), `TD-11` (retries).

Compatibility: 12.0.2 peers `@nestjs/common` / `@nestjs/core` `^10 || ^11 || ^12` and `bullmq` `^3 … ^6`, so it fits the project's Nest 11.

**Root config (async, from `ConfigService`).** `forRoot` options go straight to the BullMQ `Queue` constructor: `connection`, `prefix` (default `bull`), `defaultJobOptions`, `settings`, `extraOptions`. `defaultJobOptions` does not apply to jobs added through a `FlowProducer`.

```typescript
BullModule.forRootAsync({
  imports: [ConfigModule],
  useFactory: (config: ConfigService) => ({
    connection: {
      host: config.get('QUEUE_HOST'), // Compose service name, never localhost
      port: config.get('QUEUE_PORT'),
    },
  }),
  inject: [ConfigService],
});

BullModule.registerQueue({ name: 'video-processing' });
```

**Producer (API side).** The name passed to `@InjectQueue` must match the one in `registerQueue()`.

```typescript
@Injectable()
export class VideoProcessingProducer {
  constructor(@InjectQueue('video-processing') private readonly queue: Queue) {}
}
```

**Consumer (worker side, `TD-04`).** Extend `WorkerHost`, decorate with `@Processor(name, workerOptions)`, implement `process(job)`. `concurrency` is set per process that runs the worker.

```typescript
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { UnrecoverableError, type Job } from 'bullmq';

@Processor('video-processing', { concurrency: 1 })
export class VideoProcessor extends WorkerHost {
  async process(job: Job<{ videoId: string }>): Promise<void> {
    // permanent failures → throw new UnrecoverableError(reason) (TD-11)
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error) {}
}
```

**Queue events.** For listening outside the worker: `@QueueEventsListener(name)` on a class extending `QueueEventsHost`, with `@OnQueueEvent('active' | 'completed' | 'failed' …)` methods; register it as a provider.

### bullmq

Used by: `phase-03-videos/TD-03`, `TD-11`.

**Retries with exponential backoff (`TD-11` transient errors).** The delay is `2^(attempts-1) * delay` ms; `attempts` defaults to 1 (no retry).

```typescript
await queue.add('process', { videoId }, {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1000 },
});
```

**Stop retrying (`TD-11` permanent errors).** Throwing `UnrecoverableError` in the processor moves the job to the failed set at once, ignoring `attempts`.

**Deduplication.** `jobId` overrides the generated id; adding a job whose id already exists is a no-op. Using the video id (or `videoId:attempt` for reprocessing) keeps a double "upload complete" call (`TD-10`) from enqueuing twice.

**Retention.** `removeOnComplete` / `removeOnFail` accept `true`, a number or `{ age, count }` (e.g. keep 1000 completed and 5000 failed). Eviction is best-effort: it runs when another job finishes, with no background timer.

### @aws-sdk/client-s3

Used by: `s3-client-library/TD-01`, `phase-03-videos/TD-01`, `TD-02`, `TD-06`, `TD-10`.

**MinIO-compatible client.** Pass `endpoint`, `region`, `credentials` and `forcePathStyle: true` (bucket goes in the path, not the host). `requestChecksumCalculation` and `responseChecksumValidation` accept `WHEN_SUPPORTED` (default) or `WHEN_REQUIRED`. With `WHEN_REQUIRED`, operations that do not require a checksum (such as a presigned `UploadPart` with no algorithm chosen) get no checksum header signed into the URL, which is what lets the browser upload parts.

```typescript
const s3 = new S3Client({
  endpoint: config.get('S3_ENDPOINT'),       // http://<storage-service>:<port>
  region: config.get('S3_REGION'),
  credentials: { accessKeyId, secretAccessKey },
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});
// second client, same options, endpoint: S3_PUBLIC_ENDPOINT — used only to presign
```

**Multipart flow (`TD-02`, `TD-10`).** `CreateMultipartUploadCommand` returns an `UploadId`; each `UploadPartCommand` returns an `ETag` (the bucket CORS must expose `ETag` so the browser can read it); `ListPartsCommand` lists uploaded parts for resuming; `CompleteMultipartUploadCommand` takes `MultipartUpload: { Parts: [{ PartNumber, ETag }] }`; `AbortMultipartUploadCommand` cancels. With `WHEN_SUPPORTED`, the SDK's own upload helper adds a default `ChecksumAlgorithm` (CRC32) to `CreateMultipartUpload` and then expects per-part checksums at completion. Another reason to use `WHEN_REQUIRED` here.

**Other commands used.** `HeadObjectCommand` (final size check, `TD-10`), `GetObjectCommand` (worker download / presigned playback), `PutBucketCorsCommand` and `PutBucketLifecycleConfigurationCommand` (bucket bootstrap, `TD-01`).

### @aws-sdk/s3-request-presigner

Used by: `phase-03-videos/TD-02` (part URLs), `TD-06` (playback/download URLs).

`getSignedUrl(client, command, { expiresIn })`; `expiresIn` is in seconds and defaults to 900. Sign with the client built on `S3_PUBLIC_ENDPOINT`.

```typescript
const partUrl = await getSignedUrl(publicS3,
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), { expiresIn: 3600 });

const downloadUrl = await getSignedUrl(publicS3,
  new GetObjectCommand({ Bucket, Key, ResponseContentDisposition: 'attachment; filename="…"' }),
  { expiresIn: 900 });
```

Response-header overrides (`response-content-disposition`, `response-content-type`, `response-cache-control`, …) only work on signed requests, which the presigned URLs are (`TD-06` download).

To force headers into the signature: `unhoistableHeaders: new Set(['x-amz-checksum-sha256'])` for `x-amz-*` headers, `signableHeaders: new Set(['content-type'])` for standard ones. The client must then send exactly those headers.
