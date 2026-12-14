import type { PageKeyword } from '../domain/asks';
import { heldBackPages, lookedAtLine, MAX_PICTURES, type NotebookReader, notebookTools, outlineText } from './notebookTools';

const NOTE = '/storage/emulated/0/Note/Test.note';

/** A pretend notebook of ten pages; p. 4 (0-based 3) is held back with the keyword "Private". */
function fakeReader(overrides: Partial<NotebookReader> = {}): NotebookReader & { calls: string[] } {
  const calls: string[] = [];
  const keywords: PageKeyword[] = [
    { keyword: 'garden', page: 1 },
    { keyword: 'garden', page: 6 },
    { keyword: 'Private', page: 3 },
  ];
  return {
    calls,
    totalPages: async () => 10,
    keywords: async () => keywords,
    headingPages: async () => [0, 3, 6, 6],
    pageText: async (_, page) => {
      calls.push(`text ${page}`);
      return { handwriting: page === 5 ? '' : 'plant the beans', typed: page === 2 ? ['A typed note'] : [], strokes: page === 5 ? 31 : 12 };
    },
    pagePicture: async (_, page) => {
      calls.push(`picture ${page}`);
      return 'AAAA';
    },
    ...overrides,
  };
}

/** A clock that moves 1.5 s each time it is read. */
const steppingClock = () => {
  let t = 0;
  return () => {
    t += 1500;
    return t;
  };
};

const text = (output: { content: unknown }) => (typeof output.content === 'string' ? output.content : JSON.stringify(output.content));

describe('outlineText', () => {
  it('lists pages, headings and keywords, counting from 1, and leaves held-back pages out', () => {
    const outline = outlineText({
      total: 10,
      questionPage: 8,
      headings: [0, 6, 6],
      keywords: [
        { keyword: 'garden', page: 1 },
        { keyword: 'Private', page: 3 },
        { keyword: 'garden', page: 6 },
      ],
      heldBack: [3],
    });
    expect(outline).toContain('This notebook has 10 pages. The question is on p. 9.');
    expect(outline).toContain('Headings are marked on p. 1, 7 (2).');
    expect(outline).toContain('Keywords: garden (p. 2, 7).');
    expect(outline).not.toMatch(/Private \(/);
    expect(outline).toContain('Held back by the person and not available to you: p. 4.');
  });

  it('says when headings could not be read', () => {
    expect(outlineText({ total: 1, questionPage: 0, headings: 'getTitles: no result', keywords: [], heldBack: [] })).toContain(
      'Headings could not be read (getTitles: no result).',
    );
  });
});

describe('notebookTools', () => {
  it('gives the outline without the held-back page', async () => {
    const tools = notebookTools(fakeReader(), NOTE, 8, steppingClock());
    const outline = text(await tools.run('notebook_outline', {}));
    expect(outline).toContain('Headings are marked on p. 1, 7 (2).');
    expect(outline).not.toContain('4 (');
    expect(tools.looked()).toEqual([{ what: 'outline', ms: 1500, detail: '10 pages' }]);
  });

  it('reads a page counting from 1, with its typed text', async () => {
    const reader = fakeReader();
    const tools = notebookTools(reader, NOTE, 8, steppingClock());
    const read = text(await tools.run('read_page_text', { page: 3 }));
    expect(reader.calls).toEqual(['text 2']);
    expect(read).toContain('plant the beans');
    expect(read).toContain('Typed text on the page:\nA typed note');
    expect(tools.looked()[0]).toMatchObject({ what: 'text', page: 2, detail: '3 words from 12 strokes' });
  });

  it('points at view_page when strokes read as no words', async () => {
    const tools = notebookTools(fakeReader(), NOTE, 8, steppingClock());
    expect(text(await tools.run('read_page_text', { page: 6 }))).toContain('it may be a drawing. view_page shows it.');
  });

  it('refuses held-back pages, pages past the end and bad input, without touching the tablet', async () => {
    const reader = fakeReader();
    const tools = notebookTools(reader, NOTE, 8, steppingClock());
    expect(await tools.run('view_page', { page: 4 })).toEqual({ content: 'The person has held p. 4 back; it is not available.', isError: true });
    expect(await tools.run('read_page_text', { page: 11 })).toMatchObject({ isError: true, content: 'The notebook has 10 pages; there is no p. 11.' });
    expect(await tools.run('read_page_text', { page: 'two' })).toMatchObject({ isError: true });
    expect(await tools.run('erase_page', { page: 1 })).toMatchObject({ isError: true });
    expect(reader.calls).toEqual([]);
  });

  it('shows nothing when the keywords cannot be read, since held-back pages are unknown', async () => {
    const reader = fakeReader({
      keywords: async () => {
        throw new Error('getKeyWords: no result');
      },
    });
    const tools = notebookTools(reader, NOTE, 8, steppingClock());
    expect(text(await tools.run('view_page', { page: 1 }))).toContain('nothing is shown');
    expect(reader.calls).toEqual([]);
  });

  it('turns a tablet failure into an error result and records how long it took', async () => {
    const tools = notebookTools(
      fakeReader({
        pageText: async () => {
          throw new Error('recognizeElements: timed out');
        },
      }),
      NOTE,
      8,
      steppingClock(),
    );
    expect(await tools.run('read_page_text', { page: 1 })).toMatchObject({ isError: true });
    expect(tools.looked()).toEqual([{ what: 'text', page: 0, ms: 1500, failed: 'recognizeElements: timed out' }]);
  });

  it('sends a picture as an image block and stops after the cap', async () => {
    const tools = notebookTools(fakeReader(), NOTE, 8, steppingClock());
    const first = await tools.run('view_page', { page: 1 });
    expect(Array.isArray(first.content) && first.content.map(b => b.type)).toEqual(['text', 'image']);
    for (let i = 1; i < MAX_PICTURES; i++) {
      await tools.run('view_page', { page: 1 });
    }
    expect(await tools.run('view_page', { page: 1 })).toMatchObject({ isError: true });
    expect(tools.looked()).toHaveLength(MAX_PICTURES);
  });

  it('describes each call for the progress line', () => {
    const tools = notebookTools(fakeReader(), NOTE, 8);
    expect(tools.describe('notebook_outline', {})).toBe('Reading the notebook’s outline');
    expect(tools.describe('read_page_text', { page: 3 })).toBe('Reading p. 3');
    expect(tools.describe('view_page', { page: 3 })).toBe('Looking at p. 3');
  });
});

describe('lookedAtLine', () => {
  it('lists what was looked at, failures and tokens', () => {
    const line = lookedAtLine(
      [
        { what: 'text', page: 11, ms: 1500, detail: '6 words from 31 strokes' },
        { what: 'picture', page: 2, ms: 1500, detail: '0 KB' },
        { what: 'text', page: 1, ms: 1500, failed: 'timed out' },
      ],
      { requests: 3, input: 31200, cached: 20100, output: 90 },
    );
    expect(line).toBe(
      'Looked at: p. 12 text (1.5 s, 6 words from 31 strokes); p. 3 picture (1.5 s, 0 KB); p. 2 text failed after 1.5 s: timed out. Sent 31,200 tokens over 3 requests, 20,100 of them from the cache.',
    );
  });

  it('is empty when nothing was looked at', () => {
    expect(lookedAtLine([], { requests: 1, input: 10, cached: 0, output: 5 })).toBe('');
  });

  it('saves the open notebook once, before the first page is read, so just-written strokes are in it', async () => {
    const reader = fakeReader({ saveOpenNote: async () => {
        reader.calls.push('save');
      },
    });
    const tools = notebookTools(reader, NOTE, 8, steppingClock());
    await tools.run('view_page', { page: 9 });
    await tools.run('read_page_text', { page: 3 });
    expect(reader.calls).toEqual(['save', 'picture 8', 'text 2']);
  });

  it('still reads the page when saving fails', async () => {
    const reader = fakeReader({ saveOpenNote: async () => {
        throw new Error('busy');
      },
    });
    const tools = notebookTools(reader, NOTE, 8, steppingClock());
    expect((await tools.run('view_page', { page: 9 })).isError).toBeFalsy();
  });

  it('saves the notebook before reading keywords, so a just-added one is on its page', async () => {
    const reader = fakeReader({
      saveOpenNote: async () => {
        reader.calls.push('save');
      },
      keywords: async () => {
        reader.calls.push('keywords');
        return [];
      },
    });
    await notebookTools(reader, NOTE, 8, steppingClock()).run('notebook_outline', {});
    expect(reader.calls.slice(0, 2)).toEqual(['save', 'keywords']);
  });
});

describe('heldBackPages', () => {
  it('finds the keyword whatever its case or spaces', () => {
    expect(heldBackPages([{ keyword: ' Private ', page: 6 }, { keyword: 'garden', page: 2 }, { keyword: 'PRIVATE', page: 1 }, { keyword: 'private', page: 6 }])).toEqual([1, 6]);
  });
});
