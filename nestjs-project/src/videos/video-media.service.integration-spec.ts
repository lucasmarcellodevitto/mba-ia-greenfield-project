import { randomBytes } from 'node:crypto';
import { CreateBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { ChannelsService } from '../channels/channels.service';
import { Channel } from '../channels/entities/channel.entity';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { S3_SERVER_CLIENT } from '../storage/storage.clients';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { requestPresignedUrl } from '../test/storage';
import { seedVideo } from '../test/video-seed';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { VideoMediaService } from './video-media.service';
import { VideoStatus } from './video-status.enum';
import { videoPrefixOf } from './videos.constants';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

describe('VideoMediaService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let service: VideoMediaService;
  let storage: StorageService;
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

    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig],
        }),
        StorageModule.forWorker(),
      ],
      providers: [
        VideoMediaService,
        {
          provide: getRepositoryToken(Video),
          useValue: dataSource.getRepository(Video),
        },
      ],
    }).compile();
    service = module.get(VideoMediaService);
    storage = module.get(StorageService);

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
    for (const id of createdIds) await storage.deletePrefix(videoPrefixOf(id));
    await module.close();
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'viewer@example.com', password: 'hashed' });
    channelId = (
      await new ChannelsService(dataSource).createChannel(user.id, user.email)
    ).id;
  });

  it('should return a thumbnail_url that downloads the stored JPEG', async () => {
    const video = await seedVideo(dataSource, channelId, VideoStatus.READY);
    createdIds.push(video.id);
    await storage.putObject(video.thumbnail_key!, JPEG, 'image/jpeg');

    const result = await service.getPublicMetadata(video.public_id);
    const download = await requestPresignedUrl(result.thumbnail_url);

    expect(
      result.thumbnail_url.startsWith(process.env.S3_PUBLIC_ENDPOINT!),
    ).toBe(true);
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toBe('image/jpeg');
    expect(download.body).toEqual(JPEG);
  });

  it('should not find a processing video', async () => {
    const video = await seedVideo(
      dataSource,
      channelId,
      VideoStatus.PROCESSING,
    );

    await expect(
      service.findReadyOrFail(video.public_id),
    ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
  });

  it('should return a playback URL that serves a byte range of the original', async () => {
    const original = randomBytes(4096);
    const video = await seedVideo(dataSource, channelId, VideoStatus.READY, {
      declared_size: original.length,
      size_bytes: original.length,
      part_size: original.length,
    });
    createdIds.push(video.id);
    await storage.putObject(video.storage_key, original, 'video/mp4');

    const { url } = await service.getPlaybackUrl(video.public_id);
    const range = await requestPresignedUrl(url, {
      headers: { range: 'bytes=0-99' },
    });

    expect(range.status).toBe(206);
    expect(range.headers['content-range']).toBe('bytes 0-99/4096');
    expect(range.body).toEqual(original.subarray(0, 100));
  });

  it('should return a download URL answered with the UTF-8 attachment disposition', async () => {
    const video = await seedVideo(dataSource, channelId, VideoStatus.READY, {
      original_filename: 'vídeo final.mp4',
    });
    createdIds.push(video.id);
    await storage.putObject(video.storage_key, randomBytes(1024), 'video/mp4');

    const { url } = await service.getDownloadUrl(video.public_id);
    const download = await requestPresignedUrl(url);

    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toBe(
      `attachment; filename="v_deo final.mp4"; filename*=UTF-8''v%C3%ADdeo%20final.mp4`,
    );
  });
});
