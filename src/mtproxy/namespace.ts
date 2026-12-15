import { createHash } from "node:crypto";

// Persistent public ID shared by User Manager and portal credentials on the same relay.
// Keep the original 12 hex digits so previously issued credentials remain addressable.
export function deviceNamespace(deviceKey: string): string {
  if (!deviceKey) throw new Error("Missing device key");
  return createHash("sha256").update(deviceKey).digest("hex").slice(0, 12);
}
