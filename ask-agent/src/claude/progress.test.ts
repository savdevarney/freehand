import { describeMcpToolUse, describeToolUse } from './progress';

describe('describeToolUse', () => {
  it.each([
    ['read', { file_path: '/mnt/session/uploads/question.png' }, 'Looking at your pages'],
    ['read', { file_path: '/mnt/memory/store/notes.md' }, 'Reading its memory'],
    ['read', { file_path: '/workspace/plan.md' }, 'Reading a file'],
    ['edit', { file_path: '/mnt/memory/store/notes.md' }, 'Writing in its memory'],
    ['write', { file_path: '/workspace/out.md' }, 'Writing a note'],
    ['glob', { pattern: '/mnt/memory/**/*.md' }, 'Searching its memory'],
    ['bash', { command: 'ls' }, 'Using bash'],
  ])('%s %j → %s', (name, input, expected) => {
    expect(describeToolUse(name, input)).toBe(expected);
  });
});

describe('describeMcpToolUse', () => {
  it.each([
    ['get_file_contents', {}, 'Reading'],
    ['search_code', {}, 'Searching'],
    ['push_files', {}, 'Saving a change'],
    ['send_invite', {}, 'Using send_invite'],
  ])('%s → %s', (name, input, expected) => {
    expect(describeMcpToolUse(name, input)).toBe(expected);
  });
});
