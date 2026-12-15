import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import storageConfig from '../config/storage.config';
import { requestPresignedUrl } from '../test/storage';
import { S3_SERVER_CLIENT } from './storage.clients';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const MIN_PART_SIZE = 5 * 1024 * 1024;

describe('StorageService (MinIO)', () => {
  let module: TestingModule;
  let storage: StorageService;
  let prefix: string;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule.forWorker(),
      ],
    }).compile();
    storage = module.get(StorageService);

    const client = module.get<S3Client>(S3_SERVER_CLIENT);
    await client
      .send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET }))
      .catch((error: { name?: string }) => {
        if (
          error.name !== 'BucketAlreadyOwnedByYou' &&
          error.name !== 'BucketAlreadyExists'
        )
          throw error;
      });
  });

  beforeEach(() => {
    prefix = `test/${randomUUID()}/`;
  });

  afterEach(async () => {
    await storage.deletePrefix(prefix);
  });

  afterAll(async () => {
    await module.close();
  });

  async function uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<string> {
    const url = await storage.presignUploadPart(key, uploadId, partNumber, 600);
    const res = await requestPresignedUrl(url, { method: 'PUT', body });
    expect(res.status).toBe(200);
    return res.headers.etag as string;
  }

  it('should complete a multipart upload whose part was sent to a presigned URL', async () => {
    const key = `${prefix}original`;
    const body = Buffer.alloc(2048, 7);
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

    const etag = await uploadPart(key, uploadId, 1, body);
    expect(etag).toBeTruthy();
    await storage.completeMultipartUpload(key, uploadId, [
      { partNumber: 1, etag },
    ]);

    expect(await storage.headObject(key)).toMatchObject({ size: 2048 });
  });

  it('should sign part URLs without checksum headers so a bare PUT is accepted', async () => {
    const key = `${prefix}original`;
    const uploadId = await storage.createMultipartUpload(key);

    const url = await storage.presignUploadPart(key, uploadId, 1, 600);

    expect(url).not.toMatch(/x-amz-checksum|x-amz-sdk-checksum/i);
    expect(url.startsWith(process.env.S3_PUBLIC_ENDPOINT as string)).toBe(true);
    await storage.abortMultipartUpload(key, uploadId);
  });

  it('should list every uploaded part across pages when maxParts is 1', async () => {
    const key = `${prefix}original`;
    const uploadId = await storage.createMultipartUpload(key);
    const etags = [
      await uploadPart(key, uploadId, 1, Buffer.alloc(MIN_PART_SIZE, 1)),
      await uploadPart(key, uploadId, 2, Buffer.alloc(MIN_PART_SIZE, 2)),
      await uploadPart(key, uploadId, 3, Buffer.alloc(10, 3)),
    ];

    const parts = await storage.listAllParts(key, uploadId, 1);

    expect(parts).toEqual([
      { partNumber: 1, etag: etags[0], size: MIN_PART_SIZE },
      { partNumber: 2, etag: etags[1], size: MIN_PART_SIZE },
      { partNumber: 3, etag: etags[2], size: 10 },
    ]);
    await storage.abortMultipartUpload(key, uploadId);
  });

  it('should serve a Range request on a public presigned GET with 206', async () => {
    const key = `${prefix}original`;
    const body = Buffer.from(
      Array.from({ length: 4096 }, (_, index) => index % 256),
    );
    await storage.putObject(key, body, 'video/mp4');

    const url = await storage.presignPublicGet(key, 900);
    const res = await requestPresignedUrl(url, {
      headers: { Range: 'bytes=0-1023' },
    });

    expect(url.startsWith(process.env.S3_PUBLIC_ENDPOINT as string)).toBe(true);
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 0-1023/4096');
    expect(res.body.equals(body.subarray(0, 1024))).toBe(true);
  });

  it('should return the requested Content-Disposition on a presigned download', async () => {
    const key = `${prefix}original`;
    await storage.putObject(key, Buffer.from('video'), 'video/mp4');
    const disposition = `attachment; filename="v_deo.mp4"; filename*=UTF-8''v%C3%ADdeo.mp4`;

    const url = await storage.presignPublicGet(key, 900, disposition);
    const res = await requestPresignedUrl(url);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe(disposition);
  });

  it('should sign internal GETs against the server endpoint', async () => {
    const key = `${prefix}original`;
    await storage.putObject(key, Buffer.from('internal'), 'video/mp4');

    const url = await storage.presignInternalGet(key, 600);
    const res = await fetch(url);

    expect(url.startsWith(process.env.S3_ENDPOINT as string)).toBe(true);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('internal');
  });

  it('should keep the bucket private for unsigned requests', async () => {
    const key = `${prefix}original`;
    await storage.putObject(key, Buffer.from('secret'), 'video/mp4');

    const res = await requestPresignedUrl(
      `${process.env.S3_PUBLIC_ENDPOINT}/${process.env.S3_BUCKET}/${key}`,
    );

    expect(res.status).toBe(403);
  });

  it('should tolerate missing objects, uploads and prefixes', async () => {
    const key = `${prefix}missing`;

    await expect(storage.headObject(key)).resolves.toBeNull();
    await expect(
      storage.abortMultipartUpload(key, 'missing-upload-id'),
    ).resolves.toBeUndefined();
    await expect(storage.deletePrefix(prefix)).resolves.toBeUndefined();
  });

  it('should delete every object under a prefix', async () => {
    await storage.putObject(`${prefix}original`, Buffer.from('a'), 'video/mp4');
    await storage.putObject(
      `${prefix}thumbnail.jpg`,
      Buffer.from('b'),
      'image/jpeg',
    );

    await storage.deletePrefix(prefix);

    expect(await storage.headObject(`${prefix}original`)).toBeNull();
    expect(await storage.headObject(`${prefix}thumbnail.jpg`)).toBeNull();
  });
});
