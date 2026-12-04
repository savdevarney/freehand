/**
 * Splits a Server-Sent Events stream into its messages' data. Chunks arrive cut at any
 * point (mid-line, mid-message), so the parser keeps the unfinished tail until the
 * blank line that ends a message.
 *
 * The format: lines of `field: value`, a blank line ends a message. Only `data` lines
 * matter here; both APIs put one JSON object in them. `event:` names and `:` comments
 * are ignored.
 */
export class SseParser {
  private buffer = '';

  /** Feeds a chunk; returns the data of every message the chunk completed. */
  push(chunk: string): string[] {
    this.buffer += chunk.replace(/\r\n?/g, '\n');
    const messages: string[] = [];
    let end = this.buffer.indexOf('\n\n');
    while (end !== -1) {
      const block = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const data = block
        .split('\n')
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) {
        messages.push(data);
      }
      end = this.buffer.indexOf('\n\n');
    }
    return messages;
  }
}
