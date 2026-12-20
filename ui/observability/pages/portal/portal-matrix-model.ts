import { z } from "zod";
import type { PortalProtocol } from "../../../../src/observability/portal-access";

export const matrixProtocols = [
  "openvpn",
  "wireguard",
  "socks5",
  "mtproxy",
  "whatsapp",
] as const satisfies readonly PortalProtocol[];
export const matrixProtocolLabels: Record<PortalProtocol, string> = {
  openvpn: "OpenVPN",
  wireguard: "WireGuard",
  socks5: "SOCKS5",
  mtproxy: "Telegram MTProxy",
  whatsapp: "WhatsApp Proxy",
};

export const matrixProtocolResourceNouns: Record<
  PortalProtocol,
  { singular: string; plural: string }
> = {
  openvpn: { singular: "OpenVPN profile", plural: "OpenVPN profiles" },
  wireguard: { singular: "WireGuard peer", plural: "WireGuard peers" },
  socks5: { singular: "SOCKS5 connection", plural: "SOCKS5 connections" },
  mtproxy: { singular: "Telegram MTProto link", plural: "Telegram MTProto links" },
  whatsapp: { singular: "WhatsApp authorization", plural: "WhatsApp authorizations" },
};

const nonNegativeInt = z.number().int().nonnegative();
export const matrixLimitsSchema = z.object({
  capacity: z.object({ limit: nonNegativeInt.nullable(), used: nonNegativeInt }),
  globalLimit: nonNegativeInt,
  maxLimit: nonNegativeInt,
  overrides: z.array(z.object({ username: z.string(), limit: nonNegativeInt })),
});
export type MatrixPolicyLimits = z.infer<typeof matrixLimitsSchema>;

const accountSchema = z.object({
  username: z.string(),
  globalDisabled: z.boolean(),
  identityChanged: z.boolean().optional(),
});
const accountsSchema = z.array(accountSchema);
const columnSchema = z.object({
  enabled: z.boolean(),
  defaultAllow: z.boolean(),
  revision: z.number().int().nonnegative(),
  adopted: z.boolean(),
  canEdit: z.boolean(),
  overrides: z.array(
    z.object({ username: z.string(), rule: z.enum(["inherit", "allow", "block"]) }),
  ),
  pending: z.array(
    z.object({ username: z.string(), enabled: z.number(), issue: z.string().nullish() }),
  ),
  profiles: z.array(z.string()),
  limits: matrixLimitsSchema.optional(),
});
export const matrixPolicySchema = columnSchema.extend({ accounts: accountsSchema });
export type MatrixPolicyView = z.infer<typeof matrixPolicySchema>;
type MatrixAccount = z.infer<typeof accountSchema>;

const responseSchema = z.object({
  accounts: accountsSchema,
  inventoryRevision: z.string().optional(),
  protocols: z.record(z.string(), z.unknown()),
});
const failedColumn = z.object({ error: z.string() });
export type MatrixColumn = {
  view?: MatrixPolicyView;
  error?: string;
  accounts: MatrixAccount[];
  inventoryRevision?: string;
};
export type MatrixColumns = Record<PortalProtocol, MatrixColumn>;

/** Each protocol has an independent read permission. Keep the readable columns usable if a sibling fails. */
export function readMatrixColumns(data: unknown, readError?: string): MatrixColumns {
  const snapshot = data === undefined ? undefined : responseSchema.safeParse(data);
  const payload = snapshot?.data;
  const accounts = payload?.accounts ?? [];
  const columns = matrixProtocols.map((protocol): [PortalProtocol, MatrixColumn] => {
    if (!payload)
      return [
        protocol,
        { accounts, error: readError ?? (snapshot ? "Unexpected matrix response." : undefined) },
      ];
    const raw = payload.protocols[protocol];
    const parsed = columnSchema.safeParse(raw);
    if (!parsed.success)
      return [
        protocol,
        {
          accounts,
          error: readError ?? failedColumn.safeParse(raw).data?.error ?? "Policy unavailable.",
        },
      ];
    return [
      protocol,
      {
        accounts,
        error: readError,
        inventoryRevision: payload.inventoryRevision,
        view: { ...parsed.data, accounts, canEdit: parsed.data.canEdit && !readError },
      },
    ];
  });
  return Object.fromEntries(columns) as MatrixColumns;
}

function editablePolicy(
  column: MatrixColumn,
  account: MatrixAccount | undefined,
  pending: boolean,
) {
  const view = column.view;
  return Boolean(
    view?.adopted &&
    view.enabled &&
    view.canEdit &&
    !column.error &&
    account &&
    !account.globalDisabled &&
    !account.identityChanged &&
    !pending,
  );
}

/** Check the same eligibility again at dispatch against the latest snapshot. */
export function canEditMatrixCell(column: MatrixColumn, username: string): boolean {
  const account = column.accounts.find((row) => row.username === username);
  const pending = column.view?.pending.some((row) => row.username === username) ?? false;
  return editablePolicy(column, account, pending);
}

export type MatrixCell = {
  state: "allowed" | "blocked" | "off" | "native" | "disabled" | "replaced" | "unknown" | "stale";
  label: string;
  source: string;
  explicit: boolean;
  pending: boolean;
  editable: boolean;
};
export function matrixRows(columns: MatrixColumns) {
  const policies = matrixProtocols.map((protocol) => {
    const { view, error } = columns[protocol];
    return {
      protocol,
      view,
      error,
      rules: new Map(view?.overrides.map((r) => [r.username, r.rule])),
      pending: new Set(view?.pending.map((r) => r.username)),
    };
  });
  return columns.openvpn.accounts.map((account) => {
    const cells = policies.map(({ protocol, view, error, rules, pending }) => {
      const rule = rules.get(account.username) ?? "inherit";
      const explicit = rule !== "inherit";
      const awaitingSync = pending.has(account.username);
      const base = {
        explicit,
        pending: awaitingSync,
        editable: editablePolicy(columns[protocol], account, awaitingSync),
      };
      const cell = (state: MatrixCell["state"], label: string, source: string): MatrixCell => ({
        ...base,
        state,
        label,
        source,
      });
      let value: MatrixCell;
      if (!view) value = cell("unknown", "Unavailable", "Policy unread");
      else if (error) value = cell("stale", "Stale", "Refresh needed");
      else if (account.identityChanged) value = cell("replaced", "Replaced", "RADIUS identity");
      else if (account.globalDisabled) value = cell("disabled", "Disabled", "RADIUS account");
      else if (!view.adopted && !explicit) value = cell("native", "Native", "Gateway policy");
      else if (!view.enabled)
        value = explicit
          ? cell("off", rule === "allow" ? "Allowed" : "Blocked", "Override · Portal off")
          : cell("off", "Off", "Router policy");
      else {
        const granted = explicit ? rule === "allow" : view.defaultAllow;
        value = cell(
          granted ? "allowed" : "blocked",
          granted ? "Allowed" : "Blocked",
          explicit ? "Override" : "Default",
        );
      }
      return [protocol, value] as const;
    });
    return { account, cells: Object.fromEntries(cells) as Record<PortalProtocol, MatrixCell> };
  });
}
