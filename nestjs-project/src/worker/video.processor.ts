import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { UnrecoverableError, type Job } from 'bullmq';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repository } from 'typeorm';
import videoConfig from '../config/video.config';
import { VIDEO_PROCESSING_QUEUE } from '../queue/queue.constants';
import { StorageService } from '../storage/storage.service';
import { Video } from '../videos/entities/video.entity';
import { FailureReason } from '../videos/failure-reason.enum';
import type { ProcessVideoJobData } from '../videos/processing/video-processing.producer';
import { VideoStatus } from '../videos/video-status.enum';
import { thumbnailKeyOf } from '../videos/videos.constants';
import { classify } from './media/media-classifier';
import { MediaProbeService } from './media/media-probe.service';
import { MediaUnreadableError } from './media/media.errors';
import type { ProbeResult } from './media/media.types';
import {
  thumbnailTimestamp,
  ThumbnailService,
} from './media/thumbnail.service';

type PermanentReason = Exclude<FailureReason, FailureReason.PROCESSING_FAILED>;

/** A file that will never process: retrying cannot help. */
class MediaRejectedError extends Error {
  constructor(readonly reason: PermanentReason) {
    super(`Media rejected: ${reason}`);
  }
}

/** Metadata `ready` requires; a probe without any of them is unusable. */
interface ReadyMetadata {
  durationSeconds: number;
  video: NonNullable<ProbeResult['video']>;
  audio?: ProbeResult['audio'];
}

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
    private readonly storage: StorageService,
    private readonly mediaProbe: MediaProbeService,
    private readonly thumbnails: ThumbnailService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {
    super();
  }

  /**
   * `@Processor` options are read at import time, before ConfigModule loads
   * `.env`, so the configured concurrency is applied to the running worker.
   */
  onApplicationBootstrap(): void {
    this.worker.concurrency = this.config.workerConcurrency;
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    const video = await this.videos.findOneBy({ id: job.data.videoId });
    // At-least-once delivery: a redelivered or stale job finds nothing to do.
    if (video?.status !== VideoStatus.PROCESSING) return;

    try {
      await this.processVideo(video);
    } catch (error) {
      await this.fail(job, video, error);
    }
  }

  private async processVideo(video: Video): Promise<void> {
    const url = await this.storage.presignInternalGet(
      video.storage_key,
      this.config.workerMediaUrlTtlSeconds,
    );
    const metadata = this.accept(await this.mediaProbe.probe(url));

    const thumbnailKey = thumbnailKeyOf(video.id);
    await this.uploadThumbnail(url, metadata.durationSeconds, thumbnailKey);

    const { affected } = await this.videos.update(
      { id: video.id, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        duration_seconds: metadata.durationSeconds,
        width: metadata.video.width,
        height: metadata.video.height,
        video_codec: metadata.video.codec,
        audio_codec: metadata.audio?.codec ?? null,
        thumbnail_key: thumbnailKey,
      },
    );
    if (affected === 0) {
      this.logger.warn(`Video ${video.id} left processing while it ran`);
    }
  }

  private accept(probe: ProbeResult): ReadyMetadata {
    const verdict = classify(probe);
    if (verdict !== 'ok') throw new MediaRejectedError(verdict);
    if (!probe.video || probe.durationSeconds === null) {
      throw new MediaRejectedError(FailureReason.UNREADABLE_MEDIA);
    }
    return {
      durationSeconds: probe.durationSeconds,
      video: probe.video,
      audio: probe.audio,
    };
  }

  private async uploadThumbnail(
    url: string,
    durationSeconds: number,
    key: string,
  ): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'thumbnail-'));
    try {
      const outPath = join(dir, 'thumbnail.jpg');
      await this.thumbnails.extractFrame(
        url,
        thumbnailTimestamp(durationSeconds),
        outPath,
      );
      await this.storage.putObject(key, await readFile(outPath), 'image/jpeg');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /**
   * Permanent failures end the job now; transient ones are retried by BullMQ
   * and only marked `PROCESSING_FAILED` on the last attempt.
   */
  private async fail(
    job: Job<ProcessVideoJobData>,
    video: Video,
    error: unknown,
  ): Promise<never> {
    const permanent = this.permanentReason(error);
    if (permanent) {
      await this.markFailed(video, permanent);
      throw new UnrecoverableError(permanent);
    }

    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    if (lastAttempt) {
      await this.markFailed(video, FailureReason.PROCESSING_FAILED);
    }
    throw error;
  }

  private permanentReason(error: unknown): PermanentReason | null {
    if (error instanceof MediaUnreadableError) {
      return FailureReason.UNREADABLE_MEDIA;
    }
    return error instanceof MediaRejectedError ? error.reason : null;
  }

  /**
   * Best effort: if the database is down too, the row stays `processing`
   * and `requeue-stuck-processing` picks it up later.
   */
  private async markFailed(video: Video, reason: FailureReason): Promise<void> {
    try {
      await this.videos.update(
        { id: video.id, status: VideoStatus.PROCESSING },
        { status: VideoStatus.FAILED, failure_reason: reason },
      );
    } catch (error) {
      this.logger.error(
        `Could not mark video ${video.id} as failed (${reason})`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
