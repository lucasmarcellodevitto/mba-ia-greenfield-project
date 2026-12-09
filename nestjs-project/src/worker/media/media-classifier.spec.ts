import { FailureReason } from '../../videos/failure-reason.enum';
import { classify } from './media-classifier';
import type { ProbeResult } from './media.types';

const MP4 = ['mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2'];
const WEBM = ['matroska', 'webm'];

const probe = (overrides: Partial<ProbeResult> = {}): ProbeResult => ({
  formatNames: MP4,
  durationSeconds: 2,
  video: { codec: 'h264', width: 320, height: 240 },
  audio: { codec: 'aac' },
  ...overrides,
});

describe('classify', () => {
  it('should accept H.264 + AAC in MP4', () => {
    expect(classify(probe())).toBe('ok');
  });

  it('should accept VP9 + Opus in WebM', () => {
    const result = classify(
      probe({
        formatNames: WEBM,
        video: { codec: 'vp9', width: 640, height: 360 },
        audio: { codec: 'opus' },
      }),
    );

    expect(result).toBe('ok');
  });

  it('should accept AV1 without audio', () => {
    const result = classify(
      probe({
        video: { codec: 'av1', width: 640, height: 360 },
        audio: undefined,
      }),
    );

    expect(result).toBe('ok');
  });

  it.each(['hevc', 'mpeg4'])('should reject the %s video codec', (codec) => {
    const result = classify(
      probe({ video: { codec, width: 320, height: 240 } }),
    );

    expect(result).toBe(FailureReason.UNSUPPORTED_CODEC);
  });

  it('should reject an audio codec outside the allowlist', () => {
    expect(classify(probe({ audio: { codec: 'ac3' } }))).toBe(
      FailureReason.UNSUPPORTED_CODEC,
    );
  });

  it('should reject a container outside MP4/MOV/WebM', () => {
    expect(classify(probe({ formatNames: ['avi'] }))).toBe(
      FailureReason.UNSUPPORTED_CODEC,
    );
  });

  it('should report NO_VIDEO_STREAM for an audio-only file', () => {
    expect(classify(probe({ video: undefined }))).toBe(
      FailureReason.NO_VIDEO_STREAM,
    );
  });
});
