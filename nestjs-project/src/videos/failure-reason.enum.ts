/**
 * Why processing a video failed. The first three are permanent (the file
 * itself is unusable); `PROCESSING_FAILED` is transient and allows reprocess.
 */
export enum FailureReason {
  UNREADABLE_MEDIA = 'UNREADABLE_MEDIA',
  UNSUPPORTED_CODEC = 'UNSUPPORTED_CODEC',
  NO_VIDEO_STREAM = 'NO_VIDEO_STREAM',
  PROCESSING_FAILED = 'PROCESSING_FAILED',
}
