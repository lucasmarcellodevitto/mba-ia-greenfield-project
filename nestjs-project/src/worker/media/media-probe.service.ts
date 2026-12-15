import { Injectable } from '@nestjs/common';
import { FfmpegRunner } from './ffmpeg.runner';
import { PROBE_TIMEOUT_MS } from './media.constants';
import { FfmpegExecutionError, MediaUnreadableError } from './media.errors';
import type { ProbeResult } from './media.types';

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
}

interface FfprobeOutput {
  format?: { format_name?: string; duration?: string };
  streams?: FfprobeStream[];
}

/**
 * stderr of a failure to *reach* the file (storage down, expired URL):
 * transient, unlike a file that was read and could not be parsed.
 */
const NETWORK_FAILURE =
  /Server returned|HTTP error|Connection refused|Connection timed out|Failed to resolve|Network is unreachable/i;

const toSeconds = (value: string | undefined): number | null => {
  const seconds = Number(value);
  return value !== undefined && Number.isFinite(seconds) ? seconds : null;
};

@Injectable()
export class MediaProbeService {
  constructor(private readonly runner: FfmpegRunner) {}

  /** Reads the file through `url` with HTTP Range; never downloads it. */
  async probe(url: string): Promise<ProbeResult> {
    const { stdout } = await this.runFfprobe(url);
    return this.parse(stdout);
  }

  private async runFfprobe(url: string): Promise<{ stdout: string }> {
    try {
      return await this.runner.run(
        'ffprobe',
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          url,
        ],
        PROBE_TIMEOUT_MS,
      );
    } catch (error) {
      if (
        error instanceof FfmpegExecutionError &&
        !error.timedOut &&
        error.exitCode !== null &&
        !NETWORK_FAILURE.test(error.stderr)
      ) {
        throw new MediaUnreadableError(error.stderr || 'ffprobe failed');
      }
      throw error;
    }
  }

  private parse(stdout: string): ProbeResult {
    let output: FfprobeOutput;
    try {
      output = JSON.parse(stdout) as FfprobeOutput;
    } catch {
      throw new MediaUnreadableError('ffprobe output is not JSON');
    }
    if (!output.format?.format_name) {
      throw new MediaUnreadableError('ffprobe found no container format');
    }

    const streams = output.streams ?? [];
    const video = streams.find((s) => s.codec_type === 'video');
    const audio = streams.find((s) => s.codec_type === 'audio');

    return {
      formatNames: output.format.format_name.split(','),
      durationSeconds:
        toSeconds(output.format.duration) ?? toSeconds(video?.duration),
      ...(video && {
        video: {
          codec: video.codec_name ?? 'unknown',
          width: video.width ?? 0,
          height: video.height ?? 0,
        },
      }),
      ...(audio && { audio: { codec: audio.codec_name ?? 'unknown' } }),
    };
  }
}
