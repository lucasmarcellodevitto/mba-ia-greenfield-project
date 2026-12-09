import type { ValidationError } from 'joi';
import { envValidationSchema } from './env.validation';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  S3_ENDPOINT: 'http://minio:9000',
  S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY_ID: 'access-key',
  S3_SECRET_ACCESS_KEY: 'secret-key',
  S3_BUCKET: 'bucket',
};

const validate = (
  env: Record<string, string | undefined>,
): { value: Record<string, unknown>; error?: ValidationError } =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.SWAGGER_ENABLED).toBe('false');
  });
});

describe('envValidationSchema — storage and video processing', () => {
  it.each([
    'S3_ENDPOINT',
    'S3_PUBLIC_ENDPOINT',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'S3_BUCKET',
  ])('should reject a missing %s', (key) => {
    const { error } = validate({ [key]: undefined });
    expect(error).toBeDefined();
    expect(error!.message).toContain(key);
  });

  it('should apply the queue, TTL, retry and maintenance defaults', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value).toMatchObject({
      S3_REGION: 'us-east-1',
      S3_MANAGE_BUCKET_RULES: false,
      CORS_ALLOWED_ORIGIN: 'http://localhost:3001',
      REDIS_HOST: 'redis',
      REDIS_PORT: 6379,
      REDIS_DB: 0,
      UPLOAD_PART_SIZE_BYTES: 16777216,
      UPLOAD_PART_URL_TTL_SECONDS: 3600,
      MEDIA_URL_TTL_SECONDS: 900,
      WORKER_MEDIA_URL_TTL_SECONDS: 3600,
      VIDEO_PROCESSING_ATTEMPTS: 3,
      VIDEO_PROCESSING_BACKOFF_MS: 30000,
      VIDEO_WORKER_CONCURRENCY: 1,
      STALE_DRAFT_THRESHOLD_DAYS: 7,
      CLEANUP_CRON: '0 0 3 * * *',
      STUCK_PROCESSING_THRESHOLD_MINUTES: 15,
      STUCK_PROCESSING_CHECK_INTERVAL_MS: 300000,
    });
  });

  it('should reject UPLOAD_PART_SIZE_BYTES below the 5 MiB S3 minimum', () => {
    const { error } = validate({ UPLOAD_PART_SIZE_BYTES: '5242879' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('UPLOAD_PART_SIZE_BYTES');
  });

  it('should accept UPLOAD_PART_SIZE_BYTES at the 5 MiB minimum', () => {
    const { value, error } = validate({ UPLOAD_PART_SIZE_BYTES: '5242880' });
    expect(error).toBeUndefined();
    expect(value.UPLOAD_PART_SIZE_BYTES).toBe(5242880);
  });
});
