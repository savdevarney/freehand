import { FileUtils, PluginDocAPI } from 'sn-plugin-lib';
import { z } from 'zod';
import { questionText, UPLOADS } from '../claude/askAgent';
import { heldBackPages } from '../claude/notebookTools';
import type { AskProgress } from '../claude/progress';
import { newAskId, nearbyLabel, nearbyPages } from '../domain/asks';
import { type ConversationMeta, fileName, lassoOnPdfText, PANEL_NOTE, pdfQuestionText, previewOf } from '../domain/conversations';
import { sparkleBelow, sparkleBesideText } from '../domain/sparkle';
import { SupernoteAskDevice, step } from '../supernote/SupernoteAskDevice';
import { drawSparkle } from '../supernote/sparkleMarks';
import { type Backend, backendFor, metaStrings } from './backends';
import { apiKey, ensurePermissions } from './setup';

/**
 * Conversations running in this plugin session: started from the page, answered in the
 * background (a reply arrives even while the plugin's screen is closed: 0.8.8), and shown
 * live on the conversations screen. What's kept here is only what's in flight; the agent's
 * sessions hold the conversations themselves.
 */

export type LiveTurn = {
  /** 'sending' until the session exists, then 'asking' until the turn is answered. */
  status: 'sending' | 'asking' | 'replied' | 'failed';
  step: string;
  /** The reply as it streams in, then the whole reply. */
  text?: string;
  error?: string;
  /** What was asked in this turn, for the screen: a follow-up's text. */
  asked?: string;
};

export type LiveConversation = {
  id: string;
  file: string;
  page: number;
  kind: 'note' | 'pdf';
  /** The lassoed question as a picture on the device (notebooks). */
  picture?: string;
  /** The selected passage (PDFs). */
  selection?: string;
  /** The person's note on the passage, written before asking (PDFs). */
  note?: string;
  /** Set when the ✦ couldn't be drawn; the conversation still goes ahead. */
  markProblem?: string;
  turn: LiveTurn;
  meta: ConversationMeta;
};

export class AskSetupError extends Error {}

const live = new Map<string, LiveConversation>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

export function onConversationsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const liveConversation = (id: string) => live.get(id);
export const liveConversations = () => [...live.values()];

// Which conversation the screen should open on next (from a tap on a ✦, or a new ask).
let openNext: string | undefined;
export function requestOpen(id: string): void {
  openNext = id;
  emit();
}
export function takeOpenRequest(): string | undefined {
  const id = openNext;
  openNext = undefined;
  return id;
}

function update(id: string, change: Partial<LiveConversation> | ((c: LiveConversation) => Partial<LiveConversation>)) {
  const current = live.get(id);
  if (current) {
    live.set(id, { ...current, ...(typeof change === 'function' ? change(current) : change) });
    emit();
  }
}

const turnUpdate = (id: string, turn: Partial<LiveTurn>) => update(id, c => ({ turn: { ...c.turn, ...turn } }));

async function ready(id?: string): Promise<{ key: string; backend: Backend }> {
  const missing = await ensurePermissions();
  if (missing.length > 0) {
    throw new AskSetupError(`Ask Agent needs permission to ${missing.join(', ')}. Ask again and choose Always allow.`);
  }
  const key = await apiKey();
  if (!key) {
    throw new AskSetupError('Set up your Claude API key first (Settings), then ask again.');
  }
  return { key, backend: await backendFor(key, id) };
}

/**
 * Sends one turn and follows it to the end, in the background. Progress lands in the live
 * map as fast as it comes; the screen redraws from it at its own pace (e-ink is slow).
 * `text` is a follow-up; undefined sends the first question.
 */
function answerInBackground(backend: Backend, id: string, text: string | undefined): void {
  turnUpdate(id, { status: 'asking', step: 'Claude is reading', text: undefined, error: undefined });
  const onProgress = (p: AskProgress) => turnUpdate(id, { step: p.step, ...(p.text ? { text: p.text } : {}) });
  backend
    .answer(id, text, onProgress)
    .then(reply => {
      turnUpdate(id, { status: 'replied', step: 'Replied', text: reply });
      const meta = { ...live.get(id)!.meta, status: 'replied', preview: previewOf(reply) };
      update(id, { meta });
      return backend.saveMeta(id, metaStrings(meta));
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (live.get(id)?.turn.status !== 'replied') {
        turnUpdate(id, { status: 'failed', step: 'That didn’t work', error: message });
        const meta = { ...live.get(id)!.meta, status: 'failed' };
        update(id, { meta });
        backend.saveMeta(id, metaStrings(meta)).catch(() => {});
      }
    });
}

/** What a notebook ask saves before the note is added: the lasso as a picture, and where it was. */
export type PreparedLasso = {
  notePath: string;
  page: number;
  size: { width: number; height: number };
  lasso: { left: number; top: number; right: number; bottom: number };
  picture: string;
  pagePng: string;
  nearby: Array<{ pngPath: string; name: string; label: string }>;
  /** On a PDF: where the lasso sits and the printed text near it, as the page picture has no ink. */
  placement?: string;
  /** On a PDF: the handwriting on the page, as a picture of its own, when it could be drawn. */
  ink?: string;
};

/**
 * Saves the lasso and the pages around it straight away, while the lasso is still there;
 * writing a note may take a while.
 */
export async function prepareLasso(onStep: (step: string) => void): Promise<PreparedLasso> {
  const device = new SupernoteAskDevice();
  const { notePath, page } = await device.openNote();
  if (/\.pdf$/i.test(notePath)) {
    return prepareLassoInPdf(notePath, page, onStep);
  }
  if (!notePath.toLowerCase().endsWith('.note')) {
    throw new AskSetupError('Ask Agent works in notebooks and PDFs.');
  }
  onStep('Saving your pages');
  const ask = newAskId();
  const dir = await device.workDir();
  const size = await device.pageSize(notePath, page);
  const lasso = await device.lassoRect();
  const picture = await device.saveLassoPicture(`${dir}/ask-${ask}-lasso.png`);
  // Page pictures come from the saved notebook, which may not yet hold what was just written.
  // Saved after the lasso picture, so the lasso is captured first. If saving fails, the pictures show what is saved.
  await device.saveOpenNote().catch(() => {});
  const pagePng = `${dir}/ask-${ask}-page.png`;
  await device.savePagePicture(notePath, page, pagePng);
  const nearby: PreparedLasso['nearby'] = [];
  // A page tagged with the held-back keyword never goes as context. If keywords can't be read,
  // no nearby page goes: which are held back is unknown.
  const heldBack = await device.keywords(notePath).then(heldBackPages, () => undefined);
  for (const p of heldBack ? nearbyPages(page, await device.totalPages(notePath)).filter(n => !heldBack.includes(n)) : []) {
    const pngPath = `${dir}/ask-${ask}-p${p + 1}.png`;
    try {
      await device.savePagePicture(notePath, p, pngPath);
      nearby.push({ pngPath, name: `p${p + 1}.png`, label: nearbyLabel(p, page) });
    } catch {
      // Context is a nice-to-have; a page that won't render is left out.
    }
  }
  return { notePath, page, size, lasso, picture, pagePng, nearby };
}

/**
 * Handwriting lassoed on a PDF (in its margin, or over the text). The PDF page is saved as a
 * picture with what's written on it; there are no nearby pages, as a PDF's pages aren't notes.
 */
async function prepareLassoInPdf(file: string, page: number, onStep: (step: string) => void): Promise<PreparedLasso> {
  onStep('Saving your page');
  const device = new SupernoteAskDevice();
  const ask = newAskId();
  const dir = await device.workDir();
  const size = await device.pageSize(file, page).catch(() => ({ width: 1404, height: 1872 }));
  const lasso = await device.lassoRect();
  const picture = await device.saveLassoPicture(`${dir}/ask-${ask}-lasso.png`);
  const pagePng = `${dir}/ask-${ask}-pdf.png`;
  await step('generateCurrentDocImage', () => PluginDocAPI.generateCurrentDocImage(page, pagePng, size, 1), z.unknown());
  const pageText = String(await step('getCurrentDocText', () => PluginDocAPI.getCurrentDocText(page), z.unknown()).catch(() => ''));
  const ink = await device.savePdfInk(file, page, `${dir}/ask-${ask}-ink.png`, size);
  return { notePath: file, page, size, lasso, picture, pagePng, nearby: [], placement: lassoOnPdfText(lasso, size, pageText), ink };
}

/** Starts a conversation from what was lassoed in a notebook or on a PDF, with an optional note; returns its id. */
export async function askFromLasso(prepared: PreparedLasso, note: string, onStep: (step: string) => void): Promise<string> {
  const { backend } = await ready();
  const { notePath, page, size, lasso, picture, pagePng, nearby, placement, ink } = prepared;
  const noted = note.trim();
  const kind = /\.pdf$/i.test(notePath) ? 'pdf' : 'note';

  onStep('Starting the conversation');
  const meta: ConversationMeta = {
    app: 'ask-agent',
    file: notePath,
    page: String(page),
    kind,
    status: 'asking',
    picture,
    ...(noted ? { note: previewOf(noted) } : {}),
  };
  const pictures = [
    { pngPath: picture, name: 'question.png', label: noted ? 'What I lassoed' : 'My question (the handwriting I lassoed)' },
    { pngPath: pagePng, name: 'page.png', label: kind === 'pdf' ? 'The PDF page I wrote it on (plain: my handwriting is not drawn on it)' : 'The whole page it is on' },
    ...(ink ? [{ pngPath: ink, name: 'ink.png', label: 'My handwriting on that page, alone and at the same size, to lay over the page' }] : []),
    ...nearby,
  ];
  // With a note, the lasso may be a sketch or notes rather than a question: the note says what's wanted.
  const withNote = (text: string) => {
    const inkLine = ink ? `\n\nAll my handwriting on this page, alone and at the same size as the page picture, is ${UPLOADS}/ink.png: lay it over the page.` : '';
    const placed = placement ? text.replace(PANEL_NOTE, `${placement}${inkLine}\n\n${PANEL_NOTE}`) : text;
    return noted
      ? placed
          .replace(/^My handwritten question is the image at (\S+)\. Please answer it\./, 'What I lassoed is the image at $1. My note below says what I want.')
          .replace(PANEL_NOTE, `My note on it: ${noted}\n\n${PANEL_NOTE}`)
      : placed;
  };
  const id = await backend.start({
    pictures,
    meta,
    title: `${fileName(notePath)} p. ${page + 1}`,
    firstLabel: noted || `Your handwritten question on ${fileName(notePath)} p. ${page + 1}`,
    agentText: withNote(questionText({ lassoPngPath: picture, pagePngPath: pagePng, nearby })),
    apiText: withNote(`${noted ? 'Please respond to my note about what I lassoed (the first picture).' : 'Please answer the question I lassoed (the first picture).'}\n\n${PANEL_NOTE}`),
  });
  live.set(id, { id, file: notePath, page, kind, picture, note: noted || undefined, meta, turn: { status: 'sending', step: 'Marking your page' } });
  emit();

  // The answer starts first: drawing the filled ✦ takes a moment, and the ask doesn't need it.
  answerInBackground(backend, id, undefined);
  onStep('Marking your page');
  try {
    await drawSparkle({ file: notePath, page, kind }, sparkleBelow(lasso, size), id);
  } catch (error) {
    update(id, { markProblem: error instanceof Error ? error.message : String(error) });
  }
  return id;
}

export type Selection = { text: string; file: string; page: number };

/** The page saved for a PDF ask, made while the selection is still showing on it. */
export type PreparedSelection = { pagePng: string; pageText: string; size: { width: number; height: number }; ink?: string };

/**
 * Saves the page picture and the page's text straight away, before the note is written: the
 * selection may be gone by the time Ask is tapped. The picture of a PDF page is the plain PDF
 * (the highlight and any handwriting aren't drawn on it), so the handwriting is saved as a
 * picture of its own when it can be, and the selected words are quoted to the agent.
 */
export async function prepareSelection(selection: Selection): Promise<PreparedSelection> {
  if (!selection.text.trim()) {
    throw new AskSetupError('No text was selected. Select a passage, then tap ✦ Ask on the selection bar.');
  }
  const device = new SupernoteAskDevice();
  const { file, page } = selection;
  const size = await device.pageSize(file, page).catch(() => ({ width: 1404, height: 1872 }));
  const pagePng = `${await device.workDir()}/ask-${newAskId()}-pdf.png`;
  // Type 1 is meant to keep the highlight on the picture; on a Supernote it doesn't, so don't promise it.
  await step('generateCurrentDocImage', () => PluginDocAPI.generateCurrentDocImage(page, pagePng, size, 1), z.unknown());
  const pageText = String(await step('getCurrentDocText', () => PluginDocAPI.getCurrentDocText(page), z.unknown()).catch(() => ''));
  const ink = await device.savePdfInk(file, page, pagePng.replace(/-pdf\.png$/, '-ink.png'), size);
  return { pagePng, pageText, size, ink };
}

/** Starts a conversation about text selected in the open PDF, with an optional note; returns its id. */
export async function askFromSelection(selection: Selection, prepared: PreparedSelection, note: string, onStep: (step: string) => void): Promise<string> {
  const { backend } = await ready();
  const { file, page } = selection;
  const { pagePng, pageText, size, ink } = prepared;

  onStep('Starting the conversation');
  const meta: ConversationMeta = {
    app: 'ask-agent',
    file,
    page: String(page),
    kind: 'pdf',
    status: 'asking',
    selection: previewOf(selection.text),
    ...(note.trim() ? { note: previewOf(note) } : {}),
    // Kept so deleting the conversation can remove the page picture from the device.
    picture: pagePng,
  };
  const id = await backend.start({
    pictures: [
      { pngPath: pagePng, name: 'page.png', label: 'The whole page (plain: my highlight and handwriting are not drawn on it)' },
      ...(ink ? [{ pngPath: ink, name: 'ink.png', label: 'My handwriting on that page, alone and at the same size, to lay over the page' }] : []),
    ],
    meta,
    title: `${fileName(file)} p. ${page + 1}`,
    firstLabel: `“${selection.text.trim()}”${note.trim() ? `\n\n${note.trim()}` : ''}`,
    agentText: pdfQuestionText(fileName(file), page, selection.text, `the image at ${UPLOADS}/page.png`, note, ink ? `the image at ${UPLOADS}/ink.png` : undefined),
    apiText: pdfQuestionText(fileName(file), page, selection.text, 'the first picture above', note, ink ? 'the second picture above' : undefined),
  });
  live.set(id, { id, file, page, kind: 'pdf', selection: selection.text, note: note.trim() || undefined, meta, turn: { status: 'sending', step: 'Marking your page' } });
  emit();

  // The answer starts first: drawing the filled ✦ takes a moment, and the ask doesn't need it.
  answerInBackground(backend, id, undefined);
  onStep('Marking your page');
  try {
    await drawSparkle({ file, page, kind: 'pdf' }, sparkleBesideText(pageText, selection.text, size), id);
  } catch (error) {
    update(id, { markProblem: error instanceof Error ? error.message : String(error) });
  }
  return id;
}

/**
 * A follow-up typed in the conversation. `known` describes a conversation from an earlier
 * plugin session, so a follow-up there is followed live too.
 */
export async function followUp(id: string, text: string, known?: Omit<LiveConversation, 'turn'>): Promise<void> {
  const { backend } = await ready(id);
  if (!live.has(id) && known) {
    live.set(id, { ...known, turn: { status: 'asking', step: '' } });
  }
  if (!live.has(id)) {
    throw new AskSetupError('That conversation isn’t loaded; open it from the list and try again.');
  }
  turnUpdate(id, { asked: text.trim() });
  const meta = { ...live.get(id)!.meta, status: 'asking' };
  update(id, { meta });
  backend.saveMeta(id, metaStrings(meta)).catch(() => {});
  answerInBackground(backend, id, text.trim());
}

/**
 * Deletes a conversation: where it's kept (the agent's session, or its notebook pages) and
 * the pictures saved for it on the device. The ✦ on the page stays (a PDF mark can't be
 * removed yet); tapping it then says the conversation is gone.
 */
export async function deleteConversation(id: string, picture?: string): Promise<void> {
  const { backend } = await ready(id);
  await backend.remove(id);
  const saved = picture ?? live.get(id)?.picture;
  // Pictures are named ask-<ask id>-…png; remove all of this ask's.
  const prefix = saved?.match(/^(.*\/ask-[a-z0-9]+-)/)?.[1];
  if (prefix) {
    const dir = prefix.slice(0, prefix.lastIndexOf('/'));
    const entries = ((await FileUtils.listFiles(dir).catch(() => [])) ?? []) as Array<string | { path?: string }>;
    for (const entry of entries) {
      const path = typeof entry === 'string' ? entry : String(entry?.path ?? '');
      const full = path.startsWith('/') ? path : `${dir}/${path}`;
      if (full.startsWith(prefix)) {
        await FileUtils.deleteFile(full).catch(() => {});
      }
    }
  }
  live.delete(id);
  emit();
}
