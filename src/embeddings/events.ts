/** Coalesce progress notifications. Subscribers re-read authorized state after reconnect. */
const listeners = new Set<() => void>();
let pending: ReturnType<typeof setTimeout> | undefined;
export function observeIndex(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function notifyIndex() {
  if (pending || !listeners.size) return;
  pending = setTimeout(() => {
    pending = undefined;
    for (const fn of listeners)
      try {
        fn();
      } catch {
        listeners.delete(fn);
      }
  }, 400);
  pending.unref?.();
}
