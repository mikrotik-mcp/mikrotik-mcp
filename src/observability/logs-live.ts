import { hasLiveSubscribers, publishLiveEvent } from "../core/live-events";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { Cmd } from "../core/routeros";
import { isMacTelnetDevice } from "../core/transport";
import { getDevice, onConfigChanged } from "../core/runtime";
import { logPage, logSources, normalizeLog, parseLogSnapshot } from "./logs-routes";
import { logReaderPaused, trackLogRead } from "./log-readers";

type Snapshot = ReturnType<typeof parseLogSnapshot>;
type Viewer = {
  send: (frame: string) => number;
  close: (code: number, reason: string) => void;
  getBufferedAmount: () => number;
};
const feeds = new Map<string, LogFeed>();
const follow = new Cmd(
  ":put [/system clock get gmt-offset]; /log print follow-only show-ids without-paging",
).build();
// When /log rotates, RouterOS emits the expired ID alone before the new row.
const evictionPattern = /^\r*(\*[\da-f]{1,16})[ \t]*$/i;
const linePattern =
  /^\r*([*][\da-f]+)\s+(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?)\s+(\S+)(?: (.*))?$/i;

/** One bounded tail per router, shared by every authorized dashboard tab. */
class LogFeed {
  viewers = new Set<Viewer>();
  controller = new AbortController();
  pending: Snapshot["rows"] = [];
  latest?: Snapshot;
  partial = "";
  offset?: number;
  flushTimer?: ReturnType<typeof setTimeout>;
  startup = setTimeout(() => this.stop(1011), 20000);

  constructor(readonly device: string) {}
  allowed() {
    return logSources().includes(this.device);
  }
  remove(ws: Viewer) {
    this.viewers.delete(ws);
    if (!this.viewers.size) this.stop();
  }
  stop(code = 1000) {
    if (this.controller.signal.aborted) return;
    feeds.delete(this.device);
    clearTimeout(this.startup);
    clearTimeout(this.flushTimer);
    this.controller.abort();
    for (const ws of this.viewers)
      ws.close(code, code === 1008 ? "Log access unavailable" : "Log stream closed");
    this.viewers.clear();
  }
  send(ws: Viewer, frame: string) {
    try {
      if (ws.getBufferedAmount() < 1024 * 1024 && ws.send(frame) !== 0) return;
    } catch {
      /* disconnected during delivery */
    }
    ws.close(1013, "Consumer fell behind");
    this.remove(ws);
  }
  broadcast(type: "snapshot" | "append", data: Snapshot) {
    if (!this.allowed()) return this.stop(1008);
    if (type === "append" && hasLiveSubscribers()) {
      const count = (topic: string) => data.rows.filter((row) => row.topics.includes(topic)).length;
      publishLiveEvent({
        kind: "logs",
        device: this.device,
        total: data.rows.length,
        warnings: count("warning"),
        errors: count("error"),
        critical: count("critical"),
      });
    }
    const frame = JSON.stringify({ type, ...data });
    for (const ws of this.viewers) this.send(ws, frame);
  }
  async start() {
    const ctx = createContext(undefined, this.device);
    ctx.risk = "READ";
    try {
      await executeMikrotikCommand(follow, ctx, {
        follow: true,
        signal: this.controller.signal,
        onData: (chunk) => this.consume(chunk),
      });
    } catch {
      /* Never forward transport errors or raw device output. */
    }
    this.stop(1011);
  }
  /** Start listening before reading history so rows arriving during the read can be reconciled. */
  async seed() {
    const ctx = createContext(undefined, this.device);
    ctx.risk = "READ";
    try {
      const raw = await executeMikrotikCommand(logPage(null), ctx, {
        maxMs: 12000,
        signal: this.controller.signal,
      });
      if (this.controller.signal.aborted) return;
      this.latest = parseLogSnapshot(raw);
      clearTimeout(this.startup);
      this.broadcast("snapshot", this.latest);
      this.flush();
    } catch {
      this.stop(1011);
    }
  }
  consume(chunk: string) {
    if (this.controller.signal.aborted) return;
    const lines = (this.partial + chunk).split("\r\n");
    this.partial = lines.pop()!;
    if (this.partial.length > 65536) return this.stop(1011);
    for (const line of lines) {
      if (!line.trim()) continue;
      if (this.offset === undefined) {
        if (!/^-?\d+$/.test(line.trim()) || Math.abs(Number(line)) > 86400) return this.stop(1011);
        this.offset = Number(line);
        void this.seed();
        continue;
      }
      const expired = evictionPattern.exec(line);
      if (expired) {
        // The initial snapshot already accounts for earlier removals. Keep the
        // server cache current for new tabs without purging browser history.
        if (this.latest) {
          const index = this.latest.rows.findIndex((row) => row.id === expired[1]);
          if (index >= 0) this.latest.rows.splice(index, 1);
          this.latest.total = Math.max(this.latest.rows.length, this.latest.total - 1);
        }
        continue;
      }
      const m = linePattern.exec(line);
      if (!m || this.pending.length >= 1000) return this.stop(1011);
      this.pending.push(
        normalizeLog({ ".id": m[1], time: m[2], topics: m[3], message: m[4] ?? "" }, this.offset),
      );
    }
    if (this.latest && this.pending.length && !this.flushTimer)
      this.flushTimer = setTimeout(() => this.flush(), 32);
  }
  flush() {
    this.flushTimer = undefined;
    if (!this.latest || !this.pending.length || this.controller.signal.aborted) return;
    const ids = new Set(this.latest.rows.map((row) => row.id));
    const rows = this.pending.filter((row) => !ids.has(row.id));
    this.pending = [];
    if (!rows.length) return;
    this.latest = {
      total: this.latest.total + rows.length,
      rows: [...this.latest.rows, ...rows].slice(-200),
    };
    this.broadcast("append", { rows, total: this.latest.total });
  }
}

onConfigChanged(() => {
  for (const feed of feeds.values()) feed.stop(feed.allowed() ? 1012 : 1008);
});

export function subscribeLogs(device: string, ws: Viewer, reader?: string) {
  if (!logSources().includes(device)) {
    ws.close(1008, "Log access unavailable");
    return () => {};
  }
  if (logReaderPaused(reader)) {
    ws.close(4001, "Log reader paused");
    return () => {};
  }
  if (isMacTelnetDevice(getDevice(device))) {
    ws.close(1003, "Live logs require SSH");
    return () => {};
  }
  const feed = feeds.get(device) ?? new LogFeed(device);
  feed.viewers.add(ws);
  const untrack = trackLogRead(reader, () => {
    // Drop the subscription before closing the socket, even for suspended tabs.
    feed.remove(ws);
    ws.close(4001, "Log reader paused");
  });
  if (!feeds.has(device)) {
    feeds.set(device, feed);
    void feed.start();
  } else if (feed.latest) feed.send(ws, JSON.stringify({ type: "snapshot", ...feed.latest }));
  return () => {
    untrack();
    feed.remove(ws);
  };
}
