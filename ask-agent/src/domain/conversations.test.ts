import { lassoOnPdfText, pdfQuestionText, summaryOf, turnsOf, whereLabel } from './conversations';

describe('summaryOf', () => {
  it('reads a session the plugin started', () => {
    const summary = summaryOf({
      id: 'sesn_1',
      created_at: '2026-12-01T22:00:00Z',
      status: 'idle',
      metadata: { app: 'ask-agent', file: '/storage/emulated/0/Note/Daily.note', page: '11', kind: 'note', status: 'replied', preview: 'Ship one build.' },
    });
    expect(summary).toMatchObject({ id: 'sesn_1', page: 11, kind: 'note', status: 'replied', preview: 'Ship one build.' });
    expect(whereLabel(summary!)).toBe('Daily p. 12');
  });

  it('skips sessions that are not asks from the page', () => {
    expect(summaryOf({ id: 'sesn_2', metadata: {} })).toBeUndefined();
    expect(summaryOf({ id: 'sesn_3', metadata: null })).toBeUndefined();
  });

  it('works out the status when the plugin never marked it', () => {
    const base = { id: 's', metadata: { app: 'ask-agent', file: '/a.note', page: '0', kind: 'note' } };
    expect(summaryOf({ ...base, status: 'running' })?.status).toBe('asking');
    expect(summaryOf({ ...base, status: 'idle' })?.status).toBe('replied');
  });
});

describe('turnsOf', () => {
  const say = (type: string, text: string) => ({ type, content: [{ type: 'text', text }] });

  it('keeps the last agent message of each turn, and shows the first question as what was asked', () => {
    const turns = turnsOf(
      [
        say('user.message', 'My handwritten question is the image at /mnt/session/uploads/question.png.'),
        say('agent.message', 'Let me look at your notes.'),
        { type: 'agent.tool_use' },
        say('agent.message', 'Ship one build to five people.'),
        { type: 'session.status_idle' },
        say('user.message', 'Which five?'),
        say('agent.message', 'Start with your teammates.'),
      ],
      'Your handwritten question',
    );
    expect(turns).toEqual([
      { who: 'you', text: 'Your handwritten question' },
      { who: 'agent', text: 'Ship one build to five people.' },
      { who: 'you', text: 'Which five?' },
      { who: 'agent', text: 'Start with your teammates.' },
    ]);
  });

  it('shows a question still waiting for its answer', () => {
    expect(turnsOf([say('user.message', 'x')], 'Q')).toEqual([{ who: 'you', text: 'Q' }]);
  });
});

it('quotes the selected passage for the agent', () => {
  const text = pdfQuestionText('Field Notes', 9, 'Line one\nLine two', '/mnt/session/uploads/page.png');
  expect(text).toContain('"Field Notes", p. 10');
  expect(text).toContain('> Line one\n> Line two');
  expect(text).toContain("isn't drawn on it");
  expect(text).not.toContain('handwritten');
});

it('points the agent at the handwriting picture when there is one', () => {
  const text = pdfQuestionText('Field Notes', 9, 'A passage', '/mnt/session/uploads/page.png', 'this?', '/mnt/session/uploads/ink.png');
  expect(text).toContain('/mnt/session/uploads/ink.png, alone and at the same size');
});

describe('lassoOnPdfText', () => {
  const page = { width: 1000, height: 2000 };
  const text = `${'First paragraph. '.repeat(40)}THE MIDDLE PARAGRAPH. ${'Last paragraph. '.repeat(40)}`;

  it('says where on the page, and names the text near it', () => {
    const said = lassoOnPdfText({ left: 900, top: 900, right: 980, bottom: 1100 }, page, text);
    expect(said).toContain('in the right margin, about halfway down the page');
    expect(said).toContain('94% across and 50% down');
    expect(said).toContain('THE MIDDLE PARAGRAPH');
    expect(said).toContain('an estimate');
  });

  it('says near the top or bottom, and over the text', () => {
    expect(lassoOnPdfText({ left: 400, top: 50, right: 600, bottom: 150 }, page, '')).toContain('over the text, near the top of the page');
    expect(lassoOnPdfText({ left: 10, top: 1850, right: 90, bottom: 1950 }, page, '')).toContain('in the left margin, near the bottom of the page');
  });

  it('gives no text when the page has none, and copes with a lasso outside the page', () => {
    const said = lassoOnPdfText({ left: -50, top: 5000, right: -10, bottom: 5100 }, page, '');
    expect(said).not.toContain('printed text probably');
    expect(said).toContain('0% across and 100% down');
  });
});
