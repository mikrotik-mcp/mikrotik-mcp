import { DANGEROUS, DESTRUCTIVE, READ, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
/** Flash Partitions & Hardware Resources — `/partitions` & `/system resource usb|pci|irq`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted } from "../core/routeros";

export const hardwarePartitionsTools: ToolModule = [
  // ── Flash Partitions — `/partitions` ─────────────────────────────────────
  defineTool({
    name: "list_partitions",
    title: "List RouterOS Flash Partitions",
    annotations: READ,
    description:
      "Lists RouterOS dual-boot flash partitions (`/partitions print detail`) — active/running " +
      "partition, fallback-to, version, and size.",
    async handler(_a, ctx) {
      ctx.info("Listing /partitions");
      const result = await executeMikrotikCommand("/partitions print detail", ctx);
      return isEmpty(result)
        ? "No partitions found (single-partition device)."
        : `FLASH PARTITIONS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "activate_partition",
    title: "Activate RouterOS Boot Partition",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Marks a flash partition as active for the next reboot (`/partitions activate <name>`) " +
      "or copies the active partition to another partition when `copy_from` is specified.",
    inputSchema: {
      name: z.string().describe("Target partition name, e.g. 'part1'"),
      copy_from: z
        .string()
        .optional()
        .describe("If set, runs `/partitions copy-to <name> from=<copy_from>` before activating"),
    },
    async handler(a, ctx) {
      ctx.info(`Activating partition: name=${a.name}`);
      if (a.copy_from) {
        const cp = await executeMikrotikCommand(
          `/partitions copy-to [find name=${quoted(a.name)}] from=${quoted(a.copy_from)}`,
          ctx,
        );
        if (looksLikeError(cp)) return `Failed to copy partition: ${cp}`;
      }
      const result = await executeMikrotikCommand(
        `/partitions activate [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to activate partition: ${result}`;
      const details = await executeMikrotikCommand("/partitions print detail", ctx);
      return `Partition '${a.name}' marked active (reboot required to switch):\n\n${details}`;
    },
  }),

  defineTool({
    name: "repartition_flash",
    title: "Repartition RouterOS Flash",
    annotations: DESTRUCTIVE,
    description:
      "Splits or merges RouterOS flash into `partitions` count (`/partitions repartition partitions=<n>`). " +
      "Destructive operation requiring a reboot — always back up configuration first.",
    inputSchema: {
      partitions: z
        .number()
        .int()
        .min(1)
        .max(8)
        .describe("Desired number of flash partitions (1-8)"),
    },
    async handler(a, ctx) {
      ctx.info(`Repartitioning flash to ${a.partitions} partitions`);
      const result = await executeMikrotikCommand(
        `/partitions repartition partitions=${a.partitions}`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to repartition flash: ${result}`;
      return `Flash repartition scheduled for ${a.partitions} partition(s). Reboot required to apply.`;
    },
  }),

  // ── Hardware Resources — `/system resource usb|pci|irq` ──────────────────
  defineTool({
    name: "get_system_hardware_resources",
    title: "Get USB, PCI & IRQ Hardware Resources",
    annotations: READ,
    description:
      "Reads low-level hardware inventory and interrupt distribution: `/system resource usb print detail`, " +
      "`/system resource pci print detail`, and `/system resource irq print`.",
    inputSchema: {
      section: z
        .enum(["all", "usb", "pci", "irq"])
        .default("all")
        .describe("Hardware section to inspect (default: all)"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting system hardware resources: section=${a.section}`);
      const formatSection = (label: string, out: string): string => {
        if (looksLikeError(out)) {
          return `${label}:\n\n(not available on this hardware/RouterOS model)`;
        }
        return `${label}:\n\n${isEmpty(out) ? "(none)" : out}`;
      };
      const sections: string[] = [];
      if (a.section === "all" || a.section === "usb") {
        const usb = await executeMikrotikCommand("/system resource usb print detail", ctx);
        sections.push(formatSection("USB DEVICES", usb));
      }
      if (a.section === "all" || a.section === "pci") {
        const pci = await executeMikrotikCommand("/system resource pci print detail", ctx);
        sections.push(formatSection("PCI DEVICES", pci));
      }
      if (a.section === "all" || a.section === "irq") {
        const irq = await executeMikrotikCommand("/system resource irq print", ctx);
        sections.push(formatSection("IRQ COUNTERS", irq));
      }
      return sections.join("\n\n");
    },
  }),
  defineTool({
    name: "maintain_routerboard_state",

    title: "Request one model-specific RouterBOARD maintenance operation",
    annotations: DANGEROUS,
    description:
      "Save configuration to or restore from a non-running partition by name, reset one 60 GHz interface by ID, or flush the entire unicast FDB on a supporting switch. No support fallback. Review interruption and overwrite risk, verify a separate backup and recovery path before confirming. Omit confirm_target to preview.",
    inputSchema: {
      action: z.enum(["save-config-to", "restore-config-from", "reset-configuration", "flush"]),
      partition: z
        .string()
        .regex(/^[A-Za-z][A-Za-z0-9_-]{0,40}$/)
        .optional(),
      id: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),
      confirm_target: z.string().optional(),
      recovery_verified: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const action = z
        .enum(["save-config-to", "restore-config-from", "reset-configuration", "flush"])
        .parse(a.action);
      const reset = action === "reset-configuration",
        partition = !reset && action !== "flush";
      if (reset !== (a.id !== undefined) || partition !== (a.partition !== undefined))
        return "Error: Verify the board operation target.";
      const target = `${action} ${a.partition ?? a.id ?? "all-unicast"}`;
      if (a.confirm_target !== undefined && (a.confirm_target !== target || !a.recovery_verified))
        return "Error: Confirm the exact scope and recovery plan.";
      if (partition || reset) {
        const check = partition
          ? new Cmd("/partitions print count-only where")
              .set("name", a.partition)
              .raw("and running=no")
          : new Cmd("/interface w60g print count-only where").set(".id", a.id);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Could not verify the selected partition or radio.";
      }
      if (!a.confirm_target)
        return `Preview only. Review service interruption and confirm ${target}.`;
      const cmd = partition
        ? new Cmd(`/partitions ${action}`).raw(a.partition)
        : reset
          ? new Cmd("/interface w60g reset-configuration").raw(a.id)
          : new Cmd("/interface ethernet switch unicast-fdb flush");
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
      if (looksLikeError(raw)) return "Error: Operation rejected. Verify board support and state.";
      return "Request submitted. Inspect board and connectivity before retrying.";
    },
  }),
];
