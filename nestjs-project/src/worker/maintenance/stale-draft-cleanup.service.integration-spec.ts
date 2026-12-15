import {
  CreateBucketCommand,
  ListMultipartUploadsCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { randomBytes, randomUUID } from 'node:crypto';
import type { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { ChannelsService } from '../../channels/channels.service';
import { Channel } from '../../channels/entities/channel.entity';
import storageConfig from '../../config/storage.config';
import videoConfig from '../../config/video.config';
import { S3_SERVER_CLIENT } from '../../storage/storage.clients';
import { StorageModule } from '../../storage/storage.module';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { requestPresignedUrl } from '../../test/storage';
import { seedVideo } from '../../test/video-seed';
import { User } from '../../users/entities/user.entity';
import { Video } from '../../videos/entities/video.entity';
import { VideoStatus } from '../../videos/video-status.enum';
import { originalKeyOf, videoPrefixOf } from '../../videos/videos.constants';
import { StaleDraftCleanupService } from './stale-draft-cleanup.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY_MS);

describe('StaleDraftCleanupService (integration, DB + MinIO)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let storage: StorageService;
  let s3: S3Client;
  let service: StaleDraftCleanupService;
  let channelId: string;
  const createdIds: string[] = [];

  beforeAll(async () => {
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
          load: [storageConfig, videoConfig],
        }),
        StorageModule.forWorker(),
      ],
      providers: [
        StaleDraftCleanupService,
        { provide: getRepositoryToken(Video), useValue: videos },
      ],
    }).compile();
    service = module.get(StaleDraftCleanupService);
    storage = module.get(StorageService);
    s3 = module.get<S3Client>(S3_SERVER_CLIENT);

    await s3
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
    for (const id of createdIds) await storage.deletePrefix(videoPrefixOf(id));
    await module.close();
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'cleanup@example.com', password: 'hashed' });
    channelId = (
      await new ChannelsService(dataSource).createChannel(user.id, user.email)
    ).id;
  });

  /** A draft with a real open multipart upload holding one uploaded part. */
  async function seedDraftWithPart(lastActivity: Date): Promise<Video> {
    const id = randomUUID();
    createdIds.push(id);
    const uploadId = await storage.createMultipartUpload(
      originalKeyOf(id),
      'video/mp4',
    );
    const url = await storage.presignUploadPart(
      originalKeyOf(id),
      uploadId,
      1,
      600,
    );
    const put = await requestPresignedUrl(url, {
      method: 'PUT',
      body: randomBytes(1024),
    });
    expect(put.status).toBe(200);

    const draft = await seedVideo(dataSource, channelId, VideoStatus.DRAFT, {
      id,
      upload_id: uploadId,
    });
    await videos.update({ id }, { last_upload_activity_at: lastActivity });
    return draft;
  }

  /** MinIO lists open uploads only for an exact object key as `Prefix`. */
  async function openUploadIds(id: string): Promise<string[]> {
    const page = await s3.send(
      new ListMultipartUploadsCommand({
        Bucket: process.env.S3_BUCKET,
        Prefix: originalKeyOf(id),
      }),
    );
    return (page.Uploads ?? []).map((upload) => upload.UploadId as string);
  }

  it('should abort the multipart, delete the objects and the row of a stale draft', async () => {
    const stale = await seedDraftWithPart(daysAgo(8));
    await storage.putObject(
      `${videoPrefixOf(stale.id)}stray`,
      randomBytes(16),
      'application/octet-stream',
    );

    expect(await openUploadIds(stale.id)).toEqual([stale.upload_id]);

    const summary = await service.run();

    expect(summary).toEqual({ removed: 1, failed: 0 });
    expect(await videos.findOneBy({ id: stale.id })).toBeNull();
    expect(await openUploadIds(stale.id)).toEqual([]);
    expect(
      await storage.headObject(`${videoPrefixOf(stale.id)}stray`),
    ).toBeNull();
  });

  it('should leave a recent draft and an old ready video untouched', async () => {
    const recent = await seedDraftWithPart(daysAgo(1));
    const ready = await seedVideo(dataSource, channelId, VideoStatus.READY);
    createdIds.push(ready.id);
    await videos.update(
      { id: ready.id },
      { last_upload_activity_at: daysAgo(30) },
    );

    const summary = await service.run();

    expect(summary).toEqual({ removed: 0, failed: 0 });
    expect(await videos.findOneBy({ id: recent.id })).not.toBeNull();
    expect(await openUploadIds(recent.id)).toEqual([recent.upload_id]);
    expect(await videos.findOneBy({ id: ready.id })).not.toBeNull();
  });

  it('should be safe to run again after a cleanup', async () => {
    await seedDraftWithPart(daysAgo(8));
    await service.run();

    await expect(service.run()).resolves.toEqual({ removed: 0, failed: 0 });
  });

  it('should tolerate a multipart upload that is already gone', async () => {
    const stale = await seedDraftWithPart(daysAgo(8));
    await storage.abortMultipartUpload(
      originalKeyOf(stale.id),
      stale.upload_id!,
    );

    const summary = await service.run();

    expect(summary).toEqual({ removed: 1, failed: 0 });
    expect(await videos.findOneBy({ id: stale.id })).toBeNull();
  });
});
