import type { LiveConversation } from '../app/conversations';
import type { ConversationSummary } from '../domain/conversations';
import { mergeLive } from './ConversationList';

jest.mock('sn-plugin-lib', () => ({}));
jest.mock('../app/agentSettings', () => ({}));
jest.mock('../app/setup', () => ({}));
jest.mock('../app/conversations', () => ({}));

const saved = (id: string, status: ConversationSummary['status']): ConversationSummary => ({
  id, createdAt: '2026-12-01T20:00:00Z', file: '/Note/Daily.note', page: 0, kind: 'note', status, preview: 'old',
});
const running = (id: string, status: LiveConversation['turn']['status'], text?: string): LiveConversation => ({
  id, file: '/Note/Daily.note', page: 1, kind: 'note', meta: { app: 'ask-agent', file: '/Note/Daily.note', page: '1', kind: 'note' }, turn: { status, step: 'Reading its notes', text },
});

describe('mergeLive', () => {
  it('lays the live status and streaming text over the saved row', () => {
    const [row] = mergeLive([saved('a', 'replied')], [running('a', 'asking', 'Half a reply')]);
    expect(row).toMatchObject({ id: 'a', status: 'asking', preview: 'Half a reply' });
  });

  it('puts a just-started conversation on top before the list knows it', () => {
    const rows = mergeLive([saved('a', 'replied')], [running('b', 'sending')]);
    expect(rows.map(r => r.id)).toEqual(['b', 'a']);
    expect(rows[0].preview).toBe('Reading its notes');
  });
});
