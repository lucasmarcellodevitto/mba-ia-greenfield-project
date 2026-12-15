import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { buildAttachmentDisposition } from './domain/content-disposition';
import { isPublicId } from './domain/public-id';
import { Video } from './entities/video.entity';
import { VideoNotFoundException } from './exceptions/video.exceptions';
import { VideoStatus } from './video-status.enum';

export interface PublicVideoMetadata {
  id: string;
  title: string;
  status: VideoStatus.READY;
  duration_seconds: number;
  width: number;
  height: number;
  thumbnail_url: string;
  created_at: Date;
}

export interface MediaUrl {
  url: string;
  /** Seconds until `url` stops working. */
  expires_in: number;
}

/** Anonymous read side of videos: only `ready` videos exist out here. */
@Injectable()
export class VideoMediaService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storage: StorageService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  /**
   * The `ready` video behind `publicId`. Malformed, unknown and not-yet-ready
   * ids are all reported as not found, whoever asks — the owner included.
   */
  async findReadyOrFail(publicId: string): Promise<Video> {
    if (!isPublicId(publicId)) throw new VideoNotFoundException();

    const video = await this.videoRepository.findOneBy({
      public_id: publicId,
      status: VideoStatus.READY,
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  async getPublicMetadata(publicId: string): Promise<PublicVideoMetadata> {
    const video = await this.findReadyOrFail(publicId);
    return {
      id: video.public_id,
      title: video.title,
      status: VideoStatus.READY,
      // `ready` guarantees these columns (chk_videos_ready_metadata).
      duration_seconds: video.duration_seconds as number,
      width: video.width as number,
      height: video.height as number,
      thumbnail_url: await this.storage.presignPublicGet(
        video.thumbnail_key as string,
        this.config.mediaUrlTtlSeconds,
      ),
      created_at: video.created_at,
    };
  }

  /**
   * Presigned GET of the original for the browser player: served by storage
   * with HTTP Range, so no video byte goes through the API.
   */
  async getPlaybackUrl(publicId: string): Promise<MediaUrl> {
    const video = await this.findReadyOrFail(publicId);
    const expiresIn = this.config.mediaUrlTtlSeconds;
    return {
      url: await this.storage.presignPublicGet(video.storage_key, expiresIn),
      expires_in: expiresIn,
    };
  }

  /**
   * Same presigned GET as playback, but storage answers it with
   * `Content-Disposition: attachment` and the sanitized original name.
   */
  async getDownloadUrl(publicId: string): Promise<MediaUrl> {
    const video = await this.findReadyOrFail(publicId);
    const expiresIn = this.config.mediaUrlTtlSeconds;
    return {
      url: await this.storage.presignPublicGet(
        video.storage_key,
        expiresIn,
        buildAttachmentDisposition(video.original_filename, video.content_type),
      ),
      expires_in: expiresIn,
    };
  }
}
