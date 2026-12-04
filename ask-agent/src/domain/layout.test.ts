import { pinRect, questionPictureRect, replyPageIndex, replyTextRect, TOP_BAR_HEIGHT } from './layout';

const NOMAD = { width: 1404, height: 1872 };

describe('pinRect', () => {
  it('goes just under the lassoed writing, lined up with its left edge', () => {
    // The lasso from the device test.
    expect(pinRect({ left: 138, top: 194, right: 704, bottom: 557 }, NOMAD)).toEqual({ left: 138, top: 569, right: 518, bottom: 633 });
  });

  it('stays on the page when the writing runs margin to margin', () => {
    const pin = pinRect({ left: 10, top: 300, right: 1400, bottom: 700 }, NOMAD);
    expect(pin.left).toBe(24);
    expect(pin.top).toBe(712);
  });

  it('goes above the lasso when the lasso reaches the bottom of the page', () => {
    const pin = pinRect({ left: 200, top: 1500, right: 900, bottom: 1860 }, NOMAD);
    expect(pin.bottom).toBe(1488);
  });

  it('never sits under the top bar or off the page', () => {
    const tall = pinRect({ left: 100, top: 10, right: 400, bottom: 1860 }, NOMAD);
    expect(tall.top).toBeGreaterThanOrEqual(TOP_BAR_HEIGHT);
    expect(tall.bottom).toBeLessThanOrEqual(NOMAD.height);
    const right = pinRect({ left: 1300, top: 400, right: 1400, bottom: 500 }, NOMAD);
    expect(right.right).toBeLessThanOrEqual(NOMAD.width);
  });
});

describe('replyPageIndex', () => {
  it('is the page right after the question', () => {
    expect(replyPageIndex(4, 10, () => false)).toBe(5);
  });

  it('skips past replies already there, so a second question gets the next page', () => {
    expect(replyPageIndex(4, 10, page => page === 5 || page === 6)).toBe(7);
  });

  it('can be a new last page', () => {
    expect(replyPageIndex(9, 10, () => false)).toBe(10);
  });
});

describe('questionPictureRect and replyTextRect', () => {
  it('keeps the lasso proportions and stays within the limits', () => {
    const picture = questionPictureRect({ left: 138, top: 194, right: 704, bottom: 557 }, NOMAD);
    expect(picture.right - picture.left).toBe(566);
    expect(picture.bottom - picture.top).toBe(363);
    expect(picture.top).toBeGreaterThan(TOP_BAR_HEIGHT);
  });

  it('shrinks a big lasso to fit', () => {
    const picture = questionPictureRect({ left: 0, top: 0, right: 1404, bottom: 1800 }, NOMAD);
    expect(picture.bottom - picture.top).toBeLessThanOrEqual(420);
  });

  it('puts the reply text below the picture', () => {
    expect(replyTextRect(600, NOMAD).top).toBe(648);
  });
});
