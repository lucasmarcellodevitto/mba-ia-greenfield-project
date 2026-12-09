const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

// eslint-disable-next-line no-control-regex
const CONTROL_AND_QUOTE = /[\u0000-\u001f\u007f"]/g;
const EDGE_SPACES_AND_DOTS = /^[\s.]+|[\s.]+$/g;
const NON_ASCII = /[^ -~]/gu;

/** Drops any path prefix, control characters and quotes; trims spaces/dots. */
function sanitizeFilename(
  originalFilename: string,
  contentType: string,
): string {
  const base = originalFilename.slice(
    Math.max(
      originalFilename.lastIndexOf('/'),
      originalFilename.lastIndexOf('\\'),
    ) + 1,
  );
  const cleaned = base
    .replace(CONTROL_AND_QUOTE, '')
    .replace(EDGE_SPACES_AND_DOTS, '');
  if (cleaned !== '') return cleaned;

  return `video${EXTENSION_BY_CONTENT_TYPE[contentType.toLowerCase()] ?? '.mp4'}`;
}

/** RFC 5987 `ext-value` encoding: `encodeURIComponent` plus `'()*`. */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * `Content-Disposition` that downloads the original under a safe name: an
 * ASCII fallback for old clients plus the UTF-8 name in `filename*`.
 */
export function buildAttachmentDisposition(
  originalFilename: string,
  contentType: string,
): string {
  const name = sanitizeFilename(originalFilename, contentType);
  const asciiFallback = name.replace(NON_ASCII, '_');
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeRfc5987(name)}`;
}
