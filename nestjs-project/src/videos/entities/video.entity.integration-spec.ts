import { randomBytes } from 'crypto';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { FailureReason } from '../failure-reason.enum';
import { VideoStatus } from '../video-status.enum';
import { Video } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const TEN_GIB = 10 * 1024 ** 3;

/** Resolves to the name of the constraint the rejected statement violated. */
async function violatedConstraint(
  operation: Promise<unknown>,
): Promise<string> {
  const error: unknown = await operation.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(QueryFailedError);
  return (error as QueryFailedError & { driverError: { constraint: string } })
    .driverError.constraint;
}

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;
  let counter = 0;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: `video_owner_${++counter}@example.com`,
      password: 'hashed',
    });
    channel = await dataSource.getRepository(Channel).save({
      name: 'Owner',
      nickname: `owner${counter}`,
      user_id: user.id,
    });
  });

  /** A valid draft row; overrides build the invalid variants. */
  function draft(overrides: Partial<Video> = {}): Partial<Video> {
    return {
      public_id: randomBytes(8).toString('base64url'),
      channel_id: channel.id,
      title: 'Clip',
      upload_id: 'upload-1',
      storage_key: 'videos/x/original',
      original_filename: 'clip.mp4',
      content_type: 'video/mp4',
      declared_size: 1000,
      part_size: 1000,
      part_count: 1,
      ...overrides,
    };
  }

  /** A row that satisfies every `ready` requirement. */
  function ready(overrides: Partial<Video> = {}): Partial<Video> {
    return draft({
      status: VideoStatus.READY,
      upload_id: null,
      size_bytes: 1000,
      duration_seconds: 12.5,
      width: 1280,
      height: 720,
      video_codec: 'h264',
      thumbnail_key: 'videos/x/thumbnail.jpg',
      ...overrides,
    });
  }

  function insert(row: Partial<Video>): Promise<unknown> {
    return videoRepository.insert(row);
  }

  it('defaults status to draft and sets last_upload_activity_at', async () => {
    const { identifiers } = await videoRepository.insert(draft());

    const saved = await videoRepository.findOneByOrFail({
      id: identifiers[0].id as string,
    });

    expect(saved.status).toBe(VideoStatus.DRAFT);
    expect(saved.last_upload_activity_at).toBeInstanceOf(Date);
    expect(saved.failure_reason).toBeNull();
  });

  it('reads bigint and numeric columns back as numbers', async () => {
    await insert(
      ready({
        public_id: 'num-checkid',
        declared_size: TEN_GIB,
        size_bytes: TEN_GIB,
        part_size: 64 * 1024 ** 2,
        part_count: 160,
      }),
    );

    const saved = await videoRepository.findOneByOrFail({
      public_id: 'num-checkid',
    });

    expect(saved.declared_size).toBe(TEN_GIB);
    expect(saved.size_bytes).toBe(TEN_GIB);
    expect(saved.duration_seconds).toBe(12.5);
  });

  it('rejects a repeated public_id', async () => {
    await insert(draft({ public_id: 'dupPublicId' }));

    const error = insert(draft({ public_id: 'dupPublicId' }));

    await expect(error).rejects.toMatchObject({
      driverError: { code: '23505' },
    });
  });

  describe('chk_videos_failure_reason', () => {
    it('rejects a failure_reason on a non-failed video', async () => {
      const constraint = await violatedConstraint(
        insert(
          draft({
            status: VideoStatus.PROCESSING,
            upload_id: null,
            failure_reason: FailureReason.PROCESSING_FAILED,
          }),
        ),
      );

      expect(constraint).toBe('chk_videos_failure_reason');
    });

    it('rejects an UPDATE to failed without failure_reason', async () => {
      const { identifiers } = await videoRepository.insert(
        draft({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      const constraint = await violatedConstraint(
        videoRepository.update(identifiers[0].id as string, {
          status: VideoStatus.FAILED,
        }),
      );

      expect(constraint).toBe('chk_videos_failure_reason');
    });

    it('rejects a reason outside the catalog', async () => {
      const constraint = await violatedConstraint(
        insert(
          draft({
            status: VideoStatus.FAILED,
            upload_id: null,
            failure_reason: 'DISK_ON_FIRE' as FailureReason,
          }),
        ),
      );

      expect(constraint).toBe('chk_videos_failure_reason');
    });

    it('accepts failed with a catalog reason', async () => {
      await expect(
        insert(
          draft({
            status: VideoStatus.FAILED,
            upload_id: null,
            failure_reason: FailureReason.UNSUPPORTED_CODEC,
          }),
        ),
      ).resolves.toBeDefined();
    });
  });

  describe('chk_videos_ready_metadata', () => {
    it.each([
      'thumbnail_key',
      'duration_seconds',
      'width',
      'height',
      'video_codec',
      'size_bytes',
    ] as const)('rejects a ready video without %s', async (column) => {
      const constraint = await violatedConstraint(
        insert(ready({ [column]: null })),
      );

      expect(constraint).toBe('chk_videos_ready_metadata');
    });

    it('accepts a ready video with every field and no audio', async () => {
      await expect(insert(ready({ audio_codec: null }))).resolves.toBeDefined();
    });
  });

  describe('chk_videos_upload_id', () => {
    it('rejects a draft without upload_id', async () => {
      const constraint = await violatedConstraint(
        insert(draft({ upload_id: null })),
      );

      expect(constraint).toBe('chk_videos_upload_id');
    });

    it('rejects a processing video that keeps upload_id', async () => {
      const constraint = await violatedConstraint(
        insert(draft({ status: VideoStatus.PROCESSING })),
      );

      expect(constraint).toBe('chk_videos_upload_id');
    });
  });

  it('chk_videos_declared_size rejects more than 10 GiB', async () => {
    const constraint = await violatedConstraint(
      insert(draft({ declared_size: TEN_GIB + 1, part_count: 10 })),
    );

    expect(constraint).toBe('chk_videos_declared_size');
  });

  it('chk_videos_parts rejects more than 10000 parts', async () => {
    const constraint = await violatedConstraint(
      insert(draft({ part_count: 10001 })),
    );

    expect(constraint).toBe('chk_videos_parts');
  });

  it('chk_videos_size_bytes rejects a size different from declared_size', async () => {
    const constraint = await violatedConstraint(
      insert(
        draft({
          status: VideoStatus.PROCESSING,
          upload_id: null,
          size_bytes: 999,
        }),
      ),
    );

    expect(constraint).toBe('chk_videos_size_bytes');
  });

  it('chk_videos_dimensions rejects a non-positive width', async () => {
    const constraint = await violatedConstraint(insert(ready({ width: 0 })));

    expect(constraint).toBe('chk_videos_dimensions');
  });

  it('blocks deleting a channel that owns a video (ON DELETE RESTRICT)', async () => {
    await insert(draft());

    const error = dataSource.getRepository(Channel).delete(channel.id);

    await expect(error).rejects.toMatchObject({
      driverError: { code: '23503' },
    });
  });
});
