import { settingsFrom } from './agentSettings';
import { toMessages } from './backends';

jest.mock('sn-plugin-lib', () => ({}));
jest.mock('./setup', () => ({}));
jest.mock('../supernote/conversationNotebook', () => ({}));
jest.mock('../supernote/SupernoteAskDevice', () => ({ SupernoteAskDevice: class {} }));

describe('settingsFrom', () => {
  it('is the Claude API with the default model when nothing is set', () => {
    expect(settingsFrom({})).toEqual({ mode: 'api', model: 'claude-opus-5-5' });
  });

  it('takes a model for the Claude API', () => {
    expect(settingsFrom({ model: 'claude-sonnet-5-5' })).toEqual({ mode: 'api', model: 'claude-sonnet-5-5' });
  });

  it('is my Claude agent when both IDs are given', () => {
    expect(settingsFrom({ agentId: 'agent_1', environmentId: 'env_1', vaultIds: ['vlt_1'] })).toMatchObject({
      mode: 'agent',
      agent: { agentId: 'agent_1', environmentId: 'env_1', vaultIds: ['vlt_1'], memoryStoreIds: [] },
    });
  });

  it('refuses half an agent', () => {
    expect(() => settingsFrom({ agentId: 'agent_1' })).toThrow('both agentId and environmentId');
  });
});

describe('toMessages', () => {
  it('alternates the sides, merging two turns in a row from the same side', () => {
    const first = [{ type: 'text' as const, text: 'Q' }];
    const messages = toMessages(first, [
      { who: 'agent', text: 'A1' },
      { who: 'you', text: 'F1' },
      { who: 'you', text: 'F1 again' },
      { who: 'agent', text: 'A2' },
    ]);
    expect(messages.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(messages[2].content).toBe('F1\n\nF1 again');
  });
});
