import { randomBytes, randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { Video } from '../videos/entities/video.entity';
import { FailureReason } from '../videos/failure-reason.enum';
import { VideoStatus } from '../videos/video-status.enum';
import { originalKeyOf, thumbnailKeyOf } from '../videos/videos.constants';

export const SEEDED_SIZE = 1024;

/**
 * Inserts a video that went through upload in the given `status`, satisfying
 * every CHECK of that status (`ready` gets metadata and a thumbnail key,
 * `failed` a reason). Storage objects are the caller's business.
 */
export async function seedVideo(
  dataSource: DataSource,
  channelId: string,
  status: VideoStatus,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const id = overrides.id ?? randomUUID();
  const row: Partial<Video> = {
    id,
    public_id: randomBytes(8).toString('base64url').slice(0, 11),
    channel_id: channelId,
    title: 'Clip',
    status,
    upload_id: status === VideoStatus.DRAFT ? 'upload-id' : null,
    storage_key: originalKeyOf(id),
    original_filename: 'clip.mp4',
    content_type: 'video/mp4',
    declared_size: SEEDED_SIZE,
    size_bytes: status === VideoStatus.DRAFT ? null : SEEDED_SIZE,
    part_size: SEEDED_SIZE,
    part_count: 1,
    ...(status === VideoStatus.READY && {
      duration_seconds: 2,
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      thumbnail_key: thumbnailKeyOf(id),
    }),
    ...(status === VideoStatus.FAILED && {
      failure_reason: FailureReason.PROCESSING_FAILED,
    }),
    ...overrides,
  };
  const repository = dataSource.getRepository(Video);
  await repository.insert(row);
  return repository.findOneByOrFail({ id });
}
