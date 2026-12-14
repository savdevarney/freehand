import { FileUtils } from 'sn-plugin-lib';
import { runTurn, startSession } from '../claude/askAgent';
import { type ChatMessage, chatClaude, pngBlock, textBlock, type Block } from '../claude/askClaude';
import { conversationTurns, deleteConversation, getConversation, listConversations, updateConversation } from '../claude/conversationApi';
import { lookedAtLine, NOTEBOOK_TOOLS, notebookTools } from '../claude/notebookTools';
import type { OnProgress } from '../claude/progress';
import { newAskId } from '../domain/asks';
import { type ConversationMeta, type ConversationSummary, newestFirst, summaryOf, type Turn } from '../domain/conversations';
import { openXhrStream } from '../net/stream';
import { SupernoteAskDevice } from '../supernote/SupernoteAskDevice';
import { appendTurn, asTurns, removeStoredConversation, storedConversations, storedTurns, updateStoredMeta } from '../supernote/conversationNotebook';
import { claudeSettings } from './agentSettings';
import { personalContext } from './setup';

/**
 * The two ways to reach Claude, behind one shape:
 *   - My Claude agent: each conversation is a session of the agent; the session keeps the
 *     turns, and its metadata says where on paper it started.
 *   - Claude API: the Messages API keeps nothing, so the plugin keeps each conversation in
 *     a notebook and sends the whole conversation with every turn.
 * Conversation ids tell them apart: the API's start with "api-".
 */

export type Picture = { pngPath: string; name: string; label: string };

export type StartInput = {
  pictures: Picture[];
  meta: ConversationMeta;
  title: string;
  /** How the first question shows in the conversation. */
  firstLabel: string;
  /** The first question for an agent, which sees the pictures as uploaded files. */
  agentText: string;
  /** The first question for the API, which sees the pictures inline, in order. */
  apiText: string;
};

export interface Backend {
  start(input: StartInput): Promise<string>;
  /** Sends a turn (the first question when `text` is undefined) and returns the reply. */
  answer(id: string, text: string | undefined, onProgress: OnProgress): Promise<string>;
  saveMeta(id: string, meta: Record<string, string>): Promise<void>;
  list(): Promise<ConversationSummary[]>;
  get(id: string): Promise<ConversationSummary | undefined>;
  turns(id: string, firstQuestion: string): Promise<Turn[]>;
  /** Deletes the conversation where it's kept: the agent's session, or its notebook pages. */
  remove(id: string): Promise<void>;
}

export const isApiConversation = (id: string) => id.startsWith('api-');

/**
 * The metadata as sent: strings only, and without `kind`, which the file's extension
 * already says (a session takes at most 8 keys, and a PDF ask uses all 8 without it).
 */
export const metaStrings = (m: ConversationMeta | Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(m).filter(([k, v]) => typeof v === 'string' && k !== 'kind')) as Record<string, string>;

/** The notebook tools, for a question from a notebook (a PDF has no handwriting to read). */
const notebookToolsFor = (file: string | undefined, page: string | number | undefined) =>
  file && file.toLowerCase().endsWith('.note') ? notebookTools(device, file, Number(page) || 0) : undefined;

function agentBackend(key: string, agent: Parameters<typeof startSession>[1]): Backend {
  const firstQuestions = new Map<string, string>();
  const toolsMissing = new Map<string, string>();
  return {
    async start(input) {
      const withTools = notebookToolsFor(input.meta.file, input.meta.page) !== undefined;
      const started = await startSession(key, agent, input.pictures, { title: input.title, metadata: metaStrings(input.meta) }, withTools ? NOTEBOOK_TOOLS : []);
      firstQuestions.set(started.id, withTools && !started.toolsMissing ? `${input.agentText}\n\n${TOOLS_NOTE}` : input.agentText);
      if (started.toolsMissing) {
        toolsMissing.set(started.id, started.toolsMissing);
      }
      return started.id;
    },
    async answer(id, text, onProgress) {
      // The session keeps the tools for every turn; each turn needs the tablet to run them.
      const conversation = await getConversation(key, id).catch(() => undefined);
      const tools = notebookToolsFor(conversation?.file, conversation?.page);
      const reply = await runTurn(key, id, text ?? firstQuestions.get(id) ?? '', { onProgress, openStream: openXhrStream, tools });
      const missing = toolsMissing.get(id);
      toolsMissing.delete(id);
      const lookedAt = missing ? `Notebook tools weren't available: ${missing}` : tools ? lookedAtLine(tools.looked()) : '';
      return lookedAt ? `${reply}\n\n${lookedAt}` : reply;
    },
    saveMeta: (id, meta) => updateConversation(key, id, meta),
    list: () => listConversations(key, agent),
    get: id => getConversation(key, id),
    turns: (id, firstQuestion) => conversationTurns(key, id, firstQuestion),
    remove: id => deleteConversation(key, id),
  };
}

const API_SYSTEM = [
  'You are Claude, answering someone on their Supernote e-ink tablet. They asked by lassoing their handwriting in a notebook, or by selecting text in a PDF.',
  'The pictures show what they asked about: the first is the question itself, the others are context, each labelled.',
  'Your reply is shown as plain text on the tablet, so write plain text with no markdown. Be concise unless they ask for depth.',
  'They may follow up by typing in the Ask Agent panel, where your reply shows; continue the conversation naturally, and never ask them to write on the page or lasso something to reply.',
].join(' ');

/** Added to the system prompt when the question came from a notebook, so the tools are there. */
const TOOLS_NOTE = [
  'You can look further into the notebook the question came from: notebook_outline says how many pages it has and where its headings and keywords are, read_page_text gives the tablet’s own reading of a page, and view_page gives a page’s picture.',
  'Use them when the question reaches beyond the pictures you were given, and only as far as it needs.',
  'The panel adds a line under your reply listing what you looked at; do not write one yourself.',
].join(' ');

const device = new SupernoteAskDevice();

async function pictureBlocks(pictures: Picture[]): Promise<Block[]> {
  const blocks: Block[] = [];
  for (const p of pictures) {
    if (await FileUtils.exists(p.pngPath)) {
      blocks.push(textBlock(`${p.label}:`), pngBlock(await device.readBase64(p.pngPath)));
    } else {
      blocks.push(textBlock(`(${p.label}: the picture is no longer on the device.)`));
    }
  }
  return blocks;
}

/** The turns as Messages API messages, merging any two in a row from the same side (a failed turn). */
export function toMessages(first: Block[], later: Array<{ who: 'you' | 'agent'; text: string }>): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'user', content: first }];
  for (const turn of later) {
    const role = turn.who === 'you' ? 'user' : 'assistant';
    const last = messages[messages.length - 1];
    if (last.role === role) {
      last.content = typeof last.content === 'string' ? `${last.content}\n\n${turn.text}` : [...last.content, textBlock(turn.text)];
    } else {
      messages.push({ role, content: turn.text });
    }
  }
  return messages;
}

function summaryFromStore(id: string, meta: Record<string, string>): ConversationSummary | undefined {
  const summary = summaryOf({ id, created_at: meta.at, status: meta.status === 'asking' ? 'running' : 'idle', metadata: meta });
  return summary;
}

function apiBackend(key: string, model: string): Backend {
  return {
    async start(input) {
      const id = `api-${newAskId()}`;
      const meta = { ...metaStrings(input.meta), at: new Date().toISOString(), q: input.apiText, pics: JSON.stringify(input.pictures) };
      await appendTurn(id, { who: 'you', text: input.firstLabel, meta }, `You · ${input.title}`);
      return id;
    },
    async answer(id, text, onProgress) {
      if (text !== undefined) {
        await appendTurn(id, { who: 'you', text }, 'You');
      }
      const stored = await storedTurns(id);
      const meta = stored[0]?.meta ?? {};
      const pictures = JSON.parse(meta.pics ?? '[]') as Picture[];
      const first = [...(await pictureBlocks(pictures)), textBlock(meta.q ?? 'Please answer my question.')];
      const context = await personalContext();
      // Tools only for notebooks: a PDF has no handwriting to read or outline to give.
      const notePath = meta.file ?? '';
      const tools = notePath.toLowerCase().endsWith('.note') ? notebookTools(device, notePath, Number(meta.page) || 0) : undefined;
      const system = tools ? `${API_SYSTEM} ${TOOLS_NOTE}` : API_SYSTEM;
      const reply = await chatClaude(
        key,
        { model, system: context ? `${system}\n\nAbout the person asking:\n${context}` : system, messages: toMessages(first, stored.slice(1)) },
        { onProgress, openStream: openXhrStream, tools },
      );
      const lookedAt = tools ? lookedAtLine(tools.looked(), reply.usage) : '';
      const replied = lookedAt ? `${reply.text}\n\n${lookedAt}` : reply.text;
      await appendTurn(id, { who: 'agent', text: replied }, '✦ Claude');
      return replied;
    },
    saveMeta: async (id, meta) => {
      const stored = (await storedConversations()).find(c => c.id === id);
      await updateStoredMeta(id, { ...(stored?.meta ?? {}), ...meta });
    },
    list: async () =>
      (await storedConversations())
        .map(c => summaryFromStore(c.id, c.meta))
        .filter((s): s is ConversationSummary => !!s)
        .sort(newestFirst),
    get: async id => {
      const stored = (await storedConversations()).find(c => c.id === id);
      return stored ? summaryFromStore(id, stored.meta) : undefined;
    },
    turns: async id => asTurns(await storedTurns(id)),
    remove: id => removeStoredConversation(id),
  };
}

/** The backend for the current setting, or for an existing conversation by its id. */
export async function backendFor(key: string, id?: string): Promise<Backend> {
  const settings = await claudeSettings();
  if (id ? isApiConversation(id) : settings.mode === 'api') {
    return apiBackend(key, settings.model);
  }
  if (settings.mode !== 'agent') {
    throw new Error('This conversation is with your Claude agent; choose My Claude agent in Settings to continue it.');
  }
  return agentBackend(key, settings.agent);
}
