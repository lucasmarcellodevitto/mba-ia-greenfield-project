import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { ChannelsService } from '../channels/channels.service';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import videoConfig from '../config/video.config';
import { VIDEO_PROCESSING_QUEUE } from '../queue/queue.constants';
import { QueueModule } from '../queue/queue.module';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { seedFailedJob } from '../test/queue';
import { seedVideo } from '../test/video-seed';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { FailureReason } from './failure-reason.enum';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { VideoAccessService } from './video-access.service';
import { VideoLifecycleService } from './video-lifecycle.service';
import { VideoStatus } from './video-status.enum';

describe('VideoLifecycleService (integration, DB + Redis)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let service: VideoLifecycleService;
  let queue: Queue;
  let userId: string;
  let channelId: string;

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
          load: [queueConfig, videoConfig],
        }),
        QueueModule,
      ],
      providers: [
        VideoLifecycleService,
        VideoAccessService,
        VideoProcessingProducer,
        { provide: getRepositoryToken(Video), useValue: videos },
      ],
    }).compile();
    service = module.get(VideoLifecycleService);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'reprocess@example.com', password: 'hashed' });
    userId = user.id;
    channelId = (
      await new ChannelsService(dataSource).createChannel(user.id, user.email)
    ).id;
  });

  it('should replace the failed job with a waiting one and reset the video to processing', async () => {
    const video = await seedVideo(dataSource, channelId, VideoStatus.FAILED, {
      failure_reason: FailureReason.PROCESSING_FAILED,
    });
    await seedFailedJob(queue, video.id);

    const result = await service.reprocess(userId, video.public_id);

    expect(result).toEqual({
      id: video.public_id,
      status: VideoStatus.PROCESSING,
    });
    expect(await videos.findOneByOrFail({ id: video.id })).toMatchObject({
      status: VideoStatus.PROCESSING,
      failure_reason: null,
    });
    const job = await queue.getJob(video.id);
    expect(job).toBeDefined();
    expect(await job!.getState()).toBe('waiting');
    expect(job!.attemptsMade).toBe(0);
  });
});
