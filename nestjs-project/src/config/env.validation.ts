import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  DB_HOST: Joi.string().default('localhost'),
  DB_PORT: Joi.number().default(5432),
  DB_USERNAME: Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_NAME: Joi.string().required(),
  JWT_SECRET: Joi.string().required(),
  JWT_REFRESH_SECRET: Joi.string().required(),
  JWT_ACCESS_EXPIRATION: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRATION: Joi.string().default('7d'),
  CONFIRMATION_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  PASSWORD_RESET_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  APP_URL: Joi.string().uri().default('http://localhost:3000'),
  MAIL_HOST: Joi.string().default('mailpit'),
  MAIL_PORT: Joi.number().default(1025),
  MAIL_FROM: Joi.string().default('"StreamTube" <noreply@streamtube.com>'),
  SWAGGER_ENABLED: Joi.string().valid('true', 'false').default('false'),
  S3_ENDPOINT: Joi.string().uri().required(),
  S3_PUBLIC_ENDPOINT: Joi.string().uri().required(),
  S3_REGION: Joi.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: Joi.string().required(),
  S3_SECRET_ACCESS_KEY: Joi.string().required(),
  S3_BUCKET: Joi.string().required(),
  S3_MANAGE_BUCKET_RULES: Joi.boolean().default(false),
  CORS_ALLOWED_ORIGIN: Joi.string().uri().default('http://localhost:3001'),
  REDIS_HOST: Joi.string().default('redis'),
  REDIS_PORT: Joi.number().port().default(6379),
  REDIS_DB: Joi.number().integer().min(0).max(15).default(0),
  UPLOAD_PART_SIZE_BYTES: Joi.number().integer().min(5242880).default(16777216),
  UPLOAD_PART_URL_TTL_SECONDS: Joi.number().integer().min(60).default(3600),
  MEDIA_URL_TTL_SECONDS: Joi.number().integer().min(60).default(900),
  WORKER_MEDIA_URL_TTL_SECONDS: Joi.number().integer().min(60).default(3600),
  VIDEO_PROCESSING_ATTEMPTS: Joi.number().integer().min(1).default(3),
  VIDEO_PROCESSING_BACKOFF_MS: Joi.number().integer().min(0).default(30000),
  VIDEO_WORKER_CONCURRENCY: Joi.number().integer().min(1).default(1),
  STALE_DRAFT_THRESHOLD_DAYS: Joi.number().integer().min(1).default(7),
  CLEANUP_CRON: Joi.string().default('0 0 3 * * *'),
  STUCK_PROCESSING_THRESHOLD_MINUTES: Joi.number().integer().min(1).default(15),
  STUCK_PROCESSING_CHECK_INTERVAL_MS: Joi.number()
    .integer()
    .min(10000)
    .default(300000),
});
