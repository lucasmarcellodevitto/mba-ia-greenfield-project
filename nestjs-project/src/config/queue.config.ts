import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  host: process.env.REDIS_HOST || 'redis',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  /** Logical database; the test runs use their own (see test/support/test-env.ts). */
  db: parseInt(process.env.REDIS_DB || '0', 10),
}));
