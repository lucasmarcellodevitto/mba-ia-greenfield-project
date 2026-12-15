import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import { numericTransformer } from '../../common/transformers/numeric.transformer';
import { FailureReason } from '../failure-reason.enum';
import { VideoStatus } from '../video-status.enum';

@Entity('videos')
@Index(['status', 'last_upload_activity_at'])
@Check(
  'chk_videos_failure_reason',
  `(status = 'failed' AND failure_reason IS NOT NULL AND failure_reason IN ('UNREADABLE_MEDIA', 'UNSUPPORTED_CODEC', 'NO_VIDEO_STREAM', 'PROCESSING_FAILED')) OR (status <> 'failed' AND failure_reason IS NULL)`,
)
@Check(
  'chk_videos_ready_metadata',
  `status <> 'ready' OR (duration_seconds IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL AND video_codec IS NOT NULL AND thumbnail_key IS NOT NULL AND size_bytes IS NOT NULL)`,
)
@Check('chk_videos_upload_id', `(status = 'draft') = (upload_id IS NOT NULL)`)
@Check(
  'chk_videos_declared_size',
  `declared_size > 0 AND declared_size <= 10737418240`,
)
@Check('chk_videos_parts', `part_size > 0 AND part_count BETWEEN 1 AND 10000`)
@Check(
  'chk_videos_size_bytes',
  `size_bytes IS NULL OR size_bytes = declared_size`,
)
@Check(
  'chk_videos_dimensions',
  `(width IS NULL OR width > 0) AND (height IS NULL OR height > 0) AND (duration_seconds IS NULL OR duration_seconds >= 0)`,
)
export class Video {
  /** Internal only: never exposed in routes; storage keys derive from it. */
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 11, unique: true })
  public_id: string;

  @Index()
  @Column({ type: 'uuid' })
  channel_id: string;

  @ManyToOne(() => Channel, { onDelete: 'RESTRICT', onUpdate: 'NO ACTION' })
  @JoinColumn({ name: 'channel_id' })
  channel: Channel;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({
    type: 'enum',
    enum: VideoStatus,
    enumName: 'video_status',
    default: VideoStatus.DRAFT,
  })
  status: VideoStatus;

  @Column({ type: 'varchar', length: 64, nullable: true })
  failure_reason: FailureReason | null;

  @Column({ type: 'varchar', length: 1024, nullable: true })
  upload_id: string | null;

  @Column({ type: 'varchar', length: 255 })
  storage_key: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  thumbnail_key: string | null;

  @Column({ type: 'varchar', length: 255 })
  original_filename: string;

  @Column({ type: 'varchar', length: 64 })
  content_type: string;

  @Column({ type: 'bigint', transformer: numericTransformer })
  declared_size: number;

  @Column({ type: 'integer' })
  part_size: number;

  @Column({ type: 'integer' })
  part_count: number;

  @Column({ type: 'bigint', nullable: true, transformer: numericTransformer })
  size_bytes: number | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 3,
    nullable: true,
    transformer: numericTransformer,
  })
  duration_seconds: number | null;

  @Column({ type: 'integer', nullable: true })
  width: number | null;

  @Column({ type: 'integer', nullable: true })
  height: number | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  video_codec: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  audio_codec: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  last_upload_activity_at: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
