import { Injectable } from '@nestjs/common';
import { stat } from 'node:fs/promises';
import { FfmpegRunner } from './ffmpeg.runner';
import { THUMBNAIL_TIMEOUT_MS } from './media.constants';
import { FfmpegExecutionError } from './media.errors';

/** Frame position: 1s in, or the middle of clips shorter than 2s. */
export const thumbnailTimestamp = (durationSeconds: number): number =>
  Math.min(1, durationSeconds / 2);

@Injectable()
export class ThumbnailService {
  constructor(private readonly runner: FfmpegRunner) {}

  /**
   * Writes one 720p-high JPEG frame of `url` at `atSeconds` to `outPath`.
   * `-ss` before `-i` seeks over HTTP Range, so the original is not downloaded.
   */
  async extractFrame(
    url: string,
    atSeconds: number,
    outPath: string,
  ): Promise<void> {
    const { stderr } = await this.runner.run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-ss',
        String(atSeconds),
        '-i',
        url,
        '-frames:v',
        '1',
        '-vf',
        'scale=-2:720',
        '-q:v',
        '3',
        '-y',
        outPath,
      ],
      THUMBNAIL_TIMEOUT_MS,
    );

    // ffmpeg exits 0 without writing anything when the seek lands past the end.
    const written = await stat(outPath).catch(() => null);
    if (!written || written.size === 0) {
      throw new FfmpegExecutionError(
        'ffmpeg',
        0,
        stderr || 'no frame was written',
        false,
      );
    }
  }
}
