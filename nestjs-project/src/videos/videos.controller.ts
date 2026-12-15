import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { SignPartsDto } from './dto/sign-parts.dto';
import { StartUploadDto } from './dto/start-upload.dto';
import {
  type ReprocessResult,
  VideoLifecycleService,
  type VideoStatusView,
} from './video-lifecycle.service';
import {
  type MediaUrl,
  type PublicVideoMetadata,
  VideoMediaService,
} from './video-media.service';
import {
  type CompleteUploadResult,
  type ListUploadedPartsResult,
  type SignPartsResult,
  type StartUploadResult,
  VideoUploadService,
} from './video-upload.service';

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videoUploadService: VideoUploadService,
    private readonly videoMediaService: VideoMediaService,
    private readonly videoLifecycleService: VideoLifecycleService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Creates a draft video in the caller channel and opens a multipart upload of up to 10 GiB. ' +
      'The response carries the part plan: sign parts 1..part_count and send each one straight to storage. ' +
      'Accepted containers: MP4 (.mp4, .m4v), QuickTime (.mov) and WebM (.webm), with H.264, VP8, VP9 ' +
      'or AV1 video and AAC, MP3, Opus, Vorbis or no audio. HEVC (H.265) is not accepted: the upload ' +
      'itself succeeds, but processing then fails with UNSUPPORTED_CODEC, so convert HEVC files to ' +
      'H.264 or AV1 before uploading.',
  })
  @ApiBody({ type: StartUploadDto })
  @ApiResponse({
    status: 201,
    description: 'Draft created and multipart upload opened',
    schema: {
      properties: {
        id: { type: 'string', example: 'dQw4w9WgXcQ' },
        title: { type: 'string' },
        status: { type: 'string', enum: ['draft'] },
        part_size: { type: 'integer', example: 16777216 },
        part_count: { type: 'integer', example: 3 },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 415,
    description:
      'UNSUPPORTED_FORMAT: content type or extension outside the allowlist, or they do not match',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async startUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: StartUploadDto,
  ): Promise<StartUploadResult> {
    return this.videoUploadService.startUpload(user.sub, dto);
  }

  @Post(':id/upload/parts')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Sign upload part URLs',
    description:
      'Signs presigned PUT URLs for the requested parts of an owned draft video. ' +
      'Send each part straight to its URL and keep the returned ETag for completion. ' +
      'Also records upload activity, which keeps the draft from being cleaned up.',
  })
  @ApiParam({ name: 'id', description: 'Video public id (11 characters)' })
  @ApiBody({ type: SignPartsDto })
  @ApiResponse({
    status: 200,
    description: 'URLs signed',
    schema: {
      properties: {
        parts: {
          type: 'array',
          items: {
            properties: {
              part_number: { type: 'integer', example: 1 },
              url: { type: 'string', format: 'uri' },
            },
          },
        },
        expires_in: { type: 'integer', example: 3600 },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, or INVALID_UPLOAD_PARTS: a part number is above part_count',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND: unknown id, or the caller does not own it',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'INVALID_VIDEO_STATUS: the video is not a draft',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async signParts(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SignPartsDto,
  ): Promise<SignPartsResult> {
    return this.videoUploadService.signParts(user.sub, id, dto.part_numbers);
  }

  @Get(':id/upload/parts')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List uploaded parts',
    description:
      'Lists the parts already stored for an owned draft video, ascending by part number, ' +
      'so an interrupted upload can resume by sending only the missing parts.',
  })
  @ApiParam({ name: 'id', description: 'Video public id (11 characters)' })
  @ApiResponse({
    status: 200,
    description: 'Stored parts',
    schema: {
      properties: {
        parts: {
          type: 'array',
          items: {
            properties: {
              part_number: { type: 'integer', example: 1 },
              etag: { type: 'string' },
              size: { type: 'integer', example: 16777216 },
            },
          },
        },
        part_size: { type: 'integer', example: 16777216 },
        part_count: { type: 'integer', example: 3 },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND: unknown id, or the caller does not own it',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'INVALID_VIDEO_STATUS: the video is not a draft',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async listUploadedParts(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<ListUploadedPartsResult> {
    return this.videoUploadService.listUploadedParts(user.sub, id);
  }

  @Post(':id/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete a video upload',
    description:
      'Closes the multipart upload, checks the stored size against the declared one, ' +
      'moves the video to processing and enqueues it. Safe to repeat: a video already ' +
      'processing is enqueued again and answered the same way.',
  })
  @ApiParam({ name: 'id', description: 'Video public id (11 characters)' })
  @ApiBody({ type: CompleteUploadDto })
  @ApiResponse({
    status: 202,
    description: 'Upload completed and processing enqueued',
    schema: {
      properties: {
        id: { type: 'string', example: 'dQw4w9WgXcQ' },
        status: { type: 'string', enum: ['processing'] },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, or INVALID_UPLOAD_PARTS: parts are not exactly 1..part_count, or storage rejected them',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND: unknown id, or the caller does not own it',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'INVALID_VIDEO_STATUS: the video is ready or failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 422,
    description:
      'UPLOAD_SIZE_MISMATCH: the stored file differs from the declared size; the video and its file were deleted',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<CompleteUploadResult> {
    return this.videoUploadService.completeUpload(user.sub, id, dto.parts);
  }

  @Get(':id')
  @Public()
  @ApiOperation({
    summary: 'Get public video metadata',
    description:
      'Anonymous read of a ready video by its public id. The thumbnail comes as a short-lived ' +
      'presigned URL. A video that is not ready yet answers 404 to everyone, its owner included: ' +
      'the owner follows progress through GET /videos/{id}/status.',
  })
  @ApiParam({ name: 'id', description: 'Video public id (11 characters)' })
  @ApiResponse({
    status: 200,
    description: 'Video metadata',
    schema: {
      properties: {
        id: { type: 'string', example: 'dQw4w9WgXcQ' },
        title: { type: 'string' },
        status: { type: 'string', enum: ['ready'] },
        duration_seconds: { type: 'number', example: 12.5 },
        width: { type: 'integer', example: 1280 },
        height: { type: 'integer', example: 720 },
        thumbnail_url: { type: 'string', format: 'uri' },
        created_at: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({
    status: 404,
    description:
      'VIDEO_NOT_FOUND: unknown or malformed id, or the video is not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getVideo(@Param('id') id: string): Promise<PublicVideoMetadata> {
    return this.videoMediaService.getPublicMetadata(id);
  }

  @Get(':id/playback-url')
  @Public()
  @ApiOperation({
    summary: 'Get a playback URL',
    description:
      'Anonymous, short-lived presigned URL of the original file of a ready video. The browser ' +
      'plays it straight from storage with HTTP Range requests. A video that is not ready ' +
      'answers 404 to everyone, its owner included.',
  })
  @ApiParam({ name: 'id', description: 'Video public id (11 characters)' })
  @ApiResponse({
    status: 200,
    description: 'Playback URL issued',
    schema: {
      properties: {
        url: { type: 'string', format: 'uri' },
        expires_in: { type: 'integer', example: 900 },
      },
    },
  })
  @ApiResponse({
    status: 404,
    description:
      'VIDEO_NOT_FOUND: unknown or malformed id, or the video is not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getPlaybackUrl(@Param('id') id: string): Promise<MediaUrl> {
    return this.videoMediaService.getPlaybackUrl(id);
  }

  @Get(':id/download-url')
  @Public()
  @ApiOperation({
    summary: 'Get a download URL',
    description:
      'Anonymous, short-lived presigned URL of the original file of a ready video. Storage ' +
      'answers it with Content-Disposition: attachment and the original file name, sanitized ' +
      'and UTF-8 encoded. A video that is not ready answers 404 to everyone, its owner included.',
  })
  @ApiParam({ name: 'id', description: 'Video public id (11 characters)' })
  @ApiResponse({
    status: 200,
    description: 'Download URL issued',
    schema: {
      properties: {
        url: { type: 'string', format: 'uri' },
        expires_in: { type: 'integer', example: 900 },
      },
    },
  })
  @ApiResponse({
    status: 404,
    description:
      'VIDEO_NOT_FOUND: unknown or malformed id, or the video is not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getDownloadUrl(@Param('id') id: string): Promise<MediaUrl> {
    return this.videoMediaService.getDownloadUrl(id);
  }

  @Get(':id/status')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the processing status of an owned video',
    description:
      'Owner view of the video lifecycle in any status (draft, processing, ready, failed), with ' +
      'the failure reason when processing failed. This is how an owner follows a video that the ' +
      'public endpoints do not show yet.',
  })
  @ApiParam({ name: 'id', description: 'Video public id (11 characters)' })
  @ApiResponse({
    status: 200,
    description: 'Current status',
    schema: {
      properties: {
        id: { type: 'string', example: 'dQw4w9WgXcQ' },
        title: { type: 'string' },
        status: {
          type: 'string',
          enum: ['draft', 'processing', 'ready', 'failed'],
        },
        failure_reason: {
          type: 'string',
          nullable: true,
          enum: [
            'UNREADABLE_MEDIA',
            'UNSUPPORTED_CODEC',
            'NO_VIDEO_STREAM',
            'PROCESSING_FAILED',
          ],
        },
        updated_at: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND: unknown id, or the caller does not own it',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getStatus(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<VideoStatusView> {
    return this.videoLifecycleService.getStatus(user.sub, id);
  }

  @Post(':id/reprocess')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Reprocess an owned video',
    description:
      'Retries a video that failed for a transient reason (PROCESSING_FAILED), or re-enqueues ' +
      'a video stuck in processing. Permanent failures (UNREADABLE_MEDIA, UNSUPPORTED_CODEC, ' +
      'NO_VIDEO_STREAM) would fail again and are refused, as are draft and ready videos.',
  })
  @ApiParam({ name: 'id', description: 'Video public id (11 characters)' })
  @ApiResponse({
    status: 202,
    description: 'Processing enqueued again',
    schema: {
      properties: {
        id: { type: 'string', example: 'dQw4w9WgXcQ' },
        status: { type: 'string', enum: ['processing'] },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND: unknown id, or the caller does not own it',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description:
      'INVALID_VIDEO_STATUS: the video is draft or ready, or failed for a permanent reason',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async reprocess(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<ReprocessResult> {
    return this.videoLifecycleService.reprocess(user.sub, id);
  }
}
