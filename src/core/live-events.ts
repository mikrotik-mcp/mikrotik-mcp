import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RiskLevel } from "./access";
import type { Severity } from "../alerts/model";

// Only typed metadata crosses the boundary. Never relay arguments, output, or alert bodies.
export type LiveEvent = { device?: string } & (
  | { kind: "tool"; tool: string; risk: RiskLevel; ok: boolean; durationMs: number }
  | {
      kind: "safe-mode";
      state: "enabled" | "timeouts" | "committed" | "rollback-requested" | "dropped" | "failed";
    }
  | { kind: "health" | "config" | "loss" }
  | { kind: "logs"; total: number; warnings: number; errors: number; critical: number }
  | { kind: "wifi"; radios: number; clients: number }
  | { kind: "vpn"; sessions: number }
  | { kind: "traffic"; hosts: number | null; rxBps: number | null; txBps: number | null }
  | { kind: "reachability"; state: "online" | "offline" }
  | { kind: "drift"; state: "detected" | "resolved" }
  | { kind: "attack" | "audit"; flagged: boolean }
  | { kind: "alert"; state: "fire" | "resolve"; severity: Severity; ruleId: string }
  | { kind: "transaction" | "rollout"; id: string; phase: string; action: string; ok: boolean }
  | { kind: "link"; name: string; state: "up" | "down" | "disabled" }
);

type Listener = (event: LiveEvent) => void;
const listeners = new Map<McpServer, Listener>();

export function hasLiveSubscribers(): boolean {
  return listeners.size > 0;
}

export function watchLiveEvents(server: McpServer, listener: Listener): () => void {
  listeners.set(server, listener);
  return () => listeners.delete(server);
}

export function publishLiveEvent(event: LiveEvent, session?: McpServer): void {
  const deliver = (listener: Listener) => {
    try {
      listener(event);
    } catch {
      // A broken subscriber must never change the outcome of an operation.
    }
  };
  if (session) {
    const listener = listeners.get(session);
    if (listener) deliver(listener);
  } else {
    for (const listener of listeners.values()) deliver(listener);
  }
}
