/**
 * What a command prints, and where. A person at a terminal gets a few plain lines; a program (a
 * pipe, a file, an agent's shell) gets JSON on stdout. --json asks for the JSON at a terminal too.
 * Node only: the Apps Script never imports this.
 */

/** Whether to print JSON on stdout: it was asked for, or nobody is reading stdout at a terminal. */
export function wantsJson(argv: readonly string[], tty = Boolean(process.stdout.isTTY)): boolean {
  return argv.includes('--json') || !tty
}
