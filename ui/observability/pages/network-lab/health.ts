import type { DevicesPayload } from "../../types";
import { api } from "../../services/api";
export async function fleet(signal: AbortSignal) {
  const { devices } = await api<DevicesPayload>("/api/devices", signal);
  return devices.filter((d) => !d.disabled && d.status?.checkedAt);
}
export function fresh(at: number) {
  const age = Date.now() - at;
  return age >= 0 && age < 180000;
}
