/**
 * Conversations, as the plugin shows them. Each one is a session of your agent: the
 * session holds every turn, and its metadata says where on paper it started. So the list
 * survives a reinstall, and the same conversation can be read anywhere the API can.
 * Pure rules only: no network, Supernote or React.
 */

/** Metadata stored on each session the plugin starts (at most 8 keys, values ≤ 512 chars). */
export type ConversationMeta = {
  app: 'ask-agent';
  /** The notebook or PDF the ask came from. */
  file: string;
  /** 0-based page index. */
  page: string;
  kind: 'note' | 'pdf';
  /** 'asking' | 'replied' | 'failed', kept current by the plugin. */
  status?: string;
  /** The start of the latest reply, for the list. */
  preview?: string;
  /** For a PDF: the selected text (start of it). */
  selection?: string;
  /** For a notebook: the picture of the lassoed question, saved in the plugin's folder. */
  picture?: string;
  /** For a PDF: the person's note on the passage, written before asking. */
  note?: string;
};

export type ConversationStatus = 'asking' | 'replied' | 'failed';

export type ConversationSummary = {
  id: string;
  createdAt: string;
  file: string;
  page: number;
  kind: 'note' | 'pdf';
  status: ConversationStatus;
  preview: string;
  selection?: string;
  picture?: string;
  note?: string;
};

export const APP_TAG = 'ask-agent';
const PREVIEW_LENGTH = 400;

export const previewOf = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…` : flat;
};

export const fileName = (path: string) => (path.split('/').pop() ?? path).replace(/\.(note|pdf)$/i, '');

/** "Daily p. 12" */
export const whereLabel = (c: Pick<ConversationSummary, 'file' | 'page'>) => `${fileName(c.file)} p. ${c.page + 1}`;

type SessionLike = { id: string; created_at?: string; status?: string; metadata?: Record<string, unknown> | null };

/**
 * One row of the list, from a session the plugin started; undefined for any other session
 * of the agent (a desktop chat, a scheduled run).
 */
export function summaryOf(session: SessionLike): ConversationSummary | undefined {
  const meta = session.metadata ?? {};
  if (meta.app !== APP_TAG || typeof meta.file !== 'string') {
    return undefined;
  }
  const status: ConversationStatus =
    meta.status === 'replied' || meta.status === 'failed'
      ? meta.status
      : session.status === 'running'
        ? 'asking'
        : // Started but never marked: the plugin stopped mid-ask. If the session is idle, it
          // did answer; the conversation view reads the reply from its events.
          session.status === 'idle'
          ? 'replied'
          : 'asking';
  return {
    id: session.id,
    createdAt: session.created_at ?? '',
    file: meta.file,
    page: Number(meta.page ?? 0) || 0,
    kind: meta.kind === 'pdf' || /\.pdf$/i.test(meta.file) ? 'pdf' : 'note',
    status,
    preview: typeof meta.preview === 'string' ? meta.preview : '',
    selection: typeof meta.selection === 'string' ? meta.selection : undefined,
    picture: typeof meta.picture === 'string' ? meta.picture : undefined,
    note: typeof meta.note === 'string' ? meta.note : undefined,
  };
}

export const newestFirst = (a: ConversationSummary, b: ConversationSummary) => b.createdAt.localeCompare(a.createdAt);

/** A turn as the conversation screen shows it. */
export type Turn = { who: 'you' | 'agent'; text: string };

type EventLike = { type: string; content?: Array<{ type: string; text?: string }> };

const textOf = (event: EventLike) =>
  (event.content ?? [])
    .filter(b => b.type === 'text')
    .map(b => b.text ?? '')
    .join('\n')
    .trim();

/**
 * The turns of a conversation, from its session's events. Only the last agent message of
 * each turn is its answer; earlier ones are "let me look" along the way. The first
 * question is the plugin's own instructions around a picture, so it is shown as what it
 * was asked about instead.
 */
export function turnsOf(events: readonly EventLike[], firstQuestion: string): Turn[] {
  const turns: Turn[] = [];
  let answer: string | undefined;
  const closeTurn = () => {
    if (answer) {
      turns.push({ who: 'agent', text: answer });
    }
    answer = undefined;
  };
  for (const event of events) {
    if (event.type === 'user.message') {
      closeTurn();
      turns.push({ who: 'you', text: turns.length === 0 ? firstQuestion : textOf(event) });
    } else if (event.type === 'agent.message') {
      answer = textOf(event) || answer;
    }
  }
  closeTurn();
  return turns;
}

/** What a follow-up typed in the plugin says to the agent. */
export const followUpText = (typed: string) => typed.trim();

/** What the agent is told when the ask is selected text in a PDF. */
export function pdfQuestionText(pdfName: string, page: number, selection: string, pagePicture: string, note?: string): string {
  return [
    `I selected this passage in "${pdfName}", p. ${page + 1}, and want to talk about it:`,
    '',
    `> ${selection.trim().replace(/\n+/g, '\n> ')}`,
    '',
    ...(note?.trim() ? [`My note on it: ${note.trim()}`, ''] : []),
    `The whole page, with my selection highlighted, is ${pagePicture}.`,
    note?.trim()
      ? 'Respond to my note about the passage.'
      : 'Respond to what I selected: explain it, connect it to what you know about me, or ask me what I am curious about.',
    '',
    PANEL_NOTE,
  ].join('\n');
}

/**
 * How the conversation works, said once at the start so a reply never asks for something
 * the plugin can't do (an agent once asked to have a word written under the passage and
 * lassoed). Replies and follow-ups happen in the plugin's panel, not on the page.
 */
export const PANEL_NOTE =
  'How we talk here: I asked from my Supernote, your reply shows in the Ask Agent panel, and I can type follow-ups there. Please don’t ask me to write on the page or lasso anything to reply.';
