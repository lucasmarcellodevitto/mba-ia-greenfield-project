import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { UnrecoverableError, Worker, type Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import queueConfig from '../../config/queue.config';
import videoConfig from '../../config/video.config';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
} from '../../queue/queue.constants';
import { QueueModule } from '../../queue/queue.module';
import { VideoProcessingProducer } from './video-processing.producer';

describe('VideoProcessingProducer (Redis)', () => {
  let module: TestingModule;
  let producer: VideoProcessingProducer;
  let queue: Queue;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    process.env.VIDEO_PROCESSING_ATTEMPTS = '4';
    process.env.VIDEO_PROCESSING_BACKOFF_MS = '1500';
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, videoConfig],
        }),
        QueueModule,
      ],
      providers: [VideoProcessingProducer],
    }).compile();
    producer = module.get(VideoProcessingProducer);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
    process.env = originalEnv;
  });

  async function failJobOf(videoId: string): Promise<void> {
    const worker = new Worker(
      VIDEO_PROCESSING_QUEUE,
      () => Promise.reject(new UnrecoverableError('boom')),
      { connection: queue.opts.connection, autorun: false },
    );
    const failed = new Promise<void>((resolve) =>
      worker.on('failed', (job) => {
        if (job?.id === videoId) resolve();
      }),
    );
    void worker.run();
    await failed;
    await worker.close();
  }

  it('should enqueue process-video with jobId, attempts and exponential backoff', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    expect(job).toBeDefined();
    expect(job!.name).toBe(PROCESS_VIDEO_JOB);
    expect(job!.data).toEqual({ videoId });
    expect(job!.opts).toMatchObject({
      attempts: 4,
      backoff: { type: 'exponential', delay: 1500 },
      removeOnComplete: true,
      removeOnFail: { count: 1000 },
    });
  });

  it('should keep a single job when the same video is enqueued twice', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);
    await producer.enqueue(videoId);

    expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 1 });
  });

  it('should remove a failed job and enqueue it again on requeue', async () => {
    const videoId = randomUUID();
    await producer.enqueue(videoId);
    await failJobOf(videoId);
    expect(await queue.getJobState(videoId)).toBe('failed');

    await producer.requeue(videoId);

    expect(await queue.getJobState(videoId)).toBe('waiting');
    expect(await queue.getJobCounts('waiting', 'failed')).toEqual({
      waiting: 1,
      failed: 0,
    });
  });

  it('should enqueue on requeue when no job exists', async () => {
    const videoId = randomUUID();

    await producer.requeue(videoId);

    expect(await queue.getJobState(videoId)).toBe('waiting');
  });

  it('should not duplicate a waiting job on requeue', async () => {
    const videoId = randomUUID();
    await producer.enqueue(videoId);
    const before = await queue.getJob(videoId);

    await producer.requeue(videoId);

    const after = await queue.getJob(videoId);
    expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 1 });
    expect(after!.timestamp).toBe(before!.timestamp);
  });
});
