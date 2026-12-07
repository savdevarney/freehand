import { z } from 'zod';

/**
 * What the Ask Agent screen shows while an answer is on its way: the step the answerer
 * is on, and the reply text so far once it starts writing.
 */
export type AskProgress = { step: string; text?: string };
export type OnProgress = (progress: AskProgress) => void;

const toolInput = z.record(z.string(), z.unknown());

/** The first path-like string in a tool's input: read and write take a file, glob and grep a pattern. */
function pathIn(input: unknown): string {
  const parsed = toolInput.safeParse(input);
  if (!parsed.success) {
    return '';
  }
  for (const value of Object.values(parsed.data)) {
    if (typeof value === 'string' && value.includes('/')) {
      return value;
    }
  }
  return '';
}

/**
 * One line, in plain words, for a step an agent takes with its built-in tools. General on
 * purpose: it works for any agent, not one particular memory layout.
 */
export function describeToolUse(name: string, input: unknown): string {
  const tool = name.toLowerCase();
  const path = pathIn(input);
  if (path.includes('/mnt/session/uploads')) {
    return 'Looking at your pages';
  }
  if (tool === 'write' || tool === 'edit') {
    return path.includes('/mnt/memory') ? 'Writing in its memory' : 'Writing a note';
  }
  if (tool === 'glob' || tool === 'grep') {
    return path.includes('/mnt/memory') ? 'Searching its memory' : 'Searching';
  }
  if (tool === 'read') {
    return path.includes('/mnt/memory') ? 'Reading its memory' : 'Reading a file';
  }
  if (tool === 'web_search') {
    return 'Searching the web';
  }
  if (tool === 'web_fetch') {
    return 'Reading a web page';
  }
  return `Using ${tool}`;
}

/** One line for a step an agent takes with a tool from an MCP server it is connected to. */
export function describeMcpToolUse(name: string, _input: unknown): string {
  const tool = name.toLowerCase();
  if (/search/.test(tool)) {
    return 'Searching';
  }
  if (/(create|update|write|push|save|edit)/.test(tool)) {
    return 'Saving a change';
  }
  if (/(get|read|list|fetch)/.test(tool)) {
    return 'Reading';
  }
  return `Using ${name}`;
}
