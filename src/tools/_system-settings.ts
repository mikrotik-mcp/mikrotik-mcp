import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, quoted } from "../core/routeros";

export const systemIdentity = z
  .string()
  .min(1)
  .max(64)
  .refine((v) => Buffer.byteLength(v) <= 64, "The system identity must fit in 64 UTF-8 bytes.")
  .describe("System identity, 1 to 64 UTF-8 bytes. Spaces are preserved.");

const settings = {
  "/system/identity": { path: "/system identity", defaults: {} },
  "/system/note": {
    path: "/system note",
    defaults: { note: "", "show-at-cli-login": false, "show-at-login": true },
  },
  "/system/console/screen": {
    path: "/system console screen",
    defaults: { "blank-interval": "10min", "line-count": 25 },
  },
  "/console/settings": {
    path: "/console settings",
    defaults: { "tab-width": 4, "log-script-errors": true, "sanitize-names": false },
  },
  "/system/package/update": { path: "/system package update", defaults: {} },
};
type Menu = keyof typeof settings;

export function systemSettingsMenu(menu: string): menu is Menu {
  return Object.hasOwn(settings, menu);
}

/** Bind the confirmation to exact banner text including line breaks and trailing spaces. */
export async function systemTextState(ctx: ToolContext, menu: "/system/identity" | "/system/note") {
  const cmd = new Cmd(
    `:put [:convert [:serialize to=json options=json.no-string-conversion value=[${settings[menu].path} get]] from=raw to=hex transform=sha512]`,
  );
  const state = (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim();
  if (/^[a-f0-9]{128}$/i.test(state)) return state;
}

/** Compare on the router so a multiline note cannot obscure another field or leak through the reply. */
export async function systemSettingsMatch(
  ctx: ToolContext,
  menu: Menu,
  properties: Record<string, string | number | boolean | undefined>,
  reset = false,
) {
  const { path, defaults } = settings[menu];
  const cmd = new Cmd(`:local saved [${path} get]; :put (`);
  const entries = Object.entries(reset ? { ...defaults, ...properties } : properties).filter(
    ([, v]) => v !== undefined,
  );
  if (!entries.length) {
    // The factory identity varies by board and RouterOS release.
    if (menu !== "/system/identity" || !reset) return false;
    cmd.raw('[:len ($saved->"name")]>0');
  }
  for (const [i, [k, v]] of entries.entries()) {
    if (i) cmd.raw("and");
    cmd.raw(`([:tostr ($saved->${quoted(k)})]=${quoted(String(v))})`);
  }
  return (
    (await executeMikrotikCommand(cmd.raw(")").build(), ctx).catch(() => "")).trim() === "true"
  );
}
