import { parseSparkleTag, sparkleAt, sparkleBelow, sparkleBesideText, sparkleOutline, sparklePoints, sparkleRect, sparkleTag, spanAt } from './sparkle';

const PAGE = { width: 1404, height: 1872 };

describe('the ✦ stroke', () => {
  it('is a closed outline through the four tips, with sides bowing in', () => {
    const outline = sparkleOutline({ x: 100, y: 100 }, 30);
    expect(outline[0]).toEqual(outline[outline.length - 1]);
    expect(outline).toEqual(expect.arrayContaining([{ x: 100, y: 70 }, { x: 130, y: 100 }, { x: 100, y: 130 }, { x: 70, y: 100 }]));
    // Halfway along a side, the curve is well inside the straight line between the tips.
    const mid = outline[3];
    expect(mid.x - 100).toBeLessThan(12);
    expect(100 - mid.y).toBeLessThan(12);
  });

  it('is coloured in: a zigzag that stays inside the outline, in whole pixels', () => {
    const outline = sparkleOutline({ x: 100, y: 100 }, 30);
    const points = sparklePoints({ x: 100, y: 100 }, 30);
    const fill = points.slice(outline.length);
    expect(fill.length).toBeGreaterThan(8);
    expect(points.every(p => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
    // Every zigzag point is on or inside the outline's span at its height.
    for (const p of fill) {
      const span = spanAt(outline, p.y);
      if (span) {
        expect(p.x).toBeGreaterThanOrEqual(Math.floor(span.left) - 2);
        expect(p.x).toBeLessThanOrEqual(Math.ceil(span.right) + 2);
      }
    }
  });
});

describe('where the ✦ goes', () => {
  it('sits just under the lassoed writing, at its left edge', () => {
    const at = sparkleBelow({ left: 300, top: 500, right: 900, bottom: 640 }, PAGE, 30);
    expect(at.x).toBe(330);
    expect(at.y).toBeGreaterThan(640);
    expect(at.y).toBeLessThan(720);
  });

  it('goes above the lasso when the lasso reaches the bottom of the page', () => {
    const at = sparkleBelow({ left: 300, top: 1700, right: 900, bottom: 1860 }, PAGE, 30);
    expect(at.y).toBeLessThan(1700);
  });

  it('stays on the page for a lasso against the left edge', () => {
    expect(sparkleBelow({ left: 0, top: 500, right: 400, bottom: 600 }, PAGE, 30).x).toBeGreaterThanOrEqual(30);
  });

  it('on a PDF, lands in the right margin at about the height of the selection', () => {
    const text = 'a'.repeat(900) + 'the passage' + 'b'.repeat(89);
    const at = sparkleBesideText(text, 'the passage', PAGE, 30);
    expect(at.x).toBeGreaterThan(1300);
    expect(at.y).toBeGreaterThan(1500);
    expect(sparkleBesideText(text, 'not on this page', PAGE, 30).y).toBeLessThan(1100);
  });
});

describe('the ✦ tag', () => {
  it('round-trips the conversation and the rect', () => {
    const rect = sparkleRect({ x: 200.4, y: 300 }, 30);
    expect(parseSparkleTag(sparkleTag('sesn_1', rect))).toEqual({ conversation: 'sesn_1', rect: { left: 170, top: 270, right: 230, bottom: 330 } });
  });

  it('ignores your own strokes and other tags', () => {
    expect(parseSparkleTag(undefined)).toBeUndefined();
    expect(parseSparkleTag('')).toBeUndefined();
    expect(parseSparkleTag('{"thread":"probe-pdf-stroke"}')).toBeUndefined();
    expect(parseSparkleTag('{"askagent":"sesn_1"}')).toBeUndefined();
  });

  it('takes no id that could be a path: it goes into the address of an API call', () => {
    for (const id of ['../../v1/files', 'sesn_1/events', 'sesn_1?x=1', 'a b', '']) {
      expect(parseSparkleTag(JSON.stringify({ askagent: id, r: [1, 2, 3, 4] }))).toBeUndefined();
    }
    expect(parseSparkleTag(JSON.stringify({ askagent: 'sesn_01AbC-9', r: [1, 2, 3, 4] }))?.conversation).toBe('sesn_01AbC-9');
  });

  it('matches a finger tap near the ✦, and the nearest of two', () => {
    const a = { conversation: 'a', rect: { left: 100, top: 100, right: 160, bottom: 160 } };
    const b = { conversation: 'b', rect: { left: 220, top: 100, right: 280, bottom: 160 } };
    expect(sparkleAt([a, b], { x: 175, y: 130 })?.conversation).toBe('a');
    expect(sparkleAt([a, b], { x: 210, y: 130 })?.conversation).toBe('b');
    expect(sparkleAt([a, b], { x: 600, y: 600 })).toBeUndefined();
  });
});
