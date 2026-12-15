import { CreateBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { ChannelsService } from '../channels/channels.service';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { VIDEO_PROCESSING_QUEUE } from '../queue/queue.constants';
import { QueueModule } from '../queue/queue.module';
import { S3_SERVER_CLIENT } from '../storage/storage.clients';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  assertFfmpegAvailable,
  generateFixture,
  type MediaFixture,
} from '../test/media-fixtures';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { FailureReason } from '../videos/failure-reason.enum';
import { VideoProcessingProducer } from '../videos/processing/video-processing.producer';
import { VideoStatus } from '../videos/video-status.enum';
import { originalKeyOf, videoPrefixOf } from '../videos/videos.constants';
import { FfmpegRunner } from './media/ffmpeg.runner';
import { MediaProbeService } from './media/media-probe.service';
import { ThumbnailService } from './media/thumbnail.service';
import { VideoProcessor } from './video.processor';

const ATTEMPTS = 2;
const WAIT_TIMEOUT_MS = 30_000;

/** Polls `check` until it returns a value, or fails after the timeout. */
async function waitFor<T>(
  check: () => Promise<T | undefined>,
  what: string,
): Promise<T> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const value = await check();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

describe('VideoProcessor (integration, DB + MinIO + Redis + FFmpeg)', () => {
  const originalEnv = { ...process.env };
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let storage: StorageService;
  let producer: VideoProcessingProducer;
  let queue: Queue;
  let fixturesDir: string;
  const fixtures: Partial<Record<MediaFixture, Buffer>> = {};
  let channelId: string;
  const createdIds: string[] = [];

  beforeAll(async () => {
    assertFfmpegAvailable();
    process.env.VIDEO_PROCESSING_ATTEMPTS = String(ATTEMPTS);
    process.env.VIDEO_PROCESSING_BACKOFF_MS = '100';

    dataSource = createTestDataSource([
      User,
      Channel,
      RefreshToken,
      VerificationToken,
      Video,
    ]);
    await dataSource.initialize();
    videos = dataSource.getRepository(Video);

    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, queueConfig, videoConfig],
        }),
        QueueModule,
        StorageModule.forWorker(),
      ],
      providers: [
        FfmpegRunner,
        MediaProbeService,
        ThumbnailService,
        VideoProcessor,
        VideoProcessingProducer,
        { provide: getRepositoryToken(Video), useValue: videos },
      ],
    }).compile();
    // Lifecycle hooks register the BullMQ worker of `@Processor`.
    await module.init();

    storage = module.get(StorageService);
    producer = module.get(VideoProcessingProducer);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));

    await module
      .get<S3Client>(S3_SERVER_CLIENT)
      .send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET }))
      .catch((error: { name?: string }) => {
        if (
          error.name !== 'BucketAlreadyOwnedByYou' &&
          error.name !== 'BucketAlreadyExists'
        )
          throw error;
      });

    fixturesDir = await mkdtemp(join(tmpdir(), 'processor-fixtures-'));
    const runner = module.get(FfmpegRunner);
    for (const name of ['h264.mp4', 'mpeg4.mp4', 'hevc.mp4'] as const) {
      fixtures[name] = await readFile(
        await generateFixture(runner, name, fixturesDir),
      );
    }
  }, 120_000);

  afterAll(async () => {
    for (const id of createdIds) await storage.deletePrefix(videoPrefixOf(id));
    await queue.obliterate({ force: true });
    await module.close();
    await dataSource.destroy();
    await rm(fixturesDir, { recursive: true, force: true });
    process.env = originalEnv;
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'processor@example.com', password: 'hashed' });
    const channel = await new ChannelsService(dataSource).createChannel(
      user.id,
      user.email,
    );
    channelId = channel.id;
  });

  /** A video that already finished its upload; `body` is the original. */
  async function seedVideo(
    body: Buffer | null,
    status = VideoStatus.PROCESSING,
  ): Promise<string> {
    const id = randomUUID();
    createdIds.push(id);
    const size = body?.length ?? 1024;
    await videos.insert({
      id,
      public_id: randomBytes(8).toString('base64url').slice(0, 11),
      channel_id: channelId,
      title: 'Clip',
      status,
      upload_id: null,
      storage_key: originalKeyOf(id),
      original_filename: 'clip.mp4',
      content_type: 'video/mp4',
      declared_size: size,
      size_bytes: size,
      part_size: size,
      part_count: 1,
      ...(status === VideoStatus.READY && {
        duration_seconds: 9,
        width: 1920,
        height: 1080,
        video_codec: 'vp9',
        thumbnail_key: `${videoPrefixOf(id)}thumbnail.jpg`,
      }),
    });
    if (body) await storage.putObject(originalKeyOf(id), body, 'video/mp4');
    return id;
  }

  const settled = (id: string): Promise<Video> =>
    waitFor(async () => {
      const video = await videos.findOneByOrFail({ id });
      return video.status === VideoStatus.PROCESSING ? undefined : video;
    }, `video ${id} to leave processing`);

  async function failedJob(id: string) {
    return waitFor(async () => {
      const job = await queue.getJob(id);
      return job && (await job.isFailed()) ? job : undefined;
    }, `job ${id} to fail`);
  }

  it('should take a valid H.264 MP4 to ready with metadata and a JPEG thumbnail', async () => {
    const id = await seedVideo(fixtures['h264.mp4']!);

    await producer.enqueue(id);
    const video = await settled(id);

    expect(video).toMatchObject({
      status: VideoStatus.READY,
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      thumbnail_key: `videos/${id}/thumbnail.jpg`,
      failure_reason: null,
    });
    expect(video.duration_seconds).toBeCloseTo(2, 0);
    expect(
      await storage.headObject(`videos/${id}/thumbnail.jpg`),
    ).toMatchObject({ contentType: 'image/jpeg' });
  });

  it.each(['mpeg4.mp4', 'hevc.mp4'] as const)(
    'should fail %s with UNSUPPORTED_CODEC after a single attempt',
    async (fixture) => {
      const id = await seedVideo(fixtures[fixture]!);

      await producer.enqueue(id);
      const video = await settled(id);

      expect(video.status).toBe(VideoStatus.FAILED);
      expect(video.failure_reason).toBe(FailureReason.UNSUPPORTED_CODEC);
      expect((await failedJob(id)).attemptsMade).toBe(1);
    },
  );

  it('should fail an unreadable file with UNREADABLE_MEDIA after a single attempt', async () => {
    const id = await seedVideo(randomBytes(64 * 1024));

    await producer.enqueue(id);
    const video = await settled(id);

    expect(video.failure_reason).toBe(FailureReason.UNREADABLE_MEDIA);
    expect((await failedJob(id)).attemptsMade).toBe(1);
  });

  it('should fail with PROCESSING_FAILED only after every attempt when the original cannot be read', async () => {
    const id = await seedVideo(null);

    await producer.enqueue(id);
    const job = await failedJob(id);
    const video = await videos.findOneByOrFail({ id });

    expect(job.attemptsMade).toBe(ATTEMPTS);
    expect(video.status).toBe(VideoStatus.FAILED);
    expect(video.failure_reason).toBe(FailureReason.PROCESSING_FAILED);
  });

  it('should leave a ready video untouched when its job is delivered again', async () => {
    const id = await seedVideo(fixtures['h264.mp4']!, VideoStatus.READY);
    const before = await videos.findOneByOrFail({ id });

    await producer.enqueue(id);
    // Completed jobs are removed, so the job disappearing means it ran.
    await waitFor(
      async () => ((await queue.getJob(id)) ? undefined : true),
      `job ${id} to complete`,
    );

    expect(await videos.findOneByOrFail({ id })).toEqual(before);
  });
});
