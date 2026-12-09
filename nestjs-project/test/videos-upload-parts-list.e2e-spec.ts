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

interface ListPartsBody {
  parts: { part_number: number; etag: string; size: number }[];
  part_size: number;
  part_count: number;
}

interface SignPartsBody {
  parts: { part_number: number; url: string }[];
}

interface ErrorBody {
  error: string;
}

describe('GET /videos/:id/upload/parts (e2e)', () => {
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

  const list = (token: string) =>
    request(ctx.app.getHttpServer())
      .get(`/videos/${video.id}/upload/parts`)
      .set('Authorization', `Bearer ${token}`);

  async function uploadPart(partNumber: number, body: Buffer): Promise<void> {
    const res = await request(ctx.app.getHttpServer())
      .post(`/videos/${video.id}/upload/parts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ part_numbers: [partNumber] })
      .expect(200);
    const [part] = (res.body as SignPartsBody).parts;
    const put = await requestPresignedUrl(part.url, { method: 'PUT', body });
    expect(put.status).toBe(200);
  }

  test('lista-partes-enviadas-em-ordem', async () => {
    await uploadPart(3, Buffer.alloc(1024, 3));
    await uploadPart(1, Buffer.alloc(2048, 1));

    const res = await list(ownerToken).expect(200);

    const body = res.body as ListPartsBody;
    expect(body.parts.map((part) => part.part_number)).toEqual([1, 3]);
    expect(body.parts.map((part) => part.size)).toEqual([2048, 1024]);
    for (const part of body.parts) {
      expect(part.etag.length).toBeGreaterThan(0);
    }
    expect(body.part_size).toBe(16777216);
    expect(body.part_count).toBe(3);
  });

  test('upload-sem-partes-retorna-lista-vazia', async () => {
    const res = await list(ownerToken).expect(200);

    expect((res.body as ListPartsBody).parts).toEqual([]);
  });

  test('outro-usuario-recebe-404', async () => {
    const res = await list(otherToken).expect(404);

    expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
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

    const res = await list(ownerToken).expect(409);

    expect((res.body as ErrorBody).error).toBe('INVALID_VIDEO_STATUS');
  });
});
