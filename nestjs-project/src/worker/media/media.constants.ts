/** Upper bound for one `ffprobe` call over the presigned URL. */
export const PROBE_TIMEOUT_MS = 60_000;

/** Upper bound for one `ffmpeg` frame extraction over the presigned URL. */
export const THUMBNAIL_TIMEOUT_MS = 120_000;

/** Only the tail of stderr is kept: enough to diagnose, bounded in memory. */
export const STDERR_TAIL_CHARS = 2_000;

/** Allowlist enforced after upload (accepted-upload-formats/TD-01). */
export const ACCEPTED_MEDIA = {
  containers: ['mp4', 'mov', 'webm'],
  videoCodecs: ['h264', 'vp8', 'vp9', 'av1'],
  audioCodecs: ['aac', 'mp3', 'opus', 'vorbis'],
} as const;
