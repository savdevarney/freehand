/**
 * Where things go on the page, as pure functions of sizes and positions. All values are
 * page pixels (0,0 is the top left), as sn-plugin-lib 0.2 reports them.
 */

export type Rect = { left: number; top: number; right: number; bottom: number };
export type Size = { width: number; height: number };

/** The Nomad's top bar covers roughly the top 110 px; nothing we place goes there. */
export const TOP_BAR_HEIGHT = 140;
export const MARGIN = 24;

const PIN_WIDTH = 380;
const PIN_HEIGHT = 64;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * The reply link goes just under the lassoed writing, lined up with its left edge, so it
 * stays visible even when the writing runs margin to margin. If there's no room below
 * (the lasso reaches the bottom of the page), it goes just above the lasso instead. It
 * never goes under the top bar or off the page.
 */
export function pinRect(lasso: Rect, page: Size): Rect {
  const left = clamp(lasso.left, MARGIN, page.width - MARGIN - PIN_WIDTH);
  const below = lasso.bottom + MARGIN / 2;
  const fitsBelow = below + PIN_HEIGHT <= page.height - MARGIN;
  const top = clamp(fitsBelow ? below : lasso.top - MARGIN / 2 - PIN_HEIGHT, TOP_BAR_HEIGHT, page.height - MARGIN - PIN_HEIGHT);
  return { left, top, right: left + PIN_WIDTH, bottom: top + PIN_HEIGHT };
}

/**
 * Where the new reply page goes: right after the question page, and after any reply
 * pages already there, so a second question on the same page gets the next page along.
 * `isReplyPage(i)` says whether page i is a reply page.
 */
export function replyPageIndex(questionPage: number, totalPages: number, isReplyPage: (page: number) => boolean): number {
  let page = questionPage + 1;
  while (page < totalPages && isReplyPage(page)) {
    page += 1;
  }
  return page;
}

/** The lassoed question, shown at the top of the reply page: same proportions, at most `maxSize`. */
export function questionPictureRect(lasso: Rect, page: Size, maxHeight = 420): Rect {
  const width = Math.max(lasso.right - lasso.left, 1);
  const height = Math.max(lasso.bottom - lasso.top, 1);
  const maxWidth = page.width - 2 * MARGIN * 4;
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  const left = MARGIN * 4;
  const top = TOP_BAR_HEIGHT + 90;
  return { left, top, right: Math.round(left + width * scale), bottom: Math.round(top + height * scale) };
}

/** The reply text fills the page below the picture of the question. */
export function replyTextRect(below: number, page: Size): Rect {
  return { left: MARGIN * 4, top: below + 48, right: page.width - MARGIN * 4, bottom: page.height - MARGIN * 3 };
}
