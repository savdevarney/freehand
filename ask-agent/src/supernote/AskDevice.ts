import type { PageKeyword } from '../domain/asks';
import type { Rect, Size } from '../domain/layout';

/**
 * What the lasso ask needs from the Supernote, in our own terms: a port the workflow
 * depends on, with the sn-plugin-lib adapter in SupernoteAskDevice and an in-memory
 * fake for tests.
 *
 * Every write takes the notebook's path. The SDK's pathless editor calls
 * (PluginNoteAPI.insertText and friends) are never used: on the device they wrote into
 * a different notebook than the one the plugin reported.
 */
export interface AskDevice {
  /** The notebook and page on screen. */
  openNote(): Promise<{ notePath: string; page: number }>;
  pageSize(notePath: string, page: number): Promise<Size>;
  /** Where the current lasso selection is. */
  lassoRect(): Promise<Rect>;
  /** Saves a picture of the lasso selection and returns its path. */
  saveLassoPicture(pngPath: string): Promise<string>;
  savePagePicture(notePath: string, page: number, pngPath: string): Promise<void>;
  readBase64(path: string): Promise<string>;
  /** The plugin's private folder, for working files. */
  workDir(): Promise<string>;

  /** Writes the editor's unsaved ink to the file. Do this before any change by path. */
  saveOpenNote(): Promise<void>;
  totalPages(notePath: string): Promise<number>;
  keywords(notePath: string): Promise<PageKeyword[]>;
  pageTemplate(notePath: string, page: number): Promise<string>;
  /** Adds a page so that the new page has index `page`. */
  insertPage(notePath: string, page: number, template: string): Promise<void>;
  removePage(notePath: string, page: number): Promise<void>;
  addKeyword(notePath: string, page: number, keyword: string): Promise<void>;
  addText(notePath: string, page: number, rect: Rect, text: string, fontSize: number): Promise<void>;
  addLink(notePath: string, page: number, rect: Rect, text: string, destPage: number): Promise<void>;
  addPicture(notePath: string, page: number, rect: Rect, pngPath: string): Promise<void>;
  /** Re-reads the open file so the editor shows changes made by path. */
  reload(): Promise<void>;
  goToPage(page: number): Promise<void>;
}
