# Disposable CHR link runner

Use an isolated Docker host. Supply an official, trusted x86-64 raw MikroTik CHR image with initial DHCP on ether1, default admin access and at least one free data interface. Tested with CHR 7.17.2. The runner never accepts disk paths, shell commands, credentials for a real router or arbitrary RouterOS scripts. The production server only uses the HTTP protocol. The separate runner launches QEMU directly and controls its guests through the project SSH connector.

From the repository root, install project dependencies with Bun and run the following commands. Set CHR_IMAGE to the absolute path of the extracted image and provide a dedicated random MIKROTIK_CHR_RUNNER_TOKEN of 32–256 non-whitespace characters through the environment on both sides.

```sh
bun build --target=bun deployments/chr-lab/runner.ts --outdir=.cache/chr-lab
docker build -t local/chr-lab -f deployments/chr-lab/Dockerfile .cache/chr-lab
docker run --rm --init --name chr-lab --read-only --cap-drop=ALL \
  --security-opt=no-new-privileges -m 4g \
  --tmpfs /tmp:rw,size=1g,mode=1777 --tmpfs /var/tmp:rw,size=512m,mode=1777 \
  -v "$CHR_IMAGE:/chr.img:ro" -p 127.0.0.1:8787:8787 \
  -e MIKROTIK_CHR_RUNNER_TOKEN local/chr-lab
```

Set MIKROTIK_CHR_RUNNER_URL to http://127.0.0.1:8787 on the MCP host, or use a trusted HTTPS reverse proxy for a remote isolated runner. Never expose the bare container port to untrusted clients. Use a private Docker network without other tenants. Do not mount the Docker socket. No KVM or host network is required. The guest management NIC uses restricted user networking with SSH forwarded only inside the container. Data links use loopback UDP pairs. Temporary disks use QEMU snapshot mode. Only one run can be active. The runner kills guests after ten minutes, on cancellation or after checks, and retains the latest 50 reports in memory. Restarting it loses the reports.

For an integration check with no production devices, run the following with both runner variables exported in a test shell. This starts one cancellation test and one three-router rehearsal.

```sh
HOME="$(mktemp -d)" bun --no-env-file deployments/chr-lab/smoke.ts
```
