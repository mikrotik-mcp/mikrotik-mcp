import { defineTool, READ, WRITE, WRITE_IDEMPOTENT, DESTRUCTIVE } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  accountInput,
  expiryInput,
  listMtproxy,
  mutateMtproxy,
  operations,
} from "../mtproxy/service";
import type { MtproxyAction } from "../mtproxy/service";

function mutation(action: Exclude<MtproxyAction, "users">, title: string, description: string) {
  const operation = operations[action];
  return defineTool({
    name: operation.name,
    title,
    description,
    annotations: { WRITE, WRITE_IDEMPOTENT, DESTRUCTIVE }[operation.risk],
    hostOnly: true,
    inputSchema: action === "issue" || action === "expiry" ? expiryInput.shape : accountInput.shape,
    async handler(args, ctx) {
      const result = await mutateMtproxy(ctx, action, args);
      return {
        text: result.pending
          ? "Telemt accepted the operation. Runtime application is pending."
          : "Telemt confirmed the operation.",
        // The dashboard activity log stores only text, never the one-time structured links.
        structuredContent: result,
      };
    },
  });
}

export const mtproxyTools: ToolModule = [
  defineTool({
    name: operations.users.name,
    title: "List User Manager MTProxy Credentials",
    annotations: READ,
    description:
      "List managed Telegram MTProxy credentials and their expiration on this device's configured Telemt endpoint. The dashboard checks linked User Manager accounts every 60 seconds and revokes keys for confirmed disabled or deleted accounts. Telegram connects with a bearer secret.",
    async handler(_args, ctx) {
      const data = await listMtproxy(ctx);
      return { text: JSON.stringify(data), structuredContent: data };
    },
  }),
  mutation(
    "issue",
    "Issue a Telegram MTProxy Credential",
    "Create a personal MTProxy link for an existing enabled User Manager account, with an explicit expiry within the configured lifetime limit. Credential-bearing links are returned in structuredContent.links.",
  ),
  mutation(
    "rotate",
    "Rotate a Telegram MTProxy Credential",
    "Replace the secret of an existing enabled User Manager account's MTProxy credential. Previous links become invalid when Telemt applies the change. The new links are returned in structuredContent.links.",
  ),
  mutation(
    "expiry",
    "Set MTProxy Credential Expiry",
    "Renew or shorten an existing managed MTProxy credential, checking the enabled User Manager account. Set an expiration within the configured lifetime limit.",
  ),
  mutation(
    "revoke",
    "Revoke a Telegram MTProxy Credential",
    "Delete the selected user's managed Telemt credential, including when its User Manager account has already been disabled or deleted.",
  ),
];
