import { postJson } from "../../services/api";
export type Status = {
  library: boolean;
  installing?: boolean;
  installFailed?: boolean;
  enabled: boolean;
  tools: { name: string; title: string }[];
  devices: {
    name: string;
    disabled: boolean;
    vault: boolean;
    pinned: boolean;
    api: boolean;
    rotatedAt?: number;
    requirements: string[];
  }[];
};
export const options = (values: string[]) => values.map((value) => ({ value, label: value }));
export async function atlasRead<T>(url: string, body: unknown, signal?: AbortSignal) {
  const payload = await postJson<T & { error?: string }>(url, body, signal);
  if (payload.error) throw new Error(payload.error);
  return payload;
}
