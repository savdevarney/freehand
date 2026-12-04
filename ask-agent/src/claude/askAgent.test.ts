import type { OpenStream } from '../net/stream';
import type { AskProgress } from './progress';
import { PANEL_NOTE } from '../domain/conversations';
import { askAgent, questionText, runTurn, startSession } from './askAgent';

type Call = { url: string; method: string; body?: unknown };

/** A stand-in for the network: answers each call in order, and records what was sent. */
function fakeApi(responses: unknown[]) {
  const calls: Call[] = [];
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    const next = responses.shift();
    return { ok: true, status: 200, json: async () => next } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

const SETTINGS = { agentId: 'agent_1', environmentId: 'env_1', memoryStoreIds: ['memstore_ctx'], vaultIds: ['vlt_github'] };

describe('askAgent', () => {
  it('uploads the question, starts a session with memory attached, and returns the last message', async () => {
    const calls = fakeApi([
      { id: 'file_q' },
      { id: 'file_p' },
      { id: 'sesn_1' },
      {},
      { data: [{ id: 'e1', type: 'session.status_running' }] },
      {
        data: [
          { id: 'e1', type: 'session.status_running' },
          { id: 'e2', type: 'agent.message', content: [{ type: 'text', text: 'Let me look at your notes.' }] },
          { id: 'e3', type: 'agent.message', content: [{ type: 'text', text: 'Ship one build to five people.' }] },
          { id: 'e4', type: 'session.status_idle', stop_reason: { type: 'end_turn' } },
        ],
      },
    ]);

    const reply = await askAgent('sk-test', SETTINGS, { lassoPngPath: '/p/q.png', pagePngPath: '/p/page.png' }, { pollMs: 1 });

    expect(reply).toBe('Ship one build to five people.');
    expect(calls.map(c => `${c.method} ${c.url.replace('https://api.anthropic.com/v1', '')}`)).toEqual([
      'POST /files',
      'POST /files',
      'POST /sessions',
      'POST /sessions/sesn_1/events',
      'GET /sessions/sesn_1/events',
      'GET /sessions/sesn_1/events',
    ]);
    expect(calls[2].body).toEqual({
      agent: 'agent_1',
      environment_id: 'env_1',
      resources: [
        { type: 'file', file_id: 'file_q', mount_path: '/question.png' },
        { type: 'file', file_id: 'file_p', mount_path: '/page.png' },
        { type: 'memory_store', memory_store_id: 'memstore_ctx', access: 'read_write' },
      ],
      vault_ids: ['vlt_github'],
    });
  });

  it('reports a session that ends, with the error that ended it', async () => {
    fakeApi([
      { id: 'file_q' },
      { id: 'sesn_1' },
      {},
      { data: [{ id: 'e1', type: 'session.error', error: { message: 'overloaded' } }, { id: 'e2', type: 'session.status_terminated' }] },
    ]);
    await expect(askAgent('sk-test', SETTINGS, { lassoPngPath: '/p/q.png' }, { pollMs: 1 })).rejects.toThrow("the agent's session ended (overloaded)");
  });

  it('still answers when a tool reported an error along the way', async () => {
    fakeApi([
      { id: 'file_q' },
      { id: 'sesn_1' },
      {},
      {
        data: [
          { id: 'e1', type: 'session.error', error: { message: 'MCP authentication failed' } },
          { id: 'e2', type: 'agent.message', content: [{ type: 'text', text: 'Answered anyway.' }] },
          { id: 'e3', type: 'session.status_idle', stop_reason: { type: 'end_turn' } },
        ],
      },
    ]);
    expect(await askAgent('sk-test', SETTINGS, { lassoPngPath: '/p/q.png' }, { pollMs: 1 })).toBe('Answered anyway.');
  });

  it('shows each step and the reply as it streams, then takes the answer from the history', async () => {
    const calls = fakeApi([
      { id: 'file_q' },
      { id: 'sesn_1' },
      {},
      {
        data: [
          { id: 'e2', type: 'agent.tool_use', name: 'read', input: { file_path: '/mnt/memory/ctx/about.md' } },
          { id: 'e3', type: 'agent.message', content: [{ type: 'text', text: 'Rest first.' }] },
          { id: 'e4', type: 'session.status_idle', stop_reason: { type: 'end_turn' } },
        ],
      },
    ]);
    const sse = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`;
    let streamUrl = '';
    const openStream: OpenStream = (request, onText) => {
      streamUrl = request.url;
      setTimeout(() => {
        onText(sse({ id: 'e2', type: 'agent.tool_use', name: 'read', input: { file_path: '/mnt/memory/ctx/about.md' } }));
        onText(sse({ type: 'event_start', event: { id: 'e3', type: 'agent.message' } }));
        onText(sse({ type: 'event_delta', event_id: 'e3', delta: { type: 'content_delta', index: 0, content: { type: 'text', text: 'Rest ' } } }));
        onText(sse({ type: 'event_delta', event_id: 'e3', delta: { type: 'content_delta', index: 0, content: { type: 'text', text: 'first.' } } }));
        onText(sse({ id: 'e4', type: 'session.status_idle', stop_reason: { type: 'end_turn' } }));
      }, 0);
      return { opened: Promise.resolve(), done: new Promise<void>(() => {}), close: () => {} };
    };
    const seen: AskProgress[] = [];

    const reply = await askAgent('sk-test', SETTINGS, { lassoPngPath: '/p/q.png' }, { openStream, onProgress: p => seen.push(p), pollMs: 10_000 });

    expect(reply).toBe('Rest first.');
    expect(streamUrl).toBe('https://api.anthropic.com/v1/sessions/sesn_1/events/stream?event_deltas%5B%5D=agent.message');
    expect(seen).toEqual([
      { step: 'Sending your pages' },
      { step: 'Starting your agent' },
      { step: 'Your agent is reading' },
      { step: 'Reading its memory' },
      { step: 'Writing its reply', text: 'Rest ' },
      { step: 'Writing its reply', text: 'Rest first.' },
    ]);
    // One history read, straight away: the stream had already seen the end.
    expect(calls.filter(c => c.method === 'GET')).toHaveLength(1);
  });

  it('polls the history when the stream will not open', async () => {
    fakeApi([
      { id: 'file_q' },
      { id: 'sesn_1' },
      {},
      { data: [{ id: 'e3', type: 'agent.message', content: [{ type: 'text', text: 'Polled.' }] }, { id: 'e4', type: 'session.status_idle' }] },
    ]);
    const openStream: OpenStream = () => {
      const failed = Promise.reject(new Error('network request failed'));
      failed.catch(() => {});
      return { opened: failed, done: failed, close: () => {} };
    };
    expect(await askAgent('sk-test', SETTINGS, { lassoPngPath: '/p/q.png' }, { openStream, pollMs: 1 })).toBe('Polled.');
  });

  it('tells the agent where each page is', () => {
    expect(questionText({ lassoPngPath: '/q', pagePngPath: '/p', nearby: [{ pngPath: '/n', name: 'p4.png', label: 'p. 4, after the question' }] })).toBe([
      'My handwritten question is the image at /mnt/session/uploads/question.png. Please answer it.',
      'The whole page it is on, for context: /mnt/session/uploads/page.png.',
      'Nearby pages, for context if they help:',
      '- /mnt/session/uploads/p4.png: p. 4, after the question',
      '',
      PANEL_NOTE,
    ].join('\n'));
  });
});

describe('runTurn (a follow-up in the same conversation)', () => {
  it('answers with this turn only, ignoring the earlier reply in the history', async () => {
    const calls = fakeApi([
      {},
      {
        data: [
          { id: 'e1', type: 'user.message', content: [{ type: 'text', text: 'first' }] },
          { id: 'e2', type: 'agent.message', content: [{ type: 'text', text: 'First answer.' }] },
          { id: 'e3', type: 'session.status_idle', stop_reason: { type: 'end_turn' } },
          { id: 'e4', type: 'user.message', content: [{ type: 'text', text: 'Which five?' }] },
          { id: 'e5', type: 'session.status_running' },
        ],
      },
      {
        data: [
          { id: 'e1', type: 'user.message', content: [{ type: 'text', text: 'first' }] },
          { id: 'e2', type: 'agent.message', content: [{ type: 'text', text: 'First answer.' }] },
          { id: 'e3', type: 'session.status_idle', stop_reason: { type: 'end_turn' } },
          { id: 'e4', type: 'user.message', content: [{ type: 'text', text: 'Which five?' }] },
          { id: 'e5', type: 'session.status_running' },
          { id: 'e6', type: 'agent.message', content: [{ type: 'text', text: 'Start with your teammates.' }] },
          { id: 'e7', type: 'session.status_idle', stop_reason: { type: 'end_turn' } },
        ],
      },
    ]);
    const reply = await runTurn('sk-test', 'sesn_1', 'Which five?', { pollMs: 1 });
    expect(reply).toBe('Start with your teammates.');
    expect(calls[0].body).toEqual({ events: [{ type: 'user.message', content: [{ type: 'text', text: 'Which five?' }] }] });
  });

  it('starts a session labelled with where on paper it came from', async () => {
    const calls = fakeApi([{ id: 'file_q' }, { id: 'sesn_9' }]);
    const id = await startSession('sk-test', SETTINGS, [{ pngPath: '/p/q.png', name: 'question.png' }], {
      title: 'Daily p. 3',
      metadata: { app: 'ask-agent', file: '/Note/Daily.note', page: '2', kind: 'note' },
    });
    expect(id).toBe('sesn_9');
    expect(calls[1].body).toMatchObject({ title: 'Daily p. 3', metadata: { app: 'ask-agent', page: '2' } });
  });
});
