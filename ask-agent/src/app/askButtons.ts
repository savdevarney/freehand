import { PluginCommAPI, PluginDocAPI, PluginManager } from 'sn-plugin-lib';
import { sparkleAt } from '../domain/sparkle';
import { sparklesOnCached } from '../supernote/sparkleMarks';
import { requestOpen, type Selection } from './conversations';

/**
 * The ways into Ask Agent from the page:
 *   - ✦ Ask in the lasso menu, in a notebook or on a PDF's handwriting
 *   - ✦ Ask on the bar over text selected in a PDF
 *   - a finger tap on a ✦ the plugin drew, which opens that conversation
 * Presses are recorded here, when the plugin starts, so one isn't lost if the screen
 * mounts after it arrives; the screen takes the pending ask and runs it.
 */

export const LASSO_BUTTON_ID = 101;
export const SELECTION_BUTTON_ID = 102;
// 0.8 probe buttons, no longer offered: the Supernote remembers buttons by id.
const RETIRED_BUTTON_IDS = [103, 104];

const LASSO_TOOLBAR = 2;
const SELECTION_TOOLBAR = 3;

export type PendingAsk = { kind: 'lasso'; at: number } | { kind: 'selection'; at: number; selection: Selection };

const FRESH_MS = 15_000;
let pending: PendingAsk | undefined;
let onPending: (() => void) | undefined;

/** The ask waiting to run, once, if it's recent (an old press wasn't meant for now). */
export function takePendingAsk(): PendingAsk | undefined {
  const ask = pending;
  pending = undefined;
  return ask && Date.now() - ask.at <= FRESH_MS ? ask : undefined;
}

export function onPendingAsk(listener: () => void): () => void {
  onPending = listener;
  listener();
  return () => {
    if (onPending === listener) {
      onPending = undefined;
    }
  };
}

const value = (r: unknown) => (r && typeof r === 'object' && 'result' in r ? (r as { result: unknown }).result : r);

export function registerAskButtons(icon: string): void {
  PluginManager.registerButton(LASSO_TOOLBAR, ['NOTE', 'DOC'], {
    id: LASSO_BUTTON_ID,
    name: 'Ask',
    icon,
    showType: 1,
    // Required for lasso buttons; without it (0.3.1-0.3.3) the lasso menu crashed.
    // 0 strokes, 1 title, 2 image, 3 text, 4 link, 5 shapes.
    editDataTypes: [0, 1, 2, 3, 4, 5],
  });
  PluginManager.registerButton(SELECTION_TOOLBAR, ['DOC'], { id: SELECTION_BUTTON_ID, name: '✦ Ask', icon, showType: 1 });
  RETIRED_BUTTON_IDS.forEach(id => PluginManager.unregisterButton(id).catch(() => {}));

  PluginManager.registerButtonListener({
    onButtonPress: event => {
      if (event.id === LASSO_BUTTON_ID) {
        pending = { kind: 'lasso', at: Date.now() };
        onPending?.();
      }
      if (event.id === SELECTION_BUTTON_ID) {
        const at = Date.now();
        // Read the selection right away, before the screen opens over it.
        Promise.all([PluginDocAPI.getLastSelectedText(), PluginCommAPI.getCurrentFilePath(), PluginCommAPI.getCurrentPageNum()])
          .then(([text, file, page]) => {
            pending = { kind: 'selection', at, selection: { text: String(value(text) ?? ''), file: String(value(file) ?? ''), page: Number(value(page) ?? 0) } };
            onPending?.();
          })
          .catch(() => {
            pending = { kind: 'selection', at, selection: { text: '', file: '', page: 0 } };
            onPending?.();
          });
      }
    },
  });
}

const FINGER = 1;
const TOUCH_UP = 1;

const tapLog: string[] = [];
/** The last few ✦ taps, for Settings (diagnostics). */
export const sparkleTapLog = () => [...tapLog];
const logTap = (line: string) => {
  tapLog.push(`${new Date().toLocaleTimeString()} ${line}`);
  tapLog.splice(0, Math.max(0, tapLog.length - 8));
};

/**
 * A finger tap on a ✦ opens its conversation. The ✦s are read from the page itself
 * (their userData), so taps work after a restart or a reinstall. Page coordinates only
 * match while the page isn't zoomed; the conversations list is the way in otherwise.
 */
// Plugin life messages: 2 when the screen opens, 3 when it closes (0.8.6).
const SCREEN_OPENED = 2;
const SCREEN_CLOSED = 3;
let screenOpen = false;

export function listenForSparkleTaps(): void {
  PluginManager.registerPluginLifeListener({
    onMsg: msg => {
      const state = ((msg?.data ?? msg) as { state?: number } | undefined)?.state;
      screenOpen = state === SCREEN_OPENED ? true : state === SCREEN_CLOSED ? false : screenOpen;
    },
  });
  PluginManager.registerMotionListener(1, {
    onMsg: msg => {
      // Taps on the plugin's own screen aren't taps on the page under it.
      if (screenOpen || msg?.action !== TOUCH_UP || msg.toolType !== FINGER) {
        return;
      }
      const tap = { x: Number(msg.x), y: Number(msg.y) };
      (async () => {
        const file = String(value(await PluginCommAPI.getCurrentFilePath()) ?? '');
        const page = Number(value(await PluginCommAPI.getCurrentPageNum()) ?? 0);
        if (!file) {
          return;
        }
        const hit = sparkleAt(await sparklesOnCached(file, page), tap);
        if (hit) {
          logTap(`✦ at ${Math.round(tap.x)},${Math.round(tap.y)} p. ${page + 1}: opening`);
          requestOpen(hit.conversation);
          await PluginManager.showPluginView();
        }
      })().catch(error => logTap(`tap failed: ${error instanceof Error ? error.message : String(error)}`));
    },
  });
}
