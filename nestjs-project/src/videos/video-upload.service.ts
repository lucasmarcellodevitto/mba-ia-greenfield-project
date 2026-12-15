import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videoConfig from '../config/video.config';
import { isS3Error } from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import { generatePublicId } from './domain/public-id';
import { assertAcceptedFormat } from './domain/upload-format.policy';
import { resolveTitle } from './domain/video-title';
import type { CompletedPartDto } from './dto/complete-upload.dto';
import type { StartUploadDto } from './dto/start-upload.dto';
import { Video } from './entities/video.entity';
import {
  InvalidUploadPartsException,
  InvalidVideoStatusException,
  UploadSizeMismatchException,
  VideoNotFoundException,
} from './exceptions/video.exceptions';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { VideoAccessService } from './video-access.service';
import { VideoStatus } from './video-status.enum';
import {
  originalKeyOf,
  PUBLIC_ID_MAX_ATTEMPTS,
  videoPrefixOf,
} from './videos.constants';

const PG_UNIQUE_VIOLATION = '23505';

export interface StartUploadResult {
  id: string;
  title: string;
  status: VideoStatus;
  part_size: number;
  part_count: number;
}

export interface CompleteUploadResult {
  id: string;
  status: VideoStatus.PROCESSING;
}

/** Storage errors meaning the submitted part list does not match the upload. */
const REJECTED_PART_LIST_ERRORS = [
  'InvalidPart',
  'InvalidPartOrder',
  'EntityTooSmall',
];

export interface ListUploadedPartsResult {
  parts: { part_number: number; etag: string; size: number }[];
  part_size: number;
  part_count: number;
}

export interface SignPartsResult {
  parts: { part_number: number; url: string }[];
  expires_in: number;
}

function isPublicIdCollision(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError = error.driverError as { code?: string; detail?: string };
  return (
    driverError.code === PG_UNIQUE_VIOLATION &&
    (driverError.detail ?? '').includes('(public_id)')
  );
}

@Injectable()
export class VideoUploadService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly videoAccessService: VideoAccessService,
    private readonly storageService: StorageService,
    private readonly processingProducer: VideoProcessingProducer,
    @Inject(videoConfig.KEY)
    private readonly video: ConfigType<typeof videoConfig>,
  ) {}

  /**
   * Registers a `draft` video in the caller's channel and opens the multipart
   * upload the client sends the bytes to.
   */
  async startUpload(
    userId: string,
    dto: StartUploadDto,
  ): Promise<StartUploadResult> {
    assertAcceptedFormat(dto.filename, dto.content_type);

    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      // Every user gets a channel at registration; a missing one is a bug.
      throw new Error(`User ${userId} has no channel`);
    }

    const id = randomUUID();
    const storageKey = originalKeyOf(id);
    const contentType = dto.content_type.toLowerCase();
    const partSize = this.video.uploadPartSizeBytes;
    const partCount = Math.ceil(dto.size / partSize);
    const title = resolveTitle(dto.title, dto.filename);

    const uploadId = await this.storageService.createMultipartUpload(
      storageKey,
      contentType,
    );

    let publicId: string;
    try {
      publicId = await this.insertDraft({
        id,
        channel_id: channel.id,
        title,
        upload_id: uploadId,
        storage_key: storageKey,
        original_filename: dto.filename,
        content_type: contentType,
        declared_size: dto.size,
        part_size: partSize,
        part_count: partCount,
      });
    } catch (error) {
      await this.storageService.abortMultipartUpload(storageKey, uploadId);
      throw error;
    }

    return {
      id: publicId,
      title,
      status: VideoStatus.DRAFT,
      part_size: partSize,
      part_count: partCount,
    };
  }

  /**
   * Signs `UploadPart` URLs (public client) for the requested parts of an
   * owned draft, and records the upload activity read by the stale cleanup.
   */
  async signParts(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<SignPartsResult> {
    const video = await this.findOwnedDraft(publicId, userId);
    if (partNumbers.some((partNumber) => partNumber > video.part_count)) {
      throw new InvalidUploadPartsException();
    }

    const uploadId = video.upload_id as string;
    const expiresIn = this.video.uploadPartUrlTtlSeconds;
    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storageService.presignUploadPart(
          video.storage_key,
          uploadId,
          partNumber,
          expiresIn,
        ),
      })),
    );

    await this.videoRepository.update(
      { id: video.id, status: VideoStatus.DRAFT },
      { last_upload_activity_at: () => 'now()' },
    );

    return { parts, expires_in: expiresIn };
  }

  /**
   * Parts already stored for an owned draft, ascending, so the client can
   * resume an interrupted upload by sending only what is missing.
   */
  async listUploadedParts(
    userId: string,
    publicId: string,
  ): Promise<ListUploadedPartsResult> {
    const video = await this.findOwnedDraft(publicId, userId);

    const stored = await this.storageService.listAllParts(
      video.storage_key,
      video.upload_id as string,
    );

    return {
      parts: stored
        .map(({ partNumber, etag, size }) => ({
          part_number: partNumber,
          etag,
          size,
        }))
        .sort((a, b) => a.part_number - b.part_number),
      part_size: video.part_size,
      part_count: video.part_count,
    };
  }

  /**
   * Closes the multipart upload, checks the stored size, moves the video to
   * `processing` and enqueues it. Idempotent: a video already in `processing`
   * is enqueued again (recovering a lost enqueue) and answered the same way.
   */
  async completeUpload(
    userId: string,
    publicId: string,
    parts: CompletedPartDto[],
  ): Promise<CompleteUploadResult> {
    const video = await this.videoAccessService.findOwnedOrFail(
      publicId,
      userId,
    );
    return this.completeOwned(video, parts);
  }

  private async completeOwned(
    video: Video,
    parts: CompletedPartDto[],
  ): Promise<CompleteUploadResult> {
    if (video.status === VideoStatus.PROCESSING) {
      return this.enqueue(video);
    }
    if (video.status !== VideoStatus.DRAFT) {
      throw new InvalidVideoStatusException();
    }
    const isExactPartList =
      parts.length === video.part_count &&
      parts.every((part, index) => part.part_number === index + 1);
    if (!isExactPartList) throw new InvalidUploadPartsException();

    await this.closeMultipartUpload(video, parts);

    const head = await this.storageService.headObject(video.storage_key);
    if (!head) throw new InvalidUploadPartsException();
    if (head.size !== video.declared_size) {
      await this.storageService.deletePrefix(videoPrefixOf(video.id));
      await this.videoRepository.delete({ id: video.id });
      throw new UploadSizeMismatchException();
    }

    const { affected } = await this.videoRepository.update(
      { id: video.id, status: VideoStatus.DRAFT },
      {
        status: VideoStatus.PROCESSING,
        size_bytes: head.size,
        upload_id: null,
      },
    );
    if (affected === 0) {
      // A concurrent `complete` won the transition: answer from the new state.
      const current = await this.videoRepository.findOneBy({ id: video.id });
      if (!current) throw new VideoNotFoundException();
      return this.completeOwned(current, parts);
    }

    return this.enqueue(video);
  }

  /**
   * `CompleteMultipartUpload`, tolerating an upload an earlier call already
   * completed (`NoSuchUpload` with the original stored).
   */
  private async closeMultipartUpload(
    video: Video,
    parts: CompletedPartDto[],
  ): Promise<void> {
    try {
      await this.storageService.completeMultipartUpload(
        video.storage_key,
        video.upload_id as string,
        parts.map(({ part_number, etag }) => ({
          partNumber: part_number,
          etag,
        })),
      );
    } catch (error) {
      if (isS3Error(error, 'NoSuchUpload')) {
        const original = await this.storageService.headObject(
          video.storage_key,
        );
        if (original) return;
        throw new InvalidUploadPartsException();
      }
      if (isS3Error(error, ...REJECTED_PART_LIST_ERRORS)) {
        throw new InvalidUploadPartsException();
      }
      throw error;
    }
  }

  private async enqueue(video: Video): Promise<CompleteUploadResult> {
    await this.processingProducer.enqueue(video.id);
    return { id: video.public_id, status: VideoStatus.PROCESSING };
  }

  /** An owned video that still has its upload open. */
  private async findOwnedDraft(
    publicId: string,
    userId: string,
  ): Promise<Video> {
    const video = await this.videoAccessService.findOwnedOrFail(
      publicId,
      userId,
    );
    if (video.status !== VideoStatus.DRAFT) {
      throw new InvalidVideoStatusException();
    }
    return video;
  }

  /** Inserts the draft, regenerating `public_id` on a unique collision. */
  private async insertDraft(row: Partial<Video>): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      const publicId = generatePublicId();
      try {
        await this.videoRepository.insert({ ...row, public_id: publicId });
        return publicId;
      } catch (error) {
        if (!isPublicIdCollision(error) || attempt >= PUBLIC_ID_MAX_ATTEMPTS) {
          throw error;
        }
      }
    }
  }
}
