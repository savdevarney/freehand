import { z } from 'zod';
import type { PageKeyword } from '../domain/asks';
import { pngBlock, textBlock, type Tool, type ToolOutput, type Tools, type Usage } from './askClaude';

/**
 * Tools that let Claude look further into the notebook a question came from: an outline
 * of the whole notebook, the tablet's own reading of a page, and a page's picture. The
 * question still goes with the lasso, its page and the pages near it; these are for
 * everything further away, so what an ask costs follows what the question needs.
 *
 * Pages are numbered from 1 for Claude, as on the tablet, and from 0 for the device.
 */

/** What the tools need from the Supernote. */
export interface NotebookReader {
  totalPages(notePath: string): Promise<number>;
  keywords(notePath: string): Promise<PageKeyword[]>;
  /** The page of each heading, one entry per heading. The tablet says where headings are, not their words. */
  headingPages(notePath: string): Promise<number[]>;
  /** The tablet's handwriting recognition for the page, and any typed text on it. */
  pageText(notePath: string, page: number): Promise<{ handwriting: string; typed: string[]; strokes: number }>;
  /** The page as a PNG, base64. */
  pagePicture(notePath: string, page: number): Promise<string>;
  /** Saves the open notebook. Pages are read from the saved file, which may not yet hold what was just written. */
  saveOpenNote?(): Promise<void>;
}

/** A page with this keyword is never read or shown through the tools. */
export const HELD_BACK_KEYWORD = 'private';

const isHeldBack = (keyword: string) => keyword.trim().toLowerCase() === HELD_BACK_KEYWORD;

/** The pages, from 0, that carry the held-back keyword. */
export function heldBackPages(keywords: PageKeyword[]): number[] {
  return [...new Set(keywords.filter(k => isHeldBack(k.keyword)).map(k => k.page))].sort((a, b) => a - b);
}
/** The most page pictures and page readings one answer may fetch. */
export const MAX_PICTURES = 12;
export const MAX_READINGS = 40;

const pageInput = { type: 'object', properties: { page: { type: 'integer', minimum: 1, description: 'The page number, counting from 1 as the tablet shows it.' } }, required: ['page'], additionalProperties: false };

export const NOTEBOOK_TOOLS: Tool[] = [
  {
    name: 'notebook_outline',
    description:
      'The outline of the notebook the question came from: how many pages it has, which pages have headings, and which keywords are on which pages. Call it first when the question reaches beyond the pictures you were given.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'read_page_text',
    description:
      'The tablet’s own reading of the handwriting on one page of the notebook, plus any typed text on it. Cheap, but it misses drawings, arrows and marks and can misread words; use view_page when those matter.',
    input_schema: pageInput,
  },
  {
    name: 'view_page',
    description: 'A picture of one page of the notebook, as it looks on the tablet. Use it for pages where drawings, layout or exact wording matter; each picture costs the person time and money.',
    input_schema: pageInput,
  },
];

/** One thing Claude looked at, for the line under the reply. */
export type Looked = { what: 'outline' | 'text' | 'picture'; page?: number; ms: number; detail?: string; failed?: string };

const pageSchema = z.object({ page: z.number().int().min(1) });
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** 31200 → "31,200"; written out because the tablet's engine may lack toLocaleString. */
const thousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const pageList = (pages: number[]) => `p. ${pages.map(p => p + 1).join(', ')}`;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The outline as Claude reads it. */
export function outlineText(o: { total: number; questionPage: number; headings: number[] | string; keywords: PageKeyword[]; heldBack: number[] }): string {
  const lines = [`This notebook has ${o.total} page${o.total === 1 ? '' : 's'}. The question is on p. ${o.questionPage + 1}.`];
  if (typeof o.headings === 'string') {
    lines.push(`Headings could not be read (${o.headings}).`);
  } else if (o.headings.length === 0) {
    lines.push('No headings are marked in it.');
  } else {
    const counts = new Map<number, number>();
    o.headings.forEach(p => counts.set(p, (counts.get(p) ?? 0) + 1));
    const pages = [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([p, n]) => (n > 1 ? `${p + 1} (${n})` : `${p + 1}`));
    lines.push(`Headings are marked on p. ${pages.join(', ')}. The tablet says where headings are, not their words; read_page_text reads a page.`);
  }
  const byWord = new Map<string, number[]>();
  for (const { keyword, page } of o.keywords) {
    if (!isHeldBack(keyword) && !o.heldBack.includes(page)) {
      byWord.set(keyword, [...(byWord.get(keyword) ?? []), page].sort((a, b) => a - b));
    }
  }
  lines.push(byWord.size === 0 ? 'No keywords are set.' : `Keywords: ${[...byWord.entries()].map(([word, pages]) => `${word} (${pageList(pages)})`).join('; ')}.`);
  if (o.heldBack.length > 0) {
    lines.push(`Held back by the person and not available to you: ${pageList(o.heldBack)}.`);
  }
  return lines.join('\n');
}

/** The line added under a reply: what Claude looked at, how long each took, and what was sent. */
export function lookedAtLine(looked: Looked[], usage?: Usage): string {
  if (looked.length === 0) {
    return '';
  }
  const parts = looked.map(l => {
    const name = l.what === 'outline' ? 'the outline' : `p. ${(l.page ?? 0) + 1} ${l.what}`;
    return l.failed ? `${name} failed after ${seconds(l.ms)}: ${l.failed}` : `${name} (${[seconds(l.ms), l.detail].filter(Boolean).join(', ')})`;
  });
  const sent = usage ? ` Sent ${thousands(usage.input)} tokens over ${usage.requests} request${usage.requests === 1 ? '' : 's'}, ${thousands(usage.cached)} of them from the cache.` : '';
  return `Looked at: ${parts.join('; ')}.${sent}`;
}

export type NotebookTools = Tools & { looked: () => Looked[] };

/** The notebook tools for one answer about `notePath`, with the question on `questionPage` (from 0). */
export function notebookTools(reader: NotebookReader, notePath: string, questionPage: number, now: () => number = Date.now): NotebookTools {
  const looked: Looked[] = [];
  let pictures = 0;
  let readings = 0;
  let saved: Promise<void> | undefined;
  // Once per answer, before the first page is read; if saving fails, read what is saved.
  const saveFirst = () => (saved ??= Promise.resolve(reader.saveOpenNote?.()).catch(() => {}));
  let known: Promise<{ total: number; keywords: PageKeyword[]; heldBack: number[] }> | undefined;

  // Read once per answer. If keywords can't be read, nothing is shown: which pages are held back is unknown.
  const notebook = () =>
    (known ??= (async () => {
      // A keyword just added may read as page 0 until the notebook is saved: save first.
      await saveFirst();
      const total = await reader.totalPages(notePath);
      const keywords = await reader.keywords(notePath);
      const heldBack = heldBackPages(keywords);
      return { total, keywords, heldBack };
    })());

  async function timed(entry: Pick<Looked, 'what' | 'page'>, work: () => Promise<{ output: ToolOutput; detail?: string }>): Promise<ToolOutput> {
    const started = now();
    try {
      const { output, detail } = await work();
      looked.push({ ...entry, ms: now() - started, detail });
      return output;
    } catch (error) {
      looked.push({ ...entry, ms: now() - started, failed: message(error) });
      return { content: `That did not work on the tablet: ${message(error)}`, isError: true };
    }
  }

  /** The page from 0, or why it can't be looked at. */
  async function pageFor(input: unknown): Promise<number | string> {
    const parsed = pageSchema.safeParse(input);
    if (!parsed.success) {
      return 'Give a page number, counting from 1.';
    }
    const { total, heldBack } = await notebook();
    const page = parsed.data.page - 1;
    if (page >= total) {
      return `The notebook has ${total} pages; there is no p. ${page + 1}.`;
    }
    return heldBack.includes(page) ? `The person has held p. ${page + 1} back; it is not available.` : page;
  }

  const refused = (why: string): ToolOutput => ({ content: why, isError: true });

  async function run(name: string, input: unknown): Promise<ToolOutput> {
    if (name === 'notebook_outline') {
      return timed({ what: 'outline' }, async () => {
        const { total, keywords, heldBack } = await notebook();
        const headings = await reader.headingPages(notePath).then(
          pages => pages.filter(p => !heldBack.includes(p)),
          (error: unknown) => message(error),
        );
        return { output: { content: outlineText({ total, questionPage, headings, keywords, heldBack }) }, detail: `${total} pages` };
      });
    }
    if (name !== 'read_page_text' && name !== 'view_page') {
      return refused(`There is no tool called ${name}.`);
    }
    let page: number | string;
    try {
      page = await pageFor(input);
    } catch (error) {
      return refused(`The notebook could not be checked, so nothing is shown: ${message(error)}`);
    }
    if (typeof page === 'string') {
      return refused(page);
    }
    const p = page;
    if (name === 'read_page_text') {
      if (++readings > MAX_READINGS) {
        return refused(`That is as many pages as one question can read (${MAX_READINGS}). Answer with what you have.`);
      }
      return timed({ what: 'text', page: p }, async () => {
        await saveFirst();
        const { handwriting, typed, strokes } = await reader.pageText(notePath, p);
        const words = handwriting.trim().split(/\s+/).filter(Boolean).length;
        const lines: string[] = [];
        if (handwriting.trim()) {
          lines.push(`p. ${p + 1}, as the tablet read the handwriting (it misses drawings and can misread words):`, handwriting.trim());
        } else if (strokes > 0) {
          lines.push(`The tablet read no words on p. ${p + 1}, though it has ${strokes} pen strokes: it may be a drawing. view_page shows it.`);
        } else {
          lines.push(`p. ${p + 1} has no handwriting.`);
        }
        if (typed.length > 0) {
          lines.push('Typed text on the page:', ...typed);
        }
        return { output: { content: lines.join('\n') }, detail: `${words} word${words === 1 ? '' : 's'} from ${strokes} strokes` };
      });
    }
    if (++pictures > MAX_PICTURES) {
      return refused(`That is as many page pictures as one question can fetch (${MAX_PICTURES}). Answer with what you have, and say which pages you would still want.`);
    }
    return timed({ what: 'picture', page: p }, async () => {
      await saveFirst();
      const data = await reader.pagePicture(notePath, p);
      return { output: { content: [textBlock(`p. ${p + 1}:`), pngBlock(data)] }, detail: `${Math.round((data.length * 3) / 4 / 1024)} KB` };
    });
  }

  function describe(name: string, input: unknown): string {
    const parsed = pageSchema.safeParse(input);
    const where = parsed.success ? ` p. ${parsed.data.page}` : ' a page';
    if (name === 'notebook_outline') {
      return 'Reading the notebook’s outline';
    }
    return name === 'view_page' ? `Looking at${where}` : `Reading${where}`;
  }

  return { list: NOTEBOOK_TOOLS, run, describe, looked: () => [...looked] };
}
