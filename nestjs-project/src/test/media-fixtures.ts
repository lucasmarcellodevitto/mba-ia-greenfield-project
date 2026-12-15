import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { FfmpegRunner } from '../worker/media/ffmpeg.runner';

const LAVFI_VIDEO = [
  '-f',
  'lavfi',
  '-i',
  'testsrc=size=320x240:rate=25:duration=2',
];
const LAVFI_AUDIO = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2'];

/** Fixtures generated with `ffmpeg -f lavfi`; nothing binary is committed. */
export const MEDIA_FIXTURES = {
  'h264.mp4': [
    ...LAVFI_VIDEO,
    ...LAVFI_AUDIO,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
  ],
  'mpeg4.mp4': [...LAVFI_VIDEO, '-c:v', 'mpeg4'],
  'hevc.mp4': [
    ...LAVFI_VIDEO,
    '-c:v',
    'libx265',
    '-tag:v',
    'hvc1',
    '-x265-params',
    'log-level=error',
  ],
  'audio-only.mp4': [...LAVFI_AUDIO, '-c:a', 'aac'],
} as const;

export type MediaFixture = keyof typeof MEDIA_FIXTURES;

/** FFmpeg specs only run in `video-worker`; fail fast anywhere else. */
export function assertFfmpegAvailable(): void {
  if (spawnSync('ffmpeg', ['-version']).error) {
    throw new Error(
      'FFmpeg not found: run this spec in the video-worker container ' +
        '(docker compose exec video-worker npm test -- <file>)',
    );
  }
}

/** Writes the fixture into `dir` and returns its path. */
export async function generateFixture(
  runner: FfmpegRunner,
  name: MediaFixture,
  dir: string,
): Promise<string> {
  const out = join(dir, name);
  await runner.run(
    'ffmpeg',
    ['-v', 'error', ...MEDIA_FIXTURES[name], '-y', out],
    60_000,
  );
  return out;
}
