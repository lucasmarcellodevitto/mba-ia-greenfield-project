import {
  DeleteBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { buildS3Client } from './storage.clients';
import { StorageBootstrapService } from './storage-bootstrap.service';

describe('StorageBootstrapService (MinIO)', () => {
  let client: S3Client;
  let config: ConfigType<typeof storageConfig>;

  beforeEach(() => {
    config = {
      ...storageConfig(),
      bucket: `bootstrap-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      manageBucketRules: false,
    };
    client = buildS3Client(config, config.endpoint);
  });

  afterEach(async () => {
    await client
      .send(new DeleteBucketCommand({ Bucket: config.bucket }))
      .catch(() => undefined);
    client.destroy();
  });

  it('should create the bucket when it does not exist', async () => {
    await new StorageBootstrapService(client, config).onApplicationBootstrap();

    await expect(
      client.send(new HeadBucketCommand({ Bucket: config.bucket })),
    ).resolves.toBeDefined();
  });

  it('should not fail when it runs a second time', async () => {
    const service = new StorageBootstrapService(client, config);
    await service.onApplicationBootstrap();

    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('should not apply CORS or lifecycle rules when S3_MANAGE_BUCKET_RULES=false', async () => {
    const send = jest.spyOn(client, 'send');

    await new StorageBootstrapService(client, config).onApplicationBootstrap();

    const commands = send.mock.calls.map(([command]) => command);
    expect(commands.some((c) => c instanceof PutBucketCorsCommand)).toBe(false);
    expect(
      commands.some((c) => c instanceof PutBucketLifecycleConfigurationCommand),
    ).toBe(false);
  });
});
