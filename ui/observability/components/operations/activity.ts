import { useSyncExternalStore } from "react";

const tasks = new Map<symbol, string>();
const listeners = new Set<() => void>();
const report = () => listeners.forEach((listener) => listener());
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const label = () => [...new Set(tasks.values())].join(" · ");
export function useActivity() {
  return useSyncExternalStore(subscribe, label, () => "");
}
export function beginActivity(name: "Backup" | "Sync") {
  const id = Symbol(name);
  tasks.set(id, name);
  report();
  return () => {
    tasks.delete(id);
    report();
  };
}
