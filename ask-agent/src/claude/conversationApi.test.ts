import { deleteConversation } from './conversationApi';

type Call = { url: string; method: string };

/** Answers each request in order: a number is that HTTP status with an empty body. */
function fakeApi(responses: Array<unknown | number>) {
  const calls: Call[] = [];
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    const next = responses.shift();
    if (typeof next === 'number') {
      return { ok: next < 400, status: next, json: async () => ({}) } as Response;
    }
    return { ok: true, status: 200, json: async () => next } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

describe('deleting a conversation', () => {
  it('deletes the pictures it was sent, then the session', async () => {
    const calls = fakeApi([
      { data: [{ type: 'file', file_id: 'file_q' }, { type: 'memory_store', memory_store_id: 'memstore_1' }, { type: 'file', file_id: 'file_p' }] },
      {},
      404,
      {},
    ]);
    await deleteConversation('sk-test', 'sesn_1');
    expect(calls).toEqual([
      { method: 'GET', url: 'https://api.anthropic.com/v1/sessions/sesn_1/resources' },
      { method: 'DELETE', url: 'https://api.anthropic.com/v1/files/file_q' },
      { method: 'DELETE', url: 'https://api.anthropic.com/v1/files/file_p' },
      { method: 'DELETE', url: 'https://api.anthropic.com/v1/sessions/sesn_1' },
    ]);
  });

  it('counts a conversation already gone as deleted', async () => {
    const calls = fakeApi([404, 404]);
    await deleteConversation('sk-test', 'sesn_1');
    expect(calls.map(c => c.method)).toEqual(['GET', 'DELETE']);
  });
});
