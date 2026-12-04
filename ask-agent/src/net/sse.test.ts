import { SseParser } from './sse';

describe('SseParser', () => {
  it('returns each message once its blank line arrives, however the chunks are cut', () => {
    const parser = new SseParser();
    expect(parser.push('event: message\ndata: {"a"')).toEqual([]);
    expect(parser.push(':1}\n\nda')).toEqual(['{"a":1}']);
    expect(parser.push('ta: {"b":2}\n\ndata: {"c":3}\n\n')).toEqual(['{"b":2}', '{"c":3}']);
  });

  it('handles CRLF line endings, comments, and data split over lines', () => {
    const parser = new SseParser();
    expect(parser.push(': keep-alive\r\n\r\ndata: one\r\ndata: two\r\n\r\n')).toEqual(['one\ntwo']);
  });
});
