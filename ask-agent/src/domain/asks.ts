/**
 * Small rules for an ask: its short id (used in the names of the pictures saved for it),
 * and which pages around the question go along as context. Pure functions.
 */

/** A keyword on a page, as the Supernote lists them. */
export type PageKeyword = { keyword: string; page: number };

/** A branded string, so a plain string can't be passed where an id is expected. */
export type AskId = string & { readonly __brand: 'AskId' };

// Leaves out 0/o, 1/l/i so an id read off the e-ink screen can't be misread.
const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const ID_LENGTH = 6;

export function newAskId(random: () => number = Math.random): AskId {
  let id = '';
  for (let i = 0; i < ID_LENGTH; i++) {
    id += ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length)];
  }
  return id as AskId;
}

/** How many pages either side of the question go along as context. */
export const NEARBY_SPAN = 3;

/** The pages around the question, in page order, without the question's own page. */
export function nearbyPages(page: number, totalPages: number, span = NEARBY_SPAN): number[] {
  const pages: number[] = [];
  for (let p = Math.max(0, page - span); p <= Math.min(totalPages - 1, page + span); p++) {
    if (p !== page) {
      pages.push(p);
    }
  }
  return pages;
}

/** How a nearby page is described to Claude, with 1-based page numbers as on the device. */
export function nearbyLabel(page: number, questionPage: number): string {
  return `p. ${page + 1}, ${page < questionPage ? 'before' : 'after'} the question`;
}
