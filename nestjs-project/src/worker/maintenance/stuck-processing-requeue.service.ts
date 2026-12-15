import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import videoConfig from '../../config/video.config';
import { Video } from '../../videos/entities/video.entity';
import { VideoProcessingProducer } from '../../videos/processing/video-processing.producer';
import { VideoStatus } from '../../videos/video-status.enum';

const MINUTE_MS = 60 * 1000;

/**
 * Recovers videos left in `processing` without a live job (lost enqueue, or
 * a failure that could not be recorded). `requeue` leaves waiting, delayed
 * and active jobs alone, so a long-running job is never duplicated.
 */
@Injectable()
export class StuckProcessingRequeueService {
  private readonly logger = new Logger(StuckProcessingRequeueService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
    private readonly processingProducer: VideoProcessingProducer,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async run(): Promise<number> {
    const threshold = new Date(
      Date.now() - this.config.stuckProcessingThresholdMinutes * MINUTE_MS,
    );
    const stuck = await this.videos.find({
      select: { id: true },
      where: {
        status: VideoStatus.PROCESSING,
        updated_at: LessThan(threshold),
      },
    });

    let checked = 0;
    for (const { id } of stuck) {
      try {
        await this.processingProducer.requeue(id);
        checked++;
      } catch (error) {
        this.logger.error(
          `Could not requeue stuck video ${id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return checked;
  }
}
