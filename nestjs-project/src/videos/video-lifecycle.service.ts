import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Video } from './entities/video.entity';
import { InvalidVideoStatusException } from './exceptions/video.exceptions';
import { FailureReason } from './failure-reason.enum';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { VideoAccessService } from './video-access.service';
import { VideoStatus } from './video-status.enum';

export interface VideoStatusView {
  id: string;
  title: string;
  status: VideoStatus;
  failure_reason: FailureReason | null;
  updated_at: Date;
}

export interface ReprocessResult {
  id: string;
  status: VideoStatus.PROCESSING;
}

/** Owner-side view and control of a video's processing lifecycle. */
@Injectable()
export class VideoLifecycleService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly videoAccess: VideoAccessService,
    private readonly processingProducer: VideoProcessingProducer,
  ) {}

  /** Any status, for the owner only: others get VIDEO_NOT_FOUND. */
  async getStatus(userId: string, publicId: string): Promise<VideoStatusView> {
    const video = await this.videoAccess.findOwnedOrFail(publicId, userId);
    return {
      id: video.public_id,
      title: video.title,
      status: video.status,
      failure_reason: video.failure_reason,
      updated_at: video.updated_at,
    };
  }

  /**
   * Retries a transient failure (`failed` + `PROCESSING_FAILED`) or recovers
   * a video stuck in `processing` without a job. Permanent failures would
   * fail again, so they are refused like `draft` and `ready`.
   */
  async reprocess(userId: string, publicId: string): Promise<ReprocessResult> {
    const video = await this.videoAccess.findOwnedOrFail(publicId, userId);

    if (video.status === VideoStatus.FAILED) {
      if (video.failure_reason !== FailureReason.PROCESSING_FAILED) {
        throw new InvalidVideoStatusException();
      }
      const { affected } = await this.videoRepository.update(
        {
          id: video.id,
          status: VideoStatus.FAILED,
          failure_reason: FailureReason.PROCESSING_FAILED,
        },
        { status: VideoStatus.PROCESSING, failure_reason: null },
      );
      // Someone else moved it first (a concurrent reprocess, or a delete).
      if (affected === 0) throw new InvalidVideoStatusException();
    } else if (video.status !== VideoStatus.PROCESSING) {
      throw new InvalidVideoStatusException();
    }

    // Removes a failed job with this id first, so the new add is not a no-op.
    await this.processingProducer.requeue(video.id);
    return { id: video.public_id, status: VideoStatus.PROCESSING };
  }
}
