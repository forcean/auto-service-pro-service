/** Longest search text used in a query; longer input is cut (F-018). */
export const MAX_SEARCH_LENGTH = 100;

/** Escapes every regular-expression character, so user text matches literally. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * User search text as a literal, length-capped pattern for `$regex` or
 * `new RegExp` (F-018): characters like `[` no longer cause a 500, and
 * patterns like `(a+)+$` cannot slow the database.
 */
export function searchPattern(value: string): string {
  return escapeRegex(value.trim().slice(0, MAX_SEARCH_LENGTH));
}

/** Case-insensitive literal match for user search text. */
export function searchRegExp(value: string): RegExp {
  return new RegExp(searchPattern(value), 'i');
}
