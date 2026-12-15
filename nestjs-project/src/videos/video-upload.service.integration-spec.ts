import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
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
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { requestPresignedUrl } from '../test/storage';
import { UploadSizeMismatchException } from './exceptions/video.exceptions';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { VideoAccessService } from './video-access.service';
import { VideoUploadService } from './video-upload.service';
import { VideoStatus } from './video-status.enum';

describe('VideoUploadService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let service: VideoUploadService;
  let storage: StorageService;
  let videoRepository: Repository<Video>;
  let userId: string;
  let channelId: string;
  let queue: Queue;

  beforeAll(async () => {
    dataSource = createTestDataSource([
      User,
      Channel,
      RefreshToken,
      VerificationToken,
      Video,
    ]);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);

    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig, queueConfig],
        }),
        StorageModule.forWorker(),
        QueueModule,
      ],
      providers: [
        VideoUploadService,
        VideoAccessService,
        VideoProcessingProducer,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        { provide: ChannelsService, useValue: new ChannelsService(dataSource) },
      ],
    }).compile();
    service = module.get(VideoUploadService);
    storage = module.get(StorageService);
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
  });

  afterAll(async () => {
    await module.close();
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'uploader@example.com', password: 'hashed' });
    const channel = await new ChannelsService(dataSource).createChannel(
      user.id,
      user.email,
    );
    userId = user.id;
    channelId = channel.id;
  });

  it('persists the draft and opens the multipart upload in MinIO', async () => {
    const size = 33554433;

    const result = await service.startUpload(userId, {
      filename: 'Minhas férias.2026.MP4',
      size,
      content_type: 'Video/MP4',
    });

    const row = await videoRepository.findOneByOrFail({ public_id: result.id });
    expect(row).toMatchObject({
      channel_id: channelId,
      status: VideoStatus.DRAFT,
      title: 'Minhas férias.2026',
      storage_key: `videos/${row.id}/original`,
      original_filename: 'Minhas férias.2026.MP4',
      content_type: 'video/mp4',
      declared_size: size,
      part_size: 16777216,
      part_count: 3,
    });
    expect(row.upload_id).toEqual(expect.any(String));

    const parts = await storage.listAllParts(
      row.storage_key,
      row.upload_id as string,
    );
    expect(parts).toEqual([]);

    await storage.abortMultipartUpload(
      row.storage_key,
      row.upload_id as string,
    );
  });

  describe('signParts', () => {
    it('signs a URL that accepts the part, and bumps upload activity', async () => {
      const started = await service.startUpload(userId, {
        filename: 'a.mp4',
        size: 33554433,
        content_type: 'video/mp4',
      });
      const before = await videoRepository.findOneByOrFail({
        public_id: started.id,
      });
      await dataSource.query(
        `UPDATE videos SET last_upload_activity_at = now() - interval '1 day' WHERE id = $1`,
        [before.id],
      );

      const { parts, expires_in } = await service.signParts(
        userId,
        started.id,
        [1],
      );
      const res = await requestPresignedUrl(parts[0].url, {
        method: 'PUT',
        body: Buffer.alloc(5 * 1024 * 1024, 1),
      });

      expect(expires_in).toBe(3600);
      expect(res.status).toBe(200);
      expect(res.headers.etag).toEqual(expect.any(String));
      const after = await videoRepository.findOneByOrFail({ id: before.id });
      expect(Date.now() - after.last_upload_activity_at.getTime()).toBeLessThan(
        60_000,
      );

      await storage.abortMultipartUpload(
        before.storage_key,
        before.upload_id as string,
      );
    });
  });

  describe('listUploadedParts', () => {
    it('returns exactly the parts stored, with etag and size', async () => {
      const started = await service.startUpload(userId, {
        filename: 'a.mp4',
        size: 33554433,
        content_type: 'video/mp4',
      });
      const { parts } = await service.signParts(userId, started.id, [3, 1]);
      const sizes: Record<number, number> = { 1: 2048, 3: 1024 };
      for (const part of parts) {
        const res = await requestPresignedUrl(part.url, {
          method: 'PUT',
          body: Buffer.alloc(sizes[part.part_number], 1),
        });
        expect(res.status).toBe(200);
      }

      const result = await service.listUploadedParts(userId, started.id);

      expect(
        result.parts.map(({ part_number, size }) => [part_number, size]),
      ).toEqual([
        [1, 2048],
        [3, 1024],
      ]);
      for (const part of result.parts) {
        expect(part.etag.length).toBeGreaterThan(0);
      }
      expect(result).toMatchObject({ part_size: 16777216, part_count: 3 });

      const row = await videoRepository.findOneByOrFail({
        public_id: started.id,
      });
      await storage.abortMultipartUpload(
        row.storage_key,
        row.upload_id as string,
      );
    });
  });

  describe('completeUpload', () => {
    const PART_SIZE = 16 * 1024 * 1024;

    /** Starts an upload and stores each body as a part; returns the parts. */
    async function uploadParts(bodies: Buffer[], declaredSize: number) {
      const started = await service.startUpload(userId, {
        filename: 'a.mp4',
        size: declaredSize,
        content_type: 'video/mp4',
      });
      const numbers = bodies.map((_, index) => index + 1);
      const { parts } = await service.signParts(userId, started.id, numbers);
      const completed: { part_number: number; etag: string }[] = [];
      for (const part of parts) {
        const res = await requestPresignedUrl(part.url, {
          method: 'PUT',
          body: bodies[part.part_number - 1],
        });
        expect(res.status).toBe(200);
        completed.push({
          part_number: part.part_number,
          etag: res.headers.etag as string,
        });
      }
      const row = await videoRepository.findOneByOrFail({
        public_id: started.id,
      });
      return { publicId: started.id, row, parts: completed };
    }

    it('completes a real 2-part upload and enqueues it once', async () => {
      const { publicId, row, parts } = await uploadParts(
        [Buffer.alloc(PART_SIZE, 1), Buffer.alloc(1, 2)],
        PART_SIZE + 1,
      );

      const first = await service.completeUpload(userId, publicId, parts);
      const second = await service.completeUpload(userId, publicId, parts);

      expect(first).toEqual({ id: publicId, status: VideoStatus.PROCESSING });
      expect(second).toEqual(first);
      const after = await videoRepository.findOneByOrFail({ id: row.id });
      expect(after).toMatchObject({
        status: VideoStatus.PROCESSING,
        size_bytes: PART_SIZE + 1,
        upload_id: null,
      });
      const job = await queue.getJob(row.id);
      expect(job?.name).toBe('process-video');
      expect(job?.data).toEqual({ videoId: row.id });
      await expect(queue.getJobCounts('waiting')).resolves.toEqual({
        waiting: 1,
      });

      await storage.deletePrefix(`videos/${row.id}/`);
    });

    it('deletes the row and the object when the size differs', async () => {
      const { publicId, row, parts } = await uploadParts(
        [Buffer.alloc(1024, 1)],
        1025,
      );

      await expect(
        service.completeUpload(userId, publicId, parts),
      ).rejects.toBeInstanceOf(UploadSizeMismatchException);

      await expect(
        videoRepository.findOneBy({ id: row.id }),
      ).resolves.toBeNull();
      await expect(storage.headObject(row.storage_key)).resolves.toBeNull();
      await expect(queue.getJob(row.id)).resolves.toBeUndefined();
    });
  });
});
