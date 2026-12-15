import { FailureReason } from '../../videos/failure-reason.enum';
import { ACCEPTED_MEDIA } from './media.constants';
import type { ProbeResult } from './media.types';

export type MediaVerdict =
  | 'ok'
  | FailureReason.NO_VIDEO_STREAM
  | FailureReason.UNSUPPORTED_CODEC;

const isOneOf = (list: readonly string[], value: string): boolean =>
  list.includes(value);

/** Applies the post-upload allowlist; HEVC is deliberately rejected. */
export function classify(probe: ProbeResult): MediaVerdict {
  if (!probe.video) return FailureReason.NO_VIDEO_STREAM;

  const containerOk = probe.formatNames.some((name) =>
    isOneOf(ACCEPTED_MEDIA.containers, name),
  );
  const videoOk = isOneOf(ACCEPTED_MEDIA.videoCodecs, probe.video.codec);
  const audioOk =
    !probe.audio || isOneOf(ACCEPTED_MEDIA.audioCodecs, probe.audio.codec);

  return containerOk && videoOk && audioOk
    ? 'ok'
    : FailureReason.UNSUPPORTED_CODEC;
}
