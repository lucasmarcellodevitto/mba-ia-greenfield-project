import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { VIDEO_PROCESSING_QUEUE } from '../src/queue/queue.constants';
import { StorageService } from '../src/storage/storage.service';
import { requestPresignedUrl } from '../src/test/storage';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus } from '../src/videos/video-status.enum';
import {
  createDraft,
  createE2eApp,
  type E2eContext,
  registerAndLogin,
} from './support/e2e-app';

const SINGLE_PART_SIZE = 10485761;

interface Part {
  part_number: number;
  etag: string;
}

interface SignPartsBody {
  parts: { part_number: number; url: string }[];
}

interface CompleteBody {
  id: string;
  status: string;
}

interface ErrorBody {
  error: string;
}

describe('POST /videos/:id/upload/complete (e2e)', () => {
  let ctx: E2eContext;
  let queue: Queue;
  let token: string;

  beforeAll(async () => {
    ctx = await createE2eApp();
    queue = ctx.app.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    await queue.obliterate({ force: true });
    token = await registerAndLogin(ctx, 'owner@example.com');
  });

  const videos = () => ctx.dataSource.getRepository(Video);

  /** Creates a draft and uploads one body per part; returns the ETags. */
  async function uploadVideo(
    size: number,
    bodies: Buffer[],
  ): Promise<{ id: string; parts: Part[] }> {
    const draft = await createDraft(ctx, token, {
      filename: 'a.mp4',
      size,
      content_type: 'video/mp4',
    });
    const signed = await request(ctx.app.getHttpServer())
      .post(`/videos/${draft.id}/upload/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({ part_numbers: bodies.map((_, index) => index + 1) })
      .expect(200);
    const parts: Part[] = [];
    for (const part of (signed.body as SignPartsBody).parts) {
      const put = await requestPresignedUrl(part.url, {
        method: 'PUT',
        body: bodies[part.part_number - 1],
      });
      expect(put.status).toBe(200);
      parts.push({
        part_number: part.part_number,
        etag: put.headers.etag as string,
      });
    }
    return { id: draft.id, parts };
  }

  const complete = (id: string, parts: Part[]) =>
    request(ctx.app.getHttpServer())
      .post(`/videos/${id}/upload/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ parts });

  const uploadSinglePart = () =>
    uploadVideo(SINGLE_PART_SIZE, [Buffer.alloc(SINGLE_PART_SIZE, 1)]);

  test('conclui-upload-e-enfileira-job', async () => {
    const { id, parts } = await uploadSinglePart();

    const res = await complete(id, parts).expect(202);

    expect(res.body as CompleteBody).toEqual({ id, status: 'processing' });
    const row = await videos().findOneByOrFail({ public_id: id });
    expect(row.status).toBe(VideoStatus.PROCESSING);
    expect(row.size_bytes).toBe(SINGLE_PART_SIZE);
    expect(row.upload_id).toBeNull();
    const job = await queue.getJob(row.id);
    expect(job?.name).toBe('process-video');
    expect((job?.data as { videoId: string }).videoId).toBe(row.id);
  });

  test('chamada-repetida-e-idempotente', async () => {
    const { id, parts } = await uploadSinglePart();
    await complete(id, parts).expect(202);

    const res = await complete(id, parts).expect(202);

    expect((res.body as CompleteBody).status).toBe('processing');
    const counts = await queue.getJobCounts();
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    expect(total).toBe(1);
  });

  test('lista-de-partes-incompleta-retorna-400', async () => {
    const { id, parts } = await uploadVideo(33554433, [
      Buffer.alloc(1024, 1),
      Buffer.alloc(1024, 2),
      Buffer.alloc(1024, 3),
    ]);

    const res = await complete(id, [parts[0], parts[2]]).expect(400);

    expect((res.body as ErrorBody).error).toBe('INVALID_UPLOAD_PARTS');
    const row = await videos().findOneByOrFail({ public_id: id });
    expect(row.status).toBe(VideoStatus.DRAFT);
    expect(row.upload_id).not.toBeNull();
  });

  test('tamanho-divergente-retorna-422-e-apaga-tudo', async () => {
    const { id, parts } = await uploadVideo(SINGLE_PART_SIZE, [
      Buffer.alloc(SINGLE_PART_SIZE - 1, 1),
    ]);
    const row = await videos().findOneByOrFail({ public_id: id });

    const res = await complete(id, parts).expect(422);

    expect((res.body as ErrorBody).error).toBe('UPLOAD_SIZE_MISMATCH');
    await expect(videos().findOneBy({ public_id: id })).resolves.toBeNull();
    await expect(
      ctx.app.get(StorageService).headObject(row.storage_key),
    ).resolves.toBeNull();
  });

  test('video-ready-retorna-409', async () => {
    const { id, parts } = await uploadSinglePart();
    await complete(id, parts).expect(202);
    await videos().update(
      { public_id: id },
      {
        status: VideoStatus.READY,
        duration_seconds: 10,
        width: 1280,
        height: 720,
        video_codec: 'h264',
        thumbnail_key: 'videos/x/thumbnail.jpg',
      },
    );

    const res = await complete(id, parts).expect(409);

    expect((res.body as ErrorBody).error).toBe('INVALID_VIDEO_STATUS');
  });

  test('processing-sem-job-e-reenfileirado', async () => {
    const { id, parts } = await uploadSinglePart();
    await complete(id, parts).expect(202);
    const row = await videos().findOneByOrFail({ public_id: id });
    await (await queue.getJob(row.id))?.remove();
    await expect(queue.getJob(row.id)).resolves.toBeUndefined();

    const res = await complete(id, parts).expect(202);

    expect((res.body as CompleteBody).status).toBe('processing');
    const job = await queue.getJob(row.id);
    expect(job?.id).toBe(row.id);
  });
});
