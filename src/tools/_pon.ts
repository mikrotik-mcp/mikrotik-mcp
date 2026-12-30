import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { ponCredentials } from "../core/routeros-config-fields";
import { Cmd, quoted } from "../core/routeros";
import { inspectArguments } from "./_checked-write";
import { omccVersions } from "./_config-choices";

const text = (max: number, min = 1) =>
  z
    .string()
    .regex(/^[^\p{Cc}]+$/u)
    .refine(
      (v) => {
        const length = Buffer.byteLength(v);
        return length >= min && length <= max;
      },
      min === max ? `Expected ${min} bytes.` : `Expected ${min} to ${max} bytes.`,
    );

export const ponInputs = {
  pon_loid: text(24).optional().describe("Assigned PON logical ID, up to 24 bytes."),
  pon_loid_password: text(12).optional().describe("PON logical ID password, up to 12 bytes."),
  pon_ploam_password: text(10, 10)
    .optional()
    .describe("PON physical layer password, exactly 10 bytes."),
  pon_registration_id: text(36)
    .optional()
    .describe("Assigned PON registration ID, up to 36 bytes."),
  pon_serial_number: text(8, 8)
    .optional()
    .describe("Operator-assigned PON serial, exactly 8 bytes."),
};
const equipment = z
  .strictObject({
    "equipment-id": text(20),
    "vendor-id": text(4, 4),
    "hw-version": text(14),
    "sw-version": text(14),
    "omcc-version": z.enum(omccVersions),
  })
  .partial();

// Reset also takes the row identity and, on the parent, standard Ethernet settings.
export const ponResetEquipment = equipment.strip();

export function isPonChange(menu: string, changes: Record<string, unknown>, rotating: boolean) {
  return (
    (menu === "/interface/ethernet" || menu === "/interface/ethernet/pon") &&
    (rotating || Object.keys(changes).some((key) => Object.hasOwn(equipment.shape, key)))
  );
}

export async function writePon(
  ctx: ToolContext,
  menu: string,
  id: string,
  changes: Record<string, unknown>,
  inputs: Partial<Record<keyof typeof ponInputs, string>>,
) {
  const parsed = equipment.safeParse(changes);
  if (!parsed.success && parsed.error.issues.some((issue) => issue.path[0] === "omcc-version"))
    return `Error: Expected ${omccVersions.join(" or ")} for omcc-version.`;
  if (!parsed.success)
    return "Error: Supply only PON equipment settings together. Use a valid OMCC version, a 4-byte vendor ID, up to 20 bytes for equipment ID and up to 14 bytes for hardware or software version.";
  const base = `/${menu.slice(1).replaceAll("/", " ")}`;
  const row = new Cmd(`${base} find where`).set(".id", id).raw("and disabled=yes");
  const write = new Cmd(`${base} set`).set("numbers", id);
  const fields = Object.entries(parsed.data);
  const verify = new Cmd(row.build());
  for (const [field, value] of fields) {
    if (value === undefined) continue;
    write.raw(`${field}=${quoted(value)}`);
    verify.raw(`and ${field}=${quoted(value)}`);
  }
  const requested = fields.map(([field]) => field);
  for (const [field, key] of Object.entries(ponCredentials)) {
    const value = inputs[key];
    if (value === undefined) continue;
    requested.push(field);
    write.raw(`${field}=${quoted(value)}`);
  }
  if (!requested.length) return "Error: Supply PON settings.";
  const available = await inspectArguments(`${menu}/set`, ctx, true).catch(() => undefined);
  if (!requested.every((field) => available?.has(field)) || !available?.has("disabled"))
    return "Error: Cannot verify RouterOS support for these PON settings.";
  // The Ethernet parser accepts PON fields on ordinary NICs and silently ignores them.
  const guarded = (body: string) =>
    new Cmd(":do {")
      .raw(`:local ports [${row.build()}]; :if ([:len $ports]=1) do={`)
      .raw(
        `:if ([:len [/interface ethernet pon find where disabled=yes and name=[${base} get $ports name]]]=1) do={`,
      )
      .raw(body)
      .raw("} } }")
      .build();
  const run = async (command: string) =>
    (await executeMikrotikCommand(command, ctx).catch(() => "")).trim();
  if ((await run(guarded(':put "ready"'))) !== "ready")
    return "Error: Expected one disabled PON interface on this device. Nothing changed.";
  if (
    (await run(guarded(`${write.build()}; :put "sent"`))) !== "sent" ||
    (await run(new Cmd(":put").raw(`[:len [${verify.build()}]]`).build())) !== "1"
  )
    return "Error: PON change unconfirmed. Inspect the interface before retrying or enabling it.";
  return requested.length === fields.length
    ? "Disabled PON interface settings verified."
    : "PON settings submitted. Disabled state and requested public fields verified. Credentials were not read back. Verify registration separately.";
}
