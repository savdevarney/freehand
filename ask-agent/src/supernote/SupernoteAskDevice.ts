import { FileUtils, PluginCommAPI, PluginFileAPI, PluginManager, PluginNoteAPI } from 'sn-plugin-lib';
import { z } from 'zod';
import type { PageKeyword } from '../domain/asks';
import type { Rect, Size } from '../domain/layout';
import { within } from '../net/stream';
import type { AskDevice } from './AskDevice';

export class SupernoteError extends Error {
  constructor(readonly call: string, message: string, readonly code?: number) {
    super(`${call}: ${message}${code === undefined ? '' : ` (${code})`}`);
  }
}

// Element types from the SDK's Element model (ElementType isn't exported from the package root).
const TYPE_STROKE = 0;
const TYPE_PICTURE = 200;
const TYPE_TEXT = 500;
const TYPE_LINK = 600;
const MAIN_LAYER = 0; // Text boxes and links must be on the main layer.
/** How long the tablet may take to read one page of handwriting. */
const RECOGNIZE_MS = 90_000;

/**
 * Calls an SDK function and unwraps its {success, result, error} envelope. Takes a
 * function, not a promise, so a call that throws as it starts is reported by name.
 */
export async function step<T extends z.ZodTypeAny>(name: string, call: () => Promise<unknown>, result: T): Promise<z.infer<T>> {
  let response: unknown;
  try {
    response = await call();
  } catch (cause) {
    throw new SupernoteError(name, cause instanceof Error ? cause.message : String(cause));
  }
  const envelope = z.object({
    success: z.boolean(),
    result: result.nullish(),
    error: z.object({ code: z.number().optional(), message: z.string().optional() }).nullish(),
  }).safeParse(response);
  if (!envelope.success) {
    throw new SupernoteError(name, 'unexpected response from the Supernote');
  }
  const { success, error, result: value } = envelope.data;
  if (!success || value === null || value === undefined) {
    throw new SupernoteError(name, error?.message ?? 'no result', error?.code);
  }
  return value;
}

const ok = z.boolean();
const anything = z.unknown();
const rectSchema = z.object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() });
const element = z.record(z.string(), z.unknown());
/** An element as the SDK returns it; passed back to the SDK untouched, so not reshaped by parsing. */
type RawElement = { type?: number; uuid?: unknown; stroke?: unknown; textBox?: { textContentFull?: unknown } } & Record<string, unknown>;
const rawElement = z.custom<RawElement>(e => typeof e === 'object' && e !== null);

async function newElement(type: number, page: number): Promise<Record<string, unknown>> {
  const created = await step('createElement', () => PluginCommAPI.createElement(type), element);
  return { ...created, pageNum: page, layerNum: MAIN_LAYER };
}

async function insert(notePath: string, page: number, el: Record<string, unknown>, name: string) {
  await step(name, () => PluginFileAPI.insertElements(notePath, page, [el]), anything);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(new Error('could not read the file'));
    reader.readAsDataURL(blob);
  });
}

export class SupernoteAskDevice implements AskDevice {
  async openNote() {
    const notePath = await step('getCurrentFilePath', () => PluginCommAPI.getCurrentFilePath(), z.string());
    const page = await step('getCurrentPageNum', () => PluginCommAPI.getCurrentPageNum(), z.number());
    return { notePath, page };
  }

  pageSize(notePath: string, page: number): Promise<Size> {
    return step('getPageSize', () => PluginFileAPI.getPageSize(notePath, page), z.object({ width: z.number(), height: z.number() }));
  }

  lassoRect(): Promise<Rect> {
    return step('getLassoRect', () => PluginCommAPI.getLassoRect(), rectSchema);
  }

  async saveLassoPicture(pngPath: string) {
    const preview = await step('generateLassoPreview', () => PluginCommAPI.generateLassoPreview(pngPath), z.object({ imagePath: z.string() }).passthrough());
    return preview.imagePath;
  }

  async savePagePicture(notePath: string, page: number, pngPath: string) {
    await step('generateNotePng', () => PluginFileAPI.generateNotePng({ notePath, page, times: 1, pngPath, type: 1 }), anything);
  }

  /**
   * What's handwritten on a PDF page, as a picture of its own: Supernote keeps ink drawn on a PDF
   * in a ".mark" file beside it, and the PDF's own page picture never shows it. Resolves to the
   * picture's path, or undefined when there's no such file or it can't be drawn: the ask carries on.
   */
  async savePdfInk(pdfPath: string, page: number, pngPath: string, size: Size): Promise<string | undefined> {
    try {
      const drawn = await step('generateMarkThumbnails', () => PluginFileAPI.generateMarkThumbnails(`${pdfPath}.mark`, page, pngPath, size), anything);
      // Sent only if the picture is really there: a missing upload would stop the whole ask.
      return drawn !== false && (await FileUtils.exists(pngPath)) ? pngPath : undefined;
    } catch {
      return undefined;
    }
  }

  async readBase64(path: string) {
    return blobToBase64(await (await fetch(`file://${path}`)).blob());
  }

  async workDir() {
    return String(await PluginManager.getPluginDirPath());
  }

  async saveOpenNote() {
    await step('saveCurrentNote', () => PluginNoteAPI.saveCurrentNote(), anything);
  }

  totalPages(notePath: string) {
    return step('getNoteTotalPageNum', () => PluginFileAPI.getNoteTotalPageNum(notePath), z.number());
  }

  async keywords(notePath: string): Promise<PageKeyword[]> {
    const total = await this.totalPages(notePath);
    const pages = Array.from({ length: total }, (_, i) => i);
    const list = await step('getKeyWords', () => PluginFileAPI.getKeyWords(notePath, pages), z.array(z.object({ keyword: z.string(), page: z.number() })));
    return list.map(({ keyword, page }) => ({ keyword, page }));
  }

  /** Pages with a heading, once per heading. The tablet gives where headings are, not their words. */
  async headingPages(notePath: string): Promise<number[]> {
    const total = await this.totalPages(notePath);
    const pages = Array.from({ length: total }, (_, i) => i);
    const titles = await step('getTitles', () => PluginFileAPI.getTitles(notePath, pages), z.array(z.object({ page: z.number() }).passthrough()));
    return titles.map(t => t.page);
  }

  /** The tablet's own reading of a page's handwriting, plus any typed text on it. */
  async pageText(notePath: string, page: number): Promise<{ handwriting: string; typed: string[]; strokes: number }> {
    const list = await step('getElements', () => PluginFileAPI.getElements(page, notePath), z.array(rawElement));
    try {
      const strokes = list.filter(e => e.type === TYPE_STROKE || (e.stroke !== null && e.stroke !== undefined));
      const typed = list.map(e => e.textBox?.textContentFull).filter((t): t is string => typeof t === 'string' && t.trim().length > 0);
      if (strokes.length === 0) {
        return { handwriting: '', typed, strokes: 0 };
      }
      const size = await this.pageSize(notePath, page);
      let read: unknown;
      try {
        read = await within(step('recognizeElements', () => PluginCommAPI.recognizeElements(strokes, size), anything), RECOGNIZE_MS, 'reading the handwriting');
      } catch (error) {
        PluginCommAPI.cancelRecognize().catch(() => {});
        throw error;
      }
      return { handwriting: typeof read === 'string' ? read : JSON.stringify(read), typed, strokes: strokes.length };
    } finally {
      // The SDK caches elements natively until they are released.
      for (const el of list) {
        if (typeof el.uuid === 'string') {
          try {
            PluginCommAPI.recycleElement(el.uuid);
          } catch {
            // Releasing is best effort.
          }
        }
      }
    }
  }

  /** A page's picture, as base64 PNG; the file is removed once read. */
  async pagePicture(notePath: string, page: number): Promise<string> {
    const pngPath = `${await this.workDir()}/look-${Date.now().toString(36)}-p${page + 1}.png`;
    await this.savePagePicture(notePath, page, pngPath);
    try {
      return await this.readBase64(pngPath);
    } finally {
      await FileUtils.deleteFile(pngPath).catch(() => {});
    }
  }

  async pageTemplate(notePath: string, page: number) {
    const info = await step('getNotePageTemplate', () => PluginFileAPI.getNotePageTemplate(notePath, page), z.object({ name: z.string().min(1) }));
    return info.name;
  }

  async insertPage(notePath: string, page: number, template: string) {
    await step('insertNotePage', () => PluginFileAPI.insertNotePage({ notePath, page, template }), ok);
  }

  async removePage(notePath: string, page: number) {
    await step('removeNotePage', () => PluginFileAPI.removeNotePage(notePath, page), ok);
  }

  async addKeyword(notePath: string, page: number, keyword: string) {
    await step('insertKeyWord', () => PluginFileAPI.insertKeyWord(notePath, page, keyword), anything);
  }

  async addText(notePath: string, page: number, rect: Rect, text: string, fontSize: number) {
    const el = await newElement(TYPE_TEXT, page);
    el.textBox = {
      fontSize,
      textContentFull: text,
      textRect: rect,
      textAlign: 0,
      textBold: 0,
      textItalics: 0,
      textFrameWidthType: 0, // fixed width, so long text wraps inside the rectangle
      textFrameStyle: 0,
      textEditable: 0,
    };
    await insert(notePath, page, el, 'insertElements (text)');
  }

  async addLink(notePath: string, page: number, rect: Rect, text: string, destPage: number) {
    const el = await newElement(TYPE_LINK, page);
    el.link = {
      category: 0, // a text link
      X: rect.left,
      Y: rect.top,
      width: rect.right - rect.left,
      height: rect.bottom - rect.top,
      page,
      style: 0, // underlined
      linkType: 0, // jump to a page in a notebook
      destPath: notePath,
      destPage,
      fontSize: 36,
      fullText: text,
      showText: text,
      italic: 0,
      controlTrailNums: [],
    };
    await insert(notePath, page, el, 'insertElements (link)');
  }

  async addPicture(notePath: string, page: number, rect: Rect, pngPath: string) {
    const el = await newElement(TYPE_PICTURE, page);
    el.picture = { picturePath: pngPath, rect };
    await insert(notePath, page, el, 'insertElements (picture)');
  }

  async reload() {
    await step('reloadFile', () => PluginCommAPI.reloadFile(), anything);
  }

  async goToPage(page: number) {
    await step('jumpToPage', () => PluginCommAPI.jumpToPage(page), anything);
  }
}
