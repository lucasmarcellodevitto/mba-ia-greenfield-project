import { UnrecoverableError, type Job } from 'bullmq';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Repository } from 'typeorm';
import type { ConfigType as NestConfigType } from '@nestjs/config';
import type videoConfig from '../config/video.config';
import type { StorageService } from '../storage/storage.service';
import type { Video } from '../videos/entities/video.entity';
import { FailureReason } from '../videos/failure-reason.enum';
import type { ProcessVideoJobData } from '../videos/processing/video-processing.producer';
import { VideoStatus } from '../videos/video-status.enum';
import type { MediaProbeService } from './media/media-probe.service';
import {
  FfmpegExecutionError,
  MediaUnreadableError,
} from './media/media.errors';
import type { ProbeResult } from './media/media.types';
import type { ThumbnailService } from './media/thumbnail.service';
import { VideoProcessor } from './video.processor';

const VIDEO_ID = '0b9c7a4e-2f0e-4a51-9d6e-3f1b2c4d5e6f';
const URL = 'http://minio:9000/videos/original?sig';

const H264: ProbeResult = {
  formatNames: ['mov', 'mp4'],
  durationSeconds: 2,
  video: { codec: 'h264', width: 320, height: 240 },
  audio: { codec: 'aac' },
};

describe('VideoProcessor', () => {
  const videos = { findOneBy: jest.fn(), update: jest.fn() };
  const storage = { presignInternalGet: jest.fn(), putObject: jest.fn() };
  const mediaProbe = { probe: jest.fn() };
  const thumbnails = { extractFrame: jest.fn() };
  const config = {
    workerMediaUrlTtlSeconds: 3600,
    workerConcurrency: 1,
  } as NestConfigType<typeof videoConfig>;
  let processor: VideoProcessor;
  let thumbnailPath: string | undefined;

  const job = (attemptsMade = 0, attempts = 3): Job<ProcessVideoJobData> =>
    ({
      data: { videoId: VIDEO_ID },
      attemptsMade,
      opts: { attempts },
    }) as Job<ProcessVideoJobData>;

  const video = (status = VideoStatus.PROCESSING): Video =>
    ({
      id: VIDEO_ID,
      status,
      storage_key: `videos/${VIDEO_ID}/original`,
    }) as Video;

  const failure = async (j = job()): Promise<unknown> =>
    processor.process(j).then(
      () => undefined,
      (e: unknown) => e,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    thumbnailPath = undefined;
    processor = new VideoProcessor(
      videos as unknown as Repository<Video>,
      storage as unknown as StorageService,
      mediaProbe as unknown as MediaProbeService,
      thumbnails as unknown as ThumbnailService,
      config,
    );
    videos.findOneBy.mockResolvedValue(video());
    videos.update.mockResolvedValue({ affected: 1 });
    storage.presignInternalGet.mockResolvedValue(URL);
    mediaProbe.probe.mockResolvedValue(H264);
    thumbnails.extractFrame.mockImplementation(
      async (_url: string, _at: number, outPath: string) => {
        thumbnailPath = outPath;
        await writeFile(outPath, Buffer.from([0xff, 0xd8, 0xff]));
      },
    );
  });

  it('should take the video to ready with metadata and the thumbnail key', async () => {
    await processor.process(job());

    expect(storage.presignInternalGet).toHaveBeenCalledWith(
      `videos/${VIDEO_ID}/original`,
      3600,
    );
    expect(thumbnails.extractFrame).toHaveBeenCalledWith(
      URL,
      1,
      expect.any(String),
    );
    expect(storage.putObject).toHaveBeenCalledWith(
      `videos/${VIDEO_ID}/thumbnail.jpg`,
      Buffer.from([0xff, 0xd8, 0xff]),
      'image/jpeg',
    );
    expect(videos.update).toHaveBeenCalledWith(
      { id: VIDEO_ID, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        duration_seconds: 2,
        width: 320,
        height: 240,
        video_codec: 'h264',
        audio_codec: 'aac',
        thumbnail_key: `videos/${VIDEO_ID}/thumbnail.jpg`,
      },
    );
  });

  it('should store a null audio_codec for a file without audio', async () => {
    mediaProbe.probe.mockResolvedValue({ ...H264, audio: undefined });

    await processor.process(job());

    expect(videos.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ audio_codec: null }),
    );
  });

  it.each([VideoStatus.READY, VideoStatus.FAILED, VideoStatus.DRAFT])(
    'should do nothing for a video in %s',
    async (status) => {
      videos.findOneBy.mockResolvedValue(video(status));

      await processor.process(job());

      expect(storage.presignInternalGet).not.toHaveBeenCalled();
      expect(videos.update).not.toHaveBeenCalled();
    },
  );

  it('should do nothing when the video no longer exists', async () => {
    videos.findOneBy.mockResolvedValue(null);

    await processor.process(job());

    expect(videos.update).not.toHaveBeenCalled();
  });

  it('should mark an unreadable file failed with UNREADABLE_MEDIA and stop retrying', async () => {
    mediaProbe.probe.mockRejectedValue(new MediaUnreadableError('bad'));

    const error = await failure();

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(videos.update).toHaveBeenCalledWith(
      { id: VIDEO_ID, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.FAILED,
        failure_reason: FailureReason.UNREADABLE_MEDIA,
      },
    );
  });

  it.each([
    [
      'an unsupported codec',
      { video: { codec: 'hevc', width: 1, height: 1 } },
      FailureReason.UNSUPPORTED_CODEC,
    ],
    ['no video stream', { video: undefined }, FailureReason.NO_VIDEO_STREAM],
    [
      'an unknown duration',
      { durationSeconds: null },
      FailureReason.UNREADABLE_MEDIA,
    ],
  ])(
    'should mark %s failed and stop retrying',
    async (_case, overrides: Partial<ProbeResult>, reason) => {
      mediaProbe.probe.mockResolvedValue({ ...H264, ...overrides });

      const error = await failure();

      expect(error).toBeInstanceOf(UnrecoverableError);
      expect(videos.update).toHaveBeenCalledWith(expect.anything(), {
        status: VideoStatus.FAILED,
        failure_reason: reason,
      });
      expect(thumbnails.extractFrame).not.toHaveBeenCalled();
    },
  );

  it('should only rethrow a transient error before the last attempt', async () => {
    const transient = new FfmpegExecutionError('ffprobe', null, '', true);
    mediaProbe.probe.mockRejectedValue(transient);

    const error = await failure(job(1, 3));

    expect(error).toBe(transient);
    expect(videos.update).not.toHaveBeenCalled();
  });

  it('should mark PROCESSING_FAILED and rethrow on the last attempt', async () => {
    const transient = new Error('storage unavailable');
    storage.presignInternalGet.mockRejectedValue(transient);

    const error = await failure(job(2, 3));

    expect(error).toBe(transient);
    expect(videos.update).toHaveBeenCalledWith(expect.anything(), {
      status: VideoStatus.FAILED,
      failure_reason: FailureReason.PROCESSING_FAILED,
    });
  });

  it('should still rethrow when marking the video failed also fails', async () => {
    mediaProbe.probe.mockRejectedValue(new MediaUnreadableError('bad'));
    videos.update.mockRejectedValue(new Error('db down'));

    expect(await failure()).toBeInstanceOf(UnrecoverableError);
  });

  it('should remove the temporary thumbnail directory after success', async () => {
    await processor.process(job());

    expect(thumbnailPath).toBeDefined();
    expect(existsSync(dirname(thumbnailPath!))).toBe(false);
  });

  it('should remove the temporary thumbnail directory when the upload fails', async () => {
    storage.putObject.mockRejectedValue(new Error('storage unavailable'));

    await failure();

    expect(thumbnailPath).toBeDefined();
    expect(existsSync(dirname(thumbnailPath!))).toBe(false);
  });
});
