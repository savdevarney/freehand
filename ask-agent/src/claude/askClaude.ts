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
 */

export const DEFAULT_MODEL = 'claude-opus-5-5';
const API_URL = 'https://api.anthropic.com/v1/messages';

/** A content block of a message: text, or a PNG sent inline. */
export type Block = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/png'; data: string } };
export type ChatMessage = { role: 'user' | 'assistant'; content: string | Block[] };
/** One request: the whole conversation so far, since the Messages API keeps no history. */
export type Chat = { model: string; system: string; messages: ChatMessage[] };

export const pngBlock = (data: string): Block => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } });
export const textBlock = (text: string): Block => ({ type: 'text', text });

export type Answer = { text: string; model: string };

export type ClaudeOptions = { onProgress?: OnProgress; openStream?: OpenStream };

export class ClaudeError extends Error {}

const responseSchema = z.object({
  model: z.string(),
  stop_reason: z.string().nullable(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

const errorSchema = z.object({ error: z.object({ message: z.string() }) });

function requestBody(chat: Chat, stream: boolean): string {
  return JSON.stringify({
    model: chat.model,
    max_tokens: 4096,
    // Low effort keeps an answer to seconds; raise it for deeper answers.
    output_config: { effort: 'low' },
    fallbacks: 'default',
    system: chat.system,
    messages: chat.messages,
    stream,
  });
}

const requestHeaders = (apiKey: string): Record<string, string> => ({
  'x-api-key': apiKey,
  'anthropic-version': '2023-06-01',
  // If Opus declines on a safety classifier, the API retries on a fallback model in the same call.
  'anthropic-beta': 'server-side-fallback-2026-07-01',
  'content-type': 'application/json',
});

function finish(text: string, model: string, stopReason: string | null): Answer {
  if (stopReason === 'refusal') {
    throw new ClaudeError('Claude declined to answer this one.');
  }
  const trimmed = text.trim();
  if (!trimmed) {
    throw new ClaudeError('the reply came back empty');
  }
  return { text: trimmed, model };
}

async function askOnce(apiKey: string, chat: Chat): Promise<Answer> {
  const response = await fetch(API_URL, { method: 'POST', headers: requestHeaders(apiKey), body: requestBody(chat, false) });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const parsed = errorSchema.safeParse(body);
    throw new ClaudeError(`HTTP ${response.status}: ${parsed.success ? parsed.data.error.message : 'no details'}`);
  }
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) {
    throw new ClaudeError('unexpected response from the Claude API');
  }
  const text = parsed.data.content.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n');
  return finish(text, parsed.data.model, parsed.data.stop_reason);
}

// The Messages API stream events this needs; everything else is skipped.
const streamEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message_start'), message: z.object({ model: z.string() }) }),
  z.object({ type: z.literal('content_block_delta'), delta: z.object({ type: z.string(), text: z.string().optional() }) }),
  z.object({ type: z.literal('message_delta'), delta: z.object({ stop_reason: z.string().nullable().optional() }) }),
  z.object({ type: z.literal('error'), error: z.object({ message: z.string() }) }),
]);

async function askStreaming(apiKey: string, chat: Chat, openStream: OpenStream, onProgress: OnProgress): Promise<Answer> {
  const parser = new SseParser();
  let model = chat.model;
  let text = '';
  let stopReason: string | null = null;
  let failure: string | undefined;
  const stream = openStream({ url: API_URL, method: 'POST', headers: requestHeaders(apiKey), body: requestBody(chat, true) }, chunk => {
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
      } else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
        text += e.delta.text ?? '';
        onProgress({ step: 'Writing its reply', text });
      } else if (e.type === 'message_delta' && e.delta.stop_reason !== undefined) {
        stopReason = e.delta.stop_reason;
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
  return finish(text, model, stopReason);
}

/** Sends the conversation and returns Claude's next reply, streamed when it can be. */
export async function chatClaude(apiKey: string, chat: Chat, options: ClaudeOptions = {}): Promise<Answer> {
  const onProgress = options.onProgress ?? (() => {});
  onProgress({ step: 'Asking Claude' });
  if (options.openStream) {
    try {
      return await askStreaming(apiKey, chat, options.openStream, onProgress);
    } catch (error) {
      // A refusal is an answer, not a streaming problem; anything else, try once without the stream.
      if (error instanceof ClaudeError && error.message.startsWith('Claude declined')) {
        throw error;
      }
      onProgress({ step: 'Asking Claude again, without streaming' });
    }
  }
  return askOnce(apiKey, chat);
}
