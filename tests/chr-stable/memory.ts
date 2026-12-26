import assert from "node:assert/strict";
import { decode } from "@toon-format/toon";
import { call, q } from "./lab";

const entityName = "guest",
  group = "labgroup";
const entities = [
  { name: entityName, entityType: "device" },
  { name: group, entityType: "group" },
];
const relations = [{ from: group, to: entityName, relationType: "contains" }];
await call("memory_create_entities", { entities }, /Created 2/);
await call("memory_create_relations", { relations }, /Created 1/);
await call("memory_get_scope", { entityName: group }, /scope: device/);
await call(
  "memory_set_scope",
  {
    entityName: group,
    scope: "group",
    members: [entityName],
    confirmSharing: true,
    expectedRevision: 0,
  },
  /scope: group/,
);
const observed = `RouterOS ${await q(":put [/system resource get version]")}`;
await call(
  "memory_add_observations",
  { observations: [{ entityName, contents: [observed] }] },
  /Added observations/,
);
await call("memory_read_graph", {}, /contains/);
await call("memory_search_nodes", { query: entityName }, /guest/);
await call("memory_open_nodes", { names: [entityName] }, /7\.25\.3/);
await call(
  "memory_delete_observations",
  { deletions: [{ entityName, observations: [observed] }] },
  /Deleted 1/,
);
const fact = decode(
  await call("memory_remember", { entityName, content: `Lab runs ${observed}` }, /7\.25\.3/),
) as {
  id: number;
  revision: number;
};
await call(
  "memory_revise",
  {
    id: fact.id,
    expectedRevision: fact.revision,
    content: `Verified ${observed}`,
  },
  /Verified/,
);
await call("memory_history", { id: fact.id }, /Lab runs/);
await call("memory_as_of", { at: Date.now(), entityName }, /Verified/);
await call("memory_can_answer", { entityName, question: "RouterOS" }, /answerable: true/);
await call("memory_review", { entityName }, /Verified/);
await call("memory_recall", { entityName, query: "RouterOS" }, /Verified/);
await call("memory_knowledge", { query: "RouterOS" }, /Rosetta/);
const items = [
  { type: "lesson", content: "Check CHR storage before installing containers" },
  {
    type: "goal",
    content: "Verify CHR storage",
  },
];
await call(
  "memory_record_batch",
  { entityName, items, requestId: crypto.randomUUID() },
  /replayed: false/,
);
await call("memory_prepare", { entityName, query: "CHR" }, /Verify CHR storage/);
const lessons = decode(
  await call("memory_find_lessons", { entityName, query: "CHR" }, /Check CHR storage/),
) as {
  lessons: { surfaceId: string }[];
};
await call(
  "memory_mark_lesson_followed",
  {
    surfaceId: lessons.lessons[0]!.surfaceId,
    outcome: "followed",
    note: "Read disk inventory",
  },
  /outcome: followed/,
);
await call("memory_session_brief", { entityName }, /Verify CHR storage/);
const goals = decode(await call("memory_list_goals", { entityName }, /pending/)) as {
  id: string;
  revision: number;
}[];
await call(
  "memory_update_goal",
  {
    entityName,
    id: goals[0]!.id,
    expectedRevision: goals[0]!.revision,
    status: "done",
  },
  /status: done/,
);
await call("memory_delete_relations", { relations }, /Deleted 1/);
await call("memory_delete_entities", { entityNames: [group] }, /Deleted 1/);
const session = decode(
  await call(
    "task_session",
    {
      action: "start",
      request: "Check the disposable CHR guest server status",
    },
    /disposable CHR guest/,
  ),
) as { current: { id: string } };
assert(session.current.id);
await call(
  "task_session",
  {
    action: "finish",
    id: session.current.id,
    summary: "Checked the guest",
  },
  /Checked the guest/,
);
process.exit(0);
