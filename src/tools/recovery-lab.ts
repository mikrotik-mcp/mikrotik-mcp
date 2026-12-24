import { labGraph } from "../automation/chr";
import { multiLab } from "../recovery-lab/multi";
import { clabInput, generateLab, compareRuns } from "../automation/clab";
import { buildRecoverySubset, recoveryInput } from "../recovery-lab/model";
import { z } from "zod";
import { defineTool, READ, WRITE, DESTRUCTIVE } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  getRecovery,
  recoveryInventory,
  prepareRecovery,
  startRecovery,
  pollRecovery,
  destroyRecovery,
} from "../recovery-lab/service";
export const recoveryLabTools: ToolModule = [
  defineTool({
    name: "run_lab_regression",
    title: "Run isolated multi-router CHR lab",
    annotations: WRITE,
    description:
      "With explicit confirmation, boot 2–6 disposable CHRs on the configured lab runner, wire up to 10 private links, verify both directions, disable selected nodes' data ports and retest. No production config or device changes. Automatic cleanup within ten minutes. Poll with get_lab_regression.",
    inputSchema: { graph: labGraph, confirm: z.boolean() },
    async handler(a, ctx) {
      return JSON.stringify(await multiLab({ graph: a.graph, confirm: a.confirm }, ctx));
    },
  }),
  defineTool({
    name: "get_lab_regression",
    title: "Read CHR link evidence",
    annotations: READ,
    description:
      "Read boot status, directed ping evidence and cleanup for a device-scoped isolated lab run.",
    inputSchema: { id: z.uuid() },
    async handler(a, ctx) {
      return JSON.stringify(await multiLab({ id: a.id }, ctx));
    },
  }),
  defineTool({
    name: "stop_lab_regression",
    title: "Stop disposable CHR guests",
    annotations: WRITE,
    description:
      "Confirm stopping this lab and discarding its temporary VM overlays. Poll until cleaned.",
    inputSchema: { id: z.uuid(), confirm: z.boolean() },
    async handler(a, ctx) {
      return JSON.stringify(await multiLab({ id: a.id, stop: true, confirm: a.confirm }, ctx));
    },
  }),

  defineTool({
    name: "generate_lab_topology",
    title: "Export a Containerlab CHR topology",
    annotations: READ,
    description:
      "Generate a JSON-compatible YAML topology for a trusted tagged CHR image. Full physical graph, no IP or failure configuration. No VM launch.",
    inputSchema: clabInput.shape,
    handler(a) {
      return JSON.stringify(generateLab(a), null, 2);
    },
  }),
  defineTool({
    name: "export_lab_config",
    title: "Extract portable rehearsal commands",
    annotations: READ,
    description:
      "Generate the same additive subset as Recovery Lab from sanitized RouterOS export text. Inspect coverage. Does not send or execute commands.",
    inputSchema: { config_text: z.string().min(1).max(200000) },
    handler(a) {
      return JSON.stringify(buildRecoverySubset(a.config_text));
    },
  }),
  defineTool({
    name: "compare_lab_results",
    title: "Compare CHR rehearsal results",
    annotations: READ,
    description:
      "Compare two local Recovery Lab runs for one device, including command identity, regressions and missing evidence.",
    inputSchema: { before: z.uuid(), after: z.uuid() },
    async handler(a, ctx) {
      const { runs } = await getRecovery(ctx);
      const before = runs.find((r) => r.id === a.before),
        after = runs.find((r) => r.id === a.after);
      if (!before || !after) throw new Error("Choose two retained runs on this router.");
      return JSON.stringify(compareRuns(before, after));
    },
  }),

  defineTool({
    name: "get_recovery_lab",
    title: "Read Recovery Lab",
    annotations: READ,
    description:
      "Read device-scoped recovery rehearsals and last-known runner evidence. Local only, no router or runner contact. A passed portable subset is not proof of a full physical-router restore or production upgrade safety.",
    inputSchema: {},
    async handler(_, ctx) {
      return JSON.stringify(await getRecovery(ctx));
    },
  }),
  defineTool({
    name: "recovery_lab_inventory",
    title: "Inspect Recovery Lab Inputs",
    annotations: READ,
    description:
      "List this router's local snapshots and read the administrator-configured runner's isolation claims and pinned CHR images. Does not provision VMs or transmit snapshots. Runner must be separately installed; no fallback to production routers.",
    inputSchema: {},
    async handler(_, ctx) {
      return JSON.stringify(await recoveryInventory(ctx));
    },
  }),
  defineTool({
    name: "prepare_recovery_lab",
    title: "Prepare Isolated Recovery Rehearsal",
    annotations: WRITE,
    description:
      "Build a local immutable preview from an existing device-owned snapshot: allowlisted additive literal commands only, coverage counts, no secrets/scripts/management settings. No raw export upload, VM creation or router contact. Unknown scopes are excluded and remain untested. Preview expires in ten minutes.",
    inputSchema: recoveryInput.shape,
    async handler(a, ctx) {
      return JSON.stringify(await prepareRecovery(a, ctx));
    },
  }),
  defineTool({
    name: "start_recovery_lab",
    title: "Start Approved Recovery Rehearsal",
    annotations: WRITE,
    description:
      "Only after explicit approval, transmit the reviewed portable subset to the pinned isolated runner and request a disposable 15-minute CHR lab. Revalidate snapshot and runner capabilities. No production router I/O. An ambiguous request is never retried; poll the same ID. Requires a separately deployed runner implementing the documented protocol.",
    inputSchema: { id: z.uuid(), confirm: z.boolean().default(false) },
    async handler(a, ctx) {
      return JSON.stringify(await startRecovery(a.id, a.confirm, ctx));
    },
  }),
  defineTool({
    name: "poll_recovery_lab",
    title: "Read Recovery Runner Evidence",
    annotations: READ,
    description:
      "Poll the exact existing rehearsal ID on its original approved runner. Check identity, request hash, target version, isolation, distinct checks and cleanup. Full pass requires authenticated boot/import/readback/reboot/isolation; excluded scopes and hardware remain untested. No write retry.",
    inputSchema: { id: z.uuid() },
    async handler(a, ctx) {
      return JSON.stringify(await pollRecovery(a.id, ctx));
    },
  }),
  defineTool({
    name: "destroy_recovery_lab",
    title: "Destroy Owned Disposable Lab",
    annotations: DESTRUCTIVE,
    description:
      "After explicit confirmation, request destruction of the VM/resources belonging only to this submitted rehearsal ID on its original runner. Local evidence is retained. Requires verified destruction response; never destroys production devices or accepts arbitrary VM IDs.",
    inputSchema: { id: z.uuid(), confirm: z.boolean().default(false) },
    async handler(a, ctx) {
      return JSON.stringify(await destroyRecovery(a.id, a.confirm, ctx));
    },
  }),
];
