import { registerAs } from '@nestjs/config';

const toInt = (value: string | undefined, fallback: number): number =>
  parseInt(value || String(fallback), 10);

export default registerAs('video', () => ({
  uploadPartSizeBytes: toInt(process.env.UPLOAD_PART_SIZE_BYTES, 16777216),
  uploadPartUrlTtlSeconds: toInt(process.env.UPLOAD_PART_URL_TTL_SECONDS, 3600),
  mediaUrlTtlSeconds: toInt(process.env.MEDIA_URL_TTL_SECONDS, 900),
  workerMediaUrlTtlSeconds: toInt(
    process.env.WORKER_MEDIA_URL_TTL_SECONDS,
    3600,
  ),
  processingAttempts: toInt(process.env.VIDEO_PROCESSING_ATTEMPTS, 3),
  processingBackoffMs: toInt(process.env.VIDEO_PROCESSING_BACKOFF_MS, 30000),
  workerConcurrency: toInt(process.env.VIDEO_WORKER_CONCURRENCY, 1),
  staleDraftThresholdDays: toInt(process.env.STALE_DRAFT_THRESHOLD_DAYS, 7),
  cleanupCron: process.env.CLEANUP_CRON || '0 0 3 * * *',
  stuckProcessingThresholdMinutes: toInt(
    process.env.STUCK_PROCESSING_THRESHOLD_MINUTES,
    15,
  ),
  stuckProcessingCheckIntervalMs: toInt(
    process.env.STUCK_PROCESSING_CHECK_INTERVAL_MS,
    300000,
  ),
}));
