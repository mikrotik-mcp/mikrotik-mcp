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

## MCP integration tests with Testcontainers

Use a local Docker daemon on a trusted, isolated machine. Testcontainers builds Dockerfile.test and starts QEMU directly, bypassing the HTTP runner. No runner token is needed. Download and extract the official CHR disk once, or point CHR_IMAGE at a pristine x86-64 raw disk.

```sh
mkdir -p .cache/chr-test
curl -fSL https://download.mikrotik.com/routeros/7.17.2/chr-7.17.2.img.zip -o .cache/chr-test/chr.zip
unzip -n .cache/chr-test/chr.zip -d .cache/chr-test
bun run test:chr

curl -fSL https://download.mikrotik.com/routeros/6.49.18/chr-6.49.18.img.zip -o .cache/chr-test/chr6.zip
echo '35564cf6316db0dc0ba5313d31bca3359675d32a9058e85655f91524b22f3d53  .cache/chr-test/chr6.zip' | shasum -a 256 -c -
unzip -n .cache/chr-test/chr6.zip -d .cache/chr-test
curl -fSL https://download.mikrotik.com/routeros/6.49.18/all_packages-x86-6.49.18.zip -o .cache/chr-test/packages6.zip
echo '62282c17be3c3565c30e8e0314453113ffb527e82ec0ae01aebf45bf5f074d3c  .cache/chr-test/packages6.zip' | shasum -a 256 -c -
unzip -n .cache/chr-test/packages6.zip multicast-6.49.18.npk ntp-6.49.18.npk -d .cache/chr-test
bun run test:chr:6
```

Run `CHR_TEST=1 bun run test` to include the live suite in the full Vitest run. Other suites retain their own fixtures. Each live suite gets a fresh snapshot with restricted guest networking. SSH uses a random loopback port. Other local processes and containers on the same Docker network could reach the blank-password guest. Avoid shared hosts.

The MCP client exercises the registry, SSH transport, RouterOS parser and readback after writes. CHR adds boot time and cannot validate physical radios or switch chips. Keep offline failure injection for deterministic timeout and permission checks.

### Linked CHR tests

With the image and packages below in place, run the linked scenarios on each version.

```sh
CHR_EXTENDED=1 bun run test:chr:6 -t 'linked CHR pair|multi-router CHR runner'
CHR_EXTENDED=1 bun run test:chr -t 'linked CHR pair|multi-router CHR runner'
```

The pair uses two independent snapshots of the same version. SSH enters through separate loopback ports on restricted management NICs. The second NICs share a private Ethernet segment over UDP inside one container. The tests use temporary credentials, a temporary configuration file and a private SQLite database. They never require a saved device profile.

- Check neighbor discovery and enrollment, a bound DHCP reservation, HotSpot voucher redemption on a guest VLAN, a canary rollback, outbound SSH, established IPsec, PPPoE and OpenVPN sessions, CAPsMAN settings and bandwidth measurements. The speed test takes at least five seconds per phase. The CHR license and emulation affect the figures.
- On v7, verify migration staging and undo, household policy expiry objects and undo, BGP refresh, reachability through a WireGuard mesh, session logout and fast-transition settings. The latter checks configuration only. Physical roaming needs radios and clients.
- Exercise the bundled lab runner through MCP with one cancelled run and one completed run. Require cleanup and directed ping evidence before and after the simulated outage. These three calls use the runner API. The paired device tests observe SSH commands directly.

Use `bun run test:chr` for extended tests. It builds the standalone Bun runner before Vitest starts. The full CI jobs check both versions and publish per-tool results in `coverage.tsv`.

### Optional package scenarios

Set `CHR_EXTENDED=1` to boot a fresh guest after the stock checks. The extra guest runs package, DHCP, routing, firewall, Safe Mode, snapshot restore and transaction workflows. Its disk is discarded when the test ends. The tests use isolated template and backup directories. They never target devices in your MCP configuration.

After downloading the images and the v6 archive above, run these commands from the repository root. CI checks the same archive digests before extraction.

```sh
set -e
curl -fSL https://download.mikrotik.com/routeros/7.17.2/all_packages-x86-7.17.2.zip -o .cache/chr-test/packages7.zip
echo 'f5dd7b357921042a2b1f430657c5e29a025fa82c9b5d9cfa175beba409726e60  .cache/chr-test/packages7.zip' | shasum -a 256 -c -
for major in 6 7; do
  unzip -o ".cache/chr-test/packages$major.zip" '*.npk' -d .cache/chr-test
done
for version in 6.49.18 7.17.2; do
  CHR_VERSION=$version CHR_EXTENDED=1 CHR_CHECK_COVERAGE=1 bun run test:chr
  CHR_VERSION=$version CHR_EXTENDED=1 bun scripts/chr-coverage.ts
done
```

Filter `coverage.tsv` by tool name or result. A successful call in the package guest supersedes a stock limitation. The extended suite observes SSH execution and verifies specific state transitions, including a rollback. A `workflow-local` result covers a local step such as reading a saved CHR snapshot. A `limitation` records an expected rejection. Neither contributes to the live count. A `not covered` row has no passing scenario in this matrix and may still be testable.

The final guest also runs `tests/chr-remaining.ts`. It creates isolated bridge, serial, DNS, DHCP and firewall fixtures. It checks router state after configuration import, verifies individual connection IDs and tests a one-device rollout. RouterOS 7 also publishes an address set, applies a wildcard service route on a disconnected exit and computes a checksum over an empty tar file. The route test checks rule installation and counters. It cannot establish Internet reachability.

The guest generates its own SSH host keys and unencrypted backup. Key files stay on the disposable disk. The suite confirms backup restoration by changing the router identity and reading the original identity after reconnecting. For operations that interrupt SSH, it verifies the newly installed packages after reboot and waits for QEMU to exit after shutdown. The workflow uses a temporary directory and isolated databases. Never point it at an existing router.

### Live coverage in CI

The Linux `routeros` matrix runs CHR 6.49.18 and 7.17.2 independently on pushes and pull requests to master and develop. It verifies the archive checksum before booting CHR. Run just the stock suites locally with `CHR_CHECK_COVERAGE=1 bun run test:chr:6` and `CHR_CHECK_COVERAGE=1 bun run test:chr`. The SSH probe checks the expected version even when using `CHR_IMAGE`. Allow several minutes for software emulation. Narrow a local run with `bun run test:chr -t 'lifecycle ip_pool'` without the coverage flag.

- Stock checks share one disposable guest. It runs sequentially because writes share router state. Some tests use SSH queries to check the resulting state independently of the MCP response.
- Run `bun run test:chr -t "all 40 network operations"` or `bun run test:chr:6 -t "all 40 network operations"` for the network operations scenarios. These boot a second disposable guest for cross-device reads. The per-image `operations.tsv` distinguishes live reads and changes, local analysis of supplied data or snapshots, and expected limitations. Hardware mutations target a missing ID and must fail closed. Local and limitation checks do not increase the live call count.
- The full run checks the names in `requiredCalls` against successful calls. The job publishes `.cache/chr-test/<version>/exercised.json` and a catalog-wide `coverage.tsv` generated by `bun scripts/chr-coverage.ts` after the full run. Set `CHR_VERSION=6.49.18` when generating the v6 report locally. The extended report distinguishes verified local steps from uncovered tools. This measures distinct tools called successfully. It does not measure source coverage, every input combination or physical device support.
- `tests/chr-version.ts` defines expectations for each test image. A limitation can indicate an absent package, hardware or license restriction, or a parser incompatibility in the MCP tool. It never counts as a successful operation. The v6 suite also exercises reads such as `list_bgp_instances` that return a limitation on the pinned v7 image.
- The v6 job verifies and uploads the official NTP and multicast packages, enables the bundled IPv6 package and reboots the disposable VM. QEMU keeps these writes in the temporary disk overlay. Production devices never receive packages or reboot commands from this setup.
- Both suites test IPv6 addressing, routing, DHCP and firewall operations. IPv6 NAT requires v7. For v6 the suite uses routing marks for VRFs, BGP peers, the default RIP and PIM instances and interface entries. Named OpenVPN servers, WireGuard and other v7-only menus remain separate. A failed operation on a supported menu must fail the test.
- Add a fixture in `tests/chr-cases.ts` or a scenario in `tests/chr-live.spec.ts`. Check the result on a fresh VM and add the tool to the required live set before retiring its generic mocked invocation. Preserve independent failure cases.

The test process uses a private in-memory SQLite feedback store for raw CLI requests. The guest has no production credentials. Avoid running multiple suites for the same version from the same directory at once because each run replaces the local coverage file.

### Why some scenarios still require RouterOS 7

The exclusions below apply to the pinned 6.49.18 guest. Recheck them when changing the guest. The table counts scenarios, which can each call multiple tools.

| Scenario                                                                  | Count | What the v6 job checks                                                                                                                                |
| ------------------------------------------------------------------------- | ----: | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| MACVLAN, VXLAN, WireGuard interface and WireGuard peer                    |     4 | The v6 image lacks these menus. The corresponding list calls must report the limitation.                                                              |
| Named routing IDs, routing tables, BGP templates and numeric filter lists |     4 | These objects have no independent lifecycle on v6. Test routing marks, VRFs, BGP peers and simple routing filter actions through the v6 menus.        |
| Named RIP and PIM-SM instances                                            |     2 | Exercise the global instances with real interface entries and RIP neighbors. Creating or deleting an independent instance would require the v7 model. |
| RPKI and IS-IS                                                            |     2 | The v6 routing package has neither menu. Check the read responses.                                                                                    |
| IPv6 NAT lifecycle and ordering                                           |     2 | The IPv6 package provides filter, mangle and raw rules. Both creation and ordering require a NAT menu that the v6 guest lacks.                        |

Other scenarios share a test across versions. The v6 job changes the existing OpenVPN listener, uses OSPF areas and ranges without v7 interface templates, and tests LDP interfaces without creating a named LDP instance. SMB read-only permissions are per user on v6. The share fixture stays disabled, and a request for per-share read-only access must fail safely. RouterOS 6 supports only simple accept, reject and discard actions through this routing filter adapter. The file preview adapter limits reads to files of at most 4095 bytes.

## Stable CHR and service tests

Run `bun run test:chr:stable` after `bun install --frozen-lockfile`. Use a Linux or macOS host with Docker Engine 28 or later, Compose v2, curl, unzip and shasum. The CI job is `stable-services`. Budget several minutes for software emulation and multiple reboots.

The setup process downloads checksum-pinned CHR archives, the x86 add-on packages, the Alpine image, the Rosetta library and a firmware package. It also checks the project's City and ASN databases against GitHub metadata. It uses a separate home under `.cache/chr-test/stable`. Keep that cache private. The Compose project runs on an internal network without published ports. Its SSH forward binds only to loopback inside the test container. Never point these scenarios at an existing router.

- Upgrade 7.25.2 to 7.25.3 from the MCP firmware repository. Verify the staged file size and the installed version on a new SSH session. On this never-licensed free clone, generate a fresh CHR ID and check it changed. Downgrade with the pinned 7.25.2 package and verify the next boot.
- Boot a clean 7.25.3 guest, install Container, IoT, ROSE Storage and User Manager, then power-cycle QEMU to confirm Device Mode. Format only the extra blank 256 MiB virtio disk.
- Decode a synthetic Bluetooth tag advertisement in the IoT package. Run Alpine from a local archive and deploy a stack from it. Check container lifecycle and mounted access files. A second local archive runs HAProxy on loopback inside CHR. Three HTTP requests exercise both channels through the project's WhatsApp counter exporter. Verify the byte and connection counts from the mounted snapshot. No WhatsApp servers or public proxy are involved.
- Compare binary S3 transfers against MinIO. Reject uploads over 60 KiB and verify that no object appeared. Check SMTP delivery in MailHog, MQTT delivery in Mosquitto and NetFlow v5 records from the guest. The HTTPS feed and Modbus register use local test endpoints. BIND confirms that the unsupported 7.25.3 DNS update left the zone unchanged. A separate 6.49.18 guest then updates the same zone and the test checks the A record directly. Only the internal Compose address forwards to BIND, because QEMU intercepts DNS on its gateway address.
- Exercise MCP handlers with actual SQLite stores, Git snapshots, webhooks, local client measurements and the documented Network Lab examples. Check history undo, SCEP issuance, package state after reboot and factory reset recovery before destroying the guest.

A successful run writes the sorted list of distinct successful MCP calls to `.cache/chr-test/stable/exercised.txt`. The `chr-stable-services` artifact includes only this file. It includes setup helpers, service calls and host-only tools. Keep it separate from the SSH coverage counts above. Expected rejections log `LIMIT` and do not earn coverage. The shell trap removes the Compose project and temporary image tag on exit.

## Specialized CHR scenarios

Run `bun run test:chr:special` with the same prerequisites and Bash. The `special-services` job uses Docker on AMD64 or ARM64 with AMD64 image support for Zeek. Allow at least 10 minutes for the observation history, plus downloads and boot time. All guests are disposable. No ports are published and the running lab uses an internal network.

- ARM64 CHR 7.25.3 hosts a local ZeroTier controller and member. Check an RPKI route against StayRTR with one private test record and two origin ASNs. Use a separate blank disk for Btrfs and verify an SFTP prefix copy preserves the suffix.
- Provision a User Manager account and exercise Telemt's loopback management API. The pinned project build supports session control. Confirm that disconnecting an idle test account leaves its credentials enabled. No Telegram traffic is relayed. Compare a guest address against a read-only NetBox inventory backed by PostgreSQL and Redis.
- Restore one exported bridge on two restricted x86 guests through a purpose-built recovery runner. Verify persistence after reboot, compare both results and require QEMU shutdown and disk removal. This runner accepts only the single reviewed bridge command.
- On another x86 guest, send an SMS to a local serial modem emulator, check the exact PDU and exercise a modem error. No carrier is involved. Have Pebble complete HTTP-01 through a loopback-only forward to the guest. Verify the private key, DNS subject and renewal schedule. No public certificate is requested. Probe a local TLS endpoint through two routing tables and verify rollback after a route change.
- Create, edit and remove a disabled Back to Home share. Verify that Free CHR refuses cloud backup, DDNS and VPN account operations, with no exported profile. Clear only a full, stopped-on-full diagnostic log with an exact test filter. Detaching the last rule discards the buffer on this release.
- Check the status-only HTTPS fixture with an empty QKD store. Verify one GET with no key requests. RouterOS 7.25.3 returns no script value for this response, so the handler must reject the unverified count.
- Feed completed SSH connections from the ARM guest's packet capture through Zeek into Veyr. Use real timestamps. The capture and raw logs stay in disposable containers. The `chr-special-services` artifact contains only distinct successful call names from `.cache/chr-test/special/exercised.txt`.

## Optional live vendor channel

Run `bun run test:chr:channel` separately to test an online 7.25.2 to 7.25.3 upgrade. This sends real update requests to MikroTik. Two fixed TCP relays provide access to `upgrade.mikrotik.com` and `download.mikrotik.com` on port 443. RouterOS verifies the TLS certificates. The test checks the stable version before staging, verifies download status, installs and reconnects to check the running version. It writes `.cache/chr-test/stable/channel.txt` only after a successful boot. Keep this out of automatic CI because the vendor channel changes. When the channel advances, review the target version before rerunning.

## Optional location-provider check

Run `bun run test:chr:location` separately. The test boots a fresh x86 Free CHR with container support. A fixed TCP relay carries the local HAProxy container's certificate-verified request to `ipu.revue.ir` on port 443. Only the fixed public test address 8.8.8.8 is queried. The test requires HTTP 200, a matching address and a usable location. It records successful tool names in `.cache/chr-test/stable/location.txt`. A third-party outage can fail this test.

## Interpreting access checks

The stable job also connects a read-only MCP client, reads live system resources and checks that scans, flood ping and traffic generators are absent from discovery. It never invokes these actions. `RESTRICTED` records are access checks. `LIMIT` records are expected refusals. Neither is included in the successful tool lists.
