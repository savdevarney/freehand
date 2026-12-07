import { MARGIN, type Rect, type Size, TOP_BAR_HEIGHT } from './layout';

/**
 * The ✦ that marks an ask on the page: one pen stroke in the shape of a four-pointed
 * star, drawn the same way on notebooks and PDFs (a PDF refuses text and links, but takes
 * strokes). Its userData carries the conversation id and where it was drawn, so a finger
 * tap can be matched to it straight from the page, with nothing stored in the plugin.
 */

export type Point = { x: number; y: number };

/** Half the width of the ✦, in page pixels. */
export const SPARKLE_RADIUS = 32;
/**
 * How far each side bows in toward the centre. The plugin screen's ✦ (the U+2726 glyph)
 * has curved, pinched sides; a control point this close to the centre matches it.
 */
const BOW = 0.13;
const POINTS_PER_SIDE = 6;
/**
 * Rows of the zigzag that colours the ✦ in, as a fraction of its half-width: wide enough
 * apart to read as pen strokes, close enough to read as filled (coloured in by hand).
 */
const ZIGZAG_STEP = 0.2;
/** Extra room around the ✦ that still counts as a tap on it: fingers are wide. */
const TAP_SLACK = 36;

/** One outline: the four tips, each pair joined by a side curving in toward the centre. */
export function sparkleOutline(centre: Point, r = SPARKLE_RADIUS): Point[] {
  const { x, y } = centre;
  const tips = [
    { x, y: y - r },
    { x: x + r, y },
    { x, y: y + r },
    { x: x - r, y },
  ];
  const points: Point[] = [];
  for (let i = 0; i < 4; i += 1) {
    const a = tips[i];
    const b = tips[(i + 1) % 4];
    // The control point sits on the diagonal between the two tips, close to the centre.
    const c = { x: x + (a.x - x + b.x - x) * BOW, y: y + (a.y - y + b.y - y) * BOW };
    for (let step = 0; step < POINTS_PER_SIDE; step += 1) {
      const t = step / POINTS_PER_SIDE;
      const u = 1 - t;
      points.push({ x: Math.round(u * u * a.x + 2 * u * t * c.x + t * t * b.x), y: Math.round(u * u * a.y + 2 * u * t * c.y + t * t * b.y) });
    }
  }
  points.push({ x: Math.round(tips[0].x), y: Math.round(tips[0].y) });
  return points;
}

/** Where a horizontal line at `y` crosses a closed outline: its leftmost and rightmost x. */
export function spanAt(outline: Point[], y: number): { left: number; right: number } | undefined {
  const xs: number[] = [];
  for (let i = 0; i < outline.length - 1; i += 1) {
    const [a, b] = [outline[i], outline[i + 1]];
    if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
      xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
  }
  return xs.length >= 2 ? { left: Math.min(...xs), right: Math.max(...xs) } : undefined;
}

/**
 * The ✦ as one pen stroke, coloured in by hand: the outline, then a zigzag from top to
 * bottom between its edges. One stroke, so one element carries the tag.
 */
export function sparklePoints(centre: Point, r = SPARKLE_RADIUS): Point[] {
  const outline = sparkleOutline(centre, r);
  const points = [...outline];
  const step = Math.max(2, r * ZIGZAG_STEP);
  let fromLeft = true;
  // Each row runs edge to edge, each end on the outline at its own height, so the zigzag
  // never pokes out of the star.
  for (let y = centre.y - r + step / 2; y + step / 2 < centre.y + r; y += step) {
    const top = spanAt(outline, y);
    const bottom = spanAt(outline, y + step / 2);
    if (top && bottom) {
      const start = fromLeft ? top.left : top.right;
      const end = fromLeft ? bottom.right : bottom.left;
      points.push({ x: Math.round(start), y: Math.round(y) }, { x: Math.round(end), y: Math.round(y + step / 2) });
      fromLeft = !fromLeft;
    }
  }
  return points;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * In a notebook: just below the lassoed writing, at its left edge (below by default:
 * the right margin isn't free when the writing is there). If the lasso reaches
 * the bottom of the page, just above it instead.
 */
export function sparkleBelow(lasso: Rect, page: Size, r = SPARKLE_RADIUS): Point {
  const x = clamp(lasso.left + r, MARGIN + r, page.width - MARGIN - r);
  const below = lasso.bottom + MARGIN / 2 + r;
  const y = below + r <= page.height - MARGIN ? below : lasso.top - MARGIN / 2 - r;
  return { x, y: clamp(y, TOP_BAR_HEIGHT + r, page.height - MARGIN - r) };
}

/**
 * On a PDF the plugin is told the selected text but not where it is, so the ✦ goes in the
 * right margin at about the height of the selection: how far into the page's text the
 * selection starts, as a share of the page. An estimate; printed pages are mostly text
 * from top to bottom, so it lands near the passage.
 */
export function sparkleBesideText(pageText: string, selected: string, page: Size, r = SPARKLE_RADIUS): Point {
  const x = page.width - MARGIN - r - 24;
  const at = selected ? pageText.indexOf(selected.trim().slice(0, 60)) : -1;
  const share = at >= 0 && pageText.length > 0 ? (at + selected.length / 2) / pageText.length : 0.5;
  const top = TOP_BAR_HEIGHT + r;
  const bottom = page.height - MARGIN - r;
  return { x, y: Math.round(clamp(top + share * (bottom - top), top, bottom)) };
}

export const sparkleRect = (centre: Point, r = SPARKLE_RADIUS): Rect => ({
  left: centre.x - r,
  top: centre.y - r,
  right: centre.x + r,
  bottom: centre.y + r,
});

/** What a ✦ remembers about itself, in its userData. Short keys: it travels with every stroke. */
export type SparkleTag = { conversation: string; rect: Rect };

const TAG_KEY = 'askagent';

export const sparkleTag = (conversation: string, rect: Rect): string =>
  JSON.stringify({ [TAG_KEY]: conversation, r: [rect.left, rect.top, rect.right, rect.bottom].map(Math.round) });

export function parseSparkleTag(userData: string | undefined): SparkleTag | undefined {
  if (!userData || !userData.includes(TAG_KEY)) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(userData);
    const value = parsed as { [TAG_KEY]?: unknown; r?: unknown };
    const r = value.r;
    if (typeof value[TAG_KEY] !== 'string' || !Array.isArray(r) || r.length !== 4 || !r.every(n => typeof n === 'number')) {
      return undefined;
    }
    // The id goes into the address of an API call, and a notebook can come from anyone: only the
    // letters, digits, _ and - an id is made of, never a path.
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(value[TAG_KEY])) {
      return undefined;
    }
    const [left, top, right, bottom] = r as number[];
    return { conversation: value[TAG_KEY] as string, rect: { left, top, right, bottom } };
  } catch {
    return undefined;
  }
}

/** The ✦ under a finger tap, if any; the nearest one when two are close. */
export function sparkleAt(tags: readonly SparkleTag[], tap: Point, slack = TAP_SLACK): SparkleTag | undefined {
  const hits = tags.filter(
    t => tap.x >= t.rect.left - slack && tap.x <= t.rect.right + slack && tap.y >= t.rect.top - slack && tap.y <= t.rect.bottom + slack,
  );
  const distance = (t: SparkleTag) => Math.hypot((t.rect.left + t.rect.right) / 2 - tap.x, (t.rect.top + t.rect.bottom) / 2 - tap.y);
  return hits.sort((a, b) => distance(a) - distance(b))[0];
}
