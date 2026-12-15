import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import {
  VIDEO_MAINTENANCE_QUEUE,
  VIDEO_PROCESSING_QUEUE,
} from './queue.constants';
import { QueueModule } from './queue.module';

describe('QueueModule', () => {
  it('should compile with BullModule.forRootAsync and both queues', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
      ],
    }).compile();

    const processing = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
    const maintenance = module.get<Queue>(
      getQueueToken(VIDEO_MAINTENANCE_QUEUE),
    );
    expect(processing.name).toBe(VIDEO_PROCESSING_QUEUE);
    expect(maintenance.name).toBe(VIDEO_MAINTENANCE_QUEUE);
    expect(processing.opts.connection).toMatchObject({
      host: process.env.REDIS_HOST ?? 'redis',
      db: Number(process.env.REDIS_DB),
    });
    await expect(processing.waitUntilReady()).resolves.not.toThrow();
    await expect(maintenance.waitUntilReady()).resolves.not.toThrow();

    await module.close();
  });
});
