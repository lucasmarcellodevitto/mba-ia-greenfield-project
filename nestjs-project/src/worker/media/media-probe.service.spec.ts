import type { FfmpegRunner } from './ffmpeg.runner';
import { MediaProbeService } from './media-probe.service';
import { FfmpegExecutionError, MediaUnreadableError } from './media.errors';

describe('MediaProbeService', () => {
  const run = jest.fn();
  const service = new MediaProbeService({ run } as unknown as FfmpegRunner);

  beforeEach(() => run.mockReset());

  const probeError = async (): Promise<unknown> =>
    service.probe('http://minio:9000/x').then(
      () => undefined,
      (e: unknown) => e,
    );

  it('should parse format, duration and the first video and audio streams', async () => {
    run.mockResolvedValue({
      stdout: JSON.stringify({
        format: { format_name: 'mov,mp4,m4a', duration: '2.000000' },
        streams: [
          { codec_type: 'video', codec_name: 'h264', width: 320, height: 240 },
          { codec_type: 'audio', codec_name: 'aac' },
        ],
      }),
      stderr: '',
    });

    const result = await service.probe('http://minio:9000/x');

    expect(result).toEqual({
      formatNames: ['mov', 'mp4', 'm4a'],
      durationSeconds: 2,
      video: { codec: 'h264', width: 320, height: 240 },
      audio: { codec: 'aac' },
    });
  });

  it('should fall back to the video stream duration when the container has none', async () => {
    run.mockResolvedValue({
      stdout: JSON.stringify({
        format: { format_name: 'matroska,webm', duration: 'N/A' },
        streams: [
          {
            codec_type: 'video',
            codec_name: 'vp9',
            width: 640,
            height: 360,
            duration: '3.5',
          },
        ],
      }),
      stderr: '',
    });

    const result = await service.probe('http://minio:9000/x');

    expect(result.durationSeconds).toBe(3.5);
    expect(result.audio).toBeUndefined();
  });

  it('should map a parse failure (non-zero exit) to MediaUnreadableError', async () => {
    run.mockRejectedValue(
      new FfmpegExecutionError(
        'ffprobe',
        1,
        'Invalid data found when processing input',
        false,
      ),
    );

    expect(await probeError()).toBeInstanceOf(MediaUnreadableError);
  });

  it('should map output that is not JSON to MediaUnreadableError', async () => {
    run.mockResolvedValue({ stdout: 'garbage', stderr: '' });

    expect(await probeError()).toBeInstanceOf(MediaUnreadableError);
  });

  it.each([
    ['an HTTP error from storage', 'Server returned 404 Not Found', false],
    ['an unreachable storage', 'Connection refused', false],
    ['a timeout', '', true],
  ])(
    'should keep %s as a transient FfmpegExecutionError',
    async (_case, stderr, timedOut) => {
      run.mockRejectedValue(
        new FfmpegExecutionError(
          'ffprobe',
          timedOut ? null : 1,
          stderr,
          timedOut,
        ),
      );

      const error = await probeError();

      expect(error).toBeInstanceOf(FfmpegExecutionError);
    },
  );
});
