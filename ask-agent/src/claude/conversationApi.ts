import { z } from 'zod';
import { type ConversationSummary, newestFirst, summaryOf, type Turn, turnsOf } from '../domain/conversations';
import { API, AgentError, type AgentSettings, headers, json } from './askAgent';

/**
 * Reading and updating conversations, which are sessions of your agent. The plugin keeps
 * no list of its own: the agent's sessions are the list, so it survives a reinstall.
 */

const sessionSchema = z.object({
  id: z.string(),
  created_at: z.string().optional(),
  status: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});
const sessionPage = z.object({ data: z.array(sessionSchema), next_page: z.string().nullable().optional() });

const PAGE_SIZE = 50;
const MAX_PAGES = 4;

/** Every conversation started from the page, newest first. */
export async function listConversations(apiKey: string, settings: AgentSettings): Promise<ConversationSummary[]> {
  const found: ConversationSummary[] = [];
  let page: string | undefined;
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const query = new URLSearchParams({ agent_id: settings.agentId, order: 'desc', limit: String(PAGE_SIZE) });
    if (page) {
      query.set('page', page);
    }
    const body = sessionPage.safeParse(await json(await fetch(`${API}/sessions?${query.toString()}`, { headers: headers(apiKey) }), 'list conversations'));
    if (!body.success) {
      throw new AgentError('list conversations: unexpected response');
    }
    body.data.data.forEach(s => {
      const summary = summaryOf(s);
      if (summary) {
        found.push(summary);
      }
    });
    if (!body.data.next_page) {
      break;
    }
    page = body.data.next_page;
  }
  return found.sort(newestFirst);
}

export async function getConversation(apiKey: string, id: string): Promise<ConversationSummary | undefined> {
  const response = await fetch(`${API}/sessions/${id}`, { headers: headers(apiKey) });
  if (response.status === 404) {
    return undefined; // deleted
  }
  const body = sessionSchema.safeParse(await json(response, 'read conversation'));
  return body.success ? summaryOf(body.data) : undefined;
}

const eventsSchema = z.object({
  data: z.array(z.object({ type: z.string(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional() })),
});

/** The turns so far; `firstQuestion` stands in for the plugin's own wording of the first ask. */
export async function conversationTurns(apiKey: string, id: string, firstQuestion: string): Promise<Turn[]> {
  const body = eventsSchema.safeParse(await json(await fetch(`${API}/sessions/${id}/events`, { headers: headers(apiKey) }), 'read conversation'));
  if (!body.success) {
    throw new AgentError('read conversation: unexpected response');
  }
  return turnsOf(body.data.data, firstQuestion);
}

const resourcesSchema = z.object({ data: z.array(z.object({ type: z.string(), file_id: z.string().optional() }).passthrough()) });

/**
 * Deletes the conversation at Anthropic: the page pictures it was sent, then the session and
 * its history. Pictures go first, because once the session is gone nothing says which they were.
 */
export async function deleteConversation(apiKey: string, id: string): Promise<void> {
  const listed = await fetch(`${API}/sessions/${id}/resources`, { headers: headers(apiKey) });
  if (listed.status !== 404) {
    const resources = resourcesSchema.safeParse(await json(listed, 'list pictures'));
    if (!resources.success) {
      throw new AgentError('list pictures: unexpected response');
    }
    for (const fileId of resources.data.data.filter(r => r.type === 'file' && r.file_id).map(r => r.file_id as string)) {
      const gone = await fetch(`${API}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE', headers: headers(apiKey) });
      // Already gone counts as deleted.
      if (gone.status !== 404) {
        await json(gone, 'delete picture');
      }
    }
  }
  const response = await fetch(`${API}/sessions/${id}`, { method: 'DELETE', headers: headers(apiKey) });
  // Already gone counts as deleted.
  if (response.status !== 404) {
    await json(response, 'delete conversation');
  }
}

/** Replaces the session's metadata (the plugin always sends the whole set). */
export async function updateConversation(apiKey: string, id: string, metadata: Record<string, string>): Promise<void> {
  await json(
    await fetch(`${API}/sessions/${id}`, {
      method: 'POST',
      headers: { ...headers(apiKey), 'content-type': 'application/json' },
      body: JSON.stringify({ metadata }),
    }),
    'update conversation',
  );
}
