import { PluginCommAPI, PluginFileAPI, PluginNoteAPI } from 'sn-plugin-lib';
import { z } from 'zod';
import type { Rect } from '../domain/layout';
import { parseSparkleTag, type Point, type SparkleTag, sparklePoints, sparkleRect, sparkleTag } from '../domain/sparkle';
import { step } from './SupernoteAskDevice';

/**
 * Drawing the ✦ onto a page, and finding the ✦s already there. One pen stroke, so it looks
 * the same in a notebook and on a PDF (0.8.9: a PDF takes strokes, keeps their userData,
 * and refuses text and links).
 */

const TYPE_STROKE = 0;
const FINELINER = 10;
const BLACK = 0;
const MAIN_LAYER = 0;
const THICKNESS = 500;
const PRESSURE = 2000;

type Accessor<T> = { add: (index: number, value: T) => Promise<boolean> };
type StrokeElement = Record<string, unknown> & {
  userData?: string;
  stroke?: { penType?: number; penColor?: number; points?: Accessor<Point>; pressures?: Accessor<number> };
};

const anything = z.unknown();

async function sparkleStroke(page: number, centre: Point, tag: string): Promise<StrokeElement> {
  const response = (await PluginCommAPI.createElement(TYPE_STROKE)) as { success?: boolean; result?: StrokeElement } | StrokeElement;
  const el = ('result' in response && response.result ? response.result : response) as StrokeElement;
  if (!el.stroke?.points || !el.stroke.pressures) {
    throw new Error('createElement gave a stroke without point lists');
  }
  el.pageNum = page;
  el.layerNum = MAIN_LAYER;
  el.thickness = THICKNESS;
  el.userData = tag;
  el.stroke.penType = FINELINER;
  el.stroke.penColor = BLACK;
  for (const [i, point] of sparklePoints(centre).entries()) {
    await el.stroke.points.add(i, point);
    await el.stroke.pressures.add(i, PRESSURE);
  }
  return el;
}

export type PageRef = { file: string; page: number; kind: 'note' | 'pdf' };

const isOpen = async (file: string) =>
  String((await PluginCommAPI.getCurrentFilePath().catch(() => undefined) as { result?: unknown } | undefined)?.result ?? '') === file;

/** Draws the ✦ for a conversation and shows it; returns where it went. */
export async function drawSparkle(where: PageRef, centre: Point, conversation: string): Promise<Rect> {
  const rect = sparkleRect(centre);
  const el = await sparkleStroke(where.page, centre, sparkleTag(conversation, rect));
  const open = await isOpen(where.file);
  if (where.kind === 'pdf') {
    // Into the open PDF's ink; it shows after a reload (0.8.9).
    await step('insertPageElements', () => PluginCommAPI.insertPageElements([el], where.page), anything);
  } else {
    // Notebooks are written by path; save first so ink not yet saved isn't lost on reload.
    if (open) {
      await step('saveCurrentNote', () => PluginNoteAPI.saveCurrentNote(), anything);
    }
    try {
      await step('insertElements (✦)', () => PluginFileAPI.insertElements(where.file, where.page, [el]), anything);
    } catch (byPath) {
      // A stroke by path is untried on the device (text and links are proven); the open
      // file's own call worked for strokes on a PDF.
      if (!open) {
        throw byPath;
      }
      await step('insertPageElements', () => PluginCommAPI.insertPageElements([el], where.page), anything);
    }
  }
  if (open) {
    await step('reloadFile', () => PluginCommAPI.reloadFile(), anything);
  }
  forgetPage(where.file, where.page);
  return rect;
}

const elementList = z.array(z.object({ userData: z.string().nullish() }).passthrough());

/** The ✦s on a page, read from the page itself. */
export async function sparklesOn(file: string, page: number): Promise<SparkleTag[]> {
  const list = await step('getElements', () => PluginFileAPI.getElements(page, file), elementList);
  return list.map(e => parseSparkleTag(e.userData ?? undefined)).filter((t): t is SparkleTag => !!t);
}

// A finger lands on the page often (a hand resting on the screen while writing), so each page is read once
// and kept briefly rather than on every touch.
const CACHE_MS = 20_000;
const cache = new Map<string, { at: number; tags: SparkleTag[] }>();
const key = (file: string, page: number) => `${page}:${file}`;

export function forgetPage(file: string, page: number): void {
  cache.delete(key(file, page));
}

export async function sparklesOnCached(file: string, page: number): Promise<SparkleTag[]> {
  const hit = cache.get(key(file, page));
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return hit.tags;
  }
  const tags = await sparklesOn(file, page);
  cache.set(key(file, page), { at: Date.now(), tags });
  return tags;
}
