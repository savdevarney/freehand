import { z } from 'zod';
import { SseParser } from '../net/sse';
import type { OpenStream } from '../net/stream';
import type { OnProgress } from './progress';

/**
 * A conversation with Claude through the Messages API (the "Claude API" setting). The API
 * keeps no history, so every request carries the whole conversation; the plugin keeps
 * the turns itself.
 *
 * With a stream opener, the reply streams in so the screen can show it as it is
 * written; if streaming fails, the same request goes again without it. Plain fetch and
 * XHR on purpose, not the Anthropic TypeScript SDK: the plugin runs on React Native's
 * Hermes engine, which lacks stream APIs the SDK relies on.
 *
 * With tools, a reply can be a request to run one: the plugin runs it on the device,
 * sends the result back, and asks again, until Claude answers in words.
 */

export const DEFAULT_MODEL = 'claude-opus-5-5';
const API_URL = 'https://api.anthropic.com/v1/messages';

/** A content block of a message: text, or a PNG sent inline. */
export type Block = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/png'; data: string } };
/** Any content block, including the ones Claude sends that go back to it unchanged. */
export type AnyBlock = { type: string; [key: string]: unknown };
export type ChatMessage = { role: 'user' | 'assistant'; content: string | AnyBlock[] };
/** One request: the whole conversation so far, since the Messages API keeps no history. */
export type Chat = { model: string; system: string; messages: ChatMessage[] };

export const pngBlock = (data: string): Block => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } });
export const textBlock = (text: string): Block => ({ type: 'text', text });

/** A tool Claude may call, as the Messages API takes it. */
export type Tool = { name: string; description: string; input_schema: Record<string, unknown> };
export type ToolOutput = { content: string | Block[]; isError?: boolean };
/** The tools offered with a conversation, and how the plugin runs them. */
export type Tools = {
  list: Tool[];
  run: (name: string, input: unknown) => Promise<ToolOutput>;
  /** One line for the screen while the tool runs. */
  describe: (name: string, input: unknown) => string;
};

/** What the requests behind one answer added up to. */
export type Usage = { requests: number; input: number; cached: number; output: number };
export type Answer = { text: string; model: string; usage?: Usage };

export type ClaudeOptions = { onProgress?: OnProgress; openStream?: OpenStream; tools?: Tools };

export class ClaudeError extends Error {}

/** How many times in one answer Claude's tool calls are run; after that they are turned down. */
export const TOOL_ROUNDS = 8;
/** Two more requests for Claude to answer once its calls are turned down; then the ask fails. */
const LAST_ROUND = TOOL_ROUNDS + 2;

const anyBlock = z.object({ type: z.string() }).passthrough();
const usageSchema = z
  .object({
    input_tokens: z.number().nullish(),
    cache_creation_input_tokens: z.number().nullish(),
    cache_read_input_tokens: z.number().nullish(),
    output_tokens: z.number().nullish(),
  })
  .passthrough();
type ApiUsage = z.infer<typeof usageSchema>;

const responseSchema = z.object({
  model: z.string(),
  stop_reason: z.string().nullable(),
  content: z.array(anyBlock),
  usage: usageSchema.optional(),
});

const errorSchema = z.object({ error: z.object({ message: z.string() }) });

/** One reply from the API: words, or a request to run tools. */
type Turn = { model: string; stopReason: string | null; content: AnyBlock[]; usage: ApiUsage; invalid: Map<string, string> };

function requestBody(chat: Chat, stream: boolean, tools?: Tools): string {
  return JSON.stringify({
    model: chat.model,
    max_tokens: 4096,
    // Low effort keeps an answer to seconds; raise it for deeper answers.
    output_config: { effort: 'low' },
    fallbacks: 'default',
    system: chat.system,
    messages: chat.messages,
    stream,
    // Each tool call sends the conversation again; caching makes what was already sent cheap.
    ...(tools ? { tools: tools.list, cache_control: { type: 'ephemeral' } } : {}),
  });
}

const requestHeaders = (apiKey: string): Record<string, string> => ({
  'x-api-key': apiKey,
  'anthropic-version': '2023-06-01',
  // If Opus declines on a safety classifier, the API retries on a fallback model in the same call.
  'anthropic-beta': 'server-side-fallback-2026-07-01',
  'content-type': 'application/json',
});

const textOf = (content: AnyBlock[]) =>
  content
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('\n');

function finish(text: string, model: string, usage: Usage): Answer {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new ClaudeError('the reply came back empty');
  }
  return { text: trimmed, model, usage };
}

async function askOnce(apiKey: string, chat: Chat, tools?: Tools): Promise<Turn> {
  const response = await fetch(API_URL, { method: 'POST', headers: requestHeaders(apiKey), body: requestBody(chat, false, tools) });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const parsed = errorSchema.safeParse(body);
    throw new ClaudeError(`HTTP ${response.status}: ${parsed.success ? parsed.data.error.message : 'no details'}`);
  }
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) {
    throw new ClaudeError('unexpected response from the Claude API');
  }
  return { model: parsed.data.model, stopReason: parsed.data.stop_reason, content: parsed.data.content, usage: parsed.data.usage ?? {}, invalid: new Map() };
}

// The Messages API stream events this needs; everything else is skipped.
const streamEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message_start'), message: z.object({ model: z.string(), usage: usageSchema.optional() }) }),
  z.object({ type: z.literal('content_block_start'), index: z.number().optional(), content_block: anyBlock }),
  z.object({
    type: z.literal('content_block_delta'),
    index: z.number().optional(),
    delta: z.object({
      type: z.string(),
      text: z.string().optional(),
      partial_json: z.string().optional(),
      thinking: z.string().optional(),
      signature: z.string().optional(),
    }),
  }),
  z.object({ type: z.literal('content_block_stop'), index: z.number().optional() }),
  z.object({ type: z.literal('message_delta'), delta: z.object({ stop_reason: z.string().nullable().optional() }), usage: usageSchema.optional() }),
  z.object({ type: z.literal('error'), error: z.object({ message: z.string() }) }),
]);

async function askStreaming(apiKey: string, chat: Chat, openStream: OpenStream, onProgress: OnProgress, tools?: Tools): Promise<Turn> {
  const parser = new SseParser();
  let model = chat.model;
  // The reply's blocks as they are put together, by their place in it.
  const blocks: AnyBlock[] = [];
  const toolJson = new Map<number, string>();
  const invalid = new Map<string, string>();
  let usage: ApiUsage = {};
  let stopReason: string | null = null;
  let failure: string | undefined;
  const stream = openStream({ url: API_URL, method: 'POST', headers: requestHeaders(apiKey), body: requestBody(chat, true, tools) }, chunk => {
    for (const data of parser.push(chunk)) {
      let raw: unknown;
      try {
        raw = JSON.parse(data);
      } catch {
        continue;
      }
      const event = streamEvent.safeParse(raw);
      if (!event.success) {
        continue;
      }
      const e = event.data;
      if (e.type === 'message_start') {
        model = e.message.model;
        usage = { ...usage, ...e.message.usage };
      } else if (e.type === 'content_block_start') {
        blocks[e.index ?? 0] = { ...e.content_block };
      } else if (e.type === 'content_block_delta') {
        const index = e.index ?? 0;
        const d = e.delta;
        if (d.type === 'text_delta') {
          const block = (blocks[index] ??= { type: 'text', text: '' });
          block.text = `${typeof block.text === 'string' ? block.text : ''}${d.text ?? ''}`;
          onProgress({ step: 'Writing its reply', text: textOf(blocks.filter(Boolean)) });
        } else if (d.type === 'input_json_delta') {
          toolJson.set(index, `${toolJson.get(index) ?? ''}${d.partial_json ?? ''}`);
        } else if (d.type === 'thinking_delta' && blocks[index]) {
          // Claude's own notes go back to it exactly as they came, so they are kept whole.
          blocks[index].thinking = `${typeof blocks[index].thinking === 'string' ? blocks[index].thinking : ''}${d.thinking ?? ''}`;
        } else if (d.type === 'signature_delta' && blocks[index]) {
          blocks[index].signature = d.signature ?? '';
        }
      } else if (e.type === 'content_block_stop') {
        const index = e.index ?? 0;
        const block = blocks[index];
        if (block?.type === 'tool_use' && toolJson.has(index)) {
          const json = toolJson.get(index) ?? '';
          try {
            const input: unknown = json.trim() ? JSON.parse(json) : {};
            block.input = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
          } catch {
            block.input = {};
            invalid.set(String(block.id), json);
          }
        }
      } else if (e.type === 'message_delta') {
        if (e.delta.stop_reason !== undefined) {
          stopReason = e.delta.stop_reason;
        }
        usage = { ...usage, ...e.usage };
      } else if (e.type === 'error') {
        failure = e.error.message;
      }
    }
  });
  await stream.done;
  if (failure) {
    throw new ClaudeError(failure);
  }
  if (stopReason === null) {
    throw new ClaudeError('the stream ended before the reply did');
  }
  return { model, stopReason, content: blocks.filter(Boolean), usage, invalid };
}

class Declined extends ClaudeError {}

/** One request and its reply, streamed when it can be. */
async function oneTurn(apiKey: string, chat: Chat, options: ClaudeOptions, onProgress: OnProgress): Promise<Turn> {
  let turn: Turn | undefined;
  if (options.openStream) {
    try {
      turn = await askStreaming(apiKey, chat, options.openStream, onProgress, options.tools);
    } catch {
      onProgress({ step: 'Asking Claude again, without streaming' });
    }
  }
  turn ??= await askOnce(apiKey, chat, options.tools);
  // A refusal is an answer, not a streaming problem, and its tool calls are never run.
  if (turn.stopReason === 'refusal') {
    throw new Declined('Claude declined to answer this one.');
  }
  return turn;
}

/**
 * The reply's blocks as they go back with the next request. When the API switched to its
 * fallback model part-way, only the words from before the switch go back; the switch
 * marker and everything after it go back as they came.
 */
export function blocksToSendBack(content: AnyBlock[]): AnyBlock[] {
  const switched = content.map(block => block.type).lastIndexOf('fallback');
  return switched < 0 ? content : content.filter((block, i) => i >= switched || block.type === 'text');
}

type ToolCall = AnyBlock & { type: 'tool_use'; id: string; name: string };
const isToolCall = (block: AnyBlock): block is ToolCall => block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string';

async function runTool(tools: Tools, call: ToolCall, invalidJson: string | undefined): Promise<ToolOutput> {
  if (invalidJson !== undefined) {
    return { content: JSON.stringify({ INVALID_JSON: invalidJson }), isError: true };
  }
  try {
    return await tools.run(call.name, call.input);
  } catch (error) {
    return { content: error instanceof Error ? error.message : String(error), isError: true };
  }
}

function addUsage(total: Usage, turn: ApiUsage): Usage {
  const fresh = turn.input_tokens ?? 0;
  const written = turn.cache_creation_input_tokens ?? 0;
  const read = turn.cache_read_input_tokens ?? 0;
  return {
    requests: total.requests + 1,
    input: total.input + fresh + written + read,
    cached: total.cached + read,
    output: total.output + (turn.output_tokens ?? 0),
  };
}

/** Sends the conversation and returns Claude's next reply, running any tools it calls on the way. */
export async function chatClaude(apiKey: string, chat: Chat, options: ClaudeOptions = {}): Promise<Answer> {
  const onProgress = options.onProgress ?? (() => {});
  const tools = options.tools;
  const messages = [...chat.messages];
  let usage: Usage = { requests: 0, input: 0, cached: 0, output: 0 };
  onProgress({ step: 'Asking Claude' });
  for (let round = 0; ; round++) {
    const turn = await oneTurn(apiKey, { ...chat, messages }, options, onProgress);
    usage = addUsage(usage, turn.usage);
    const content = blocksToSendBack(turn.content);
    const calls = tools && turn.stopReason === 'tool_use' ? content.filter(isToolCall) : [];
    if (!tools || calls.length === 0) {
      return finish(textOf(turn.content), turn.model, usage);
    }
    if (round >= LAST_ROUND) {
      throw new ClaudeError('Claude kept looking things up without answering');
    }
    const results: AnyBlock[] = [];
    for (const call of calls) {
      let output: ToolOutput;
      if (round < TOOL_ROUNDS) {
        onProgress({ step: tools.describe(call.name, call.input) });
        output = await runTool(tools, call, turn.invalid.get(call.id));
      } else {
        output = { content: 'That is enough looking for one question. Answer now with what you have.', isError: true };
      }
      results.push({ type: 'tool_result', tool_use_id: call.id, content: output.content, ...(output.isError ? { is_error: true } : {}) });
    }
    messages.push({ role: 'assistant', content }, { role: 'user', content: results });
    onProgress({ step: 'Claude is reading what it asked for' });
  }
}
