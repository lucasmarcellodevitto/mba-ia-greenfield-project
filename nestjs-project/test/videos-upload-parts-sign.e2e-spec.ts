import request from 'supertest';
import { requestPresignedUrl } from '../src/test/storage';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus } from '../src/videos/video-status.enum';
import {
  createDraft,
  createE2eApp,
  type DraftVideo,
  type E2eContext,
  registerAndLogin,
} from './support/e2e-app';

interface SignPartsBody {
  parts: { part_number: number; url: string }[];
  expires_in: number;
}

interface ErrorBody {
  error: string;
}

describe('POST /videos/:id/upload/parts (e2e)', () => {
  let ctx: E2eContext;
  let ownerToken: string;
  let otherToken: string;
  let video: DraftVideo;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    ownerToken = await registerAndLogin(ctx, 'owner@example.com');
    otherToken = await registerAndLogin(ctx, 'other@example.com');
    video = await createDraft(ctx, ownerToken);
  });

  const sign = (token: string, partNumbers: number[]) =>
    request(ctx.app.getHttpServer())
      .post(`/videos/${video.id}/upload/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({ part_numbers: partNumbers });

  test('dono-recebe-urls-publicas-assinadas', async () => {
    const res = await sign(ownerToken, [1, 2]).expect(200);

    const body = res.body as SignPartsBody;
    expect(body.expires_in).toBe(3600);
    expect(body.parts.map((part) => part.part_number)).toEqual([1, 2]);
    for (const part of body.parts) {
      expect(
        part.url.startsWith(process.env.S3_PUBLIC_ENDPOINT as string),
      ).toBe(true);
    }

    const put = await requestPresignedUrl(body.parts[0].url, {
      method: 'PUT',
      body: Buffer.alloc(5 * 1024 * 1024, 1),
    });
    expect(put.status).toBe(200);
    expect(put.headers.etag).toEqual(expect.any(String));
  });

  test('outro-usuario-recebe-404', async () => {
    const res = await sign(otherToken, [1]).expect(404);

    expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
  });

  test('parte-acima-de-part-count-retorna-400', async () => {
    const res = await sign(ownerToken, [4]).expect(400);

    expect((res.body as ErrorBody).error).toBe('INVALID_UPLOAD_PARTS');
  });

  test('video-fora-de-draft-retorna-409', async () => {
    await ctx.dataSource.getRepository(Video).update(
      { public_id: video.id },
      {
        status: VideoStatus.PROCESSING,
        upload_id: null,
        size_bytes: () => 'declared_size',
      },
    );

    const res = await sign(ownerToken, [1]).expect(409);

    expect((res.body as ErrorBody).error).toBe('INVALID_VIDEO_STATUS');
  });

  test('lista-com-mais-de-100-partes-retorna-400', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => i + 1);

    await sign(ownerToken, tooMany).expect(400);
  });
});
