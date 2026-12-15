import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import {
  CLEANUP_STALE_DRAFTS_JOB,
  REQUEUE_STUCK_PROCESSING_JOB,
  VIDEO_MAINTENANCE_QUEUE,
} from '../../queue/queue.constants';
import { StaleDraftCleanupService } from './stale-draft-cleanup.service';
import { StuckProcessingRequeueService } from './stuck-processing-requeue.service';

/** Runs the scheduled maintenance jobs, dispatching on the job name. */
@Processor(VIDEO_MAINTENANCE_QUEUE)
export class VideoMaintenanceProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoMaintenanceProcessor.name);

  constructor(
    private readonly staleDraftCleanup: StaleDraftCleanupService,
    private readonly stuckProcessingRequeue: StuckProcessingRequeueService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case CLEANUP_STALE_DRAFTS_JOB: {
        const { removed, failed } = await this.staleDraftCleanup.run();
        if (removed || failed) {
          this.logger.log(`Stale drafts: ${removed} removed, ${failed} failed`);
        }
        return;
      }
      case REQUEUE_STUCK_PROCESSING_JOB: {
        const requeued = await this.stuckProcessingRequeue.run();
        if (requeued) this.logger.log(`Stuck videos checked: ${requeued}`);
        return;
      }
      default:
        this.logger.warn(`Unknown maintenance job "${job.name}" ignored`);
    }
  }
}
