/// <reference types="bun" />
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, spyOn } from "bun:test";
import { getConfig, setConfig } from "../../src/core/runtime";
import { defaults } from "../../src/embeddings/settings";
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
    cancelInstall();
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
