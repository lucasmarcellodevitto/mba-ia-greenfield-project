import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import type { StartUploadDto } from './dto/start-upload.dto';
import { Video } from './entities/video.entity';
import {
  InvalidUploadPartsException,
  InvalidVideoStatusException,
  UnsupportedFormatException,
  UploadSizeMismatchException,
} from './exceptions/video.exceptions';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { VideoAccessService } from './video-access.service';
import { VideoStatus } from './video-status.enum';
import { VideoUploadService } from './video-upload.service';

const PART_SIZE = 16 * 1024 * 1024;
const TEN_GIB = 10 * 1024 ** 3;

function uniqueViolation(column: string): QueryFailedError {
  return new QueryFailedError('INSERT', [], {
    code: '23505',
    detail: `Key (${column})=(x) already exists.`,
  } as unknown as Error);
}

describe('VideoUploadService', () => {
  let service: VideoUploadService;
  const videoRepository = {
    insert: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    findOneBy: jest.fn(),
  };
  const processingProducer = { enqueue: jest.fn() };
  const videoAccessService = { findOwnedOrFail: jest.fn() };
  const channelsService = { findByUserId: jest.fn() };
  const storageService = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
    listAllParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
    headObject: jest.fn(),
    deletePrefix: jest.fn(),
  };

  const dto = (overrides: Partial<StartUploadDto> = {}): StartUploadDto => ({
    filename: 'a.mp4',
    size: 1024,
    content_type: 'video/mp4',
    ...overrides,
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    channelsService.findByUserId.mockResolvedValue({ id: 'channel-1' });
    storageService.createMultipartUpload.mockResolvedValue('upload-1');
    videoRepository.insert.mockResolvedValue({ identifiers: [] });

    const module = await Test.createTestingModule({
      providers: [
        VideoUploadService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        { provide: ChannelsService, useValue: channelsService },
        { provide: VideoAccessService, useValue: videoAccessService },
        { provide: VideoProcessingProducer, useValue: processingProducer },
        { provide: StorageService, useValue: storageService },
        {
          provide: videoConfig.KEY,
          useValue: {
            uploadPartSizeBytes: PART_SIZE,
            uploadPartUrlTtlSeconds: 3600,
          },
        },
      ],
    }).compile();
    service = module.get(VideoUploadService);
  });

  it('rejects an unsupported format without touching storage or the DB', async () => {
    await expect(
      service.startUpload('user-1', dto({ filename: 'a.avi' })),
    ).rejects.toBeInstanceOf(UnsupportedFormatException);

    expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
    expect(videoRepository.insert).not.toHaveBeenCalled();
  });

  it('regenerates the public_id after a unique collision', async () => {
    videoRepository.insert
      .mockRejectedValueOnce(uniqueViolation('public_id'))
      .mockResolvedValueOnce({ identifiers: [] });

    const result = await service.startUpload('user-1', dto());

    const tried = videoRepository.insert.mock.calls.map(
      ([row]: [Partial<Video>]) => row.public_id,
    );
    expect(tried).toHaveLength(2);
    expect(tried[0]).not.toBe(tried[1]);
    expect(result.id).toBe(tried[1]);
    expect(storageService.abortMultipartUpload).not.toHaveBeenCalled();
  });

  it('aborts the multipart upload when the insert fails', async () => {
    const failure = new Error('db down');
    videoRepository.insert.mockRejectedValue(failure);

    await expect(service.startUpload('user-1', dto())).rejects.toBe(failure);

    expect(storageService.abortMultipartUpload).toHaveBeenCalledWith(
      expect.stringMatching(/^videos\/[0-9a-f-]{36}\/original$/),
      'upload-1',
    );
  });

  it('gives up and aborts after repeated public_id collisions', async () => {
    videoRepository.insert.mockRejectedValue(uniqueViolation('public_id'));

    await expect(service.startUpload('user-1', dto())).rejects.toBeInstanceOf(
      QueryFailedError,
    );

    expect(videoRepository.insert).toHaveBeenCalledTimes(5);
    expect(storageService.abortMultipartUpload).toHaveBeenCalledTimes(1);
  });

  it.each([
    [1, 1],
    [PART_SIZE, 1],
    [PART_SIZE + 1, 2],
    [2 * PART_SIZE, 2],
    [TEN_GIB, 640],
  ])('splits %d bytes into %d parts', async (size, parts) => {
    const result = await service.startUpload('user-1', dto({ size }));

    expect(result).toMatchObject({ part_size: PART_SIZE, part_count: parts });
  });

  describe('signParts', () => {
    const draftVideo = {
      id: 'video-1',
      status: VideoStatus.DRAFT,
      upload_id: 'upload-1',
      storage_key: 'videos/video-1/original',
      part_count: 3,
    };

    beforeEach(() => {
      videoAccessService.findOwnedOrFail.mockResolvedValue(draftVideo);
      storageService.presignUploadPart.mockImplementation(
        (_key: string, _upload: string, partNumber: number) =>
          Promise.resolve(`https://storage/part-${partNumber}`),
      );
    });

    it('rejects a video that is not a draft', async () => {
      videoAccessService.findOwnedOrFail.mockResolvedValue({
        ...draftVideo,
        status: VideoStatus.PROCESSING,
        upload_id: null,
      });

      await expect(
        service.signParts('user-1', 'abcDEF12_-3', [1]),
      ).rejects.toBeInstanceOf(InvalidVideoStatusException);
      expect(storageService.presignUploadPart).not.toHaveBeenCalled();
    });

    it('rejects a part number above part_count', async () => {
      await expect(
        service.signParts('user-1', 'abcDEF12_-3', [1, 4]),
      ).rejects.toBeInstanceOf(InvalidUploadPartsException);
      expect(storageService.presignUploadPart).not.toHaveBeenCalled();
      expect(videoRepository.update).not.toHaveBeenCalled();
    });

    it('signs every part and records the upload activity', async () => {
      const result = await service.signParts('user-1', 'abcDEF12_-3', [1, 3]);

      expect(result).toEqual({
        parts: [
          { part_number: 1, url: 'https://storage/part-1' },
          { part_number: 3, url: 'https://storage/part-3' },
        ],
        expires_in: 3600,
      });
      expect(storageService.presignUploadPart).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
        3,
        3600,
      );
      const [criteria, changes] = videoRepository.update.mock.calls[0] as [
        unknown,
        { last_upload_activity_at: () => string },
      ];
      expect(criteria).toEqual({ id: 'video-1', status: VideoStatus.DRAFT });
      expect(changes.last_upload_activity_at()).toBe('now()');
    });
  });

  describe('listUploadedParts', () => {
    const draftVideo = {
      id: 'video-1',
      status: VideoStatus.DRAFT,
      upload_id: 'upload-1',
      storage_key: 'videos/video-1/original',
      part_size: PART_SIZE,
      part_count: 3,
    };

    it('rejects a video that is not a draft', async () => {
      videoAccessService.findOwnedOrFail.mockResolvedValue({
        ...draftVideo,
        status: VideoStatus.READY,
        upload_id: null,
      });

      await expect(
        service.listUploadedParts('user-1', 'abcDEF12_-3'),
      ).rejects.toBeInstanceOf(InvalidVideoStatusException);
      expect(storageService.listAllParts).not.toHaveBeenCalled();
    });

    it('maps the stored parts in ascending order', async () => {
      videoAccessService.findOwnedOrFail.mockResolvedValue(draftVideo);
      storageService.listAllParts.mockResolvedValue([
        { partNumber: 3, etag: '"c"', size: 10 },
        { partNumber: 1, etag: '"a"', size: PART_SIZE },
      ]);

      const result = await service.listUploadedParts('user-1', 'abcDEF12_-3');

      expect(storageService.listAllParts).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
      );
      expect(result).toEqual({
        parts: [
          { part_number: 1, etag: '"a"', size: PART_SIZE },
          { part_number: 3, etag: '"c"', size: 10 },
        ],
        part_size: PART_SIZE,
        part_count: 3,
      });
    });
  });

  describe('completeUpload', () => {
    const SIZE = 2 * PART_SIZE + 5;
    const draftVideo = {
      id: 'video-1',
      public_id: 'abcDEF12_-3',
      status: VideoStatus.DRAFT,
      upload_id: 'upload-1',
      storage_key: 'videos/video-1/original',
      declared_size: SIZE,
      part_count: 3,
    };
    const allParts = [1, 2, 3].map((n) => ({
      part_number: n,
      etag: `"e${n}"`,
    }));
    const s3Error = (name: string) => Object.assign(new Error(name), { name });

    beforeEach(() => {
      videoAccessService.findOwnedOrFail.mockResolvedValue(draftVideo);
      storageService.headObject.mockResolvedValue({ size: SIZE });
      videoRepository.update.mockResolvedValue({ affected: 1 });
    });

    it.each([
      ['a missing part', [1, 3]],
      ['an extra part', [1, 2, 3, 4]],
      ['parts out of order', [2, 1, 3]],
      ['a repeated part', [1, 1, 3]],
    ])('rejects %s without calling storage', async (_label, numbers) => {
      const parts = numbers.map((n) => ({ part_number: n, etag: '"e"' }));

      await expect(
        service.completeUpload('user-1', 'abcDEF12_-3', parts),
      ).rejects.toBeInstanceOf(InvalidUploadPartsException);
      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it('re-enqueues a video already in processing and answers 202', async () => {
      videoAccessService.findOwnedOrFail.mockResolvedValue({
        ...draftVideo,
        status: VideoStatus.PROCESSING,
        upload_id: null,
      });

      await expect(
        service.completeUpload('user-1', 'abcDEF12_-3', allParts),
      ).resolves.toEqual({ id: 'abcDEF12_-3', status: 'processing' });
      expect(processingProducer.enqueue).toHaveBeenCalledWith('video-1');
      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it.each([VideoStatus.READY, VideoStatus.FAILED])(
      'rejects a %s video',
      async (status) => {
        videoAccessService.findOwnedOrFail.mockResolvedValue({
          ...draftVideo,
          status,
          upload_id: null,
        });

        await expect(
          service.completeUpload('user-1', 'abcDEF12_-3', allParts),
        ).rejects.toBeInstanceOf(InvalidVideoStatusException);
      },
    );

    it('continues when NoSuchUpload but the original is stored', async () => {
      storageService.completeMultipartUpload.mockRejectedValue(
        s3Error('NoSuchUpload'),
      );

      await expect(
        service.completeUpload('user-1', 'abcDEF12_-3', allParts),
      ).resolves.toEqual({ id: 'abcDEF12_-3', status: 'processing' });
    });

    it('rejects NoSuchUpload when the original is absent', async () => {
      storageService.completeMultipartUpload.mockRejectedValue(
        s3Error('NoSuchUpload'),
      );
      storageService.headObject.mockResolvedValue(null);

      await expect(
        service.completeUpload('user-1', 'abcDEF12_-3', allParts),
      ).rejects.toBeInstanceOf(InvalidUploadPartsException);
      expect(videoRepository.update).not.toHaveBeenCalled();
    });

    it.each(['InvalidPart', 'InvalidPartOrder', 'EntityTooSmall'])(
      'maps storage %s to INVALID_UPLOAD_PARTS',
      async (name) => {
        storageService.completeMultipartUpload.mockRejectedValue(s3Error(name));

        await expect(
          service.completeUpload('user-1', 'abcDEF12_-3', allParts),
        ).rejects.toBeInstanceOf(InvalidUploadPartsException);
      },
    );

    it('deletes the objects and the row on a size mismatch', async () => {
      storageService.headObject.mockResolvedValue({ size: SIZE - 1 });

      await expect(
        service.completeUpload('user-1', 'abcDEF12_-3', allParts),
      ).rejects.toBeInstanceOf(UploadSizeMismatchException);
      expect(storageService.deletePrefix).toHaveBeenCalledWith(
        'videos/video-1/',
      );
      expect(videoRepository.delete).toHaveBeenCalledWith({ id: 'video-1' });
      expect(videoRepository.update).not.toHaveBeenCalled();
      expect(processingProducer.enqueue).not.toHaveBeenCalled();
    });

    it('moves the draft to processing, then enqueues', async () => {
      const result = await service.completeUpload(
        'user-1',
        'abcDEF12_-3',
        allParts,
      );

      expect(result).toEqual({ id: 'abcDEF12_-3', status: 'processing' });
      expect(storageService.completeMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
        [1, 2, 3].map((n) => ({ partNumber: n, etag: `"e${n}"` })),
      );
      expect(videoRepository.update).toHaveBeenCalledWith(
        { id: 'video-1', status: VideoStatus.DRAFT },
        { status: VideoStatus.PROCESSING, size_bytes: SIZE, upload_id: null },
      );
      expect(processingProducer.enqueue).toHaveBeenCalledWith('video-1');
      expect(videoRepository.update.mock.invocationCallOrder[0]).toBeLessThan(
        processingProducer.enqueue.mock.invocationCallOrder[0],
      );
    });

    it('answers from the new state when a concurrent call won the update', async () => {
      videoRepository.update.mockResolvedValue({ affected: 0 });
      videoRepository.findOneBy.mockResolvedValue({
        ...draftVideo,
        status: VideoStatus.PROCESSING,
        upload_id: null,
      });

      await expect(
        service.completeUpload('user-1', 'abcDEF12_-3', allParts),
      ).resolves.toEqual({ id: 'abcDEF12_-3', status: 'processing' });
      expect(processingProducer.enqueue).toHaveBeenCalledTimes(1);
    });
  });
});
