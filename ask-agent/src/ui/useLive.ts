import { useEffect, useState } from 'react';
import { onConversationsChange } from '../app/conversations';

/**
 * Redraws when a live conversation changes, at most once a second: a streaming reply
 * changes many times a second, and every e-ink redraw is slow and flickers.
 * Returns a counter that changes on each redraw.
 */
export function useLive(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let dirty = false;
    const unsubscribe = onConversationsChange(() => {
      dirty = true;
    });
    const timer = setInterval(() => {
      if (dirty) {
        dirty = false;
        setVersion(v => v + 1);
      }
    }, 1000);
    return () => {
      unsubscribe();
      clearInterval(timer);
    };
  }, []);
  return version;
}
