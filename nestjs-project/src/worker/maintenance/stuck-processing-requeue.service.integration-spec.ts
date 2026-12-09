import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { ChannelsService } from '../../channels/channels.service';
import { Channel } from '../../channels/entities/channel.entity';
import queueConfig from '../../config/queue.config';
import videoConfig from '../../config/video.config';
import { VIDEO_PROCESSING_QUEUE } from '../../queue/queue.constants';
import { QueueModule } from '../../queue/queue.module';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { seedVideo } from '../../test/video-seed';
import { User } from '../../users/entities/user.entity';
import { Video } from '../../videos/entities/video.entity';
import { VideoProcessingProducer } from '../../videos/processing/video-processing.producer';
import { VideoStatus } from '../../videos/video-status.enum';
import { StuckProcessingRequeueService } from './stuck-processing-requeue.service';

const minutesAgo = (minutes: number): Date =>
  new Date(Date.now() - minutes * 60 * 1000);

describe('StuckProcessingRequeueService (integration, DB + Redis)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let service: StuckProcessingRequeueService;
  let producer: VideoProcessingProducer;
  let queue: Queue;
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
        StuckProcessingRequeueService,
        VideoProcessingProducer,
        { provide: getRepositoryToken(Video), useValue: videos },
      ],
    }).compile();
    service = module.get(StuckProcessingRequeueService);
    producer = module.get(VideoProcessingProducer);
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
      .save({ email: 'stuck@example.com', password: 'hashed' });
    channelId = (
      await new ChannelsService(dataSource).createChannel(user.id, user.email)
    ).id;
  });

  /** `updated_at` is set by the database, so it is backdated with raw SQL. */
  async function seedProcessing(lastUpdate: Date): Promise<Video> {
    const video = await seedVideo(
      dataSource,
      channelId,
      VideoStatus.PROCESSING,
    );
    await dataSource.query('UPDATE videos SET updated_at = $1 WHERE id = $2', [
      lastUpdate,
      video.id,
    ]);
    return video;
  }

  it('should enqueue a job for a video stuck in processing without one', async () => {
    const stuck = await seedProcessing(minutesAgo(20));

    await service.run();

    const job = await queue.getJob(stuck.id);
    expect(job?.data).toEqual({ videoId: stuck.id });
  });

  it('should not duplicate a job that is already waiting', async () => {
    const stuck = await seedProcessing(minutesAgo(20));
    await producer.enqueue(stuck.id);

    await service.run();

    expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 1 });
  });

  it('should ignore a video that entered processing recently', async () => {
    const recent = await seedProcessing(minutesAgo(1));

    await service.run();

    expect(await queue.getJob(recent.id)).toBeUndefined();
  });
});
