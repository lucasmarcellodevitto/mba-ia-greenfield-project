import request from 'supertest';
import { Channel } from '../src/channels/entities/channel.entity';
import { User } from '../src/users/entities/user.entity';
import { Video } from '../src/videos/entities/video.entity';
import {
  createE2eApp,
  type E2eContext,
  registerAndLogin,
} from './support/e2e-app';

const OWNER_EMAIL = 'owner@example.com';

interface StartUploadBody {
  id: string;
  title: string;
  status: string;
  part_size: number;
  part_count: number;
}

interface ErrorBody {
  statusCode: number;
  error: string;
  message: string;
}

describe('POST /videos (e2e)', () => {
  let ctx: E2eContext;
  let token: string;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    token = await registerAndLogin(ctx, OWNER_EMAIL);
  });

  const post = () => request(ctx.app.getHttpServer()).post('/videos');
  const videos = () => ctx.dataSource.getRepository(Video);

  test('cria-draft-com-plano-de-partes', async () => {
    const res = await post()
      .set('Authorization', `Bearer ${token}`)
      .send({ filename: 'a.mp4', size: 33554433, content_type: 'video/mp4' })
      .expect(201);

    const body = res.body as StartUploadBody;
    expect(body.id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(body).toEqual({
      id: body.id,
      title: 'a',
      status: 'draft',
      part_size: 16777216,
      part_count: 3,
    });

    const user = await ctx.dataSource
      .getRepository(User)
      .findOneByOrFail({ email: OWNER_EMAIL });
    const channel = await ctx.dataSource
      .getRepository(Channel)
      .findOneByOrFail({ user_id: user.id });
    const row = await videos().findOneByOrFail({ public_id: body.id });
    expect(row.status).toBe('draft');
    expect(row.channel_id).toBe(channel.id);
    expect(row.upload_id).not.toBeNull();
    expect(row.storage_key).toBe(`videos/${row.id}/original`);
  });

  test('formato-fora-da-allowlist-retorna-415', async () => {
    const res = await post()
      .set('Authorization', `Bearer ${token}`)
      .send({ filename: 'a.avi', size: 1024, content_type: 'video/x-msvideo' })
      .expect(415);

    const body = res.body as ErrorBody;
    expect(body).toMatchObject({
      statusCode: 415,
      error: 'UNSUPPORTED_FORMAT',
    });
    expect(typeof body.message).toBe('string');
    await expect(videos().count()).resolves.toBe(0);
  });

  test('tamanho-acima-de-10gib-retorna-400', async () => {
    await post()
      .set('Authorization', `Bearer ${token}`)
      .send({ filename: 'a.mp4', size: 10737418241, content_type: 'video/mp4' })
      .expect(400);

    await expect(videos().count()).resolves.toBe(0);
  });

  test('sem-token-retorna-401', async () => {
    await post()
      .send({ filename: 'a.mp4', size: 1024, content_type: 'video/mp4' })
      .expect(401);
  });

  test('titulo-informado-e-persistido', async () => {
    const res = await post()
      .set('Authorization', `Bearer ${token}`)
      .send({
        filename: 'a.mp4',
        size: 1024,
        content_type: 'video/mp4',
        title: 'Meu vídeo',
      })
      .expect(201);

    const body = res.body as StartUploadBody;
    expect(body.title).toBe('Meu vídeo');
    const row = await videos().findOneByOrFail({ public_id: body.id });
    expect(row.title).toBe('Meu vídeo');
  });
});
