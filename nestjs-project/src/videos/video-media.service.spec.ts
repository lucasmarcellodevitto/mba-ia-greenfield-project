import type { ConfigType } from '@nestjs/config';
import type { Repository } from 'typeorm';
import type videoConfig from '../config/video.config';
import type { StorageService } from '../storage/storage.service';
import type { Video } from './entities/video.entity';
import { VideoNotFoundException } from './exceptions/video.exceptions';
import { VideoMediaService } from './video-media.service';
import { VideoStatus } from './video-status.enum';

const PUBLIC_ID = 'abcDEF12_-3';
const THUMBNAIL_URL = 'http://localhost:9000/streamtube/thumb.jpg?sig';

describe('VideoMediaService', () => {
  const videoRepository = { findOneBy: jest.fn() };
  const storage = { presignPublicGet: jest.fn() };
  const config = { mediaUrlTtlSeconds: 900 } as ConfigType<typeof videoConfig>;
  const service = new VideoMediaService(
    videoRepository as unknown as Repository<Video>,
    storage as unknown as StorageService,
    config,
  );

  const createdAt = new Date('2026-12-08T10:00:00Z');
  const readyVideo = {
    id: '0b9c7a4e-2f0e-4a51-9d6e-3f1b2c4d5e6f',
    public_id: PUBLIC_ID,
    channel_id: 'channel-1',
    title: 'Clip',
    status: VideoStatus.READY,
    storage_key: 'videos/x/original',
    thumbnail_key: 'videos/x/thumbnail.jpg',
    duration_seconds: 2,
    width: 320,
    height: 240,
    created_at: createdAt,
  } as Video;

  beforeEach(() => jest.resetAllMocks());

  describe('findReadyOrFail', () => {
    it('should reject a malformed id without querying', async () => {
      await expect(service.findReadyOrFail('abc')).rejects.toBeInstanceOf(
        VideoNotFoundException,
      );
      expect(videoRepository.findOneBy).not.toHaveBeenCalled();
    });

    it('should only look up ready videos, so draft/processing/failed are not found', async () => {
      videoRepository.findOneBy.mockResolvedValue(null);

      await expect(service.findReadyOrFail(PUBLIC_ID)).rejects.toBeInstanceOf(
        VideoNotFoundException,
      );
      expect(videoRepository.findOneBy).toHaveBeenCalledWith({
        public_id: PUBLIC_ID,
        status: VideoStatus.READY,
      });
    });
  });

  describe('getPublicMetadata', () => {
    it('should return the public fields with a presigned thumbnail URL', async () => {
      videoRepository.findOneBy.mockResolvedValue(readyVideo);
      storage.presignPublicGet.mockResolvedValue(THUMBNAIL_URL);

      const result = await service.getPublicMetadata(PUBLIC_ID);

      expect(result).toEqual({
        id: PUBLIC_ID,
        title: 'Clip',
        status: VideoStatus.READY,
        duration_seconds: 2,
        width: 320,
        height: 240,
        thumbnail_url: THUMBNAIL_URL,
        created_at: createdAt,
      });
      expect(storage.presignPublicGet).toHaveBeenCalledWith(
        'videos/x/thumbnail.jpg',
        900,
      );
    });
  });

  describe('getPlaybackUrl', () => {
    it('should presign the original with MEDIA_URL_TTL_SECONDS', async () => {
      videoRepository.findOneBy.mockResolvedValue(readyVideo);
      storage.presignPublicGet.mockResolvedValue('http://localhost:9000/o?sig');

      const result = await service.getPlaybackUrl(PUBLIC_ID);

      expect(result).toEqual({
        url: 'http://localhost:9000/o?sig',
        expires_in: 900,
      });
      expect(storage.presignPublicGet).toHaveBeenCalledWith(
        'videos/x/original',
        900,
      );
    });

    it('should report a video that is not ready as not found', async () => {
      videoRepository.findOneBy.mockResolvedValue(null);

      await expect(service.getPlaybackUrl(PUBLIC_ID)).rejects.toBeInstanceOf(
        VideoNotFoundException,
      );
      expect(storage.presignPublicGet).not.toHaveBeenCalled();
    });
  });

  describe('getDownloadUrl', () => {
    it('should presign the original with an attachment disposition built from original_filename', async () => {
      videoRepository.findOneBy.mockResolvedValue({
        ...readyVideo,
        original_filename: 'vídeo final.mp4',
        content_type: 'video/mp4',
      });
      storage.presignPublicGet.mockResolvedValue('http://localhost:9000/o?sig');

      const result = await service.getDownloadUrl(PUBLIC_ID);

      expect(result).toEqual({
        url: 'http://localhost:9000/o?sig',
        expires_in: 900,
      });
      expect(storage.presignPublicGet).toHaveBeenCalledWith(
        'videos/x/original',
        900,
        `attachment; filename="v_deo final.mp4"; filename*=UTF-8''v%C3%ADdeo%20final.mp4`,
      );
    });

    it('should report a video that is not ready as not found', async () => {
      videoRepository.findOneBy.mockResolvedValue(null);

      await expect(service.getDownloadUrl(PUBLIC_ID)).rejects.toBeInstanceOf(
        VideoNotFoundException,
      );
      expect(storage.presignPublicGet).not.toHaveBeenCalled();
    });
  });
});
