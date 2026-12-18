import { isCustom } from "./settings";
import type { CustomProfile, EngineSettings, LocalProfile } from "./settings";
import type { MemoryIndex } from "../memory/indexer";
import type { catalog } from "./runtime";
import type { toolIndexStatus } from "../core/tool-semantic";

type Phase =
  | "starting"
  | "missing"
  | "downloading"
  | "importing"
  | "verifying"
  | "embedding"
  | "indexing"
  | "paused"
  | "failed"
  | "cancelled"
  | "ready";
type Stage = { phase: Phase; message: string; etaSeconds?: number | null; manual?: boolean };
type Index = ReturnType<MemoryIndex["status"]>;
type Models = ReturnType<typeof catalog>;
type Tools = ReturnType<typeof toolIndexStatus>;

/** Only selected local profiles need files. One model can serve both corpora. */
export function requiredModels(engine: EngineSettings, enabled: boolean, toolSearch: boolean) {
  const roles = new Map<LocalProfile, string[]>();
  function add(key: LocalProfile | CustomProfile | "ollama" | "openai", role: string) {
    if (!isCustom(key) && key !== "openai" && key !== "ollama")
      roles.set(key, [...(roles.get(key) ?? []), role]);
  }
  if (enabled) {
    if (engine.mode === "hybrid") {
      add(engine.profile, "Memory");
      if (toolSearch) add(engine.toolProfile, "Tools");
      if (engine.rerank) add("rerank", "Reranking");
    }
    if (engine.images) add("clip", "Images");
  }
  return [...roles].map(([key, uses]) => ({ key, uses }));
}

/** An ETA is for the running phase only. A retry is a bounded time to check again. */
export function setupStatus(
  engine: EngineSettings,
  index: Index | null,
  models: Models,
  tools: Tools,
  toolSearch: boolean,
) {
  const required = requiredModels(engine, !!index, toolSearch);
  const missing = required.filter((r) => !models.some((m) => m.key === r.key && m.installed));
  const stage = (): Stage => {
    const running = models.find(
      (m) => m.job?.status === "running" && missing.some((r) => r.key === m.key),
    );
    if (running?.job) {
      const job = running.job;
      const phase =
        job.done === job.total
          ? "verifying"
          : job.source === "import"
            ? "importing"
            : "downloading";
      return {
        phase,
        message: `${phase} ${running.key} (${Math.floor((job.done * 100) / job.total)}%)`,
        etaSeconds: job.etaSeconds,
      };
    }
    if (missing.length) {
      const job = models.find(
        (m) =>
          missing.some((r) => r.key === m.key) &&
          (m.job?.status === "failed" || m.job?.status === "cancelled"),
      )?.job;
      return {
        phase:
          job?.status === "cancelled"
            ? "cancelled"
            : job?.status === "failed"
              ? "failed"
              : "missing",
        manual: true,
        message:
          `${job?.error ?? ""} ${engine.downloads ? "Install or import" : "Import"} ${missing.map((m) => m.key).join(", ")} in Memory → Models & indexes`.trim(),
      };
    }
    if (index && engine.mode === "hybrid") {
      const generation =
        index.generations.find((g) => g.state === "building" || g.state === "paused") ??
        index.generations.find((g) => g.state === "active");
      if (!generation)
        return { phase: "cancelled", manual: true, message: "Rebuild the memory index." };
      if (index.paused && (generation.state !== "active" || generation.pending))
        return { phase: "paused", manual: true, message: "Resume the memory index." };
      if (!index.ready || generation.failed)
        return {
          phase: "failed",
          manual: true,
          message: !index.ready ? "Check the embedding provider." : "Retry failed memory jobs.",
        };
      if (generation.state !== "active" || generation.pending) {
        return {
          phase: "embedding",
          message: `Embedding memory · ${generation.pending} pending`,
          etaSeconds:
            index.lastBatchPerSecond > 0 && generation.pending
              ? Math.ceil(generation.pending / index.lastBatchPerSecond)
              : null,
        };
      }
      if (toolSearch && tools.status !== "ready") {
        if (tools.status === "failed" || tools.status === "unavailable")
          return {
            phase: "failed",
            manual: true,
            message: "Check the tool profile and rebuild the catalog.",
          };
        return {
          phase: "indexing",
          message: `Indexing tools · ${tools.done} / ${tools.total}`,
          etaSeconds: tools.etaSeconds,
        };
      }
    }
    return { phase: "ready", message: "Setup complete" };
  };
  return { ...stage(), required, missing: missing.map((m) => m.key) };
}
export type Setup = ReturnType<typeof setupStatus>;

/** Startup only. Never hold a second call for an auto-record job created by the first. */
let pending: Stage | undefined;
export const waitingForMemory = () => !!pending;
export function setMemoryWait(stage?: Stage) {
  pending = stage?.phase === "ready" ? undefined : stage;
}
export function memoryWaitResult(now = Date.now()) {
  if (!pending) return;
  const { phase, message, etaSeconds, manual } = pending;
  const retryAfterSeconds = manual ? 30 : Math.min(30, Math.max(2, etaSeconds ?? 5));
  const retryAt = new Date(now + retryAfterSeconds * 1000).toISOString();
  const guidance = manual
    ? " Ask the operator to resolve this in Memory → Models & indexes before retrying."
    : "";
  const text = `Memory setup: ${message.replace(/\.$/, "")}. The tool has not run. Wait for embedding and indexing to finish.${guidance} Retry no earlier than ${retryAt} (in ${retryAfterSeconds}s).`;
  return {
    isError: true,
    content: [{ type: "text" as const, text }],
    _meta: {
      "mikrotik/memorySetup": {
        phase,
        retryAfterSeconds,
        retryAt,
        operatorActionRequired: !!manual,
      },
    },
  };
}
