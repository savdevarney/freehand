import { nearbyLabel, nearbyPages, newAskId } from './asks';

describe('ask ids', () => {
  it('uses only characters that read clearly on e-ink', () => {
    for (let i = 0; i < 200; i++) {
      expect(newAskId()).toMatch(/^[a-hj-km-np-z2-9]{6}$/);
    }
  });
});

describe('nearbyPages', () => {
  it('takes three pages either side of the question', () => {
    expect(nearbyPages(10, 30)).toEqual([7, 8, 9, 11, 12, 13]);
  });
  it('stops at the start and end of the notebook', () => {
    expect(nearbyPages(1, 3)).toEqual([0, 2]);
    expect(nearbyPages(0, 1)).toEqual([]);
  });
});

describe('nearbyLabel', () => {
  it('says where the page is', () => {
    expect(nearbyLabel(3, 5)).toBe('p. 4, before the question');
    expect(nearbyLabel(6, 5)).toBe('p. 7, after the question');
  });
});
