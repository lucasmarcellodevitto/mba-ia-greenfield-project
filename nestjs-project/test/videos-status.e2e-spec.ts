import request from 'supertest';
import { seedVideo } from '../src/test/video-seed';
import { FailureReason } from '../src/videos/failure-reason.enum';
import { VideoStatus } from '../src/videos/video-status.enum';
import {
  channelIdOf,
  createDraft,
  createE2eApp,
  type E2eContext,
  registerAndLogin,
} from './support/e2e-app';

const OWNER = 'owner@example.com';
const OTHER = 'other@example.com';

interface StatusBody {
  id: string;
  title: string;
  status: string;
  failure_reason: string | null;
  updated_at: string;
}

interface ErrorBody {
  error: string;
}

describe('GET /videos/:id/status (e2e)', () => {
  let ctx: E2eContext;
  let ownerToken: string;
  let otherToken: string;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    ownerToken = await registerAndLogin(ctx, OWNER);
    otherToken = await registerAndLogin(ctx, OTHER);
  });

  test('draft-retorna-status-sem-falha', async () => {
    const draft = await createDraft(ctx, ownerToken);

    const res = await request(ctx.app.getHttpServer())
      .get(`/videos/${draft.id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const body = res.body as StatusBody;

    expect(body).toMatchObject({
      id: draft.id,
      title: draft.title,
      status: 'draft',
      failure_reason: null,
    });
    expect(new Date(body.updated_at).toISOString()).toBe(body.updated_at);
  });

  test('failed-retorna-motivo-gravado', async () => {
    const video = await seedVideo(
      ctx.dataSource,
      await channelIdOf(ctx, OWNER),
      VideoStatus.FAILED,
      { failure_reason: FailureReason.UNSUPPORTED_CODEC },
    );

    const res = await request(ctx.app.getHttpServer())
      .get(`/videos/${video.public_id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(res.body as StatusBody).toMatchObject({
      status: 'failed',
      failure_reason: 'UNSUPPORTED_CODEC',
    });
  });

  test('outro-usuario-recebe-404', async () => {
    const draft = await createDraft(ctx, ownerToken);

    const res = await request(ctx.app.getHttpServer())
      .get(`/videos/${draft.id}/status`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);

    expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
  });

  test('sem-token-retorna-401', async () => {
    const draft = await createDraft(ctx, ownerToken);

    await request(ctx.app.getHttpServer())
      .get(`/videos/${draft.id}/status`)
      .expect(401);
  });
});
