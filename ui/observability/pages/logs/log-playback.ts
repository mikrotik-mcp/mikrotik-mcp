import { useSyncExternalStore } from "react";
import { postJson } from "../../services/api";

const readerKey = "mt-logs-reader";
const pauseKey = "mt-logs-paused";
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Private windows can still pause this page. */
  }
}

/** An opaque subscription group for this browser, independent of dashboard authentication. */
function readerId() {
  const stored = read(readerKey);
  if (stored && /^[0-9a-f]{32}$/.test(stored)) return stored;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  save(readerKey, id);
  return id;
}

export const logReader = readerId();
const listeners = new Set<() => void>();
let state = { paused: read(pauseKey) === "1", pending: false, failure: "" };
function publish(paused: boolean, pending = false, failure = "") {
  state = { paused, pending, failure };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const sync = () => {
    const saved = read(pauseKey);
    if (!state.pending && saved !== null && (saved === "1") !== state.paused)
      publish(saved === "1");
  };
  window.addEventListener("storage", sync);
  sync();
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", sync);
  };
}

/** A suspended tab may hear about the hold from the server before its storage event. */
export function readerPaused() {
  save(pauseKey, "1");
  if (!state.paused) publish(true);
}

/** Fail closed. Stop immediately on Pause, but wait for the server before resubscribing. */
export async function setLogPause(paused: boolean) {
  if (state.pending) return;
  if (paused) save(pauseKey, "1");
  publish(true, true);
  try {
    const reply = await postJson<{ paused: boolean }>(
      "/api/logs/pause",
      {
        reader: logReader,
        paused,
      },
      AbortSignal.timeout(10000),
    );
    if (reply.paused !== paused) throw new Error("Unconfirmed log state");
    save(pauseKey, paused ? "1" : "0");
    publish(paused);
  } catch {
    publish(
      true,
      false,
      paused ? "Could not confirm the server pause." : "Could not resume log reads.",
    );
  }
}

export function useLogPlayback() {
  return useSyncExternalStore(subscribe, () => state);
}
