import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { VIDEO_PROCESSING_QUEUE } from '../src/queue/queue.constants';
import { seedFailedJob } from '../src/test/queue';
import { seedVideo } from '../src/test/video-seed';
import { Video } from '../src/videos/entities/video.entity';
import { FailureReason } from '../src/videos/failure-reason.enum';
import { VideoStatus } from '../src/videos/video-status.enum';
import {
  channelIdOf,
  createE2eApp,
  type E2eContext,
  registerAndLogin,
} from './support/e2e-app';

const OWNER = 'owner@example.com';
const OTHER = 'other@example.com';

interface ReprocessBody {
  id: string;
  status: string;
}

interface ErrorBody {
  error: string;
}

describe('POST /videos/:id/reprocess (e2e)', () => {
  let ctx: E2eContext;
  let queue: Queue;
  let ownerToken: string;
  let otherToken: string;
  let channelId: string;

  beforeAll(async () => {
    ctx = await createE2eApp();
    queue = ctx.app.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    await queue.obliterate({ force: true });
    ownerToken = await registerAndLogin(ctx, OWNER);
    otherToken = await registerAndLogin(ctx, OTHER);
    channelId = await channelIdOf(ctx, OWNER);
  });

  const seed = (status: VideoStatus, failureReason?: FailureReason) =>
    seedVideo(
      ctx.dataSource,
      channelId,
      status,
      failureReason ? { failure_reason: failureReason } : {},
    );

  const reprocess = (publicId: string, token: string) =>
    request(ctx.app.getHttpServer())
      .post(`/videos/${publicId}/reprocess`)
      .set('Authorization', `Bearer ${token}`);

  const reload = (id: string) =>
    ctx.dataSource.getRepository(Video).findOneByOrFail({ id });

  test('falha-transitoria-volta-para-processing-com-job', async () => {
    const video = await seed(
      VideoStatus.FAILED,
      FailureReason.PROCESSING_FAILED,
    );
    await seedFailedJob(queue, video.id);

    const res = await reprocess(video.public_id, ownerToken).expect(202);

    expect(res.body as ReprocessBody).toEqual({
      id: video.public_id,
      status: 'processing',
    });
    expect(await reload(video.id)).toMatchObject({
      status: VideoStatus.PROCESSING,
      failure_reason: null,
    });
    const job = await queue.getJob(video.id);
    expect(await job?.getState()).toBe('waiting');
  });

  test('falha-permanente-retorna-409', async () => {
    const video = await seed(
      VideoStatus.FAILED,
      FailureReason.UNSUPPORTED_CODEC,
    );

    const res = await reprocess(video.public_id, ownerToken).expect(409);

    expect((res.body as ErrorBody).error).toBe('INVALID_VIDEO_STATUS');
    expect(await reload(video.id)).toMatchObject({
      status: VideoStatus.FAILED,
      failure_reason: FailureReason.UNSUPPORTED_CODEC,
    });
  });

  test('processing-sem-job-e-reenfileirado', async () => {
    const video = await seed(VideoStatus.PROCESSING);

    const res = await reprocess(video.public_id, ownerToken).expect(202);

    expect((res.body as ReprocessBody).status).toBe('processing');
    expect((await queue.getJob(video.id))?.id).toBe(video.id);
  });

  test('video-ready-retorna-409', async () => {
    const video = await seed(VideoStatus.READY);

    const res = await reprocess(video.public_id, ownerToken).expect(409);

    expect((res.body as ErrorBody).error).toBe('INVALID_VIDEO_STATUS');
  });

  test('outro-usuario-recebe-404', async () => {
    const video = await seed(
      VideoStatus.FAILED,
      FailureReason.PROCESSING_FAILED,
    );

    const res = await reprocess(video.public_id, otherToken).expect(404);

    expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
    expect((await reload(video.id)).status).toBe(VideoStatus.FAILED);
  });
});
