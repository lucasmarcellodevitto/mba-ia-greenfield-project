import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../../config/queue.config';
import videoConfig from '../../config/video.config';
import {
  CLEANUP_STALE_DRAFTS_JOB,
  REQUEUE_STUCK_PROCESSING_JOB,
  VIDEO_MAINTENANCE_QUEUE,
} from '../../queue/queue.constants';
import { QueueModule } from '../../queue/queue.module';
import { MaintenanceScheduler } from './maintenance.scheduler';

describe('MaintenanceScheduler (integration, Redis)', () => {
  const originalEnv = { ...process.env };
  let module: TestingModule;
  let scheduler: MaintenanceScheduler;
  let queue: Queue;

  beforeAll(async () => {
    process.env.CLEANUP_CRON = '0 30 4 * * *';
    process.env.STUCK_PROCESSING_CHECK_INTERVAL_MS = '120000';
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, videoConfig],
        }),
        QueueModule,
      ],
      providers: [MaintenanceScheduler],
    }).compile();
    scheduler = module.get(MaintenanceScheduler);
    queue = module.get<Queue>(getQueueToken(VIDEO_MAINTENANCE_QUEUE));
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
    process.env = originalEnv;
  });

  it('should register both schedulers with the configured cron and interval', async () => {
    await scheduler.onApplicationBootstrap();

    const schedulers = await queue.getJobSchedulers();

    expect(schedulers).toHaveLength(2);
    expect(
      schedulers.find((s) => s.key === CLEANUP_STALE_DRAFTS_JOB),
    ).toMatchObject({
      name: CLEANUP_STALE_DRAFTS_JOB,
      pattern: '0 30 4 * * *',
    });
    expect(
      schedulers.find((s) => s.key === REQUEUE_STUCK_PROCESSING_JOB),
    ).toMatchObject({ name: REQUEUE_STUCK_PROCESSING_JOB, every: 120000 });
  });

  it('should keep exactly one scheduler of each job across repeated bootstraps', async () => {
    await scheduler.onApplicationBootstrap();
    await scheduler.onApplicationBootstrap();
    await scheduler.onApplicationBootstrap();

    const keys = (await queue.getJobSchedulers()).map((s) => s.key).sort();

    expect(keys).toEqual([
      CLEANUP_STALE_DRAFTS_JOB,
      REQUEUE_STUCK_PROCESSING_JOB,
    ]);
    expect(await queue.getJobSchedulersCount()).toBe(2);
  });
});
