export type FfmpegBinary = 'ffprobe' | 'ffmpeg';

/** An `ffprobe`/`ffmpeg` run that did not finish cleanly. */
export class FfmpegExecutionError extends Error {
  constructor(
    readonly binary: FfmpegBinary,
    readonly exitCode: number | null,
    readonly stderr: string,
    readonly timedOut: boolean,
    options?: { cause?: unknown },
  ) {
    super(
      timedOut
        ? `${binary} timed out and was killed`
        : `${binary} exited with code ${String(exitCode)}: ${stderr}`,
      options,
    );
    this.name = 'FfmpegExecutionError';
  }
}

/** `ffprobe` read the file but could not parse it as media. */
export class MediaUnreadableError extends Error {
  constructor(readonly detail: string) {
    super(`Media is unreadable: ${detail}`);
    this.name = 'MediaUnreadableError';
  }
}
