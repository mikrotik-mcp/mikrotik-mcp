import { manageProvider, providerList, resolveProvider } from "../embeddings/providers";
import { createHash } from "node:crypto";
import { statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { getConfigSource } from "../config";
import { atomicWrite, serializeConfig } from "../config-write";
import { getConfig, setConfig } from "../core/runtime";
import { resetSemanticIndex, startSemanticIndex, toolIndexStatus } from "../core/tool-semantic";
import { EngineSchema, isCustom, localProfiles, validateProviders } from "../embeddings/settings";
import {
  cancelInstall,
  catalog,
  home,
  indexResources,
  install,
  local,
  release,
  removeModel,
  settings,
} from "../embeddings/runtime";
import { allowToolCalls, bootId } from "../embeddings/startup";
import { setupStatus, waitingForMemory } from "../embeddings/setup";
import { checkRevision, revisionCheck } from "../embeddings/versions";
import { notifyIndex } from "../embeddings/events";
import { getMemoryStore } from "../memory/accessor";
import { Batch, Follow, GoalEdit } from "../memory/journal";

export function engineVersion() {
  const { engine, enabled, dbPath } = getConfig().memory;
  return createHash("sha256").update(JSON.stringify({ engine, enabled, dbPath })).digest("hex");
}

async function rebuildTools(force = false) {
  if (!getConfig().mcp.semanticSearch) {
    resetSemanticIndex();
    return;
  }
  const { semanticDocs } = await import("../tools/tool-gateway");
  await startSemanticIndex(await semanticDocs(), undefined, force);
}

async function disk() {
  let dir = home();
  while (true) {
    try {
      const fs = await statfs(dir);
      return fs.bavail * fs.bsize;
    } catch {
      if (dirname(dir) === dir) return null;
      dir = dirname(dir);
    }
  }
}

const modelStatus = () => catalog().map((m) => ({ ...m, check: revisionCheck(m.key) }));
const revisionAction = z.strictObject({
  action: z.literal("check"),
  key: z.enum(localProfiles).optional(),
});
const modelAction = z.strictObject({
  key: z.enum(localProfiles),
  action: z.enum(["install", "redownload", "import", "test", "release", "remove", "cancel"]),
});
const indexAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("continue"), bootId: z.literal(bootId) }),
  z.strictObject({
    action: z.enum(["pause", "resume", "retry", "cancel", "rollback", "rebuild", "tools"]),
  }),
  z.strictObject({
    action: z.literal("deletePrevious"),
    generationId: z.number().int().positive(),
    confirm: z.literal(true),
  }),
]);
const changes = z.strictObject({ engine: EngineSchema, version: z.string().length(64) });

/** Local administration has a closed model catalog and no user-supplied paths or providers. */
export async function engineRoutes(
  req: Request,
  route: string,
  body: (req: Request) => Promise<unknown>,
  json: (data: unknown, status?: number) => Response,
) {
  const cfg = getConfig();
  if (req.method === "GET") {
    if (route === "models") return json(modelStatus());
    if (route === "engine" || route === "health" || route === "jobs" || route === "indexes") {
      const index = cfg.memory.enabled ? (await getMemoryStore()).index.status() : null;
      const models = modelStatus();
      const tools = toolIndexStatus();
      return json({
        setup: {
          ...setupStatus(settings(), index, models, tools, cfg.mcp.semanticSearch),
          bootId,
          waiting: waitingForMemory(),
        },
        engine: settings(),
        providers: providerList(),
        version: engineVersion(),
        source: getConfigSource().fromFile ? "Config file" : "Runtime defaults / overrides",
        models,
        index,
        tools,
        toolSearch: cfg.mcp.semanticSearch,
        free: await disk(),
        rss: process.memoryUsage().rss,
        resources: indexResources(),
      });
    }
    if (!cfg.memory.enabled) return json({ error: "Memory is disabled." }, 503);
    const journal = (await getMemoryStore()).journal;
    if (route === "journal") return json(journal.dashboard());
    if (route === "goals")
      return json(
        journal.goals({
          entityName: z
            .string()
            .trim()
            .min(1)
            .parse(new URL(req.url).searchParams.get("entityName")),
        }),
      );
    if (route === "lessons") return json(journal.dashboard().lessons);
    if (route === "duplicates") return json(journal.dashboard().pairs);
    if (route === "archive") return json(journal.preview());
    return json({ error: "Unsupported request" }, 405);
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const origin = req.headers.get("origin");
  if (
    (origin && origin !== new URL(req.url).origin) ||
    req.headers.get("sec-fetch-site") === "cross-site" ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return json({ error: "A same-origin JSON request is required" }, 403);
  const data = await body(req);
  if (cfg !== getConfig()) return json({ error: "Settings changed since review." }, 409);
  try {
    if (route === "providers") {
      try {
        return json(await manageProvider(data, () => [settings().profile, settings().toolProfile]));
      } catch (e) {
        return json(
          {
            error:
              e instanceof Error && e.message === "Provider in use"
                ? "Switch active profiles before removing this provider."
                : "Check the provider URL, credentials and embedding support. No changes were saved.",
          },
          400,
        );
      }
    }
    if (route === "engine") {
      const update = changes.parse(data),
        before = settings();
      const store = cfg.memory.enabled ? await getMemoryStore() : null;
      if (update.version !== engineVersion() || getConfig() !== cfg)
        return json({ error: "Settings changed. Reload before saving." }, 409);
      try {
        validateProviders(update.engine);
        for (const target of [update.engine.profile, update.engine.toolProfile]) {
          if (isCustom(target) && !resolveProvider(target))
            return json({ error: "Verify the provider model before selecting it." }, 400);
        }
      } catch {
        return json({ error: "Allow external processing for each external profile first." }, 400);
      }
      const next = { ...cfg, memory: { ...cfg.memory, engine: update.engine } };
      try {
        atomicWrite(getConfigSource().path, serializeConfig(next));
      } catch {
        return json(
          { error: "Cannot save settings. The previous configuration is still active." },
          500,
        );
      }
      setConfig(next);
      store?.index.start();
      if (
        before.toolProfile !== update.engine.toolProfile ||
        before.allowCloudTools !== update.engine.allowCloudTools
      ) {
        resetSemanticIndex();
        void rebuildTools().catch(notifyIndex);
      }
      return json({ ok: true, version: engineVersion() });
    }
    if (route === "models") {
      const check = revisionAction.safeParse(data);
      if (check.success) {
        if (!settings().downloads)
          return json({ error: "Online checks are disabled with model downloads." }, 403);
        const keys = check.data.key ? [check.data.key] : localProfiles;
        await Promise.all(keys.map(checkRevision));
        return json({ checks: keys.map((key) => ({ key, check: revisionCheck(key) })) });
      }
      const { key, action } = modelAction.parse(data);
      const model = catalog().find((x) => x.key === key)!;
      if (model.removing) return json({ error: "Removal in progress." }, 409);
      const running = model.job?.status === "running";
      if (action === "cancel") {
        if (!running || !cancelInstall(key)) return json({ error: "No matching install." }, 409);
      } else if (action === "install" || action === "redownload" || action === "import") {
        if (running) return json({ error: "This model is already transferring." }, 409);
        if (action !== "import" && !settings().downloads)
          return json({ error: "Downloads are disabled." }, 403);
        if (model.installed && action !== "redownload")
          return json(
            { error: "Already installed. Use Re-download to replace this revision." },
            409,
          );
        void install(key, action)
          .then(async () => {
            if (model.installed) return;
            if (getConfig().memory.enabled && settings().profile === key)
              (await getMemoryStore()).index.start();
            if (settings().toolProfile === key) await rebuildTools();
          })
          .catch(notifyIndex);
        const job = catalog().find((x) => x.key === key)?.job;
        if (job?.status === "failed") return json({ error: job.error }, 409);
        return json({ job }, 202);
      } else if (action === "test") {
        const start = performance.now();
        const [row] = await local(
          key,
          ["RouterOS"],
          key === "rerank" ? ["network router"] : undefined,
        );
        if (!row.length || !row.every(Number.isFinite)) throw new Error("Invalid output");
        return json({ dimensions: row.length, ms: Math.round(performance.now() - start) });
      } else if (action === "release") release(key);
      else {
        if (running) return json({ error: "Cancel the transfer before removing this model." }, 409);
        await removeModel(key);
        if (toolIndexStatus().profile === key || settings().toolProfile === key)
          resetSemanticIndex();
      }
      return json({ ok: true });
    }
    const command = route === "indexes" ? indexAction.parse(data) : undefined;
    if (command?.action === "continue") {
      allowToolCalls();
      return json({ ok: true });
    }
    if (command?.action === "tools") {
      if (!cfg.mcp.semanticSearch) return json({ error: "Enable mcp.semanticSearch first." }, 409);
      void rebuildTools(true).catch(notifyIndex);
      return json({ ok: true }, 202);
    }
    if (!cfg.memory.enabled) return json({ error: "Memory is disabled." }, 503);
    const { journal, index } = await getMemoryStore();
    if (command) {
      if (command.action === "deletePrevious") {
        if (!index.deletePrevious(command.generationId))
          return json(
            { error: "This index is no longer the previous version. Refresh and try again." },
            409,
          );
      } else index.control(command.action);
      return json(index.status());
    }
    if (route === "journal") return json(journal.batch(Batch.parse(data)));
    if (route === "goals") return json(journal.update(GoalEdit.parse(data)));
    if (route === "lessons") return json(journal.follow(Follow.parse(data)));
    if (route === "duplicates") return json(journal.resolve(data));
    if (route === "archive") {
      const { preview } = z
        .strictObject({
          preview: z
            .array(z.strictObject({ id: z.number().int(), revision: z.number().int() }))
            .max(100),
        })
        .parse(data);
      if (
        JSON.stringify(preview) !==
        JSON.stringify(journal.preview().map(({ id, revision }) => ({ id, revision })))
      )
        return json({ error: "Archive preview changed. Refresh first." }, 409);
      return json(journal.archive());
    }
    if (route === "images") return json(await journal.image(data));
    return json({ error: "Unsupported request." }, 405);
  } catch (e) {
    if (e instanceof Error && e.message === "Model memory budget exceeded")
      return json({ error: "Insufficient model load budget. Check Memory settings." }, 409);
    if (e instanceof z.ZodError)
      return json(
        {
          error: e.issues
            .map((i) => `${i.path.join(".")} ${i.message}`)
            .join(", ")
            .slice(0, 500),
        },
        400,
      );
    if (e instanceof Error && e.message === "Model busy")
      return json({ error: "This model is in use. Try again after the current batch." }, 409);
    if (e instanceof Error && /changed since|revision|stale|conflict/i.test(e.message))
      return json({ error: "Record changed. Refresh before editing." }, 409);
    return json(
      { error: "Operation failed. Check the selection, model files and memory state." },
      400,
    );
  } finally {
    notifyIndex();
  }
}
