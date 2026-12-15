import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Queue } from 'bullmq';
import videoConfig from '../../config/video.config';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
} from '../../queue/queue.constants';

export interface ProcessVideoJobData {
  videoId: string;
}

const FAILED_JOBS_KEPT = 1000;

@Injectable()
export class VideoProcessingProducer {
  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoJobData>,
    @Inject(videoConfig.KEY)
    private readonly video: ConfigType<typeof videoConfig>,
  ) {}

  /** Idempotent: `jobId = videoId`, so a second add for the same video is a no-op. */
  async enqueue(videoId: string): Promise<void> {
    await this.queue.add(
      PROCESS_VIDEO_JOB,
      { videoId },
      {
        jobId: videoId,
        attempts: this.video.processingAttempts,
        backoff: {
          type: 'exponential',
          delay: this.video.processingBackoffMs,
        },
        removeOnComplete: true,
        removeOnFail: { count: FAILED_JOBS_KEPT },
      },
    );
  }

  /**
   * Re-enqueues a video whose job was lost or failed. A failed job keeps its
   * id, so it must be removed first or the new add would be ignored. Waiting,
   * delayed and active jobs are left untouched.
   */
  async requeue(videoId: string): Promise<void> {
    const job = await this.queue.getJob(videoId);
    if (!job) {
      await this.enqueue(videoId);
      return;
    }
    if (await job.isFailed()) {
      await job.remove();
      await this.enqueue(videoId);
    }
  }
}
