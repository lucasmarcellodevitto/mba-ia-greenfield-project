import { UnsupportedFormatException } from '../exceptions/video.exceptions';

/** Accepted extension → the only content type it may be declared with. */
const ACCEPTED_FORMATS: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
};

/** Lowercased extension including the dot, or `''` when there is none. */
function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot === -1 ? '' : filename.slice(dot).toLowerCase();
}

/**
 * Accepts only the MP4/QuickTime/WebM allowlist, with the declared content
 * type matching the filename extension.
 */
export function assertAcceptedFormat(
  filename: string,
  contentType: string,
): void {
  const expected = ACCEPTED_FORMATS[extensionOf(filename)];
  if (expected === undefined || expected !== contentType.toLowerCase()) {
    throw new UnsupportedFormatException();
  }
}
