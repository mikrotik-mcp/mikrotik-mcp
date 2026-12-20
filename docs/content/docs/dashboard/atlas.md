---
title: "RouterOS Atlas"
description: "Search the offline RouterOS manual, compare versions and equipment, and inspect several routers at once."
---

Open **Network → Infrastructure → RouterOS Atlas** (`#/atlas`) for the directory. All fourteen destinations are available from the dashboard navigation, page search and pins. Each has a direct URL. The directory preserves existing `#atlas` bookmarks.

![RouterOS Atlas directory](/screenshots/atlas.jpg)

Choose a group to focus the directory. Hover over a link or focus it with the keyboard to preview its illustration. **All tools** restores the full directory. When Rosetta is disconnected, reference pages show editable MCP request drafts and leave searches disabled.

Open [Memory map → RouterOS knowledge](/docs/dashboard/memory#explore-routeros-knowledge) to browse the same library as a graph. MCP clients can follow sources and links with `memory_knowledge`. The reference index follows Rosetta updates automatically when both modules are enabled.

### RouterOS Intelligence

- [Knowledge Base](/docs/dashboard/knowledge-base) — Search RouterOS manuals, worked examples and warnings.
- [Command Explorer](/docs/dashboard/command-explorer) — Look up a CLI property or trace a command across RouterOS versions.
- [Version Intelligence](/docs/dashboard/version-intelligence) — Compare command trees and read release notes by version.
- [Upgrade Analyzer](/docs/dashboard/upgrade-analyzer) — Check a saved router snapshot against a target release.
- [Hardware Explorer](/docs/dashboard/hardware-explorer) — Compare boards, inspect benchmarks and size your next router.
- [The Dude](/docs/dashboard/the-dude) — Explore archived guides for maps, discovery and probes.
- [Video Library](/docs/dashboard/video-library) — Search transcripts and jump to the matching moment.

### Fleet Operations

- [Parallel Execution](/docs/dashboard/parallel-execution) — Run one read across selected routers, four at a time.
- [Query Builder](/docs/dashboard/query-builder) — Filter, group, sort and project router records with a visual query or jq.
- [Result Explorer](/docs/dashboard/result-explorer) — Compare the latest fleet response by device, status and content.

### Security & Governance

- [Approval Center](/docs/dashboard/approval-center) — Set review thresholds and decide which requests may proceed.
- [Four-Eyes Review](/docs/dashboard/four-eyes-review) — Require a second administrator to review each protected change.
- [Credential Vault](/docs/dashboard/credential-vault) — Connect KeePass and review the source of each router identity.
- [Password Rotation](/docs/dashboard/password-rotation) — Plan startup password changes for dedicated REST accounts.

## Configure Atlas

MCP and Docker enable Rosetta by default when the Atlas module is enabled. On first startup, the server installs the database in the background. Atlas shows progress and enables **Search** and **Compare** automatically when the file is ready. MCP library calls wait for the same installation. Other tools remain available.

To use another database, open **Connections** on any Atlas page and turn on **Use local file**. Select a detected Rosetta database or enter the absolute path on the MCP host. Choose **Review changes** to check the file, then **Save changes**. The dashboard reads from the new database immediately. The same panel controls the Atlas tool module. Reconnect MCP clients after a module or inventory change. Existing access policy continues to apply.

Each governance page has its own controls, including when a feature is off. New settings are saved through the server's backed-up configuration writer. A server started without a config file must load the saved file on its next start. Configured Atlas sources take precedence over their environment defaults. An explicit `null` disconnects the corresponding source. Protect the dashboard with a token when listening outside loopback. Different servers using the same config file share its settings. Reload the other instance to pick up saved changes. Dashboard-created rotation plans run only on the designated dashboard port. Use separate files and accounts for independent servers.

## Default database

The first installation creates `~/.mikrotik-mcp/ros-help-0.12.1-7.25.3.db`. A verified standalone `ros-help-0.12.1.db` in the same folder can seed the installation offline. Otherwise the server downloads the [Rosetta v0.12.1 archive](https://github.com/tikoci/rosetta/releases/tag/v0.12.1) from GitHub (about 100 MiB). Allow at least 600 MiB of free space during setup. The resulting read-only database takes about 443 MiB.

The installer verifies SHA-256 before extraction. It checks the complete command path list against the independent RouterOS 7.25.3 import below, adds its two architecture records and 17 changes, then runs SQLite integrity checks before publishing the file. A failed installation leaves the original database intact. Check the server log for download or filesystem errors and restart to retry.

While Atlas is enabled, the server checks [stable Rosetta releases](https://github.com/tikoci/rosetta/releases) at startup if due and every 24 hours after a successful check. This works without an open dashboard. The server persists the schedule and release notes in `~/.mikrotik-mcp/rosetta/sync.json`. Instances sharing a state directory coordinate through a SQLite lock. A failed check or installation schedules a retry in one hour. Searches keep using the last verified snapshot.

The updater downloads only the newest stable database, checks its size and GitHub asset SHA-256 digest, and validates SQLite integrity, Atlas tables and RouterOS 7.25.3 coverage before switching readers. It preserves the seed and keeps the current and previous managed snapshots. Allow space for another compressed archive and extracted database during an update. Open [Knowledge Base → Changelog](/docs/dashboard/knowledge-base#daily-updates) for the outcome.

An explicit `atlas.library` path takes precedence over `MIKROTIK_ROSETTA_DB`. The default seed path above follows automatic updates even if an earlier dashboard saved that exact path. Other paths select a fixed file and skip automatic downloads. Turn off **Use local file** and save, or set `"atlas": { "library": null }` to disconnect across restarts. Remove that property and unset the environment variable to restore automatic selection.

## Manual installation

Download `ros-help.db.gz` from the [Rosetta 0.12.1 release](https://github.com/tikoci/rosetta/releases/tag/v0.12.1). Check the source before opening it. The project does not redistribute the database. Use a private, standalone copy on the server. On a fresh download, switch the copy out of WAL mode so a read-only mount does not require SQLite sidecar files.

```sh
mkdir -p "$HOME/.mikrotik-mcp"
gzip -dc ros-help.db.gz > "$HOME/.mikrotik-mcp/ros-help-0.12.1.db"
export MIKROTIK_ROSETTA_DB="$HOME/.mikrotik-mcp/ros-help-0.12.1.db"
sqlite3 "$MIKROTIK_ROSETTA_DB" 'PRAGMA journal_mode=DELETE; PRAGMA quick_check;'
```

Check for `ok` and use **Connections** to select the file or start the MCP service with that environment variable. Containers need the path inside the container. To update, prepare a separate file and point the service at it on restart. The server opens each query read-only and sends no search terms to Rosetta. Links open external sources when selected. Treat examples and transcripts as reference material. Review commands before use.

To check a local copy against every search section and both benchmark profiles, run the optional integration test from the project root.

```sh
MIKROTIK_TEST_ROSETTA_DB="$MIKROTIK_ROSETTA_DB" bun --no-env-file test tests/atlas.bun.test.ts
```

### Reproduce the RouterOS 7.25.3 import

Automatic setup already includes 7.25.3. Follow these steps only to rebuild it independently. The latest stable release in the original v0.12.1 command history is 7.25.2. Run the following from the MCP source checkout with Bun and a standalone copy prepared above. The importer executes code from the trusted Rosetta checkout. It downloads the pinned [x86 and ARM64 command trees](https://github.com/tikoci/restraml/tree/4eb085f14851ee41236af122a0d7458fafaf5bcb/docs/7.25.3/extra) and the [MikroTik changelog](https://download.mikrotik.com/routeros/7.25.3/CHANGELOG), verifies SHA-256 digests and creates a separate read-only file. Keep the original for rollback. If the default file already exists, use a different output filename for this check.

```sh
work=$(mktemp -d)
git clone --depth 1 --branch v0.12.1 https://github.com/tikoci/rosetta.git "$work/rosetta"
extended="$HOME/.mikrotik-mcp/ros-help-0.12.1-7.25.3.db"
bun --no-env-file scripts/import-rosetta-7.25.3.ts "$work/rosetta" "$MIKROTIK_ROSETTA_DB" "$extended"
MIKROTIK_TEST_ROSETTA_DB="$MIKROTIK_ROSETTA_DB" MIKROTIK_TEST_ROSETTA_7253_DB="$extended" bun --no-env-file test tests/atlas.bun.test.ts
```

After the tests pass, select the extended file in **Connections** or set `MIKROTIK_ROSETTA_DB` in the service environment and restart the MCP server. Check **Version Intelligence** for 7.25.3. The two releases share the same 43,189 command paths, so the path comparison with 7.25.2 is empty. The 17 changelog entries are available separately. No network connection is needed at query time.

## Reference

Choose a collection and type search words. The Knowledge Base opens manual articles automatically. For examples choose **Read page** to see the full text. Choose **Source** to verify the original. Transcript links include a start time. The manual covers RouterOS 7. The Dude collection comes from archived pages.

Call `search_routeros_library` with a `section` and the parameters below.

| Section                                            | Input                                                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `manual`, `examples`, `warnings`, `dude`, `videos` | `query` contains literal search words. All words must match.                                          |
| `page`                                             | `query` is a manual page ID as a string or the exact title.                                           |
| `properties`                                       | `query` is part of a field name. Results combine the manual and CLI reference.                        |
| `changes`                                          | Optional `query` for category or description and optional `to` for a release.                         |
| `versions`, `history`                              | Get versions with recorded commands. For history, pass the exact command or argument path in `query`. |
| `diff`                                             | Required `from` and `to` releases and optional menu prefix in `query`.                                |
| `hardware`                                         | Up to six comma-separated product names or codes. A partial name can return several variants.         |
| `benchmarks`, `recommend`                          | Optional model filter, `test`, `packetSize` in bytes and `minMbps`.                                   |

For paginated results, start with `offset: 0` and add `limit` while `more` is true. The default is 12 rows and the maximum is 100. Page text advances by 12,000 characters instead. Version lists and history return the full series.

## Releases

Start with `{"section":"versions"}`. Compare two available releases with a scoped query.

```json
{ "section": "diff", "from": "7.16", "to": "7.20", "query": "/ip/firewall" }
```

For a single field use `{"section":"history","query":"/ip/firewall/filter/add/action"}`. Presence in the source tree is evidence for that release. Confirm architecture, installed packages, device mode and value constraints separately.

**Upgrade Analyzer** uses the latest saved configuration for the selected router. Capture a fresh snapshot first if needed. The MCP equivalent is `analyze_upgrade_compatibility` with `{"device":"edge","to":"7.20"}`. Supply `from` if the snapshot has no usable version. The report lists the first line for each affected path, the total issue count and up to 100 findings. A removed path appears in the source tree only. An unknown path appears in neither tree. Atlas checks explicit assignments. For example, `set [find default-name=ether1] name=wan` checks `name`, while `set telnet disabled=yes` checks `disabled`. It expands Wi-Fi shorthand such as `configuration.mode=ap .ssid=Lab` to `configuration.mode` and `configuration.ssid`. Review bare flags, selectors and unparsed lines separately. The report omits bare tokens because they can contain identifiers. It also omits command values and the export body. This check never applies changes.

## Hardware

Compare model variants and follow the product and block diagram links where available. Hardware cards show selected port types and scale the bar to the largest value on the current page. Some older devices have partial specifications.

```json
{ "section": "recommend", "test": "ethernet", "packetSize": 512, "minMbps": 800 }
```

Recommendations sort by published MSRP with unknown prices last. Ethernet uses routing with 25 IP filters. IPsec uses 256 tunnels with AES-256-CBC and SHA256. These labels describe the published tests. Use `benchmarks` to see other configurations. Packet sizes are 64, 512 and 1518 for Ethernet or 64, 512 and 1400 for IPsec. Compare like workloads and allow headroom for actual traffic.

## Fleet

Select a read, choose routers and enter its normal arguments as JSON. **Raw** returns individual outcomes. **Query** processes tabular rows. **jq** applies an allowed pipeline to each router’s array. A failed router keeps its own error and the others continue. The dashboard lists reviewed reads. MCP can call device-scoped READ tools enabled for that server. The delegated call still runs through the normal registry and access policy. Use [Sessions](/docs/dashboard/sessions) to inspect calls associated with a recorded MCP request.

Example arguments for `read_fleet` follow. Change `targets` to `"all"` or a list of device names to change the selection. Tags must all match. A request can cover 1–64 enabled routers, four at a time.

```json
{
  "tool": "list_firewall_connections",
  "targets": { "tags": ["branch"] },
  "arguments": {},
  "query": {
    "groupBy": "protocol",
    "aggregate": "count",
    "orderBy": "count",
    "direction": "desc",
    "limit": 10
  }
}
```

`where` accepts an array such as `[{"field":"protocol","op":"eq","value":"tcp"}]`. Supported comparisons are `eq`, `contains`, `gt` and `lt`. Filters run before grouping. Use `sum` or `avg` with a numeric `field` without units. Grouped results use the columns `group` and the operation name. Use `select` for a final list of columns. The default query limit is 25 rows and the maximum is 250.

Use `jq_filter` instead of `query` for a pipeline such as `sort_by(.bytes | tonumber) | reverse | .[:10] | map(.address)`. The restricted stages include field projection, simple comparisons via `map(select(.protocol == "tcp"))`, sorting, grouping, deduplication, slicing, reverse, length and add. Environment access, recursion, imports and arbitrary programs are unavailable. Processing is limited to 50,000 rows and four million serialized characters per router. Narrow large reads at the source. Oversized responses return explicit per-device errors.

## Security and governance

The status cards show credential sources, SSH pinning and the most recent rotation in this server process. [Approval settings](/docs/guides/access-scope-settings) apply to the shared queue on Approval Center, Four-Eyes Review and Access Scope.

### KeePass inventory

Set `MIKROTIK_KEEPASS_FILE` to a trusted KDBX file and `MIKROTIK_KEEPASS_PASSWORD_FROM` to an existing secret reference such as `file:/run/secrets/vault-master`. Without a reference the service reads `MIKROTIK_KEEPASS_PASSWORD`. Set `MIKROTIK_KEEPASS_GROUP` to a slash-separated group path relative to the vault root. It defaults to `MikroTik`.

Each direct entry uses Title as a unique router key, UserName and Password for SSH, URL in the form `ssh://router.example:22` and optional custom field `HostKeySha256` for the SSH pin. Use letters, digits, dots, underscores or hyphens in keys, starting with a letter or digit. The selected group must be nonempty. Duplicate names, expired entries and ambiguous groups stop loading. Entries carry the `keepass` tag. Use the CLI `devices` command to inspect the result before serving.

Passwords stay out of device configuration. The generated `vaultEntry` identifier binds an inventory row to its original endpoint. Keep the vault available on restart and change managed endpoints in KeePass. Restart to pick up vault changes. Master-password unlock supports AES and Argon2 v1.3 within the configured resource bounds. Key files and hardware challenges are outside this integration.

### Startup REST password rotation

**This option changes a router account on every service start.** Leave `MIKROTIK_ROTATE_API` unset unless you have an exclusive, existing REST account and a separate, tested SSH recovery path. Other consumers of the REST account will lose access. Never share that account between service instances.

Configure the router with `api: true`, verified HTTPS, a pinned SSH host key and SSH key or agent authentication. The SSH bootstrap account must be able to update users. The REST account must be able to read system resources. Supply an environment variable containing a JSON object keyed by configured router name.

```json
{
  "edge": {
    "username": "dedicated-rest",
    "host": "router.example",
    "hostKeySha256": "SHA256:REPLACE_WITH_THE_VERIFIED_HOST_KEY_FINGERPRINT"
  }
}
```

The service checks the complete selection before writing. It refuses read-only mode, enabled approval gates, denied access, insecure TLS, MAC connections, fallback hosts, vault accounts, password-based bootstrap and the admin or bootstrap user as target. It rotates over SSH and checks the new account through REST. The generated password lives only in the running process. A failure during rotation stops startup. Earlier devices may already have changed. Check the affected accounts through independent SSH access before restarting.
