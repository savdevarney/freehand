import type { OpenStream } from '../net/stream';
import type { AskProgress } from './progress';
import { type Chat, chatClaude, pngBlock, textBlock } from './askClaude';

const sse = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`;

/** A stream that sends these chunks, then ends. */
const streamOf = (chunks: string[]): OpenStream => (_, onText) => {
  chunks.forEach(onText);
  return { opened: Promise.resolve(), done: Promise.resolve(), close: () => {} };
};

const QUESTION: Chat = {
  model: 'claude-opus-5-5',
  system: 'Be brief.',
  messages: [
    { role: 'user', content: [pngBlock('q'), textBlock('Please answer the question I lassoed.')] },
    { role: 'assistant', content: 'Go for a walk.' },
    { role: 'user', content: 'How long?' },
  ],
};

describe('chatClaude', () => {
  it('streams the reply, showing it as it grows', async () => {
    const seen: AskProgress[] = [];
    let body: { stream: boolean; model: string; messages: Chat['messages'] } | undefined;
    const openStream: OpenStream = (request, onText) => {
      body = JSON.parse(request.body ?? '{}');
      return streamOf([
        sse({ type: 'message_start', message: { model: 'claude-opus-5-5' } }),
        sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Go ' } }),
        sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'for a walk.' } }),
        sse({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }),
      ])(request, onText);
    };

    const answer = await chatClaude('sk-test', QUESTION, { openStream, onProgress: p => seen.push(p) });

    expect(answer).toEqual({ text: 'Go for a walk.', model: 'claude-opus-5-5' });
    expect(seen.map(p => p.text)).toEqual([undefined, 'Go ', 'Go for a walk.']);
    expect(body?.stream).toBe(true);
    // The whole conversation goes with each request: the API keeps no history.
    expect(body?.messages.map(m => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(body?.model).toBe('claude-opus-5-5');
  });

  it('asks again without streaming when the stream breaks', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Whole.' }] }),
    })) as unknown as typeof fetch;
    const broken = streamOf([sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hal' } })]);
    expect((await chatClaude('sk-test', QUESTION, { openStream: broken })).text).toBe('Whole.');
  });

  it('does not ask again when Claude declines', async () => {
    global.fetch = jest.fn() as unknown as typeof fetch;
    const declined = streamOf([sse({ type: 'message_delta', delta: { stop_reason: 'refusal' } })]);
    await expect(chatClaude('sk-test', QUESTION, { openStream: declined })).rejects.toThrow('declined');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
