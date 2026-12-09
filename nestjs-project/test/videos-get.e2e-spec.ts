import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { requestPresignedUrl } from '../src/test/storage';
import { seedVideo } from '../src/test/video-seed';
import type { Video } from '../src/videos/entities/video.entity';
import { VideoStatus } from '../src/videos/video-status.enum';
import { videoPrefixOf } from '../src/videos/videos.constants';
import {
  channelIdOf,
  createE2eApp,
  type E2eContext,
  registerAndLogin,
} from './support/e2e-app';

const OWNER = 'owner@example.com';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

interface MetadataBody {
  id: string;
  title: string;
  status: string;
  duration_seconds: number;
  width: number;
  height: number;
  thumbnail_url: string;
  created_at: string;
}

interface ErrorBody {
  error: string;
}

describe('GET /videos/:id (e2e)', () => {
  let ctx: E2eContext;
  let storage: StorageService;
  let token: string;
  let channelId: string;
  const createdIds: string[] = [];

  beforeAll(async () => {
    ctx = await createE2eApp();
    storage = ctx.app.get(StorageService);
  });

  afterAll(async () => {
    for (const id of createdIds) await storage.deletePrefix(videoPrefixOf(id));
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    token = await registerAndLogin(ctx, OWNER);
    channelId = await channelIdOf(ctx, OWNER);
  });

  async function seedReadyWithThumbnail(): Promise<Video> {
    const video = await seedVideo(ctx.dataSource, channelId, VideoStatus.READY);
    createdIds.push(video.id);
    await storage.putObject(video.thumbnail_key!, JPEG, 'image/jpeg');
    return video;
  }

  test('video-ready-retorna-metadados-publicos', async () => {
    const video = await seedReadyWithThumbnail();

    const res = await request(ctx.app.getHttpServer())
      .get(`/videos/${video.public_id}`)
      .expect(200);
    const body = res.body as MetadataBody;

    expect(body).toMatchObject({
      id: video.public_id,
      title: 'Clip',
      status: 'ready',
      duration_seconds: 2,
      width: 320,
      height: 240,
    });
    expect(new Date(body.created_at).toISOString()).toBe(body.created_at);
    expect(body.thumbnail_url.startsWith(process.env.S3_PUBLIC_ENDPOINT!)).toBe(
      true,
    );
    const thumbnail = await requestPresignedUrl(body.thumbnail_url);
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.headers['content-type']).toBe('image/jpeg');
  });

  test('video-nao-ready-retorna-404-inclusive-para-o-dono', async () => {
    const video = await seedVideo(
      ctx.dataSource,
      channelId,
      VideoStatus.PROCESSING,
    );

    const anonymous = await request(ctx.app.getHttpServer())
      .get(`/videos/${video.public_id}`)
      .expect(404);
    const owner = await request(ctx.app.getHttpServer())
      .get(`/videos/${video.public_id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    expect((anonymous.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
    expect((owner.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
  });

  test('id-malformado-retorna-404', async () => {
    const res = await request(ctx.app.getHttpServer())
      .get('/videos/abc')
      .expect(404);

    expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
  });

  test('resposta-nao-expoe-campos-internos', async () => {
    const video = await seedReadyWithThumbnail();

    const res = await request(ctx.app.getHttpServer())
      .get(`/videos/${video.public_id}`)
      .expect(200);
    const body = res.body as Record<string, unknown>;

    for (const key of ['channel_id', 'storage_key', 'upload_id']) {
      expect(body).not.toHaveProperty(key);
    }
    // The presigned thumbnail URL carries the storage key, which embeds the
    // uuid by design (keys derive from it); every other field must not.
    const fields = Object.entries(body).filter(
      ([key]) => key !== 'thumbnail_url',
    );
    expect(JSON.stringify(fields)).not.toContain(video.id);
  });
});
