import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { requestPresignedUrl } from '../src/test/storage';
import { seedVideo } from '../src/test/video-seed';
import { FailureReason } from '../src/videos/failure-reason.enum';
import { VideoStatus } from '../src/videos/video-status.enum';
import { videoPrefixOf } from '../src/videos/videos.constants';
import {
  channelIdOf,
  createE2eApp,
  type E2eContext,
  registerAndLogin,
} from './support/e2e-app';

const OWNER = 'owner@example.com';
const ORIGINAL_SIZE = 4096;

interface PlaybackBody {
  url: string;
  expires_in: number;
}

interface ErrorBody {
  error: string;
}

describe('GET /videos/:id/playback-url (e2e)', () => {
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

  /** A ready video whose 4096-byte original is in the bucket. */
  async function seedReady(): Promise<{ publicId: string; original: Buffer }> {
    const original = randomBytes(ORIGINAL_SIZE);
    const video = await seedVideo(
      ctx.dataSource,
      channelId,
      VideoStatus.READY,
      {
        declared_size: ORIGINAL_SIZE,
        size_bytes: ORIGINAL_SIZE,
        part_size: ORIGINAL_SIZE,
      },
    );
    createdIds.push(video.id);
    await storage.putObject(video.storage_key, original, 'video/mp4');
    return { publicId: video.public_id, original };
  }

  const playbackUrl = async (publicId: string): Promise<PlaybackBody> => {
    const res = await request(ctx.app.getHttpServer())
      .get(`/videos/${publicId}/playback-url`)
      .expect(200);
    return res.body as PlaybackBody;
  };

  test('video-ready-retorna-url-com-ttl', async () => {
    const { publicId } = await seedReady();

    const body = await playbackUrl(publicId);

    expect(body.url.startsWith(process.env.S3_PUBLIC_ENDPOINT!)).toBe(true);
    expect(body.expires_in).toBe(900);
  });

  test('url-aceita-range-request', async () => {
    const { publicId, original } = await seedReady();
    const { url } = await playbackUrl(publicId);

    const res = await requestPresignedUrl(url, {
      headers: { range: 'bytes=0-99' },
    });

    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes 0-99/${ORIGINAL_SIZE}`);
    expect(res.body).toEqual(original.subarray(0, 100));
  });

  test('video-failed-retorna-404-inclusive-para-o-dono', async () => {
    const video = await seedVideo(
      ctx.dataSource,
      channelId,
      VideoStatus.FAILED,
      {
        failure_reason: FailureReason.PROCESSING_FAILED,
      },
    );

    const anonymous = await request(ctx.app.getHttpServer())
      .get(`/videos/${video.public_id}/playback-url`)
      .expect(404);
    const owner = await request(ctx.app.getHttpServer())
      .get(`/videos/${video.public_id}/playback-url`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    expect((anonymous.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
    expect((owner.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
  });
});
