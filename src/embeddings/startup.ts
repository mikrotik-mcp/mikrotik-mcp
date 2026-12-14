import { randomUUID } from "node:crypto";
import { getConfig, onConfigChanged } from "../core/runtime";
import { toolIndexStatus } from "../core/tool-semantic";
import { getMemoryStore } from "../memory/accessor";
import { notifyIndex, observeIndex } from "./events";
import { catalog, settings } from "./runtime";
import { setMemoryWait, setupStatus, waitingForMemory } from "./setup";

export const bootId = randomUUID();
let stop: (() => void) | undefined;

export function allowToolCalls() {
  stop?.();
  stop = undefined;
  setMemoryWait();
  notifyIndex();
}

/** Open the persistent queue even if the dashboard is closed. No network downloads on startup. */
export function beginMemorySetup() {
  if (!getConfig().memory.enabled || (settings().mode === "lexical" && !settings().images)) return;
  setMemoryWait({ phase: "starting", message: "Checking memory indexes" });
  let revision = 0;
  async function check() {
    const id = ++revision;
    const cfg = getConfig();
    if (!cfg.memory.enabled) return allowToolCalls();
    try {
      const store = await getMemoryStore();
      if (id !== revision || !waitingForMemory() || cfg !== getConfig()) return;
      const setup = setupStatus(
        settings(),
        store.index.status(),
        catalog(),
        toolIndexStatus(),
        cfg.mcp.semanticSearch,
      );
      // Headless installations have no operator controls. Keep the existing keyword
      // fallback if no work can progress without a manual download or repair.
      if (setup.phase === "ready" || (!cfg.dashboard.enabled && setup.manual)) allowToolCalls();
      else setMemoryWait(setup);
    } catch {
      if (id !== revision || !waitingForMemory()) return;
      if (!cfg.dashboard.enabled) return allowToolCalls();
      setMemoryWait({
        phase: "failed",
        message: "Check memory storage and permissions",
        manual: true,
      });
    }
  }
  onConfigChanged(notifyIndex);
  stop = observeIndex(() => void check());
  void check();
}
