/** 10 GiB: the largest upload accepted (also enforced by a DB CHECK). */
export const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 ** 3;

/** Attempts to insert a video with a fresh `public_id` before giving up. */
export const PUBLIC_ID_MAX_ATTEMPTS = 5;

/** Object key of a video's original file. */
export const originalKeyOf = (videoId: string): string =>
  `${videoPrefixOf(videoId)}original`;

/** Prefix of every object stored for a video (original, thumbnail). */
export const videoPrefixOf = (videoId: string): string => `videos/${videoId}/`;

export const thumbnailKeyOf = (videoId: string): string =>
  `${videoPrefixOf(videoId)}thumbnail.jpg`;
