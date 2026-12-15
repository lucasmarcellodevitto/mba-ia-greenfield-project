import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { isPublicId } from './domain/public-id';
import { Video } from './entities/video.entity';
import { VideoNotFoundException } from './exceptions/video.exceptions';

/** Resolves route ids to videos, hiding what the caller may not see. */
@Injectable()
export class VideoAccessService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
  ) {}

  /**
   * The video behind `publicId` when `userId` owns it. A malformed id, an
   * unknown video and someone else's video are all reported as not found, so
   * drafts and failures are never revealed.
   */
  async findOwnedOrFail(publicId: string, userId: string): Promise<Video> {
    if (!isPublicId(publicId)) throw new VideoNotFoundException();

    const video = await this.videoRepository.findOne({
      where: { public_id: publicId },
      relations: { channel: true },
    });
    if (!video || video.channel.user_id !== userId) {
      throw new VideoNotFoundException();
    }
    return video;
  }
}
