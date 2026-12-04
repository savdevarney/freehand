import { FileUtils, PluginManager } from 'sn-plugin-lib';
import { currentKey, restoreKey } from './apiKeyFile';

/**
 * What Ask Agent needs before it can ask: permissions, an API key, and optionally a
 * notes file about the person. All asked for at the moment they're needed, because a
 * plugin update resets permissions.
 */

const PERMISSIONS: { name: string; why: string }[] = [
  { name: 'plugin.permission.FILE:READ', why: 'To read the page you ask about.' },
  { name: 'plugin.permission.FILE:WRITE', why: 'To add the reply page and the links.' },
  { name: 'plugin.permission.INTERNET', why: 'To send your question to Claude.' },
];

// requestPermission returns 1 for "this time only" and 2 for "always".
const GRANTED = new Set([1, 2]);

/** Asks for any missing permission; returns the ones still missing. */
export async function ensurePermissions(): Promise<string[]> {
  const missing: string[] = [];
  for (const { name, why } of PERMISSIONS) {
    if ((await PluginManager.hasPermission(name)) === 1) {
      continue;
    }
    if (!GRANTED.has(await PluginManager.requestPermission(name, why))) {
      missing.push(name.replace('plugin.permission.', ''));
    }
  }
  return missing;
}

export async function apiKey(): Promise<string | undefined> {
  if (!currentKey()) {
    await restoreKey();
  }
  return currentKey();
}

/** Optional notes about the person, sent with each question: Document/ask-agent/context.md. */
export const CONTEXT_FILE = '/storage/emulated/0/Document/ask-agent/context.md';

export async function personalContext(): Promise<string | undefined> {
  try {
    if (await FileUtils.exists(CONTEXT_FILE)) {
      const text = (await (await fetch(`file://${CONTEXT_FILE}`)).text()).trim();
      return text.length > 0 ? text.slice(0, 8000) : undefined;
    }
  } catch {
    // No notes is fine.
  }
  return undefined;
}
