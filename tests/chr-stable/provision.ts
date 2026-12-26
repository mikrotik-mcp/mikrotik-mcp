import { call, poll, q, upload, version } from "./lab";
import { closeDevice } from "../../src/core/connection-pool";

const packages = ["iot", "container", "rose-storage", "user-manager"];
for (const pkg of packages) await upload(`${pkg}-${version}.npk`);
try {
  await q("/system reboot");
} catch {
  /* The SSH session normally closes at reboot. */
}
closeDevice("chr");
await poll(
  async () => {
    const installed = await q("/system package print");
    return packages.every((pkg) => installed.includes(pkg)) ? "ready" : "waiting";
  },
  /^ready$/,
  240,
);
await call(
  "update_device_mode_features",
  {
    container: true,
    physical_confirmation_available: true,
    activation_timeout: "3m",
  },
  /update pending/,
);
process.exit(0);
