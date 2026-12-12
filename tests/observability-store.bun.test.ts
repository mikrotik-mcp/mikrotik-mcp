/// <reference types="bun" />
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { rejects } from "node:assert/strict";
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openSqliteStore } from "../src/observability/store";
import { buildEvent } from "../src/observability/event";

test("call evidence survives restart and upgrades an existing event database without losing legacy IDs", async () => {
  const directory = mkdtempSync(join(tmpdir(), "mcp-call-history-"));
  const path = join(directory, "events.db");
  let store = await openSqliteStore(path);
  const legacy = buildEvent(
    {
      tool: "list_interfaces",
      title: "Interfaces",
      risk: "READ",
      device: "lab",
      ts: 1,
      durationMs: 2,
      isError: false,
      args: {},
      output: "ok",
      hasStructured: false,
    },
    "legacy-1",
    { captureBody: true, maxBodyBytes: 1000 },
  );
  try {
    store.insert(legacy);
    store.close();
    const db = new Database(path);
    db.run("ALTER TABLE events DROP COLUMN diagnostics");
    db.close();
    store = await openSqliteStore(path);
    expect(store.get("legacy-1")?.output).toBe("ok");
    expect(store.get("legacy-1")?.logs).toBeUndefined();
    const id = crypto.randomUUID();
    const event = {
      ...legacy,
      id,
      ts: 2,
      logs: [{ offsetMs: 1, level: "info" as const, message: "read complete" }],
      logsTruncated: true,
    };
    store.insert(event);
    store.close();
    store = await openSqliteStore(path);
    expect(store.get(id)).toEqual(event);
    expect(store.query({ q: id }).map((row) => row.id)).toEqual([id]);
    expect(store.prune(1)).toBe(1);
    expect(store.get("legacy-1")).toBeNull();
    expect(store.delete([id])).toBe(1);
    expect(store.get(id)).toBeNull();
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("historic login and container credentials stay private in detail, exports and free-text searches", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    const row = buildEvent(
      {
        tool: "invoke_tool",
        title: "Configure container",
        risk: "WRITE",
        ts: 1,
        durationMs: 1,
        isError: false,
        args: {},
        output: "updated",
        hasStructured: false,
      },
      "old-container",
      { captureBody: true, maxBodyBytes: 1000 },
    );
    row.input = JSON.stringify({
      name: "set_container_env",
      arguments: { value: "sample-opaque", name: "RADIUS_PASSWORD", password: "sample-login" },
    });
    row.output = JSON.stringify({
      status: "updated",
      rows: [{ value: "sample-container-output" }],
    });
    row.reason = "token=sample-reason";
    row.logs = [{ offsetMs: 1, level: "info", message: "private-key=sample-diagnostic" }];
    store.insert(row);
    store.insert({
      ...row,
      id: "old-truncated",
      input: '{"name":"set_container_env","arguments":{"value":"sample-truncated',
      truncated: true,
    });
    const rows = store.query({});
    expect(rows.length).toBe(2);
    expect(JSON.stringify(rows)).not.toContain("sample-");
    expect(JSON.stringify(store.get(row.id))).not.toContain("sample-");
    expect(store.query({ q: "sample-opaque" })).toHaveLength(0);
    expect(store.query({ q: "updated" }).map((x) => x.id)).toEqual([row.id]);
    expect(store.query({ q: "Configure container", offset: 1, limit: 1 })).toHaveLength(1);
    expect(store.get(row.id)?.input).toContain("RADIUS_PASSWORD");
  } finally {
    store.close();
  }
});

test.skipIf(process.platform === "win32")(
  "protects the audit database and sidecars without changing its parent or link targets",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-modes-"));
    const path = join(dir, "events.db");
    try {
      chmodSync(dir, 0o755);
      const store = await openSqliteStore(path);
      try {
        for (const file of [path, `${path}-wal`, `${path}-shm`])
          expect(statSync(file).mode & 0o777).toBe(0o600);
        // An older writer left a readable main file and active sidecars behind.
        for (const file of [path, `${path}-wal`, `${path}-shm`]) chmodSync(file, 0o644);
        const reopened = await openSqliteStore(path);
        try {
          for (const file of [path, `${path}-wal`, `${path}-shm`])
            expect(statSync(file).mode & 0o777).toBe(0o600);
        } finally {
          reopened.close();
        }
      } finally {
        store.close();
      }
      expect(statSync(dir).mode & 0o777).toBe(0o755);
      const unrelated = join(dir, "other");
      writeFileSync(unrelated, "not a database");
      chmodSync(unrelated, 0o644);
      const linkedDb = join(dir, "linked.db");
      symlinkSync(unrelated, `${linkedDb}-wal`);
      await rejects(openSqliteStore(linkedDb));
      rmSync(`${linkedDb}-wal`);
      linkSync(unrelated, `${linkedDb}-shm`);
      await rejects(openSqliteStore(linkedDb));
      expect(statSync(unrelated).mode & 0o777).toBe(0o644);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("dashboard summaries preserve the event window and sanitized errors without captured bodies", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    for (const ts of [1, 2, 3]) {
      store.insert(
        buildEvent(
          {
            tool: "list_interfaces",
            title: "Interfaces",
            risk: "READ",
            device: "lab",
            ts,
            durationMs: ts + 1,
            isError: ts === 3,
            error: ts === 3 ? "password=hidden" : undefined,
            args: {},
            output: "private body",
            hasStructured: false,
          },
          String(ts),
          { captureBody: true, maxBodyBytes: 1000 },
        ),
      );
    }
    for (const window of [{ limit: 2 }, { since: 2, limit: 10 }, { since: 4 }]) {
      const expected = store.query(window);
      const summaries = store.summaries!(window);
      expect(summaries.map((e) => e.id)).toEqual(expected.map((e) => e.id));
      for (const [i, row] of summaries.entries()) {
        const { id, ts, tool, title, risk, device, durationMs, isError, outputBytes, error } =
          expected[i]!;
        expect(row).toMatchObject({
          id,
          ts,
          tool,
          title,
          risk,
          device,
          durationMs,
          isError,
          outputBytes,
          error,
          input: "",
          output: "",
        });
        expect(row.logs).toBeUndefined();
      }
    }
  } finally {
    store.close();
  }
});
