import { InjectQueue } from '@nestjs/bullmq';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Queue } from 'bullmq';
import videoConfig from '../../config/video.config';
import {
  CLEANUP_STALE_DRAFTS_JOB,
  REQUEUE_STUCK_PROCESSING_JOB,
  VIDEO_MAINTENANCE_QUEUE,
} from '../../queue/queue.constants';

/**
 * Upserts the maintenance job schedulers at worker bootstrap. Upsert by id
 * keeps exactly one scheduler per job across restarts and applies any
 * change to the configured cron or interval.
 */
@Injectable()
export class MaintenanceScheduler implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(VIDEO_MAINTENANCE_QUEUE)
    private readonly queue: Queue,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      CLEANUP_STALE_DRAFTS_JOB,
      { pattern: this.config.cleanupCron },
      { name: CLEANUP_STALE_DRAFTS_JOB },
    );
    await this.queue.upsertJobScheduler(
      REQUEUE_STUCK_PROCESSING_JOB,
      { every: this.config.stuckProcessingCheckIntervalMs },
      { name: REQUEUE_STUCK_PROCESSING_JOB },
    );
  }
}
