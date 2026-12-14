import type { OpenStream } from '../net/stream';
import type { AskProgress } from './progress';
import { blocksToSendBack, type Chat, chatClaude, pngBlock, textBlock, type Tools } from './askClaude';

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

    expect(answer).toMatchObject({ text: 'Go for a walk.', model: 'claude-opus-5-5' });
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

/** A stream for one request: each request gets the next reply's events. */
function replies(events: unknown[][]): { openStream: OpenStream; bodies: Record<string, unknown>[] } {
  const bodies: Record<string, unknown>[] = [];
  const openStream: OpenStream = (request, onText) => {
    bodies.push(JSON.parse(request.body ?? '{}'));
    const next = events[Math.min(bodies.length - 1, events.length - 1)];
    return streamOf(next.map(sse))(request, onText);
  };
  return { openStream, bodies };
}

/** Claude thinks, then asks for p. 3. */
const askForPage = (id: string, input = '{"page": 3}') => [
  { type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id, name: 'read_page_text', input: {} } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: input } },
  { type: 'content_block_stop', index: 1 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } },
];

const finalAnswer = [
  { type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000, output_tokens: 0 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Beans.' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 8 } },
];

function fakeTools(run: Tools['run'] = async () => ({ content: 'plant the beans' })): Tools & { runs: unknown[] } {
  const runs: unknown[] = [];
  return {
    runs,
    list: [{ name: 'read_page_text', description: 'Reads a page.', input_schema: { type: 'object' } }],
    run: async (name, input) => {
      runs.push(input);
      return run(name, input);
    },
    describe: () => 'Reading p. 3',
  };
}

describe('chatClaude with tools', () => {
  it('runs the tool, sends back its call unchanged and then the result', async () => {
    const { openStream, bodies } = replies([askForPage('tu_1'), finalAnswer]);
    const tools = fakeTools();

    const answer = await chatClaude('sk-test', QUESTION, { openStream, tools });

    expect(answer).toEqual({ text: 'Beans.', model: 'claude-opus-5-5', usage: { requests: 2, input: 2050, cached: 1000, output: 28 } });
    expect(tools.runs).toEqual([{ page: 3 }]);
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(body.tools).toEqual(tools.list);
      expect(body.cache_control).toEqual({ type: 'ephemeral' });
    }
    const sent = bodies[1].messages as { role: string; content: unknown }[];
    expect(sent.slice(-2)).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: '', signature: 'sig' },
          { type: 'tool_use', id: 'tu_1', name: 'read_page_text', input: { page: 3 } },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'plant the beans' }] },
    ]);
  });

  it('sends no tools when there are none', async () => {
    const { openStream, bodies } = replies([finalAnswer]);
    await chatClaude('sk-test', QUESTION, { openStream });
    expect(bodies[0].tools).toBeUndefined();
    expect(bodies[0].cache_control).toBeUndefined();
  });

  it('turns a failing tool and broken input into error results', async () => {
    const failing = replies([askForPage('tu_1'), finalAnswer]);
    await chatClaude('sk-test', QUESTION, {
      openStream: failing.openStream,
      tools: fakeTools(async () => {
        throw new Error('tablet asleep');
      }),
    });
    const failed = (failing.bodies[1].messages as { content: { is_error?: boolean; content: string }[] }[]).at(-1)?.content[0];
    expect(failed).toMatchObject({ is_error: true });
    expect(failed?.content).toContain('tablet asleep');

    const broken = replies([askForPage('tu_2', '{"page": '), finalAnswer]);
    const tools = fakeTools();
    await chatClaude('sk-test', QUESTION, { openStream: broken.openStream, tools });
    expect(tools.runs).toEqual([]);
    const result = (broken.bodies[1].messages as { content: { is_error?: boolean; content: string }[] }[]).at(-1)?.content[0];
    expect(result).toMatchObject({ is_error: true });
    expect(result?.content).toContain('INVALID_JSON');
  });

  it('stops running tools after 8 rounds and gives up after 11 requests', async () => {
    const { openStream, bodies } = replies([askForPage('tu_loop')]);
    const tools = fakeTools();
    await expect(chatClaude('sk-test', QUESTION, { openStream, tools })).rejects.toThrow('kept looking things up');
    expect(tools.runs).toHaveLength(8);
    expect(bodies).toHaveLength(11);
  });
});

describe('blocksToSendBack', () => {
  it('keeps everything when the model did not switch', () => {
    const content = [{ type: 'thinking' }, { type: 'text' }, { type: 'tool_use' }];
    expect(blocksToSendBack(content)).toEqual(content);
  });

  it('after a fallback, keeps only earlier text, the fallback block and what follows', () => {
    const content = [{ type: 'thinking' }, { type: 'text', text: 'a' }, { type: 'fallback' }, { type: 'thinking' }, { type: 'tool_use' }];
    expect(blocksToSendBack(content)).toEqual([{ type: 'text', text: 'a' }, { type: 'fallback' }, { type: 'thinking' }, { type: 'tool_use' }]);
  });
});
