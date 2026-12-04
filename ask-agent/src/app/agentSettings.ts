import { FileUtils, PluginManager } from 'sn-plugin-lib';
import { z } from 'zod';
import type { AgentSettings } from '../claude/askAgent';
import { DEFAULT_MODEL } from '../claude/askClaude';

/**
 * How Ask Agent reaches Claude, from one settings file, Document/ask-agent/ask-agent.json:
 *
 *   Claude API: an API key (claude-key.txt) and, optionally, a model.
 *     { "model": "claude-opus-5-5" }
 *
 *   My Claude agent: the same key, plus the IDs of an agent and its environment from the
 *   Claude Console, and optionally vaults and memory stores to attach.
 *     { "agentId": "agent_…", "environmentId": "env_…", "vaultIds": ["vlt_…"], "memoryStoreIds": ["memstore_…"] }
 *
 * Load it once in Settings; the plugin keeps a private copy, and while that copy exists it
 * re-reads the file on each ask so a change synced from Drive applies by itself. None of
 * these IDs are secret; the key is kept separately.
 */
export const SETTINGS_FILE = '/storage/emulated/0/Document/ask-agent/ask-agent.json';
const PRIVATE_NAME = 'ask-agent.json';

const settingsSchema = z.object({
  model: z.string().min(1).optional(),
  agentId: z.string().startsWith('agent_').optional(),
  environmentId: z.string().startsWith('env_').optional(),
  memoryStoreIds: z.array(z.string().startsWith('memstore_')).default([]),
  vaultIds: z.array(z.string().startsWith('vlt_')).default([]),
});

export type ClaudeSettings = { mode: 'api'; model: string } | { mode: 'agent'; model: string; agent: AgentSettings };

export function settingsFrom(raw: unknown): ClaudeSettings {
  const s = settingsSchema.parse(raw);
  const model = s.model ?? DEFAULT_MODEL;
  if (s.agentId && s.environmentId) {
    return { mode: 'agent', model, agent: { agentId: s.agentId, environmentId: s.environmentId, memoryStoreIds: s.memoryStoreIds, vaultIds: s.vaultIds } };
  }
  if (s.agentId || s.environmentId) {
    throw new Error('an agent needs both agentId and environmentId');
  }
  return { mode: 'api', model };
}

const privatePath = async () => `${await PluginManager.getPluginDirPath()}/${PRIVATE_NAME}`;

async function readSettings(path: string): Promise<ClaudeSettings> {
  const text = await (await fetch(`file://${path}`)).text();
  return settingsFrom(JSON.parse(text));
}

/** The current choice; the Claude API with the default model until a settings file is loaded. */
export async function claudeSettings(): Promise<ClaudeSettings> {
  try {
    const path = await privatePath();
    if (!(await FileUtils.exists(path))) {
      return { mode: 'api', model: DEFAULT_MODEL };
    }
    if (await FileUtils.exists(SETTINGS_FILE)) {
      try {
        const current = await readSettings(SETTINGS_FILE);
        await FileUtils.deleteFile(path);
        await FileUtils.copyFile(SETTINGS_FILE, path);
        return current;
      } catch {
        // A half-synced or broken file on Drive; the last good copy still works.
      }
    }
    return await readSettings(path);
  } catch {
    return { mode: 'api', model: DEFAULT_MODEL };
  }
}

/** The agent to ask, when the setting is "My Claude agent". */
export async function agentSettings(): Promise<AgentSettings | undefined> {
  const settings = await claudeSettings();
  return settings.mode === 'agent' ? settings.agent : undefined;
}

/** Copies Document/ask-agent/ask-agent.json in, after checking it. */
export async function importSettings(): Promise<string> {
  if (!(await FileUtils.exists(SETTINGS_FILE))) {
    return 'No ask-agent.json in Document/ask-agent. Ask Agent uses the Claude API with the default model.';
  }
  const settings = await readSettings(SETTINGS_FILE);
  const path = await privatePath();
  // Copying onto an existing file may not overwrite it on the device; start clean.
  if (await FileUtils.exists(path)) {
    await FileUtils.deleteFile(path);
  }
  if (!(await FileUtils.copyFile(SETTINGS_FILE, path))) {
    return 'Could not copy the settings into the plugin.';
  }
  return settings.mode === 'agent'
    ? `Using your Claude agent ${settings.agent.agentId}, with ${settings.agent.memoryStoreIds.length} memory store(s) and ${settings.agent.vaultIds.length} vault(s).`
    : `Using the Claude API with ${settings.model}.`;
}

/** Back to the Claude API with the default model. */
export async function forgetSettings(): Promise<void> {
  const path = await privatePath();
  if (await FileUtils.exists(path)) {
    await FileUtils.deleteFile(path);
  }
}
