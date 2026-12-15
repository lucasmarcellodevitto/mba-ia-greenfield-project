import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateVideos1796746718280 implements MigrationInterface {
  name = 'CreateVideos1796746718280';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."video_status" AS ENUM('draft', 'processing', 'ready', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "videos" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "public_id" character varying(11) NOT NULL, "channel_id" uuid NOT NULL, "title" character varying(255) NOT NULL, "status" "public"."video_status" NOT NULL DEFAULT 'draft', "failure_reason" character varying(64), "upload_id" character varying(1024), "storage_key" character varying(255) NOT NULL, "thumbnail_key" character varying(255), "original_filename" character varying(255) NOT NULL, "content_type" character varying(64) NOT NULL, "declared_size" bigint NOT NULL, "part_size" integer NOT NULL, "part_count" integer NOT NULL, "size_bytes" bigint, "duration_seconds" numeric(12,3), "width" integer, "height" integer, "video_codec" character varying(32), "audio_codec" character varying(32), "last_upload_activity_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_39a1f0fe7991162aace659078ec" UNIQUE ("public_id"), CONSTRAINT "chk_videos_dimensions" CHECK ((width IS NULL OR width > 0) AND (height IS NULL OR height > 0) AND (duration_seconds IS NULL OR duration_seconds >= 0)), CONSTRAINT "chk_videos_size_bytes" CHECK (size_bytes IS NULL OR size_bytes = declared_size), CONSTRAINT "chk_videos_parts" CHECK (part_size > 0 AND part_count BETWEEN 1 AND 10000), CONSTRAINT "chk_videos_declared_size" CHECK (declared_size > 0 AND declared_size <= 10737418240), CONSTRAINT "chk_videos_upload_id" CHECK ((status = 'draft') = (upload_id IS NOT NULL)), CONSTRAINT "chk_videos_ready_metadata" CHECK (status <> 'ready' OR (duration_seconds IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL AND video_codec IS NOT NULL AND thumbnail_key IS NOT NULL AND size_bytes IS NOT NULL)), CONSTRAINT "chk_videos_failure_reason" CHECK ((status = 'failed' AND failure_reason IS NOT NULL AND failure_reason IN ('UNREADABLE_MEDIA', 'UNSUPPORTED_CODEC', 'NO_VIDEO_STREAM', 'PROCESSING_FAILED')) OR (status <> 'failed' AND failure_reason IS NULL)), CONSTRAINT "PK_e4c86c0cf95aff16e9fb8220f6b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_023a8e4f3f1a34ff3d8ca04a4c" ON "videos" ("channel_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4148b2ab999e2043ed09505bd7" ON "videos" ("status", "last_upload_activity_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "videos" ADD CONSTRAINT "FK_023a8e4f3f1a34ff3d8ca04a4cc" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "videos" DROP CONSTRAINT "FK_023a8e4f3f1a34ff3d8ca04a4cc"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_4148b2ab999e2043ed09505bd7"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_023a8e4f3f1a34ff3d8ca04a4c"`,
    );
    await queryRunner.query(`DROP TABLE "videos"`);
    await queryRunner.query(`DROP TYPE "public"."video_status"`);
  }
}
