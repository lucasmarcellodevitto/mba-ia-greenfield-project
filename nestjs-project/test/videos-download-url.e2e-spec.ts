import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { requestPresignedUrl } from '../src/test/storage';
import { seedVideo } from '../src/test/video-seed';
import { VideoStatus } from '../src/videos/video-status.enum';
import { videoPrefixOf } from '../src/videos/videos.constants';
import {
  channelIdOf,
  createDraft,
  createE2eApp,
  type E2eContext,
  registerAndLogin,
} from './support/e2e-app';

const OWNER = 'owner@example.com';

interface DownloadBody {
  url: string;
  expires_in: number;
}

interface ErrorBody {
  error: string;
}

/** The two file names of `attachment; filename="..."; filename*=UTF-8''...`. */
function dispositionNames(header: string): string[] {
  const ascii = /filename="([^"]*)"/.exec(header)?.[1];
  const encoded = /filename\*=UTF-8''(.+)$/.exec(header)?.[1];
  expect(ascii).toBeDefined();
  expect(encoded).toBeDefined();
  return [ascii!, decodeURIComponent(encoded!)];
}

describe('GET /videos/:id/download-url (e2e)', () => {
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

  /** A ready video named `originalFilename` with its original in the bucket. */
  async function seedReady(originalFilename: string): Promise<string> {
    const video = await seedVideo(
      ctx.dataSource,
      channelId,
      VideoStatus.READY,
      {
        original_filename: originalFilename,
      },
    );
    createdIds.push(video.id);
    await storage.putObject(video.storage_key, randomBytes(1024), 'video/mp4');
    return video.public_id;
  }

  const downloadUrl = async (publicId: string): Promise<DownloadBody> => {
    const res = await request(ctx.app.getHttpServer())
      .get(`/videos/${publicId}/download-url`)
      .expect(200);
    return res.body as DownloadBody;
  };

  test('video-ready-retorna-url-com-ttl', async () => {
    const publicId = await seedReady('vídeo final.mp4');

    const body = await downloadUrl(publicId);

    expect(body.url.startsWith(process.env.S3_PUBLIC_ENDPOINT!)).toBe(true);
    expect(body.expires_in).toBe(900);
  });

  test('url-entrega-content-disposition-utf8', async () => {
    const publicId = await seedReady('vídeo final.mp4');
    const { url } = await downloadUrl(publicId);

    const res = await requestPresignedUrl(url);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="v_deo final.mp4"; filename*=UTF-8''v%C3%ADdeo%20final.mp4`,
    );
  });

  test('nome-malicioso-e-sanitizado', async () => {
    const publicId = await seedReady('../x"y.mp4');
    const { url } = await downloadUrl(publicId);

    const res = await requestPresignedUrl(url);
    const header = res.headers['content-disposition'] as string;

    expect(header.startsWith('attachment;')).toBe(true);
    for (const name of dispositionNames(header)) {
      expect(name).not.toMatch(/[/\\"]/);
      expect(name.endsWith('.mp4')).toBe(true);
    }
  });

  test('video-draft-retorna-404-inclusive-para-o-dono', async () => {
    const draft = await createDraft(ctx, token);

    const anonymous = await request(ctx.app.getHttpServer())
      .get(`/videos/${draft.id}/download-url`)
      .expect(404);
    const owner = await request(ctx.app.getHttpServer())
      .get(`/videos/${draft.id}/download-url`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    expect((anonymous.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
    expect((owner.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
  });
});
