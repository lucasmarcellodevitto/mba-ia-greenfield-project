import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import videoConfig from '../../config/video.config';
import { StorageService } from '../../storage/storage.service';
import { Video } from '../../videos/entities/video.entity';
import { VideoStatus } from '../../videos/video-status.enum';
import { videoPrefixOf } from '../../videos/videos.constants';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CleanupSummary {
  removed: number;
  failed: number;
}

/** Removes drafts whose upload was abandoned, with their storage. */
@Injectable()
export class StaleDraftCleanupService {
  private readonly logger = new Logger(StaleDraftCleanupService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
    private readonly storage: StorageService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  /**
   * Every step tolerates "already gone", so a rerun after a partial failure
   * is safe; one video failing does not stop the others.
   */
  async run(): Promise<CleanupSummary> {
    const threshold = new Date(
      Date.now() - this.config.staleDraftThresholdDays * DAY_MS,
    );
    const drafts = await this.videos.find({
      where: {
        status: VideoStatus.DRAFT,
        last_upload_activity_at: LessThan(threshold),
      },
    });

    const summary: CleanupSummary = { removed: 0, failed: 0 };
    for (const draft of drafts) {
      try {
        await this.remove(draft);
        summary.removed++;
      } catch (error) {
        summary.failed++;
        this.logger.error(
          `Could not clean up stale draft ${draft.id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return summary;
  }

  private async remove(draft: Video): Promise<void> {
    if (draft.upload_id) {
      await this.storage.abortMultipartUpload(
        draft.storage_key,
        draft.upload_id,
      );
    }
    await this.storage.deletePrefix(videoPrefixOf(draft.id));
    // Conditional: a draft completed meanwhile is no longer stale.
    await this.videos.delete({ id: draft.id, status: VideoStatus.DRAFT });
  }
}
