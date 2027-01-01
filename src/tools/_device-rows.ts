import type { ToolContext } from "../core/context";
import { Cmd } from "../core/routeros";
import { scaledValue } from "../core/routeros-parse";
import { executeMikrotikCommand } from "../core/connector";
import { readRowValues } from "./_row-operation";

export const serialConsole = "/system/console";
export const irqMenu = "/system/resource/irq";
export const logRule = "/system/logging";
export const deviceResets = {
  "/port": {
    required: ["name"],
    warning:
      "Supply name explicitly. Reset only an unused port. Verify the line settings before reconnecting equipment. latency-timer needs an FTDI adapter.",
  },
  [serialConsole]: {
    required: ["port", "channel", "disabled"],
    warning:
      "Supply port, channel and disabled. Reset only a custom serial console. Changing the port can interrupt management access.",
  },
  [irqMenu]: {
    required: [],
    warning:
      "Use a writable IRQ. Omitting cpu restores automatic scheduling. A valid index starts at zero.",
  },
  [logRule]: {
    required: ["topics", "disabled"],
    warning:
      "Supply topics and disabled for a custom rule. Empty topics match all messages including debug. Omitted action returns to memory.",
  },
};
type Values = Record<string, string | number | boolean>;
type Menu = keyof typeof deviceResets;
const paths = {
  "/port": "/port",
  [serialConsole]: "/system console",
  [irqMenu]: "/system resource irq",
  [logRule]: "/system logging",
} as const;
export function deviceRow(menu: string): menu is Menu {
  return Object.hasOwn(paths, menu);
}

function selection(menu: Menu, id: string) {
  const find = new Cmd(`${paths[menu]} find where`).set(".id", id);
  if (menu === irqMenu) return find.raw("and !read-only");
  if (menu === "/port") return find.raw('and !inactive and used-by=""');
  return find.raw("and !default");
}

/** Recheck availability in the reset command, especially a serial port acquired since preview. */
export function resetDeviceRow(menu: Menu, id: string, cmd: Cmd) {
  const find = selection(menu, id);
  return new Cmd(`:if ([:len [${find.build()}]]=1) do={`)
    .raw(cmd.build())
    .raw('} else={ :put "skipped" }')
    .build();
}

const fields = {
  "/port": [
    "name",
    "baud-rate",
    "data-bits",
    "parity",
    "stop-bits",
    "flow-control",
    "latency-timer",
  ],
  [serialConsole]: ["port", "channel", "term", "disabled"],
  [irqMenu]: ["irq", "users", "cpu"],
  [logRule]: ["topics", "action", "prefix", "regex", "comment", "disabled"],
};
/** Bind approvals to configuration. IRQ counts and active CPU and console sessions can change during preview. */
export async function deviceRowState(ctx: ToolContext, menu: Menu, id: string) {
  const keys = fields[menu];
  const values = await readRowValues(ctx, paths[menu], selection(menu, id), keys);
  if (values) return Object.fromEntries(keys.map((k, i) => [k, values[i]!]));
}

function stored(key: string, v: unknown) {
  if (key === "topics") return String(v).replaceAll(",", ";");
  if (key === "cpu" && v === "auto") return "4294967295";
  if (key === "channel" || key === "cpu") return String(scaledValue(String(v)));
  return String(v);
}

export async function verifyDeviceRow(
  ctx: ToolContext,
  menu: Menu,
  id: string,
  p: Values,
  reset?: { before: string; after: string },
) {
  const expected: Values = { ...p };
  if (reset) {
    if (menu === irqMenu) {
      const prior = JSON.parse(reset.before);
      expected.irq = prior.irq;
      expected.users = prior.users;
      expected.cpu ??= "auto";
    }
    if (menu === logRule) {
      expected.comment ??= "";
      expected.prefix ??= "";
      expected.regex ??= "";
      expected.action ??= "memory";
    }
  }
  const keys = fields[menu].filter((k) => expected[k] !== undefined);
  const saved = reset ? JSON.parse(reset.after) : undefined;
  const row = saved
    ? undefined
    : await readRowValues(
        ctx,
        paths[menu],
        new Cmd(`${paths[menu]} find where`).set(".id", id),
        keys,
      );
  if (!keys.length || keys.some((k, i) => stored(k, expected[k]) !== (saved ? saved[k] : row?.[i])))
    return "Error: Row settings unconfirmed. Verify the same ID before retrying.";
}

/** Prevent the silent assignment of a nonexistent CPU on legacy CHR. */
export async function cpuError(ctx: ToolContext, value: Values[string] | undefined) {
  if (value === undefined || value === "auto") return;
  const count = Number(
    (
      await executeMikrotikCommand(":put [/system resource get cpu-count]", ctx).catch(() => "")
    ).trim(),
  );
  const cpu = Number(scaledValue(String(value)));
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(cpu) || cpu < 0 || cpu >= count)
    return "Error: cpu must be auto or an existing zero-based CPU index.";
}
