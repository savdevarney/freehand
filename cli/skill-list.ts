/**
 * Freehand's skills: the name an agent knows each one by, and its folder under skills/. One list,
 * for `freehand skills` (cli/skills.ts), the docs (docs-site/scripts/reference.ts) and the test
 * that keeps skills, docs and commands in step (tools/lockstep.test.ts).
 */
export const SKILLS: Record<string, string> = {
  'freehand-setup': 'setup',
  'freehand-send': 'send',
  'freehand-apply': 'apply',
  'freehand-read': 'read',
  'freehand-convert': 'convert',
  'freehand-adapt': 'adapt',
  'google-doc-images': 'google-doc-images',
}
