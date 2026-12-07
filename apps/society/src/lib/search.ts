const LIKE_ESCAPE = /[\\%_]/g;

/** Escape LIKE metacharacters and wrap the term in wildcards for a contains match. */
export function likePattern(search: string): string {
  return `%${search.replace(LIKE_ESCAPE, '\\$&')}%`;
}
