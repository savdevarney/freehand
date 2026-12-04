import { FileUtils, PluginManager } from 'sn-plugin-lib';

/** The key, once loaded; kept for as long as the plugin's JavaScript runs. */
let loadedKey: string | undefined;
export const currentKey = () => loadedKey;
const rememberKey = (key: string) => {
  loadedKey = key;
};

/**
 * Getting a long API key onto the device without typing it: you put it in a text
 * file (over Wi-Fi with Browse & Access, or USB), the plugin copies it into its own
 * private folder, deletes the original, and reads the private copy on every start.
 */
const INCOMING = [
  '/storage/emulated/0/Document/ask-agent/claude-key.txt',
  '/storage/emulated/0/INBOX/claude-key.txt',
];
const PRIVATE_NAME = 'claude-key.txt';

const privatePath = async () => `${await PluginManager.getPluginDirPath()}/${PRIVATE_NAME}`;

async function readText(path: string): Promise<string> {
  return (await (await fetch(`file://${path}`)).text()).trim();
}

/** Describes a key without revealing it: length, prefix, and where any odd characters are. */
export function describeKey(key: string): string {
  const odd = [...key]
    .map((char, i) => ({ i, code: char.charCodeAt(0) }))
    .filter(({ code }) => !/[A-Za-z0-9_-]/.test(String.fromCharCode(code)));
  const oddText = odd.length === 0
    ? 'no unexpected characters'
    : `unexpected characters at ${odd.map(({ i, code }) => `position ${i + 1} (code ${code})`).join(', ')}`;
  return `${key.length} characters, starts "${key.slice(0, 7)}", ${oddText}`;
}

async function findIncoming(): Promise<string | undefined> {
  for (const path of INCOMING) {
    if (await FileUtils.exists(path)) {
      return path;
    }
  }
  return undefined;
}

/**
 * Loading the key one step per tap: read, copy privately, delete the original. Doing it
 * in one go closed the plugin on the device with no message (a native crash), and one
 * step per tap shows which step fails.
 */
export const KEY_STEPS = ['Read key file', 'Copy key privately', 'Delete key file'] as const;

export async function runKeyStep(step: number): Promise<string> {
  const incoming = await findIncoming();
  switch (step) {
    case 0: {
      if (!incoming) {
        return `no key file found (looked for ${INCOMING.join(' and ')})`;
      }
      const key = await readText(incoming);
      if (!key) {
        throw new Error('the key file is empty');
      }
      rememberKey(key);
      return `read ${incoming}: ${describeKey(key)}`;
    }
    case 1: {
      if (!incoming) {
        return 'no key file to copy';
      }
      const copy = await privatePath();
      const copied = await FileUtils.copyFile(incoming, copy);
      return `copied to the plugin folder: ${copied}; private copy exists: ${await FileUtils.exists(copy)}`;
    }
    default: {
      if (!incoming) {
        return 'no key file left to delete';
      }
      return `deleted ${incoming}: ${await FileUtils.deleteFile(incoming)}`;
    }
  }
}

/** Called at plugin start, so a key loaded once survives the plugin and the device restarting. */
export async function restoreKey(): Promise<void> {
  try {
    const path = await privatePath();
    if (await FileUtils.exists(path)) {
      rememberKey(await readText(path));
    }
  } catch {
    // No saved key yet; Settings says so.
  }
}
