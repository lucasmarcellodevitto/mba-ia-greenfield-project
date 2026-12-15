import { randomBytes } from 'crypto';

const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/** 8 random bytes in base64url: always 11 characters, URL-safe. */
export function generatePublicId(): string {
  return randomBytes(8).toString('base64url');
}

/** Whether a route `:id` has the public id shape (anything else is a 404). */
export function isPublicId(value: string): boolean {
  return PUBLIC_ID_PATTERN.test(value);
}
