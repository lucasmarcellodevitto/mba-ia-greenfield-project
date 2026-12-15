import queueConfig from './queue.config';
import storageConfig from './storage.config';
import videoConfig from './video.config';

describe('video phase config namespaces', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('storageConfig', () => {
    it('should map the S3 variables and parse the bucket-rules flag', () => {
      Object.assign(process.env, {
        S3_ENDPOINT: 'http://minio:9000',
        S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
        S3_REGION: 'sa-east-1',
        S3_ACCESS_KEY_ID: 'key',
        S3_SECRET_ACCESS_KEY: 'secret',
        S3_BUCKET: 'videos',
        S3_MANAGE_BUCKET_RULES: 'true',
        CORS_ALLOWED_ORIGIN: 'https://app.example.com',
      });

      expect(storageConfig()).toEqual({
        endpoint: 'http://minio:9000',
        publicEndpoint: 'http://localhost:9000',
        region: 'sa-east-1',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        bucket: 'videos',
        manageBucketRules: true,
        corsAllowedOrigin: 'https://app.example.com',
      });
    });

    it('should treat a missing S3_MANAGE_BUCKET_RULES as false', () => {
      delete process.env.S3_MANAGE_BUCKET_RULES;
      expect(storageConfig().manageBucketRules).toBe(false);
    });
  });

  describe('queueConfig', () => {
    it('should convert REDIS_PORT to a number', () => {
      process.env.REDIS_HOST = 'cache';
      process.env.REDIS_PORT = '6380';
      process.env.REDIS_DB = '2';
      expect(queueConfig()).toEqual({ host: 'cache', port: 6380, db: 2 });
    });

    it('should fall back to redis:6379', () => {
      delete process.env.REDIS_HOST;
      delete process.env.REDIS_PORT;
      delete process.env.REDIS_DB;
      expect(queueConfig()).toEqual({ host: 'redis', port: 6379, db: 0 });
    });
  });

  describe('videoConfig', () => {
    it('should convert every numeric variable to a number', () => {
      Object.assign(process.env, {
        UPLOAD_PART_SIZE_BYTES: '8388608',
        UPLOAD_PART_URL_TTL_SECONDS: '600',
        MEDIA_URL_TTL_SECONDS: '120',
        WORKER_MEDIA_URL_TTL_SECONDS: '1800',
        VIDEO_PROCESSING_ATTEMPTS: '5',
        VIDEO_PROCESSING_BACKOFF_MS: '1000',
        VIDEO_WORKER_CONCURRENCY: '2',
        STALE_DRAFT_THRESHOLD_DAYS: '3',
        CLEANUP_CRON: '0 30 2 * * *',
        STUCK_PROCESSING_THRESHOLD_MINUTES: '20',
        STUCK_PROCESSING_CHECK_INTERVAL_MS: '60000',
      });

      expect(videoConfig()).toEqual({
        uploadPartSizeBytes: 8388608,
        uploadPartUrlTtlSeconds: 600,
        mediaUrlTtlSeconds: 120,
        workerMediaUrlTtlSeconds: 1800,
        processingAttempts: 5,
        processingBackoffMs: 1000,
        workerConcurrency: 2,
        staleDraftThresholdDays: 3,
        cleanupCron: '0 30 2 * * *',
        stuckProcessingThresholdMinutes: 20,
        stuckProcessingCheckIntervalMs: 60000,
      });
    });

    it('should fall back to the documented defaults', () => {
      for (const key of [
        'UPLOAD_PART_SIZE_BYTES',
        'MEDIA_URL_TTL_SECONDS',
        'VIDEO_PROCESSING_ATTEMPTS',
        'CLEANUP_CRON',
      ]) {
        delete process.env[key];
      }

      expect(videoConfig()).toMatchObject({
        uploadPartSizeBytes: 16777216,
        mediaUrlTtlSeconds: 900,
        processingAttempts: 3,
        cleanupCron: '0 0 3 * * *',
      });
    });
  });
});
