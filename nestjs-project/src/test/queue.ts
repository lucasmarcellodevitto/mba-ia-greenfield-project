import { UnrecoverableError, Worker, type Queue } from 'bullmq';
import { PROCESS_VIDEO_JOB } from '../queue/queue.constants';

/**
 * Leaves a `process-video` job with `jobId = videoId` in the failed set, as
 * the worker would after the last attempt. Runs a throwaway worker that
 * fails every job, so the queue must hold no other job.
 */
export async function seedFailedJob(
  queue: Queue,
  videoId: string,
): Promise<void> {
  await queue.add(PROCESS_VIDEO_JOB, { videoId }, { jobId: videoId });
  const worker = new Worker(
    queue.name,
    () => Promise.reject(new UnrecoverableError('seeded failure')),
    { connection: queue.opts.connection, autorun: false },
  );
  const failed = new Promise<void>((resolve) =>
    worker.on('failed', (job) => {
      if (job?.id === videoId) resolve();
    }),
  );
  void worker.run();
  await failed;
  await worker.close();
}
