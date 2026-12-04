import { FileUtils, PluginFileAPI } from 'sn-plugin-lib';
import { z } from 'zod';
import type { Turn } from '../domain/conversations';
import { step, SupernoteAskDevice } from './SupernoteAskDevice';

/**
 * Where Claude API conversations are kept. The Messages API keeps no history, and the
 * plugin can't write a plain file (sn-plugin-lib has no call for it), so they go in a
 * notebook it writes by path: one page per turn, the turn's text in a text box, and the
 * conversation's id and details in that text box's userData. Each page also gets the
 * keyword `askagent-<id>`, so one call finds every conversation's pages.
 *
 * A side effect: the notebook reads as a paper archive of every API
 * conversation.
 */

export const STORE_DIR = '/storage/emulated/0/Note/Ask Agent';
export const STORE_PATH = `${STORE_DIR}/Claude conversations.note`;

const KEYWORD_PREFIX = 'askagent-';
const TEXT_KEY = 'askagentTurn';
const FONT_SIZE = 30;
const MARGIN = 80;
const TOP = 160;

const device = new SupernoteAskDevice();
const anything = z.unknown();

async function ensureStore(): Promise<void> {
  if (await FileUtils.exists(STORE_PATH)) {
    return;
  }
  if (!(await FileUtils.exists(STORE_DIR))) {
    await FileUtils.makeDir(STORE_DIR);
  }
  let lastError: unknown;
  // The template is a name for the system ones; which form createNote wants is untried.
  for (const template of ['style_blank', '']) {
    try {
      await step('createNote', () => PluginFileAPI.createNote({ notePath: STORE_PATH, template, mode: 0, isPortrait: true }), anything);
      if (await FileUtils.exists(STORE_PATH)) {
        await writeText(0, 'Ask Agent keeps your Claude API conversations here: one page per turn, newest at the end.', { cover: true });
        return;
      }
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('could not create the conversations notebook');
}

async function writeText(page: number, text: string, data: Record<string, unknown>): Promise<void> {
  const size = await device.pageSize(STORE_PATH, page).catch(() => ({ width: 1404, height: 1872 }));
  await device.addText(STORE_PATH, page, { left: MARGIN, top: TOP, right: size.width - MARGIN, bottom: size.height - MARGIN }, text, FONT_SIZE);
  // addText doesn't take userData; tag the box just written.
  const list = await elements(page);
  const box = list.filter(e => e.textBox).pop();
  if (box) {
    box.userData = JSON.stringify({ [TEXT_KEY]: data });
    await step('modifyElements', () => PluginFileAPI.modifyElements(STORE_PATH, page, [box]), anything);
  }
}

const elementSchema = z
  .object({ userData: z.string().nullish(), textBox: z.object({ textContentFull: z.string().nullish() }).passthrough().nullish() })
  .passthrough();
type StoredElement = z.infer<typeof elementSchema>;

async function elements(page: number): Promise<StoredElement[]> {
  return step('getElements', () => PluginFileAPI.getElements(page, STORE_PATH), z.array(elementSchema));
}

/** The details kept with each turn: who spoke, and on a conversation's first page, its metadata. */
export type StoredTurn = { who: 'you' | 'agent'; text: string; meta?: Record<string, string> };

function parse(el: StoredElement): StoredTurn | undefined {
  try {
    const data = (JSON.parse(el.userData ?? '') as Record<string, unknown>)[TEXT_KEY] as { who?: string; meta?: Record<string, string> } | undefined;
    if (!data || (data.who !== 'you' && data.who !== 'agent')) {
      return undefined;
    }
    const full = el.textBox?.textContentFull ?? '';
    // The first line is the page's heading ("You" / "✦ Claude"); the rest is the turn.
    return { who: data.who, text: full.split('\n').slice(1).join('\n').trim(), meta: data.meta };
  } catch {
    return undefined;
  }
}

/** Every conversation's pages, in page order, by id. */
async function pagesById(): Promise<Map<string, number[]>> {
  const keywords = await device.keywords(STORE_PATH);
  const byId = new Map<string, number[]>();
  for (const { keyword, page } of keywords) {
    if (keyword.startsWith(KEYWORD_PREFIX)) {
      const id = keyword.slice(KEYWORD_PREFIX.length);
      byId.set(id, [...(byId.get(id) ?? []), page].sort((a, b) => a - b));
    }
  }
  return byId;
}

/** Adds a turn as a new last page. */
export async function appendTurn(id: string, turn: StoredTurn, heading: string): Promise<void> {
  await ensureStore();
  const page = await device.totalPages(STORE_PATH);
  await device.insertPage(STORE_PATH, page, 'style_blank');
  await writeText(page, `${heading}\n\n${turn.text}`, { who: turn.who, ...(turn.meta ? { meta: turn.meta } : {}) });
  await device.addKeyword(STORE_PATH, page, `${KEYWORD_PREFIX}${id}`);
}

/** The metadata of every stored conversation, by id. */
export async function storedConversations(): Promise<Array<{ id: string; meta: Record<string, string> }>> {
  if (!(await FileUtils.exists(STORE_PATH))) {
    return [];
  }
  const found: Array<{ id: string; meta: Record<string, string> }> = [];
  for (const [id, pages] of await pagesById()) {
    const first = (await elements(pages[0])).map(parse).find(t => t?.meta);
    if (first?.meta) {
      found.push({ id, meta: first.meta });
    }
  }
  return found;
}

export async function storedTurns(id: string): Promise<StoredTurn[]> {
  const pages = (await pagesById()).get(id) ?? [];
  const turns: StoredTurn[] = [];
  for (const page of pages) {
    const turn = (await elements(page)).map(parse).find(t => t);
    if (turn) {
      turns.push(turn);
    }
  }
  return turns;
}

/** Replaces the metadata kept on the conversation's first page (status, preview). */
export async function updateStoredMeta(id: string, meta: Record<string, string>): Promise<void> {
  const pages = (await pagesById()).get(id);
  if (!pages) {
    return;
  }
  const list = await elements(pages[0]);
  const box = list.find(e => parse(e)?.meta);
  if (!box) {
    return;
  }
  const data = (JSON.parse(box.userData ?? '{}') as Record<string, { who: string; meta: Record<string, string> }>)[TEXT_KEY];
  box.userData = JSON.stringify({ [TEXT_KEY]: { ...data, meta } });
  await step('modifyElements', () => PluginFileAPI.modifyElements(STORE_PATH, pages[0], [box]), anything);
}

/** Removes every page of the conversation, last first so the earlier page numbers stay right. */
export async function removeStoredConversation(id: string): Promise<void> {
  const pages = (await pagesById()).get(id) ?? [];
  for (const page of [...pages].sort((a, b) => b - a)) {
    await device.removePage(STORE_PATH, page);
  }
}

export const asTurns = (stored: StoredTurn[]): Turn[] => stored.map(t => ({ who: t.who, text: t.text }));
