/**
 * Reads an HTTP response as it arrives. React Native's fetch on Hermes hands back the
 * body only once it is complete, but its XMLHttpRequest reports the text received so
 * far on every progress event, so streaming goes through XHR.
 */
export type StreamRequest = { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string };

export type StreamHandle = {
  /** Settles once the server has answered with a success status. */
  opened: Promise<void>;
  /** Settles when the response ends (or close() is called); rejects on an HTTP or network error. */
  done: Promise<void>;
  close: () => void;
};

/** Opens a stream; `onText` gets each new piece of the body, in order. */
export type OpenStream = (request: StreamRequest, onText: (chunk: string) => void) => StreamHandle;

export class StreamError extends Error {}

const errorMessage = (status: number, body: string) => {
  try {
    const parsed: unknown = JSON.parse(body);
    const message = (parsed as { error?: { message?: unknown } }).error?.message;
    return typeof message === 'string' ? `HTTP ${status}: ${message}` : `HTTP ${status}`;
  } catch {
    return `HTTP ${status}`;
  }
};

export const openXhrStream: OpenStream = (request, onText) => {
  const xhr = new XMLHttpRequest();
  let seen = 0;
  let closed = false;
  let markOpened: () => void = () => {};
  let failOpened: (error: Error) => void = () => {};
  const opened = new Promise<void>((resolve, reject) => { markOpened = resolve; failOpened = reject; });

  const flush = () => {
    if (xhr.status >= 400) {
      return;
    }
    const text = xhr.responseText ?? '';
    if (text.length > seen) {
      const chunk = text.slice(seen);
      seen = text.length;
      onText(chunk);
    }
  };

  const done = new Promise<void>((resolve, reject) => {
    const fail = (error: Error) => { failOpened(error); reject(error); };
    // Both handlers: React Native only sends incremental data when one of them is set.
    xhr.onprogress = flush;
    xhr.onreadystatechange = () => {
      if (xhr.readyState === XMLHttpRequest.HEADERS_RECEIVED && xhr.status > 0 && xhr.status < 400) {
        markOpened();
      }
      if (xhr.readyState >= XMLHttpRequest.LOADING) {
        flush();
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 400) {
        fail(new StreamError(errorMessage(xhr.status, xhr.responseText ?? '')));
        return;
      }
      flush();
      markOpened();
      resolve();
    };
    xhr.onerror = () => fail(new StreamError(closed ? 'closed' : 'network request failed'));
    xhr.onabort = () => { markOpened(); resolve(); };
  });
  // Callers may await only one of the two; neither should surface as unhandled.
  opened.catch(() => {});
  done.catch(() => {});

  xhr.open(request.method, request.url);
  for (const [name, value] of Object.entries(request.headers)) {
    xhr.setRequestHeader(name, value);
  }
  xhr.send(request.body ?? null);

  return {
    opened,
    done,
    close: () => {
      if (!closed) {
        closed = true;
        xhr.abort();
      }
    },
  };
};

/** Resolves with the promise's value, or rejects after `ms`. */
export function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new StreamError(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}
