/**
 * For reads that can overlap: only the one started last may change what's shown. A read
 * started while the agent was working can come back after the one started when it finished,
 * and would put the agent's first draft back over its reply.
 */
export function newestWins() {
  let latest = 0;
  return async <T>(read: () => Promise<T>, show: (value: T) => void, failed: (error: unknown) => void) => {
    const mine = ++latest;
    try {
      const value = await read();
      if (mine === latest) {
        show(value);
      }
    } catch (error) {
      if (mine === latest) {
        failed(error);
      }
    }
  };
}
