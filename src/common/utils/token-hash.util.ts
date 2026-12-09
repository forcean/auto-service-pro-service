import { createHash } from 'crypto';

/**
 * Tokens are stored only as SHA-256 hashes, so a database read does not
 * leak usable session tokens. JWTs are long and random, so an unsalted fast
 * hash is sufficient here (unlike passwords).
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
