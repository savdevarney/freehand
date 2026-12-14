import { z } from 'zod';
import { SseParser } from '../net/sse';
import { type OpenStream, type StreamHandle, within } from '../net/stream';
import { PANEL_NOTE } from '../domain/conversations';
import type { Tool, ToolOutput, Tools } from './askClaude';
import { describeMcpToolUse, describeToolUse, type OnProgress } from './progress';

/**
 * One question to a Claude Managed Agent: upload the lassoed
 * question and the pages around it as files, start a session with the agent's memory
 * attached, send the question, and wait until the agent is idle. The agent's own prompt
 * and memory decide how it answers; this file only carries the question there and back.
 *
 * While it waits, the session's event stream shows each step the agent takes and its
 * reply as it writes. The finished answer always comes from the event history, so a
 * stream that drops (or a device where streaming doesn't work) only loses the live view:
 * without a stream, it polls the history instead.
 *
 * Plain fetch and XHR, not the SDK: the SDK's streaming doesn't run on the Supernote's
 * Hermes engine.
 */

export type AgentSettings = {
  agentId: string;
  environmentId: string;
  /** Memory stores to attach, read-write so the agent can keep its own notes. */
  memoryStoreIds: string[];
  /**
   * Vaults holding the credentials the agent's tools use (an MCP server's token, say).
   * Only the IDs travel; the secrets stay with Anthropic.
   */
  vaultIds: string[];
};

export const agentSettingsSchema = z.object({
  agentId: z.string().startsWith('agent_'),
  environmentId: z.string().startsWith('env_'),
  memoryStoreIds: z.array(z.string().startsWith('memstore_')).default([]),
  vaultIds: z.array(z.string().startsWith('vlt_')).default([]),
});

/** A page sent for context: the file on the device, its name in the session, and what it is. */
export type AgentPicture = { pngPath: string; name: string; label: string };

export type AgentQuestion = { lassoPngPath: string; pagePngPath?: string; nearby?: AgentPicture[] };

export type AgentOptions = {
  onProgress?: OnProgress;
  /** How to read the live event stream; without it, the history is polled. */
  openStream?: OpenStream;
  pollMs?: number;
  /**
   * Tools the plugin runs on the tablet when the agent calls them (a session started with
   * them); without it, the agent's calls to them are left unanswered.
   */
  tools?: Tools;
  /** How long to wait for the reply; the default depends on whether tools came with it. */
  timeoutMs?: number;
};

export class AgentError extends Error {}

export const API = 'https://api.anthropic.com/v1';
export const UPLOADS = '/mnt/session/uploads';
const POLL_MS = 1500;
const TIMEOUT_MS = 3 * 60_000;
/** Reading pages on the tablet takes a while, so an answer that uses the tools gets longer. */
const TOOLS_TIMEOUT_MS = 8 * 60_000;
const STREAM_OPEN_MS = 8_000;

export const headers = (apiKey: string): Record<string, string> => ({
  'x-api-key': apiKey,
  'anthropic-version': '2026-10-21',
  'anthropic-beta': 'managed-agents-2026-04-01',
});

export async function json(response: Response, step: string): Promise<unknown> {
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = z.object({ error: z.object({ message: z.string() }) }).safeParse(body);
    throw new AgentError(`${step}: HTTP ${response.status}${message.success ? `: ${message.data.error.message}` : ''}`);
  }
  return body;
}

const idOf = (body: unknown, step: string) => {
  const parsed = z.object({ id: z.string() }).safeParse(body);
  if (!parsed.success) {
    throw new AgentError(`${step}: unexpected response`);
  }
  return parsed.data.id;
};

/** Uploads a PNG from the device; React Native's FormData sends a file by its uri. */
async function upload(apiKey: string, path: string, name: string): Promise<string> {
  const form = new FormData();
  form.append('file', { uri: `file://${path}`, type: 'image/png', name } as unknown as Blob);
  const response = await fetch(`${API}/files`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2026-10-21' },
    body: form,
  });
  return idOf(await json(response, `upload ${name}`), `upload ${name}`);
}

const eventSchema = z.object({
  id: z.string(),
  type: z.string(),
  name: z.string().optional(),
  input: z.unknown().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  stop_reason: z.object({ type: z.string() }).optional(),
  evaluated_permission: z.string().optional(),
  error: z.object({ message: z.string().optional() }).passthrough().optional(),
});
type AgentEvent = z.infer<typeof eventSchema>;
const eventList = z.object({ data: z.array(eventSchema) });

// The stream's live previews of a message being written (never in the history).
const previewStart = z.object({ type: z.literal('event_start'), event: z.object({ id: z.string(), type: z.string() }) });
const previewDelta = z.object({
  type: z.literal('event_delta'),
  event_id: z.string(),
  delta: z.object({ content: z.object({ text: z.string().optional() }).optional() }),
});

const textOf = (event: AgentEvent) =>
  (event.content ?? []).filter(b => b.type === 'text').map(b => b.text ?? '').join('\n').trim();

// session.error is not an end: a tool's sign-in failing (an MCP server, say) is reported
// that way while the agent carries on and answers without it.
// Idle waiting on a tool result is not an end either: the agent carries on once it has it.
const isEnd = (event: AgentEvent) =>
  (event.type === 'session.status_idle' && event.stop_reason?.type !== 'requires_action') || event.type === 'session.status_terminated';

/**
 * Turns events (from the stream or the history, in any mix, each seen once) into
 * progress lines, and notices when the agent is done.
 */
class Watcher {
  private seen = new Set<string>();
  private previews = new Map<string, string>();
  ended = false;
  /** An end only counts once this turn has started: the stream opens on an idle session. */
  private active = false;
  private onEnd: () => void = () => {};
  readonly endSeen = new Promise<void>(resolve => { this.onEnd = resolve; });

  private lastText = '';

  constructor(
    private readonly onProgress: OnProgress,
    private readonly onToolCall: (event: AgentEvent) => void = () => {},
    private readonly describe?: Tools['describe'],
  ) {}

  private showText(text: string) {
    // The history repeats a message the stream already showed; only new text redraws.
    if (text !== this.lastText) {
      this.lastText = text;
      this.onProgress({ step: 'Writing its reply', text });
    }
  }

  /** Lets an event through again, so a call whose answer didn't arrive is answered again. */
  forget(id: string) {
    this.seen.delete(id);
  }

  take(raw: unknown) {
    const start = previewStart.safeParse(raw);
    if (start.success) {
      if (start.data.event.type === 'agent.message') {
        this.previews.set(start.data.event.id, '');
      }
      return;
    }
    const delta = previewDelta.safeParse(raw);
    if (delta.success) {
      const text = (this.previews.get(delta.data.event_id) ?? '') + (delta.data.delta.content?.text ?? '');
      this.previews.set(delta.data.event_id, text);
      this.showText(text);
      return;
    }
    const event = eventSchema.safeParse(raw);
    if (!event.success || this.seen.has(event.data.id)) {
      return;
    }
    this.seen.add(event.data.id);
    const e = event.data;
    if (e.type === 'session.status_running' || e.type.startsWith('agent.')) {
      this.active = true;
    }
    if (e.type === 'agent.custom_tool_use') {
      if (this.describe) {
        this.onProgress({ step: this.describe(e.name ?? '', e.input) });
      }
      this.onToolCall(e);
    } else if (e.type === 'agent.tool_use') {
      this.onProgress({ step: describeToolUse(e.name ?? '', e.input) });
      this.onToolCall(e);
    } else if (e.type === 'agent.mcp_tool_use') {
      this.onProgress({ step: describeMcpToolUse(e.name ?? '', e.input) });
      this.onToolCall(e);
    } else if (e.type === 'agent.thinking') {
      this.onProgress({ step: 'Thinking' });
    } else if (e.type === 'agent.message') {
      this.previews.delete(e.id);
      this.showText(textOf(e));
    } else if (isEnd(e) && this.active && !this.ended) {
      this.ended = true;
      this.onEnd();
    }
  }
}

/** The events since the latest question: a follow-up's history also holds the earlier turns. */
function thisTurn(events: AgentEvent[]): AgentEvent[] {
  let last = -1;
  events.forEach((e, i) => {
    if (e.type === 'user.message') {
      last = i;
    }
  });
  return last >= 0 ? events.slice(last + 1) : events;
}

/** The answer, once the history shows the agent idle; undefined while it is still working. */
function answerFrom(all: AgentEvent[]): string | undefined {
  const events = thisTurn(all);
  const errors = events.filter(e => e.type === 'session.error').map(e => e.error?.message ?? 'session.error');
  const because = errors.length > 0 ? ` (${errors[errors.length - 1]})` : '';
  if (events.some(e => e.type === 'session.status_terminated')) {
    throw new AgentError(`the agent's session ended${because}`);
  }
  // The latest idle: one waiting on a tool result comes before the answer.
  const idle = events.filter(e => e.type === 'session.status_idle').pop();
  if (!idle || idle.stop_reason?.type === 'requires_action') {
    return undefined;
  }
  if (idle.stop_reason && idle.stop_reason.type !== 'end_turn') {
    throw new AgentError(`the agent stopped: ${idle.stop_reason.type}${because}`);
  }
  // The last message is the answer; earlier ones may be "let me look" along the way.
  const messages = events.filter(e => e.type === 'agent.message');
  const reply = messages.length > 0 ? textOf(messages[messages.length - 1]) : '';
  if (!reply) {
    throw new AgentError(`the agent finished without a reply${because}`);
  }
  return reply;
}

/** Tells the agent where everything is, in the order it should look. */
export function questionText(question: AgentQuestion): string {
  const lines = [`My handwritten question is the image at ${UPLOADS}/question.png. Please answer it.`];
  if (question.pagePngPath) {
    lines.push(`The whole page it is on, for context: ${UPLOADS}/page.png.`);
  }
  if (question.nearby && question.nearby.length > 0) {
    lines.push('Nearby pages, for context if they help:');
    for (const picture of question.nearby) {
      lines.push(`- ${UPLOADS}/${picture.name}: ${picture.label}`);
    }
  }
  lines.push('', PANEL_NOTE);
  return lines.join('\n');
}

export type SessionLabel = { title?: string; metadata?: Record<string, string> };

/** A session's start: its id, and why the notebook tools couldn't come with it, if they couldn't. */
export type StartedSession = { id: string; toolsMissing?: string };

const storedAgent = z.object({ version: z.number(), tools: z.array(z.record(z.string(), z.unknown())).default([]) });

/**
 * The agent's own tools plus the plugin's, for one session. A session's tool list
 * replaces the agent's in full, so the agent's are read and kept; the agent itself is
 * not changed and gets no new version.
 */
async function agentWithTools(apiKey: string, agentId: string, tools: Tool[]): Promise<unknown> {
  const agent = storedAgent.safeParse(await json(await fetch(`${API}/agents/${agentId}`, { headers: headers(apiKey) }), 'read agent'));
  if (!agent.success) {
    throw new AgentError('read agent: unexpected response');
  }
  const ours = new Set(tools.map(t => t.name));
  const kept = agent.data.tools.filter(t => !(t.type === 'custom' && typeof t.name === 'string' && ours.has(t.name)));
  return {
    type: 'agent_with_overrides',
    id: agentId,
    version: agent.data.version,
    // Read-only tools on the person's own notebook, so they run without asking.
    tools: [...kept, ...tools.map(t => ({ type: 'custom', ...t, permission_policy: { type: 'always_allow' } }))],
  };
}

/** Uploads the pictures and starts a session of the agent with them mounted; returns its id. */
export async function startSession(
  apiKey: string,
  settings: AgentSettings,
  pictures: Array<{ pngPath: string; name: string }>,
  label: SessionLabel = {},
  tools: Tool[] = [],
): Promise<StartedSession> {
  // In parallel: on the device each upload is mostly waiting on the network.
  const fileIds = await Promise.all(pictures.map(p => upload(apiKey, p.pngPath, p.name)));
  const resources: unknown[] = pictures.map((p, i) => ({ type: 'file', file_id: fileIds[i], mount_path: `/${p.name}` }));
  for (const id of settings.memoryStoreIds) {
    resources.push({ type: 'memory_store', memory_store_id: id, access: 'read_write' });
  }
  const create = async (agent: unknown) =>
    idOf(
      await json(
        await fetch(`${API}/sessions`, {
          method: 'POST',
          headers: { ...headers(apiKey), 'content-type': 'application/json' },
          body: JSON.stringify({
            agent,
            environment_id: settings.environmentId,
      ...(label.title ? { title: label.title } : {}),
      ...(label.metadata ? { metadata: label.metadata } : {}),
      resources,
            ...(settings.vaultIds.length > 0 ? { vault_ids: settings.vaultIds } : {}),
          }),
        }),
        'start session',
      ),
      'start session',
    );
  if (tools.length === 0) {
    return { id: await create(settings.agentId) };
  }
  // Without the tools the agent still answers from the pictures, so a failure here only drops them.
  try {
    return { id: await create(await agentWithTools(apiKey, settings.agentId, tools)) };
  } catch (error) {
    return { id: await create(settings.agentId), toolsMissing: error instanceof Error ? error.message : String(error) };
  }
}

const postEvents = (apiKey: string, sessionId: string, events: unknown[]) =>
  fetch(`${API}/sessions/${sessionId}/events`, {
    method: 'POST',
    headers: { ...headers(apiKey), 'content-type': 'application/json' },
    body: JSON.stringify({ events }),
  });

/** What the agent is told when one of its tools wants approval: nobody can give it from the tablet. */
export const CANT_APPROVE = 'This tool needs approval, and approval cannot be given from the tablet. Carry on without it, and say what you would have used it for.';

/** Sends a tool's result; a picture the session won't take goes again as words saying so. */
async function sendToolResult(apiKey: string, sessionId: string, callId: string, output: ToolOutput): Promise<void> {
  const post = (content: unknown, isError: boolean) =>
    postEvents(apiKey, sessionId, [{ type: 'user.custom_tool_result', custom_tool_use_id: callId, content, is_error: isError }]);
  const content = typeof output.content === 'string' ? [{ type: 'text', text: output.content || '(no output)' }] : output.content;
  const response = await post(content, output.isError === true);
  if (response.ok || typeof output.content === 'string') {
    await json(response, 'send tool result');
    return;
  }
  const refused = await json(response, 'send picture').then(() => '', (error: unknown) => (error instanceof Error ? error.message : String(error)));
  await json(await post([{ type: 'text', text: `The picture could not be sent to you (${refused}).` }], true), 'send tool result');
}

/**
 * One turn of a conversation: sends a message to the session and waits for the agent to
 * finish answering it. The first question and every follow-up go through here.
 */
export async function runTurn(apiKey: string, sessionId: string, text: string, options: AgentOptions = {}): Promise<string> {
  const progress = options.onProgress ?? (() => {});
  const pollMs = options.pollMs ?? POLL_MS;

  const tools = options.tools;
  const timeoutMs = options.timeoutMs ?? (tools ? TOOLS_TIMEOUT_MS : TIMEOUT_MS);
  // Each call is answered once, one at a time: the tablet reads one page at a time anyway.
  const answered = new Set<string>();
  let running: Promise<void> = Promise.resolve();
  // A send that fails stops waiting on the stream, so the history is read and the call answered again.
  let lookAgain: () => void = () => {};
  const sendFailed = new Promise<void>(resolve => { lookAgain = resolve; });
  const tries = async (send: () => Promise<unknown>) => {
    for (let attempt = 1; ; attempt++) {
      try {
        await send();
        return true;
      } catch {
        if (attempt === 3) {
          return false;
        }
        await new Promise(resolve => setTimeout(resolve, pollMs * attempt));
      }
    }
  };
  const answer = (event: AgentEvent, work: () => Promise<boolean>) => {
    answered.add(event.id);
    running = running.then(async () => {
      if (!(await work())) {
        answered.delete(event.id);
        watcher.forget(event.id);
        lookAgain();
      }
    });
  };
  const onToolCall = (event: AgentEvent) => {
    if (answered.has(event.id)) {
      return;
    }
    if (event.evaluated_permission === 'ask') {
      // Left unanswered, the session would wait for approval and take no more questions.
      const deny = { type: 'user.tool_confirmation', tool_use_id: event.id, result: 'deny', deny_message: CANT_APPROVE };
      answer(event, () => tries(async () => json(await postEvents(apiKey, sessionId, [deny]), 'answer approval')));
      return;
    }
    // Only the plugin's own tools run here, and only when the server allowed it (custom tools may say nothing).
    if (event.type !== 'agent.custom_tool_use' || !tools || (event.evaluated_permission !== undefined && event.evaluated_permission !== 'allow')) {
      return;
    }
    answer(event, async () => {
      let output: ToolOutput;
      try {
        output = await tools.run(event.name ?? '', event.input ?? {});
      } catch (error) {
        output = { content: `The tool failed: ${error instanceof Error ? error.message : String(error)}`, isError: true };
      }
      return tries(() => sendToolResult(apiKey, sessionId, event.id, output));
    });
  };
  const watcher = new Watcher(progress, onToolCall, tools?.describe);
  // The stream has no replay, so it opens before the question goes in.
  let stream: StreamHandle | undefined;
  if (options.openStream) {
    const parser = new SseParser();
    try {
      stream = options.openStream(
        {
          url: `${API}/sessions/${sessionId}/events/stream?event_deltas%5B%5D=agent.message`,
          method: 'GET',
          headers: { ...headers(apiKey), accept: 'text/event-stream' },
        },
        chunk => {
          for (const data of parser.push(chunk)) {
            try {
              watcher.take(JSON.parse(data));
            } catch {
              // A message that isn't JSON is a keep-alive or something new; skip it.
            }
          }
        },
      );
      await within(stream.opened, STREAM_OPEN_MS, 'opening the stream');
    } catch {
      stream?.close();
      stream = undefined;
    }
  }

  await json(await postEvents(apiKey, sessionId, [{ type: 'user.message', content: [{ type: 'text', text }] }]), 'send question');
  progress({ step: 'Your agent is reading' });

  const started = Date.now();
  if (stream) {
    // Until the agent is done, the stream drops, or time runs out; any of them, then the history.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      watcher.endSeen,
      sendFailed,
      stream.done.catch(() => {}),
      new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
    clearTimeout(timer);
    stream.close();
  }

  // Straight to the history when the stream already saw the end; after that, a pause each time.
  let wait = !watcher.ended;
  while (Date.now() - started < timeoutMs) {
    if (wait) {
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
    wait = true;
    const list = eventList.safeParse(await json(await fetch(`${API}/sessions/${sessionId}/events`, { headers: headers(apiKey) }), 'read events'));
    if (!list.success) {
      throw new AgentError('read events: unexpected response');
    }
    thisTurn(list.data.data).forEach(e => watcher.take(e));
    await running;
    const reply = answerFrom(list.data.data);
    if (reply !== undefined) {
      return reply;
    }
  }
  // Stop the agent, so the session doesn't keep running (and billing) with nobody waiting,
  // and is ready for a follow-up. Best effort: the question has failed either way.
  await postEvents(apiKey, sessionId, [{ type: 'user.interrupt' }]).catch(() => {});
  throw new AgentError(`no reply after ${timeoutMs / 60_000} minutes`);
}

export async function askAgent(apiKey: string, settings: AgentSettings, question: AgentQuestion, options: AgentOptions = {}): Promise<string> {
  const progress = options.onProgress ?? (() => {});
  progress({ step: 'Sending your pages' });
  const pictures = [
    { pngPath: question.lassoPngPath, name: 'question.png' },
    ...(question.pagePngPath ? [{ pngPath: question.pagePngPath, name: 'page.png' }] : []),
    ...(question.nearby ?? []),
  ];
  progress({ step: 'Starting your agent' });
  const { id } = await startSession(apiKey, settings, pictures);
  return runTurn(apiKey, id, questionText(question), options);
}
