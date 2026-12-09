/**
 * Cross-device transactions — Safe Mode coordinated across several routers.
 *
 * Five thin tool faces over `src/txn/`: the pure state machine decides, the
 * coordinator performs, these render. A transaction spans tool calls, so its id
 * is the handle: `begin_transaction` opens it, `add_transaction_step` queues
 * work, `verify_transaction` prepares the whole fleet and asserts against the
 * uncommitted state, and `commit_transaction` / `abort_transaction` end it.
 *
 * The honest limits are repeated in the descriptions on purpose (this is NOT
 * ACID; commits are sequential; a failure after the first commit leaves PARTIAL
 * needing a human) — the model reads those descriptions to decide whether to
 * reach for this at all.
 */
import { z } from "zod";
import { DANGEROUS, READ, WRITE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { resolveDeviceName } from "../core/runtime";
import { busyDevices, createDeviceExecutor, runTransaction } from "../txn/coordinator";
import type { TxnRun } from "../txn/coordinator";
import { publishTxn } from "../observability/txn-hub";
import { beginTransaction, requestAbort } from "../txn/model";
import type { Assertion, Txn } from "../txn/model";
import {
  dropTxn,
  getTxn,
  listTxns,
  logTxnEvent,
  newTxnId,
  persistTxn,
  putTxn,
  txnStore,
} from "../txn/session";
import type { LiveTxn } from "../txn/session";

/** The declarative assertions the verify phase can evaluate. */
const assertionSchema = z.union([
  z.object({
    kind: z.literal("ping"),
    from: z.string().describe("Device that sends the ping"),
    to: z.string().describe("Target address"),
  }),
  z.object({
    kind: z.literal("wireguard-peer-handshake"),
    device: z.string(),
    peer: z.string().describe("Peer public key"),
  }),
  z.object({
    kind: z.literal("route-present"),
    device: z.string(),
    dst: z.string().describe('Destination prefix, e.g. "10.0.0.0/30"'),
  }),
  z.object({ kind: z.literal("reachable"), device: z.string() }),
]);

const LIMITS =
  "NOT ACID: commits are issued sequentially, so between the first and the last commit the fleet " +
  "is briefly inconsistent, and a failure after something has committed ends PARTIAL — already-" +
  "committed devices are reported with the snapshot id to restore them from, by hand.";

/** Resolve a live transaction or explain why it is gone. */
function live(txnId: string): LiveTxn | string {
  const entry = getTxn(txnId);
  if (!entry) {
    const open = listTxns().map((t) => t.txn.id);
    const known = open.length > 0 ? ` Open transactions: ${open.join(", ")}.` : " None are open.";
    return `No open transaction '${txnId}'.${known}`;
  }
  return entry;
}

/** The report every terminal (or paused) run renders. */
function report(txnId: string, run: TxnRun, headline: string): string {
  const lines = [headline, "", `Transaction: ${txnId}`, "", "Participants:"];
  for (const line of run.summary) lines.push(`  ${line}`);
  if (run.txn.results.length > 0) {
    lines.push("", "Assertions:");
    for (const r of run.txn.results) {
      const target = "device" in r.assertion ? r.assertion.device : r.assertion.from;
      lines.push(`  [${r.ok ? "PASS" : "FAIL"}] ${r.assertion.kind} @ ${target} — ${r.detail}`);
    }
  }
  if (run.txn.warnings.length > 0) {
    lines.push("", "Warnings:");
    for (const w of run.txn.warnings) lines.push(`  ! ${w}`);
  }
  return lines.join("\n");
}

/** Run the coordinator over a live transaction and persist what happened. */
async function advance(
  entry: LiveTxn,
  ctx: Parameters<typeof createDeviceExecutor>[0],
  stopWhen?: (action: { kind: string }) => boolean,
): Promise<TxnRun> {
  const run = await runTransaction({
    txn: entry.txn,
    steps: entry.steps,
    executor: createDeviceExecutor(ctx, entry.txn.id),
    stopWhen,
    onEvent: ({ action, outcome, txn }) => {
      entry.txn = txn;
      const device = "device" in action ? action.device : undefined;
      const ok = "ok" in outcome ? outcome.ok : outcome.results.every((r) => r.ok);
      const detail =
        "error" in outcome
          ? outcome.error
          : "results" in outcome
            ? outcome.results.map((r) => `${r.assertion.kind}:${r.ok ? "pass" : "fail"}`).join(" ")
            : undefined;
      void logTxnEvent({ txnId: txn.id, kind: action.kind, device, ok, detail });
      // Live swimlane on the dashboard — seeing WHERE a distributed operation
      // is is the whole point of the page, and polling would miss it.
      publishTxn({
        txnId: txn.id,
        ts: Date.now(),
        phase: txn.phase,
        state: txn.state,
        action: action.kind,
        device,
        ok,
        detail,
        participants: txn.participants,
      });
    },
  });
  entry.txn = run.txn;
  await persistTxn(entry);
  if (run.state !== undefined) dropTxn(entry.txn.id);
  return run;
}

/** Devices are resolved once, so an alias and its config key can't split a txn. */
function resolveAll(devices: string[]): string[] {
  return devices.map((d) => resolveDeviceName(d));
}

export const txnTools: ToolModule = [
  defineTool({
    name: "begin_transaction",
    title: "Begin Coordinated Multi-Router Change (Transaction)",
    annotations: WRITE,
    description:
      `Preferred workflow for authorized coordinated changes across multiple routers: site-to-site ` +
      `VPN tunnels (WireGuard/GRE/IPsec), BGP/OSPF peering, dependent routes, firewall/NAT/VLAN or fleet ACL changes. ` +
      `Recommend this BEFORE applying related writes device-by-device; returns the transaction id. ` +
      `Not for read-only diagnostics, a simple single-router edit, independent canary rollouts or ` +
      `irreversible operations. Requires SSH and an unused Safe Mode session per participant. ` +
      `Queue the work with add_transaction_step, then verify_transaction, then commit_transaction ` +
      `(or abort_transaction). ` +
      `\`assertions\` are checked while everything is still uncommitted — that is where the safety ` +
      `comes from, so declare them. \`commit_order\` decides which router commits last: put the one ` +
      `you reach the others THROUGH last, and pass it as \`jump_host\` to get a warning if you don't. ` +
      `No device is touched by this call. Verification DOES change live configuration temporarily; ` +
      `get the user's approval for the exact plan before verifying or committing. ${LIMITS}`,
    inputSchema: {
      devices: z
        .array(z.string())
        .min(1)
        .describe("Configured device names taking part, in the order they should be prepared"),
      commit_order: z
        .array(z.string())
        .optional()
        .describe(
          "Order commits are issued in (defaults to `devices`); the safest device goes LAST",
        ),
      jump_host: z
        .string()
        .optional()
        .describe("Participant the others are reached through — warns unless it commits last"),
      assertions: z
        .array(assertionSchema)
        .optional()
        .describe("Checks run against the prepared-but-uncommitted fleet"),
      label: z.string().optional().describe('Human label, e.g. "site-a↔site-b tunnel"'),
    },
    handler(a, ctx) {
      const devices = resolveAll(a.devices);
      const busy = busyDevices(devices);
      if (busy.length > 0) {
        return (
          `Cannot start: Safe Mode is already active on ${busy.join(", ")}. A transaction needs its ` +
          "own session per device — commit or roll back the open one first (safe_mode_status, " +
          "commit_safe_mode, rollback_safe_mode)."
        );
      }

      // Normalize assertion device/from references with resolveDeviceName so
      // aliases/labels resolve consistently with `devices`.
      const normalizedAssertions = a.assertions?.map((item: Assertion) => {
        if (item.kind === "ping") {
          return { ...item, from: resolveDeviceName(item.from) };
        }
        return { ...item, device: resolveDeviceName(item.device) };
      });

      let txn: Txn;
      try {
        txn = beginTransaction({
          id: newTxnId(),
          devices,
          commitOrder: a.commit_order ? resolveAll(a.commit_order) : undefined,
          jumpHost: a.jump_host ? resolveDeviceName(a.jump_host) : undefined,
          assertions: normalizedAssertions as Assertion[] | undefined,
        });
      } catch (e) {
        return `Failed to begin transaction: ${e instanceof Error ? e.message : String(e)}`;
      }

      const entry = putTxn({ txn, steps: {}, ts: Date.now(), label: a.label });
      void persistTxn(entry);
      ctx.info(`Transaction ${txn.id} opened over ${devices.join(", ")}`);

      const lines = [
        `Transaction ${txn.id} opened over ${devices.length} device(s): ${devices.join(", ")}.`,
        `Commit order: ${txn.commitOrder.join(" → ")}.`,
        `Assertions: ${txn.assertions.length === 0 ? "none declared" : txn.assertions.map((x) => x.kind).join(", ")}.`,
        "",
        "Next: add_transaction_step for each change, then verify_transaction.",
      ];
      for (const w of txn.warnings) lines.push(`! ${w}`);
      return lines.join("\n");
    },
  }),

  defineTool({
    name: "add_transaction_step",
    title: "Queue a Transaction Step",
    annotations: WRITE,
    description:
      "Queues one RouterOS command against one participant of an open transaction. Nothing runs " +
      "yet — the command is applied inside that device's Safe Mode session when verify_transaction " +
      "prepares the fleet. Queue approved commands here instead of running individual write tools " +
      "outside the coordinated transaction. " +
      "Call once per command; order is preserved per device. " +
      "Steps can only be added before the fleet is prepared; resolve required keys and addresses first. " +
      "Do not queue reboots, upgrades or commands with irreversible/external effects.",
    inputSchema: {
      txn_id: z.string().describe("Transaction id from begin_transaction"),
      target_device: z.string().describe("Which participant this command runs on"),
      command: z.string().describe('Full RouterOS CLI command, e.g. "/ip address add address=..."'),
    },
    handler(a, ctx) {
      const entry = live(a.txn_id);
      if (typeof entry === "string") return entry;
      const device = resolveDeviceName(a.target_device);
      if (!entry.txn.devices.includes(device)) {
        return `'${device}' is not a participant of ${a.txn_id} (${entry.txn.devices.join(", ")}).`;
      }
      if (
        entry.txn.phase !== "prepare" ||
        entry.txn.participants.some((p) => p.stage !== "pending")
      ) {
        return (
          `Transaction ${a.txn_id} is already past PREPARE (phase ${entry.txn.phase}) — steps can ` +
          "only be queued beforehand. Abort it and open a new one to change the plan."
        );
      }
      const cmd = a.command.trim();
      if (!cmd) {
        return "Refused: transaction step command cannot be empty.";
      }
      if (
        /^\/system\s+(?:reboot|shutdown|reset-configuration)\b/i.test(cmd) ||
        /^\/system\s+package\s+update\s+install\b/i.test(cmd)
      ) {
        return (
          `Refused: '${cmd}' is an irreversible or session-killing operation and cannot be queued ` +
          "inside a Safe Mode transaction."
        );
      }

      entry.steps[device] = [...(entry.steps[device] ?? []), cmd];
      ctx.info(`[${device}] queued step ${entry.steps[device].length} for ${a.txn_id}`);
      const total = Object.values(entry.steps).reduce((n, s) => n + s.length, 0);
      return (
        `Queued for '${device}' (${entry.steps[device].length} step(s) on this device, ${total} in ` +
        `the transaction). Nothing has run yet — call verify_transaction when the plan is complete.`
      );
    },
  }),

  defineTool({
    name: "verify_transaction",
    title: "Prepare and Verify a Transaction",
    annotations: WRITE,
    description:
      "PREPARE + VERIFY: opens a Safe Mode session on every participant, snapshots each device, " +
      "applies its queued steps, then evaluates the declared assertions against the result — all " +
      "while NOTHING is committed. This is where the safety of a cross-device change comes from: a " +
      "step that errors or an assertion that fails triggers rollback of the staged changes. " +
      "Inspect the per-device rollback result; staging already affects live traffic. " +
      "On success the fleet is left PREPARED and waiting: call commit_transaction to persist or " +
      "abort_transaction to discard. " +
      "Annotated WRITE, not read-only: it does stage changes on the devices (auto-reverted on " +
      "failure or disconnect), so it is not an inspection call. Require approval for the exact " +
      "plan first. Declare meaningful assertions; an empty set is not evidence of correctness.",
    inputSchema: {
      txn_id: z.string().describe("Transaction id from begin_transaction"),
    },
    async handler(a, ctx) {
      const entry = live(a.txn_id);
      if (typeof entry === "string") return entry;

      const run = await advance(entry, ctx, (action) => action.kind === "commit");
      if (run.state === "ABORTED") {
        return report(
          a.txn_id,
          run,
          "ABORTED — prepare or verification failed before commit. Inspect the per-device rollback results; staged changes may have affected live traffic.",
        );
      }
      if (run.state !== undefined)
        return report(a.txn_id, run, `${run.state} — transaction ended.`);

      return report(
        a.txn_id,
        run,
        `${
          run.txn.assertions.length > 0
            ? "PREPARED and VERIFIED — declared assertions passed; changes are staged but NOT committed. "
            : "PREPARED — no assertions declared; correctness is UNVERIFIED. Changes are NOT committed. "
        }With approval covering this exact plan, call commit_transaction ${a.txn_id}; otherwise abort_transaction to discard. ` +
          `The Safe Mode sessions stay open until then; if this server loses them, RouterOS reverts everything.`,
      );
    },
  }),

  defineTool({
    name: "commit_transaction",
    title: "Commit a Cross-Device Transaction",
    annotations: DANGEROUS,
    description:
      `Commits every participant, in the transaction's commit order. If the fleet has not been ` +
      `prepared yet this runs PREPARE and VERIFY first, so a failure before the first commit still ` +
      `ends ABORTED before commit; inspect rollback evidence because staging may have affected live traffic. ` +
      `Once a device HAS committed, a later failure cannot be undone cleanly: the coordinator ` +
      `reports PARTIAL and names each device's state and the snapshot id to restore it from. ` +
      `High blast radius and not repeatable: call verify_transaction first, inspect every result, ` +
      `and commit only when the user's approval covers this exact plan. Never auto-commit merely ` +
      `because verification passed. Report txn_id and the dashboard Transactions timeline. ${LIMITS}`,
    inputSchema: {
      txn_id: z.string().describe("Transaction id from begin_transaction"),
    },
    async handler(a, ctx) {
      const entry = live(a.txn_id);
      if (typeof entry === "string") return entry;

      const run = await advance(entry, ctx);
      switch (run.state) {
        case "COMMITTED":
          return report(a.txn_id, run, "COMMITTED — every device persisted its changes.");
        case "ABORTED":
          return report(
            a.txn_id,
            run,
            "ABORTED — the transaction failed before commit. Inspect rollback results and live state before proposing a retry.",
          );
        default:
          return report(
            a.txn_id,
            run,
            "PARTIAL — NEEDS A HUMAN. Some devices committed and could not be undone automatically. " +
              "Restore each flagged device from the snapshot id below (diff_config_snapshots <id> live, " +
              "then config_reconcile or restore_backup).",
          );
      }
    },
  }),

  defineTool({
    name: "abort_transaction",
    title: "Abort a Cross-Device Transaction",
    annotations: WRITE,
    description:
      "Rolls back every participant of an open transaction — closes each Safe Mode session so " +
      "RouterOS can revert the staged changes. Use this for your own transaction when the plan " +
      "is cancelled or commit is not approved. Inspect rollback evidence; do not assume live " +
      "traffic was unaffected or that arbitrary command effects are reversible. " +
      "If some devices already committed (a PARTIAL transaction), those cannot be reverted this " +
      "way; the report names them and the snapshot to restore them from.",
    inputSchema: {
      txn_id: z.string().describe("Transaction id from begin_transaction"),
      reason: z.string().optional().describe("Recorded in the transaction log"),
    },
    async handler(a, ctx) {
      const entry = live(a.txn_id);
      if (typeof entry === "string") return entry;

      entry.txn = requestAbort(entry.txn, a.reason);
      const run = await advance(entry, ctx);
      return report(
        a.txn_id,
        run,
        run.state === "ABORTED"
          ? "ABORTED — no participant committed. Inspect the per-device rollback evidence; staging may have affected live traffic."
          : `${run.state ?? "OPEN"} — abort could not return the fleet to clean; see the per-device state below.`,
      );
    },
  }),

  defineTool({
    name: "get_transaction_status",
    title: "Get Cross-Device Transaction Status",
    annotations: READ,
    hostOnly: true,
    description:
      "Inspects the current state, queued steps, participant stages, snapshot IDs, assertion " +
      "results, and timeline events of a live or historical cross-device transaction without " +
      "touching any router.",
    inputSchema: {
      txn_id: z.string().min(1).describe("Transaction id from begin_transaction"),
    },
    async handler(a) {
      const entry = getTxn(a.txn_id);
      if (entry) {
        const lines = [
          `Transaction: ${entry.txn.id} (LIVE)`,
          ...(entry.label ? [`Label: ${entry.label}`] : []),
          `Phase: ${entry.txn.phase}${entry.txn.state ? ` (${entry.txn.state})` : ""}`,
          `Commit order: ${entry.txn.commitOrder.join(" → ")}`,
          "",
          "Participants:",
          ...entry.txn.participants.map((p) => {
            const stepsCount = entry.steps[p.device]?.length ?? 0;
            const snap = p.snapshotId ? ` snapshot=${p.snapshotId}` : "";
            const err = p.error ? ` error=${p.error}` : "";
            return `  ${p.device}: ${p.stage} (${stepsCount} queued step(s))${snap}${err}`;
          }),
        ];
        if (entry.txn.results.length > 0) {
          lines.push("", "Assertions:");
          for (const r of entry.txn.results) {
            const target = "device" in r.assertion ? r.assertion.device : r.assertion.from;
            lines.push(
              `  [${r.ok ? "PASS" : "FAIL"}] ${r.assertion.kind} @ ${target} — ${r.detail}`,
            );
          }
        }
        return lines.join("\n");
      }

      try {
        const store = await txnStore();
        const rec = store.get(a.txn_id);
        if (!rec) return `Transaction '${a.txn_id}' not found in live sessions or history.`;
        const evs = store.events(a.txn_id);
        const lines = [
          `Transaction: ${rec.id} (HISTORICAL)`,
          ...(rec.label ? [`Label: ${rec.label}`] : []),
          `Phase: ${rec.phase}${rec.state ? ` (${rec.state})` : ""}`,
          `Commit order: ${rec.commitOrder.join(" → ")}`,
          "",
          "Participants:",
          ...rec.participants.map(
            (p) =>
              `  ${p.device}: ${p.stage}${p.snapshotId ? ` snapshot=${p.snapshotId}` : ""}${p.error ? ` error=${p.error}` : ""}`,
          ),
        ];
        if (evs.length > 0) {
          lines.push("", `Timeline (${evs.length} event(s)):`);
          for (const ev of evs) {
            lines.push(
              `  #${ev.seq} [${ev.ok ? "OK" : "ERR"}] ${ev.kind}${ev.device ? ` @ ${ev.device}` : ""}${ev.detail ? ` — ${ev.detail}` : ""}`,
            );
          }
        }
        return lines.join("\n");
      } catch {
        return `Transaction '${a.txn_id}' not found in live sessions.`;
      }
    },
  }),

  defineTool({
    name: "list_transactions",
    title: "List Cross-Device Transactions",
    annotations: READ,
    hostOnly: true,
    description:
      "Lists open live cross-device transactions and recent historical transactions from the " +
      "local SQLite log without touching any router.",
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(20),
    },
    async handler(a) {
      const liveList = listTxns();
      const lines: string[] = [];
      if (liveList.length > 0) {
        lines.push(`LIVE TRANSACTIONS (${liveList.length}):`);
        for (const e of liveList) {
          lines.push(
            `  ${e.txn.id}  phase=${e.txn.phase}  devices=[${e.txn.devices.join(", ")}]${e.label ? `  "${e.label}"` : ""}`,
          );
        }
      } else {
        lines.push("LIVE TRANSACTIONS (0): none open.");
      }

      try {
        const store = await txnStore();
        const hist = store.list(a.limit);
        if (hist.length > 0) {
          lines.push("", `RECENT HISTORY (${hist.length}):`);
          for (const r of hist) {
            lines.push(
              `  ${r.id}  state=${r.state ?? r.phase}  devices=[${r.devices.join(", ")}]${r.label ? `  "${r.label}"` : ""}`,
            );
          }
        }
      } catch {
        // Store unavailable (e.g. Node test runtime without bun:sqlite)
      }
      return lines.join("\n");
    },
  }),
];
