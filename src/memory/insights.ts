import { Narratives } from "./narratives";
import type { Database } from "bun:sqlite";
import type { MemoryStore } from "./store";
import { z } from "zod";

const day = 86400000;
const active = "o.status='active' AND (o.expires_at IS NULL OR o.expires_at>?)";
// A preview must use exactly the same membership rules as the committed snapshot.
const arcMembership = `WITH RECURSIVE tree(id,root) AS (
 SELECT id,id FROM memory_events WHERE parent IS NULL UNION ALL
 SELECT m.id,t.root FROM memory_events m JOIN tree t ON t.id=m.parent)
 SELECT o.id observation_id,o.revision,
 dense_rank() OVER(ORDER BY o.entity_name,CASE WHEN ev.parent IS NOT NULL OR EXISTS(SELECT 1 FROM memory_events c WHERE c.parent=ev.id) THEN tree.root ELSE strftime('%Y-%W',o.created_at/1000,'unixepoch') END) cluster
 FROM observations o LEFT JOIN memory_events ev ON ev.rowid=(SELECT max(e.rowid) FROM memory_events e WHERE e.observation_id=o.id)
 LEFT JOIN tree ON tree.id=ev.id WHERE ${active}`;
const projection = `SELECT o.id, o.revision, o.entity_name name, en.entity_type kind, o.content,
 o.created_at/1000.0 timestamp, o.source, o.pinned, coalesce(ev.type,o.kind) event_type,
 coalesce(ev.importance,o.confidence) importance,ev.id journal, ev.parent, g.status goal_status,
 coalesce(u.visits,0) access_count
 FROM observations o JOIN entities en ON en.name=o.entity_name
 LEFT JOIN memory_events ev ON ev.rowid=(SELECT max(e.rowid) FROM memory_events e WHERE e.observation_id=o.id)
 LEFT JOIN memory_goals g ON g.id=ev.id LEFT JOIN memory_usage u ON u.id=o.id`;
type Row = {
  id: number;
  revision: number;
  name: string;
  kind: string;
  content: string;
  timestamp: number;
  source: string;
  pinned: number;
  event_type: string;
  importance: number;
  journal: string | null;
  parent: string | null;
  goal_status: string | null;
  access_count: number;
};
const key = (r: { id: number; revision: number }) => `${r.id}-${r.revision}`;
function asEvent(r: Row) {
  const { id, revision, source, pinned, name, kind, goal_status, ...event } = r;
  return {
    ...event,
    ulid: key({ id, revision }),
    metadata: { source, pinned: !!pinned, goal_status, kind: r.event_type },
    tier:
      pinned || r.importance >= 0.8 || r.access_count >= 5
        ? "durable"
        : r.access_count >= 2
          ? "episodic"
          : "working",
    top_entities: [{ name, kind }],
  };
}
const pairSchema = z.strictObject({
  pending_id: z.string().regex(/^\d+-\d+-\d+-\d+$/),
  new_ulid: z.string().optional(),
  canonical_ulid: z.string().optional(),
});

/** Project the knowledge store into the dashboard contract without making a second copy of facts. */
export class MemoryInsights {
  readonly narratives: Narratives;
  constructor(
    private db: Database,
    private store: MemoryStore,
  ) {
    this.narratives = new Narratives(db);
    db.run(`CREATE INDEX IF NOT EXISTS journal_observation ON memory_events(observation_id);
 CREATE INDEX IF NOT EXISTS surface_time ON lesson_surfaces(ts);
 CREATE TABLE IF NOT EXISTS memory_arc_members(
 observation_id INTEGER PRIMARY KEY REFERENCES observations(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,cluster INTEGER NOT NULL);`);
  }
  stats() {
    const now = Date.now();
    const events = this.db
      .query(`SELECT count(*) total,count(*) FILTER(WHERE ${active}) active,
 count(*) FILTER(WHERE status='archived') archived,count(*) FILTER(WHERE pinned=1 AND ${active}) pinned,
 avg(coalesce((SELECT importance FROM memory_events WHERE observation_id=o.id ORDER BY rowid DESC LIMIT 1),o.confidence)) mean_importance,
 max(updated_at) updated FROM observations o`)
      .get(now, now);
    const groups = this.db
      .query("SELECT entity_type kind,count(*) n FROM entities GROUP BY entity_type")
      .all() as { kind: string; n: number }[];
    const graph = this.db
      .query("SELECT count(*) n_edges, max(created_at) updated FROM relations")
      .get() as { n_edges: number; updated: number | null };
    return {
      workspace: { name: "MikroTik MCP", events },
      graph: {
        ...graph,
        n_entities: groups.reduce((a, b) => a + b.n, 0),
        by_kind: Object.fromEntries(groups.map((r) => [r.kind, r.n])),
      },
    };
  }
  entities(limit: number, kind: string | null) {
    return this.db
      .query(`SELECT e.rowid id,e.name,e.entity_type kind,count(o.id) n_mentions,count(o.id) mentions,
 max(e.updated_at,coalesce(max(o.updated_at),0))/1000.0 last_seen FROM entities e LEFT JOIN observations o
 ON o.entity_name=e.name AND ${active} WHERE (? IS NULL OR e.entity_type=?) GROUP BY e.name ORDER BY mentions DESC,last_seen DESC,e.name LIMIT ?`)
      .all(Date.now(), kind, kind, limit) as {
      id: number;
      name: string;
      kind: string;
      mentions: number;
    }[];
  }
  graph(limit: number) {
    const nodes = this.entities(limit, null);
    const edges = this.db
      .query(`WITH visible AS (SELECT rowid id,name FROM entities WHERE rowid IN (SELECT value FROM json_each(?)))
 SELECT a.id source,b.id target,count(*) weight FROM relations r JOIN visible a ON a.name=r.from_entity JOIN visible b ON b.name=r.to_entity GROUP BY a.id,b.id`)
      .all(JSON.stringify(nodes.map((n) => n.id)));
    return { nodes, edges };
  }
  events(limit: number, entity?: number) {
    const rows = this.db
      .query(
        `${projection} WHERE ${active} AND (? IS NULL OR en.rowid=?) ORDER BY o.created_at DESC,o.id DESC LIMIT ?`,
      )
      .all(Date.now(), entity ?? null, entity ?? null, limit) as Row[];
    return rows.map(asEvent);
  }
  private current(token: string) {
    const [id, revision] = z
      .string()
      .regex(/^\d+-\d+$/)
      .parse(token)
      .split("-")
      .map(Number);
    const row = this.db
      .query(`${projection} WHERE o.id=? AND o.revision=? AND ${active}`)
      .get(id, revision, Date.now()) as Row | null;
    if (!row) throw new Error("Memory changed since review. Refresh this page.");
    return row;
  }
  event(token: string) {
    const r = this.current(token),
      event = asEvent(r);
    const edges = this.db
      .query("SELECT id,relation FROM memory_events WHERE parent=?")
      .all(r.journal);
    return {
      ...event,
      entities: event.top_entities,
      edges_out: edges,
      edges_in: r.parent ? [r.parent] : [],
    };
  }
  change(token: string, action: string, hard = false) {
    return this.db
      .transaction(() => {
        const r = this.current(token);
        if (action === "delete" && hard) {
          this.store.deleteObservations([{ entityName: r.name, observations: [r.content] }]);
          return { ok: true };
        }
        const fact = this.store.revise({
          id: r.id,
          expectedRevision: r.revision,
          ...(action === "pin" || action === "unpin"
            ? { pinned: action === "pin" }
            : { status: "archived" as const }),
        });
        return { ok: true, ulid: key(fact) };
      })
      .immediate();
  }
  async sweep(threshold: number) {
    await this.store.index.rescan(threshold);
    return this.db
      .transaction(() => {
        const pairs = this.db
          .query(`SELECT d.a,d.b,l.revision leftRevision,r.revision rightRevision FROM duplicate_candidates d
 JOIN observations l ON d.a=l.id JOIN observations r ON d.b=r.id
 WHERE d.status='review' AND d.similarity>=? AND l.status='active' AND r.status='active' AND l.kind=r.kind AND l.entity_name=r.entity_name
 AND l.fact_key IS NULL AND r.fact_key IS NULL AND l.kind NOT IN ('constraint','lesson','goal') AND r.pinned=0
 AND (l.expires_at IS NULL OR l.expires_at>?) AND (r.expires_at IS NULL OR r.expires_at>?) ORDER BY d.a,d.b`)
          .all(threshold, Date.now(), Date.now()) as {
          a: number;
          b: number;
          leftRevision: number;
          rightRevision: number;
        }[];
        const kept = new Set<number>(),
          removed = new Set<number>();
        for (const pair of pairs) {
          if (removed.has(pair.a) || removed.has(pair.b)) continue;
          this.store.journal.resolve({ ...pair, action: "keepLeft" });
          kept.add(pair.a);
          removed.add(pair.b);
        }
        return { n_clusters: kept.size, n_merged: removed.size };
      })
      .immediate();
  }
  turnContext(first: number, last: number) {
    const row = this.db
      .query(
        `${projection} WHERE ${active} AND o.created_at BETWEEN ? AND ? ORDER BY o.created_at DESC LIMIT 1`,
      )
      .get(Date.now(), first - 10000, last + 30000) as Row | null;
    return row ? { event_type: row.event_type, content: row.content.slice(0, 160) } : null;
  }
  activity(days: number) {
    const today = Math.floor(Date.now() / day) * day;
    const rows = this.db
      .query(
        "SELECT date(created_at/1000,'unixepoch') day,count(*) n FROM observations WHERE created_at>=? GROUP BY day",
      )
      .all(today - (days - 1) * day) as { day: string; n: number }[];
    const bins = new Map(rows.map((r) => [r.day, r.n]));
    const series = Array.from({ length: days }, (_, i) => {
      const label = new Date(today - (days - 1 - i) * day).toISOString().slice(0, 10);
      return { day: label, n: bins.get(label) ?? 0 };
    });
    return {
      series,
      days,
      total: series.reduce((s, r) => s + r.n, 0),
      peak: Math.max(...series.map((r) => r.n)),
    };
  }
  lessons(days: number) {
    const per_lesson = this.db
      .query(`SELECT o.id||'-'||o.revision lesson_ulid,o.content,count(*) surfaces,
 count(*) FILTER(WHERE outcome='followed') followed,count(*) FILTER(WHERE outcome='missed') ignored,
 count(*) FILTER(WHERE outcome='unrelated') not_applicable,count(*) FILTER(WHERE outcome IS NULL) unknown
 FROM lesson_surfaces s JOIN observations o ON o.id=s.observation_id AND s.revision=o.revision
 WHERE s.ts>=? AND ${active} GROUP BY o.id ORDER BY surfaces DESC`)
      .all(Date.now() - days * day, Date.now()) as {
      lesson_ulid: string;
      content: string;
      surfaces: number;
      followed: number;
      ignored: number;
      not_applicable: number;
      unknown: number;
    }[];
    const sum = (k: "surfaces" | "followed" | "ignored" | "not_applicable" | "unknown") =>
      per_lesson.reduce((n, r) => n + r[k], 0);
    const followed = sum("followed"),
      ignored = sum("ignored");
    return {
      per_lesson,
      total_surfaces: sum("surfaces"),
      followed,
      ignored,
      not_applicable: sum("not_applicable"),
      unknown: sum("unknown"),
      follow_rate: followed / Math.max(1, followed + ignored),
    };
  }
  pairs(limit: number) {
    const rows = this.db
      .query(`SELECT d.a,d.b,d.similarity,l.revision x,r.revision y,l.content candidate_content,r.content new_content,l.kind event_type
 FROM duplicate_candidates d JOIN observations l ON l.id=d.a JOIN observations r ON r.id=d.b
 WHERE d.status='review' AND l.kind=r.kind AND l.entity_name=r.entity_name AND l.status='active' AND r.status='active'
 AND (l.expires_at IS NULL OR l.expires_at>?) AND (r.expires_at IS NULL OR r.expires_at>?) ORDER BY d.similarity DESC LIMIT ?`)
      .all(Date.now(), Date.now(), limit) as {
      a: number;
      b: number;
      x: number;
      y: number;
      new_content: string;
      candidate_content: string;
      event_type: string;
      similarity: number;
    }[];
    return rows.map(({ a, b, x, y, ...p }) => ({
      ...p,
      id: [a, b, x, y].join("-"),
      new_ulid: `${b}-${y}`,
      candidate_ulid: `${a}-${x}`,
    }));
  }
  resolve(input: unknown, merge: boolean) {
    const data = pairSchema.parse(input);
    const [a, b, leftRevision, rightRevision] = data.pending_id.split("-").map(Number);
    if (
      merge &&
      (data.new_ulid !== `${b}-${rightRevision}` || data.canonical_ulid !== `${a}-${leftRevision}`)
    )
      throw new Error("Pair changed since review");
    this.current(`${a}-${leftRevision}`);
    this.current(`${b}-${rightRevision}`);
    return this.store.journal.resolve({
      a,
      b,
      leftRevision,
      rightRevision,
      action: merge ? "keepLeft" : "dismiss",
    });
  }
  /** Cluster linked events locally. Save only membership so deleted and revised content cannot reappear. */
  cluster() {
    return this.db
      .transaction(() => {
        this.db.run("DELETE FROM memory_arc_members");
        this.db.run(`INSERT INTO memory_arc_members ${arcMembership}`, [Date.now()]);
        return this.arcs().length;
      })
      .immediate();
  }
  arcs(preview = false) {
    const now = Date.now();
    const groups = (draft: boolean) =>
      this.db
        .query(`WITH members AS (${draft ? arcMembership : "SELECT * FROM memory_arc_members"})
 SELECT cluster id,name entity,name||' · '||date(min(ts)/1000,'unixepoch') title,count(*) n_events,
 min(ts) started,max(ts) ended,
 group_concat(CASE WHEN pos<=3 THEN substr(content,1,160) END,' → ') summary FROM
 (SELECT m.cluster,o.entity_name name,o.created_at ts,o.content,row_number() OVER(PARTITION BY m.cluster ORDER BY o.created_at,o.id) pos
 FROM members m JOIN observations o ON m.observation_id=o.id AND m.revision=o.revision WHERE ${active})
 GROUP BY cluster HAVING count(*)>=2 ORDER BY ended DESC,cluster LIMIT 200`)
        .all(...(draft ? [now, now] : [now])) as {
        id: number;
        entity: string;
        title: string;
        summary: string;
        n_events: number;
        started: number;
        ended: number;
      }[];
    const saved = groups(false);
    const draft = preview && saved.length === 0;
    return [
      ...this.narratives.list().map((row) => ({ ...row, source: "ollama" })),
      ...(draft ? groups(true) : saved).map((row) => ({
        ...row,
        source: draft ? "preview" : "local",
      })),
    ];
  }

  /** Resolve one page of an arc against the current active revisions. */
  arcEvents(source: "preview" | "local" | "ollama", id: number, offset: number) {
    const now = Date.now();
    const members =
      source === "preview"
        ? arcMembership
        : source === "local"
          ? "SELECT * FROM memory_arc_members"
          : "SELECT id observation_id,revision,arc cluster FROM narrative_links";
    const rows = this.db
      .query(`WITH members AS (${members})
      ${projection} JOIN members m ON m.observation_id=o.id AND m.revision=o.revision
      WHERE ${active} AND m.cluster=? ORDER BY o.created_at,o.id LIMIT 24 OFFSET ?`)
      .all(...(source === "preview" ? [now] : []), now, id, offset) as Row[];
    return rows.map(asEvent);
  }
}
