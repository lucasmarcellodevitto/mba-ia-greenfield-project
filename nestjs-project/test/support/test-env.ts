/**
 * Loaded by both Jest configs after `dotenv/config`.
 *
 * Tests share Redis with the dev environment, where the `video-worker`
 * container consumes `video-processing`. Pointing the test runs at another
 * logical database keeps that worker from taking (and completing) the jobs
 * the tests enqueue, and keeps `obliterate()` in tests off the dev queues.
 */
process.env.REDIS_DB = process.env.TEST_REDIS_DB ?? '1';
