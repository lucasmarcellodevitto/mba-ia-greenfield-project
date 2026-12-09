import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Video } from './entities/video.entity';
import { VideoNotFoundException } from './exceptions/video.exceptions';
import { VideoAccessService } from './video-access.service';

const PUBLIC_ID = 'abcDEF12_-3';
const OWNER_ID = 'owner-1';

describe('VideoAccessService', () => {
  let service: VideoAccessService;
  const videoRepository = { findOne: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideoAccessService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
      ],
    }).compile();
    service = module.get(VideoAccessService);
  });

  describe('findOwnedOrFail', () => {
    it('rejects a malformed id without querying', async () => {
      await expect(
        service.findOwnedOrFail('not-a-public-id', OWNER_ID),
      ).rejects.toBeInstanceOf(VideoNotFoundException);

      expect(videoRepository.findOne).not.toHaveBeenCalled();
    });

    it('rejects an unknown video', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.findOwnedOrFail(PUBLIC_ID, OWNER_ID),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it("rejects another user's video", async () => {
      videoRepository.findOne.mockResolvedValue({
        channel: { user_id: 'someone-else' },
      });

      await expect(
        service.findOwnedOrFail(PUBLIC_ID, OWNER_ID),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('returns the video to its owner', async () => {
      const video = { id: 'v1', channel: { user_id: OWNER_ID } };
      videoRepository.findOne.mockResolvedValue(video);

      await expect(service.findOwnedOrFail(PUBLIC_ID, OWNER_ID)).resolves.toBe(
        video,
      );
      expect(videoRepository.findOne).toHaveBeenCalledWith({
        where: { public_id: PUBLIC_ID },
        relations: { channel: true },
      });
    });
  });
});
