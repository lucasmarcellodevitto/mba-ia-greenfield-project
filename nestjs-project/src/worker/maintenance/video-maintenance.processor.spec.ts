import type { Job } from 'bullmq';
import type { StaleDraftCleanupService } from './stale-draft-cleanup.service';
import type { StuckProcessingRequeueService } from './stuck-processing-requeue.service';
import { VideoMaintenanceProcessor } from './video-maintenance.processor';

describe('VideoMaintenanceProcessor', () => {
  const cleanup = { run: jest.fn() };
  const requeue = { run: jest.fn() };
  const processor = new VideoMaintenanceProcessor(
    cleanup as unknown as StaleDraftCleanupService,
    requeue as unknown as StuckProcessingRequeueService,
  );
  const job = (name: string) => ({ name }) as Job;

  beforeEach(() => {
    jest.resetAllMocks();
    cleanup.run.mockResolvedValue({ removed: 0, failed: 0 });
    requeue.run.mockResolvedValue(0);
  });

  it('should run the stale draft cleanup for cleanup-stale-drafts', async () => {
    await processor.process(job('cleanup-stale-drafts'));

    expect(cleanup.run).toHaveBeenCalledTimes(1);
    expect(requeue.run).not.toHaveBeenCalled();
  });

  it('should run the stuck processing requeue for requeue-stuck-processing', async () => {
    await processor.process(job('requeue-stuck-processing'));

    expect(requeue.run).toHaveBeenCalledTimes(1);
    expect(cleanup.run).not.toHaveBeenCalled();
  });

  it('should ignore an unknown job name', async () => {
    await expect(processor.process(job('other'))).resolves.toBeUndefined();

    expect(cleanup.run).not.toHaveBeenCalled();
    expect(requeue.run).not.toHaveBeenCalled();
  });
});
