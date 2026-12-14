import { newestWins } from './newestWins';

const later = <T>(value: T, ms: number) => () => new Promise<T>(resolve => setTimeout(() => resolve(value), ms));

describe('newestWins', () => {
  it('shows the read started last, even when an older one comes back after it', async () => {
    const read = newestWins();
    const shown: string[] = [];
    await Promise.all([
      read(later('first draft', 30), v => shown.push(v), () => {}),
      read(later('final reply', 5), v => shown.push(v), () => {}),
    ]);
    expect(shown).toEqual(['final reply']);
  });

  it('reports only the newest read failing', async () => {
    const read = newestWins();
    const failed: unknown[] = [];
    await Promise.all([
      read(() => Promise.reject(new Error('old')), () => {}, e => failed.push(e)),
      read(later('ok', 5), () => {}, e => failed.push(e)),
    ]);
    expect(failed).toEqual([]);
  });
});
