import { createHash } from 'node:crypto';

/** Hex SHA-1 of a UTF-8 string. Used for stable IDs and content hashes, not for security. */
export function sha1(text: string): string {
  return createHash('sha1').update(text, 'utf8').digest('hex');
}

/** Hex SHA-256 of bytes. */
export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
