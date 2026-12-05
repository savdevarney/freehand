/**
 * Text handled the way Freehand's first readers did, which were written in Python, so that what
 * the readers print, and the fingerprints made from it, stay the same.
 */

/** Python's idea of white space, which is not quite JavaScript's. */
export const SPACE = '[\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]'
const ENDS = new RegExp(`^${SPACE}+|${SPACE}+$`, 'g')

/** Trims white space from both ends, as Python's str.strip does. */
export function strip(text: string): string {
  return text.replace(ENDS, '')
}
