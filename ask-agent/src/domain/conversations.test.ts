import { pdfQuestionText, summaryOf, turnsOf, whereLabel } from './conversations';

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
});
