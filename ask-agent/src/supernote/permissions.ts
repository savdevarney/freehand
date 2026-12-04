import { PluginManager } from 'sn-plugin-lib';

// Both must also be listed under "uses-permissions" in PluginConfig.json.
const FILE_READ = 'plugin.permission.FILE:READ';
const FILE_WRITE = 'plugin.permission.FILE:WRITE';

// requestPermission returns 1 for "this time only" and 2 for "always".
const GRANTED = new Set([1, 2]);

async function ensure(permission: string, why: string): Promise<boolean> {
  if ((await PluginManager.hasPermission(permission)) === 1) {
    return true;
  }
  return GRANTED.has(await PluginManager.requestPermission(permission, why));
}

/**
 * Checked before every action, not once at start: "allow this time only" ends when
 * the plugin closes, and asking again is the only way to get it back.
 */
export async function ensureNotebookAccess(): Promise<boolean> {
  return (
    (await ensure(FILE_READ, 'To read keywords and replies in your notebooks.')) &&
    (await ensure(FILE_WRITE, 'To tag questions and add reply pages.'))
  );
}
