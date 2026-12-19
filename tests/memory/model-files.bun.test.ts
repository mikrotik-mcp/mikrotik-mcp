/// <reference types="bun" />
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, spyOn } from "bun:test";
import { getConfig, setConfig } from "../../src/core/runtime";
import { defaults } from "../../src/embeddings/settings";
import { engineRoutes } from "../../src/observability/memory-engine";
import models from "../../src/embeddings/models.json";
import {
  cancelInstall,
  catalog,
  folder,
  install,
  installed,
  removeModel,
} from "../../src/embeddings/runtime";

test("verified replacement keeps the old model through cancellation and failed validation, then removes only the chosen revision", async () => {
  const dir = await mkdtemp(join(tmpdir(), "model-files-"));
  const home = process.env.MIKROTIK_MODELS_DIR;
  const before = getConfig();
  const files = models.english.files;
  const original = structuredClone(files);
  const bytes = "v2";
  const download = spyOn(globalThis, "fetch");
  try {
    process.env.MIKROTIK_MODELS_DIR = dir;
    setConfig({ ...before, memory: { ...before.memory, engine: defaults } });
    for (const [name, spec] of Object.entries(files)) {
      spec.size = bytes.length;
      spec.sha256 = createHash("sha256").update(bytes).digest("hex");
      await globalThis.Bun.write(join(folder("english"), name), "v1");
    }
    const current = globalThis.Bun.file(join(folder("english"), "tokenizer.json"));
    const job = () => catalog().find((x) => x.key === "english")?.job;
    expect(installed("english")).toBe(true);
    download.mockResolvedValue(new Response("xx"));
    expect(await install("english", "redownload").catch((e: Error) => e.message)).toBe(
      "Invalid file hash",
    );
    expect(job()?.status).toBe("failed");
    expect(await current.text()).toBe("v1");
    const running = install("english", "redownload");
    expect(await removeModel("english").catch((e: Error) => e.message)).toContain("Cancel");
    cancelInstall("english");
    expect(await running.catch(() => "aborted")).toBe("aborted");
    expect(job()?.status).toBe("cancelled");
    expect(await current.text()).toBe("v1");
    for (let i = 0; i < Object.keys(files).length; i++)
      download.mockResolvedValueOnce(new Response(bytes));
    await install("english", "redownload");
    expect(job()).toMatchObject({ status: "complete", source: "redownload" });
    expect(await globalThis.Bun.file(current.name!).text()).toBe("v2");
    expect(await readdir(join(dir, "english"))).toEqual([models.english.revision]);
    await globalThis.Bun.write(join(dir, "english", "other", "keep"), "keep");
    await removeModel("english");
    expect(job()).toBeUndefined();
    expect(await readdir(join(dir, "english"))).toEqual(["other"]);
    await globalThis.Bun.write(join(folder("english"), "tokenizer.json"), "broken");
    expect(catalog().find((x) => x.key === "english")).toMatchObject({
      installed: false,
      present: true,
    });
    await removeModel("english");
    expect(await readdir(join(dir, "english"))).toEqual(["other"]);
  } finally {
    download.mockRestore();
    models.english.files = original;
    setConfig(before);
    if (home === undefined) delete process.env.MIKROTIK_MODELS_DIR;
    else process.env.MIKROTIK_MODELS_DIR = home;
    await rm(dir, { recursive: true, force: true });
  }
});

async function waitForTransfer(check: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await globalThis.Bun.sleep(5);
  }
  throw new Error("Timed out waiting for the mocked transfer");
}

test("dashboard runs two installs together and only cancels the named transfer", async () => {
  const dir = await mkdtemp(join(tmpdir(), "parallel-models-"));
  const home = process.env.MIKROTIK_MODELS_DIR;
  const before = getConfig();
  const keys = ["mini", "english"] as const;
  const saved = structuredClone(models);
  const download = spyOn(globalThis, "fetch");
  const gates = new Map<string, AbortSignal>();
  const resume = Promise.withResolvers<void>();
  const call = (key: string, action: string) =>
    engineRoutes(
      new Request("http://localhost/api/memory/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
      }),
      "models",
      async () => ({ key, action }),
      (body, status) => Response.json(body, { status }),
    );
  const status = (key: string) => catalog().find((m) => m.key === key)?.job?.status;
  try {
    process.env.MIKROTIK_MODELS_DIR = dir;
    setConfig({ ...before, memory: { ...before.memory, enabled: false, engine: defaults } });
    for (const key of keys) {
      for (const spec of Object.values(models[key].files)) {
        spec.size = key.length;
        spec.sha256 = createHash("sha256").update(key).digest("hex");
      }
    }
    download.mockImplementation(
      Object.assign(
        async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
          if (typeof url !== "string") throw new TypeError("Expected model URL");
          const key = keys.find((k) => url.includes(models[k].repo))!;
          const signal = init!.signal!;
          gates.set(key, signal);
          await Promise.race([
            resume.promise,
            new Promise<void>((_, reject) =>
              signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
            ),
          ]);
          return new Response(key);
        },
        { preconnect: globalThis.fetch.preconnect },
      ),
    );
    expect((await call("mini", "install"))?.status).toBe(202);
    expect((await call("english", "install"))?.status).toBe(202);
    await waitForTransfer(() => gates.size === 2);
    expect((await call("mini", "import"))?.status).toBe(409);
    expect((await call("english", "remove"))?.status).toBe(409);
    expect((await call("clip", "cancel"))?.status).toBe(409);
    expect((await call("english", "cancel"))?.status).toBe(200);
    expect(gates.get("english")?.aborted).toBe(true);
    expect(gates.get("mini")?.aborted).toBe(false);
    resume.resolve();
    await waitForTransfer(() => status("mini") === "complete" && status("english") === "cancelled");
    expect(installed("mini")).toBe(true);
    expect(installed("english")).toBe(false);
    expect((await call("english", "install"))?.status).toBe(202);
    await waitForTransfer(() => status("english") === "complete");
    expect(installed("english")).toBe(true);
  } finally {
    resume.resolve();
    for (const key of keys) {
      cancelInstall(key);
      await waitForTransfer(() => status(key) !== "running");
      await removeModel(key);
      Object.assign(models[key], saved[key]);
    }
    download.mockRestore();
    setConfig(before);
    if (home === undefined) delete process.env.MIKROTIK_MODELS_DIR;
    else process.env.MIKROTIK_MODELS_DIR = home;
    await rm(dir, { recursive: true, force: true });
  }
});

test("in-flight installs reserve quota before the next request can claim it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "model-quota-"));
  const home = process.env.MIKROTIK_MODELS_DIR;
  const before = getConfig();
  const download = spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  try {
    process.env.MIKROTIK_MODELS_DIR = dir;
    setConfig({ ...before, memory: { ...before.memory, engine: { ...defaults, diskMB: 300 } } });
    const first = install("mini").catch(() => "stopped");
    const second = install("mpnet").catch((e: Error) => e.message);
    cancelInstall("mini");
    expect(await second).toBe("Storage limit");
    expect(await first).toBe("stopped");
    expect(download).not.toHaveBeenCalled();
    await removeModel("mini");
    await removeModel("mpnet");
  } finally {
    download.mockRestore();
    setConfig(before);
    if (home === undefined) delete process.env.MIKROTIK_MODELS_DIR;
    else process.env.MIKROTIK_MODELS_DIR = home;
    await rm(dir, { recursive: true, force: true });
  }
});
