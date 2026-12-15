import type { Repository } from 'typeorm';
import type { Video } from './entities/video.entity';
import {
  InvalidVideoStatusException,
  VideoNotFoundException,
} from './exceptions/video.exceptions';
import { FailureReason } from './failure-reason.enum';
import type { VideoProcessingProducer } from './processing/video-processing.producer';
import type { VideoAccessService } from './video-access.service';
import { VideoLifecycleService } from './video-lifecycle.service';
import { VideoStatus } from './video-status.enum';

const PUBLIC_ID = 'abcDEF12_-3';
const OWNER_ID = 'owner-1';

describe('VideoLifecycleService', () => {
  const videoAccess = { findOwnedOrFail: jest.fn() };
  const videoRepository = { update: jest.fn() };
  const producer = { requeue: jest.fn() };
  const service = new VideoLifecycleService(
    videoRepository as unknown as Repository<Video>,
    videoAccess as unknown as VideoAccessService,
    producer as unknown as VideoProcessingProducer,
  );
  const updatedAt = new Date('2026-12-08T10:00:00Z');

  const owned = (
    status: VideoStatus,
    failureReason: FailureReason | null = null,
  ): Video =>
    ({
      id: '0b9c7a4e-2f0e-4a51-9d6e-3f1b2c4d5e6f',
      public_id: PUBLIC_ID,
      title: 'Clip',
      status,
      failure_reason: failureReason,
      storage_key: 'videos/x/original',
      updated_at: updatedAt,
    }) as Video;

  beforeEach(() => jest.resetAllMocks());

  describe('getStatus', () => {
    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.READY])(
      'should report %s with no failure reason',
      async (status) => {
        videoAccess.findOwnedOrFail.mockResolvedValue(owned(status));

        const result = await service.getStatus(OWNER_ID, PUBLIC_ID);

        expect(result).toEqual({
          id: PUBLIC_ID,
          title: 'Clip',
          status,
          failure_reason: null,
          updated_at: updatedAt,
        });
        expect(videoAccess.findOwnedOrFail).toHaveBeenCalledWith(
          PUBLIC_ID,
          OWNER_ID,
        );
      },
    );

    it.each(Object.values(FailureReason))(
      'should report failed with the recorded %s',
      async (reason) => {
        videoAccess.findOwnedOrFail.mockResolvedValue(
          owned(VideoStatus.FAILED, reason),
        );

        const result = await service.getStatus(OWNER_ID, PUBLIC_ID);

        expect(result.status).toBe(VideoStatus.FAILED);
        expect(result.failure_reason).toBe(reason);
      },
    );

    it('should propagate VIDEO_NOT_FOUND for a caller who does not own the video', async () => {
      videoAccess.findOwnedOrFail.mockRejectedValue(
        new VideoNotFoundException(),
      );

      await expect(
        service.getStatus('someone-else', PUBLIC_ID),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });

  describe('reprocess', () => {
    const VIDEO_ID = '0b9c7a4e-2f0e-4a51-9d6e-3f1b2c4d5e6f';

    it('should move failed + PROCESSING_FAILED back to processing and requeue', async () => {
      videoAccess.findOwnedOrFail.mockResolvedValue(
        owned(VideoStatus.FAILED, FailureReason.PROCESSING_FAILED),
      );
      videoRepository.update.mockResolvedValue({ affected: 1 });

      const result = await service.reprocess(OWNER_ID, PUBLIC_ID);

      expect(result).toEqual({ id: PUBLIC_ID, status: VideoStatus.PROCESSING });
      expect(videoRepository.update).toHaveBeenCalledWith(
        {
          id: VIDEO_ID,
          status: VideoStatus.FAILED,
          failure_reason: FailureReason.PROCESSING_FAILED,
        },
        { status: VideoStatus.PROCESSING, failure_reason: null },
      );
      expect(producer.requeue).toHaveBeenCalledWith(VIDEO_ID);
    });

    it('should only requeue a video already in processing', async () => {
      videoAccess.findOwnedOrFail.mockResolvedValue(
        owned(VideoStatus.PROCESSING),
      );

      const result = await service.reprocess(OWNER_ID, PUBLIC_ID);

      expect(result.status).toBe(VideoStatus.PROCESSING);
      expect(videoRepository.update).not.toHaveBeenCalled();
      expect(producer.requeue).toHaveBeenCalledWith(VIDEO_ID);
    });

    it.each([
      [VideoStatus.FAILED, FailureReason.UNREADABLE_MEDIA],
      [VideoStatus.FAILED, FailureReason.UNSUPPORTED_CODEC],
      [VideoStatus.FAILED, FailureReason.NO_VIDEO_STREAM],
      [VideoStatus.DRAFT, null],
      [VideoStatus.READY, null],
    ])(
      'should refuse %s (%s) with INVALID_VIDEO_STATUS',
      async (status, reason) => {
        videoAccess.findOwnedOrFail.mockResolvedValue(owned(status, reason));

        await expect(
          service.reprocess(OWNER_ID, PUBLIC_ID),
        ).rejects.toBeInstanceOf(InvalidVideoStatusException);
        expect(videoRepository.update).not.toHaveBeenCalled();
        expect(producer.requeue).not.toHaveBeenCalled();
      },
    );

    it('should refuse when the conditional update matches no row', async () => {
      videoAccess.findOwnedOrFail.mockResolvedValue(
        owned(VideoStatus.FAILED, FailureReason.PROCESSING_FAILED),
      );
      videoRepository.update.mockResolvedValue({ affected: 0 });

      await expect(
        service.reprocess(OWNER_ID, PUBLIC_ID),
      ).rejects.toBeInstanceOf(InvalidVideoStatusException);
      expect(producer.requeue).not.toHaveBeenCalled();
    });

    it('should propagate VIDEO_NOT_FOUND for a caller who does not own the video', async () => {
      videoAccess.findOwnedOrFail.mockRejectedValue(
        new VideoNotFoundException(),
      );

      await expect(
        service.reprocess('someone-else', PUBLIC_ID),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
      expect(producer.requeue).not.toHaveBeenCalled();
    });
  });
});
