import { createContext } from "../core/context";
import { getDevice, listDevices } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { recordToolCall } from "../observability/recorder";
import { canManage, listMtproxy, MtproxyError, revokeInactiveCredential } from "./service";

const intervalSeconds = 60;
interface State {
  intervalSeconds: number;
  status: "waiting" | "checking" | "ok" | "restricted" | "error";
  lastCheckedAt: string | null;
  revoked: number;
  disabled: number;
  deleted: number;
  recentRevocations: { username: string; accountStatus: "disabled" | "deleted"; at: string }[];
}
export function emptyMtproxySync(): State {
  return {
    intervalSeconds,
    status: "waiting",
    lastCheckedAt: null,
    revoked: 0,
    disabled: 0,
    deleted: 0,
    recentRevocations: [],
  };
}

export class MtproxyReconciler {
  private states = new Map<string, State>();
  private running = new Set<string>();
  private stopped = false;
  private timer?: ReturnType<typeof setInterval>;

  state(device: string) {
    try {
      assertDeviceAccess([device], "get_user_manager_user", "READ");
    } catch {
      return { ...emptyMtproxySync(), status: "restricted" as const };
    }
    return this.states.get(device) ?? emptyMtproxySync();
  }

  start() {
    this.timer = setInterval(() => void this.poll(), intervalSeconds * 1000);
    this.timer.unref?.();
    void this.poll();
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
  }
  async poll() {
    if (this.stopped) return;
    const devices = listDevices().names.filter((device) => !!getDevice(device).mtproxy);
    for (const device of this.states.keys())
      if (!devices.includes(device)) this.states.delete(device);
    await Promise.all(devices.map((device) => this.inspect(device)));
  }
  private async inspect(device: string) {
    if (this.running.has(device)) return;
    this.running.add(device);
    const previous = this.state(device);
    this.states.set(device, { ...previous, status: "checking" });
    const reasons = { disabled: 0, deleted: 0 };
    const recentRevocations = [...previous.recentRevocations];
    let status: State["status"] = "ok";
    try {
      const target = getDevice(device).mtproxy;
      if (!target) return;
      if (!canManage(device, "users") || !canManage(device, "revoke"))
        throw new MtproxyError(403, "Reconciliation is outside the current access scope.");
      try {
        assertDeviceAccess([device], "get_user_manager_user", "READ");
      } catch {
        throw new MtproxyError(403, "User Manager lookup is outside the current access scope.");
      }
      const ctx = createContext(undefined, device);
      const { users } = await listMtproxy(ctx);
      for (const { username } of users) {
        if (this.stopped) return;
        const started = Date.now();
        let accountStatus: "enabled" | "disabled" | "deleted";
        try {
          accountStatus = await revokeInactiveCredential(
            ctx,
            target,
            username,
            () => !this.stopped,
          );
        } catch (error) {
          if (error instanceof MtproxyError && (error.status === 404 || error.status === 409)) {
            status = "error";
            continue;
          }
          throw error;
        }
        if (accountStatus !== "enabled") {
          reasons[accountStatus]++;
          recentRevocations.unshift({ username, accountStatus, at: new Date().toISOString() });
          if (recentRevocations.length > 20) recentRevocations.pop();
          recordToolCall({
            device,
            risk: "DESTRUCTIVE",
            tool: "revoke_mtproxy_user",
            title: "Revoke inactive User Manager credential",
            ts: started,
            durationMs: Date.now() - started,
            isError: false,
            args: { source: "reconciliation", username, accountStatus },
            output: `Telemt accepted revocation for a ${accountStatus} User Manager account.`,
            hasStructured: false,
          });
        }
      }
    } catch (error) {
      status = error instanceof MtproxyError && error.status === 403 ? "restricted" : "error";
    } finally {
      this.running.delete(device);
      this.states.set(device, {
        intervalSeconds,
        status,
        lastCheckedAt: new Date().toISOString(),
        revoked: reasons.disabled + reasons.deleted,
        ...reasons,
        recentRevocations,
      });
    }
  }
}
