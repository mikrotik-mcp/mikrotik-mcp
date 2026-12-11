/** Flash Partitions & Hardware Resources — `/partitions` & `/system resource usb|pci|irq`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { isEmpty, looksLikeError, quoted } from "../core/routeros";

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
];
