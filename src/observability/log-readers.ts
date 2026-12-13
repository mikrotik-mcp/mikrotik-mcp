/** A browser can stop its own live and history reads without stopping other viewers. */
const active = new Map<string, Set<() => void>>();
const paused = new Set<string>();

export const validLogReader = (id: string) => /^[0-9a-f]{32}$/.test(id);
export const logReaderPaused = (id?: string) => id !== undefined && paused.has(id);

/** Track only active operations. Older clients without a reader still unsubscribe on close. */
export function trackLogRead(id: string | undefined, cancel: () => void) {
  if (!id) return () => {};
  const reads = active.get(id) ?? new Set();
  reads.add(cancel);
  active.set(id, reads);
  return () => {
    reads.delete(cancel);
    if (!reads.size && active.get(id) === reads) active.delete(id);
  };
}

export function setLogReaderPaused(id: string, value: boolean) {
  if (!value) {
    paused.delete(id);
    return;
  }
  // The durable preference lives in the browser. Bound abandoned server-side holds.
  if (!paused.has(id) && paused.size >= 1024) paused.delete(paused.values().next().value!);
  paused.add(id);
  const reads = active.get(id);
  active.delete(id);
  if (reads) for (const cancel of reads) cancel();
}
