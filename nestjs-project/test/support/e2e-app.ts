import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import { cleanAllTables } from '../../src/test/create-test-data-source';
import { User } from '../../src/users/entities/user.entity';

export interface E2eContext {
  app: INestApplication<App>;
  dataSource: DataSource;
  /** Wipes the tables and the rate-limit counters between tests. */
  reset(): Promise<void>;
}

/** Boots `AppModule` with the global pipe and filters of `main.ts`. */
export async function createE2eApp(): Promise<E2eContext> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  const dataSource = moduleFixture.get(DataSource);
  const throttlerStorage =
    moduleFixture.get<ThrottlerStorageService>(ThrottlerStorage);

  return {
    app,
    dataSource,
    async reset() {
      await cleanAllTables(dataSource);
      throttlerStorage.storage.clear();
    },
  };
}

/**
 * Registers a user (which also creates the channel), marks the email as
 * confirmed directly in the DB and logs in. Returns the access token.
 */
export async function registerAndLogin(
  { app, dataSource }: E2eContext,
  email: string,
  password = 'password123',
): Promise<string> {
  await request(app.getHttpServer())
    .post('/auth/register')
    .send({ email, password })
    .expect(201);
  await dataSource
    .getRepository(User)
    .update({ email }, { is_confirmed: true });
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(200);
  return (res.body as { access_token: string }).access_token;
}

export interface DraftVideo {
  id: string;
  title: string;
  status: string;
  part_size: number;
  part_count: number;
}

/** Starts an upload through `POST /videos` and returns the created draft. */
export async function createDraft(
  { app }: E2eContext,
  token: string,
  body: { filename: string; size: number; content_type: string } = {
    filename: 'a.mp4',
    size: 33554433,
    content_type: 'video/mp4',
  },
): Promise<DraftVideo> {
  const res = await request(app.getHttpServer())
    .post('/videos')
    .set('Authorization', `Bearer ${token}`)
    .send(body)
    .expect(201);
  return res.body as DraftVideo;
}

/** Channel created on registration for the user with `email`. */
export async function channelIdOf(
  { dataSource }: E2eContext,
  email: string,
): Promise<string> {
  const user = await dataSource
    .getRepository(User)
    .findOneOrFail({ where: { email }, relations: { channel: true } });
  return user.channel.id;
}
