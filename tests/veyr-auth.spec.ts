/// <reference types="node" />
import { expect, it } from "vite-plus/test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadVeyrBearer, authorizeVeyr } from "../src/observability/veyr-auth";

it("isolates the Veyr header from dashboard credentials and rejects remote peers", () => {
  const dir = mkdtempSync(join(tmpdir(), "veyr-"));
  try {
    const path = join(dir, "token");
    expect(loadVeyrBearer(undefined, "legacy")).toBe("legacy");
    expect(loadVeyrBearer(path, "legacy")).toBeUndefined();
    const token = "x".repeat(48);
    writeFileSync(path, token, { mode: 0o600 });
    const secret = loadVeyrBearer(path, "legacy");
    const host = "127.0.0.1";
    const check = (key: string, peer = host) =>
      authorizeVeyr(
        new Request(`http://localhost/api/veyr/devices?token=${token}`, {
          headers: { authorization: `Bearer ${key}` },
        }),
        host,
        peer,
        secret,
      );
    expect(check(token)).toBe(true);
    expect(check("legacy")).toBe(false);
    expect(check("")).toBe(false);
    expect(check(token, "192.168.1.1")).toBe(false);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
