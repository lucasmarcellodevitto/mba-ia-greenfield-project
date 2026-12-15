import { CreateBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import storageConfig from '../../config/storage.config';
import {
  assertFfmpegAvailable,
  generateFixture,
  MEDIA_FIXTURES,
  type MediaFixture,
} from '../../test/media-fixtures';
import { FailureReason } from '../../videos/failure-reason.enum';
import { S3_SERVER_CLIENT } from '../../storage/storage.clients';
import { StorageModule } from '../../storage/storage.module';
import { StorageService } from '../../storage/storage.service';
import { FfmpegRunner } from './ffmpeg.runner';
import { classify } from './media-classifier';
import { MediaProbeService } from './media-probe.service';
import { FfmpegExecutionError, MediaUnreadableError } from './media.errors';
import { ThumbnailService } from './thumbnail.service';

describe('Media probe and thumbnail (integration, real FFmpeg + MinIO)', () => {
  const prefix = `test-media/${randomUUID()}/`;
  let module: TestingModule;
  let storage: StorageService;
  let runner: FfmpegRunner;
  let probeService: MediaProbeService;
  let thumbnails: ThumbnailService;
  let fixturesDir: string;
  const urls: Record<string, string> = {};

  beforeAll(async () => {
    assertFfmpegAvailable();

    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule.forWorker(),
      ],
      providers: [FfmpegRunner, MediaProbeService, ThumbnailService],
    }).compile();
    storage = module.get(StorageService);
    runner = module.get(FfmpegRunner);
    probeService = module.get(MediaProbeService);
    thumbnails = module.get(ThumbnailService);

    await module
      .get<S3Client>(S3_SERVER_CLIENT)
      .send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET }))
      .catch((error: { name?: string }) => {
        if (
          error.name !== 'BucketAlreadyOwnedByYou' &&
          error.name !== 'BucketAlreadyExists'
        )
          throw error;
      });

    fixturesDir = await mkdtemp(join(tmpdir(), 'media-fixtures-'));
    for (const name of Object.keys(MEDIA_FIXTURES) as MediaFixture[]) {
      const out = await generateFixture(runner, name, fixturesDir);
      await storage.putObject(prefix + name, await readFile(out), 'video/mp4');
    }
    await storage.putObject(
      `${prefix}random.bin`,
      randomBytes(64 * 1024),
      'video/mp4',
    );

    for (const name of [
      ...Object.keys(MEDIA_FIXTURES),
      'random.bin',
      'missing.mp4',
    ]) {
      urls[name] = await storage.presignInternalGet(prefix + name, 600);
    }
  }, 120_000);

  afterAll(async () => {
    await storage?.deletePrefix(prefix);
    if (fixturesDir) await rm(fixturesDir, { recursive: true, force: true });
    await module?.close();
  });

  describe('MediaProbeService.probe', () => {
    it('should read duration, dimensions and codecs of an H.264 MP4 via the presigned URL', async () => {
      const result = await probeService.probe(urls['h264.mp4']);

      expect(result.durationSeconds).toBeCloseTo(2, 0);
      expect(result.video).toEqual({ codec: 'h264', width: 320, height: 240 });
      expect(result.audio).toEqual({ codec: 'aac' });
      expect(result.formatNames).toContain('mp4');
      expect(classify(result)).toBe('ok');
    });

    it('should classify an mpeg4 file as UNSUPPORTED_CODEC', async () => {
      const result = await probeService.probe(urls['mpeg4.mp4']);

      expect(result.video?.codec).toBe('mpeg4');
      expect(classify(result)).toBe(FailureReason.UNSUPPORTED_CODEC);
    });

    it('should classify an HEVC file as UNSUPPORTED_CODEC', async () => {
      const result = await probeService.probe(urls['hevc.mp4']);

      expect(result.video?.codec).toBe('hevc');
      expect(classify(result)).toBe(FailureReason.UNSUPPORTED_CODEC);
    });

    it('should classify an audio-only file as NO_VIDEO_STREAM', async () => {
      const result = await probeService.probe(urls['audio-only.mp4']);

      expect(result.video).toBeUndefined();
      expect(classify(result)).toBe(FailureReason.NO_VIDEO_STREAM);
    });

    it('should throw MediaUnreadableError for random bytes', async () => {
      await expect(
        probeService.probe(urls['random.bin']),
      ).rejects.toBeInstanceOf(MediaUnreadableError);
    });

    it('should keep a missing object (HTTP 404) as a transient FfmpegExecutionError', async () => {
      const error: unknown = await probeService.probe(urls['missing.mp4']).then(
        () => undefined,
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(FfmpegExecutionError);
      expect(error).not.toBeInstanceOf(MediaUnreadableError);
    });
  });

  describe('ThumbnailService.extractFrame', () => {
    it('should write a decodable 720p JPEG and nothing else to disk', async () => {
      const outDir = await mkdtemp(join(tmpdir(), 'thumb-'));
      const outPath = join(outDir, 'thumbnail.jpg');

      try {
        await thumbnails.extractFrame(urls['h264.mp4'], 1, outPath);

        const jpeg = await readFile(outPath);
        expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
        const decoded = await probeService.probe(outPath);
        expect(decoded.video).toMatchObject({ codec: 'mjpeg', height: 720 });
        expect(await readdir(outDir)).toEqual(['thumbnail.jpg']);
      } finally {
        await rm(outDir, { recursive: true, force: true });
      }
    });
  });

  describe('FfmpegRunner', () => {
    it('should kill a process that exceeds the timeout and raise FfmpegExecutionError', async () => {
      const startedAt = Date.now();

      const error: unknown = await runner
        .run(
          'ffprobe',
          ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc', '-show_frames'],
          500,
        )
        .then(
          () => undefined,
          (e: unknown) => e,
        );

      expect(error).toBeInstanceOf(FfmpegExecutionError);
      expect(error).toMatchObject({ binary: 'ffprobe', timedOut: true });
      expect(Date.now() - startedAt).toBeLessThan(5_000);
    });
  });
});
