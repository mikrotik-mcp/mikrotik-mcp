---
title: "Configuration"
description: "Practical setup, operations and limits for Configuration."
---

Use a JSON config for the complete settings surface. Common settings also have environment variables and CLI flags. See the [complete schema](/docs/guides/config-schema) and [CLI reference](/docs/guides/cli).

## Resolution order

Settings are resolved with the following precedence (later wins):

```
built-in defaults → config-file settings → explicit environment variables → command-line flags
```

So a `--host` flag overrides `MIKROTIK_HOST`, which overrides the `127.0.0.1`
default.

## Connection settings

These control the SSH connection to the RouterOS device. On their own they define
a single device named `default`.

| Setting                  | CLI flag           | Environment variable      | Default     |
| ------------------------ | ------------------ | ------------------------- | ----------- |
| Host / IP                | `--host`           | `MIKROTIK_HOST`           | `127.0.0.1` |
| SSH username             | `--username`       | `MIKROTIK_USERNAME`       | `admin`     |
| SSH password             | `--password`       | `MIKROTIK_PASSWORD`       | _(empty)_   |
| SSH port                 | `--port`           | `MIKROTIK_PORT`           | `22`        |
| Private key file path    | `--key-filename`   | `MIKROTIK_KEY_FILENAME`   | _(unset)_   |
| Inline private key (PEM) | `--private-key`    | `MIKROTIK_PRIVATE_KEY`    | _(unset)_   |
| Private key passphrase   | `--key-passphrase` | `MIKROTIK_KEY_PASSPHRASE` | _(unset)_   |
| SSH connect timeout (ms) | `--timeout-ms`     | `MIKROTIK_TIMEOUT_MS`     | `10000`     |

### REST API (RouterOS 7.9+)

Opt a device into the RouterOS REST API. Commands that map cleanly run over
HTTPS and come back as structured JSON with real status codes; everything REST
cannot express — `/export`, Safe Mode, the interactive `/tool` commands, `[find]`
selectors — are routed through SSH before execution. Failed or ambiguous writes are not blindly retried over another transport. Requires the `www-ssl` service enabled on
the router.

| Setting                | CLI flag             | Environment variable        | Default |
| ---------------------- | -------------------- | --------------------------- | ------- |
| Use the REST API       | `--api`              | `MIKROTIK_API`              | `false` |
| REST HTTPS port        | `--api-port`         | `MIKROTIK_API_PORT`         | `443`   |
| Accept self-signed TLS | `--api-insecure-tls` | `MIKROTIK_API_INSECURE_TLS` | `false` |

Configure a trusted certificate for `www-ssl`. `--api-insecure-tls` disables certificate verification and is an explicit troubleshooting opt-in; it is not required for a correctly trusted certificate.

Two behaviours worth knowing before enabling it:

- **List output changes shape.** REST replies render in the `print detail` form
  (`0 key=value …`) rather than the columnar `print` layout, because column
  selection is per-menu console knowledge that cannot be reconstructed from JSON.
- **A device reached by `mac` ignores `api`.** MAC-Telnet has no routable IP for
  HTTPS to reach, so the two together can only mean MAC-Telnet.

### SSH jump host (bastion / ProxyJump)

Reach a router with no exposed SSH port by tunnelling through another over SSH —
only the bastion is reachable, no new port is opened on the target. For a single
device, point it at an inline bastion:

| Setting             | CLI flag                | Environment variable           | Default   |
| ------------------- | ----------------------- | ------------------------------ | --------- |
| Jump host / IP      | `--jump-host`           | `MIKROTIK_JUMP_HOST`           | _(unset)_ |
| Jump SSH port       | `--jump-port`           | `MIKROTIK_JUMP_PORT`           | `22`      |
| Jump username       | `--jump-username`       | `MIKROTIK_JUMP_USERNAME`       | `admin`   |
| Jump password       | `--jump-password`       | `MIKROTIK_JUMP_PASSWORD`       | _(unset)_ |
| Jump key file path  | `--jump-key-filename`   | `MIKROTIK_JUMP_KEY_FILENAME`   | _(unset)_ |
| Jump key passphrase | `--jump-key-passphrase` | `MIKROTIK_JUMP_KEY_PASSPHRASE` | _(unset)_ |

In a **multi-device** config, prefer a device's `jumpVia: "<device-name>"` to
reuse an existing entry as the bastion (chains and the RouterOS
`forwarding-enabled` prerequisite are covered in
**[Multiple devices → SSH jump hosts](/docs/guides/multi-device#ssh-jump-hosts-bastion--proxyjump)**).

## Multiple devices

To manage more than one router from a single server (e.g. to build a tunnel
between two), define a **named devices map**. The AI then targets a device per
call via an injected `device` argument.

| Setting                   | CLI flag    | Environment variable   |
| ------------------------- | ----------- | ---------------------- |
| Named-devices JSON file   | `--config`  | `MIKROTIK_CONFIG_FILE` |
| Named-devices inline JSON | `--devices` | `MIKROTIK_DEVICES`     |

Full guide, file format, and the per-device Safe Mode behaviour:
**[Multiple devices](/docs/guides/multi-device)**.

## Transport settings

These control how MCP clients reach the server. See [Transports](/docs/guides/transports)
for the full behavior.

| Setting                    | CLI flag                     | Environment variable                              | Default               |
| -------------------------- | ---------------------------- | ------------------------------------------------- | --------------------- |
| Transport                  | `--transport`                | `MIKROTIK_MCP__TRANSPORT` (alias `MCP_TRANSPORT`) | `stdio`               |
| HTTP bind host             | `--mcp-host`                 | `MIKROTIK_MCP__HOST`                              | `0.0.0.0`             |
| HTTP bind port             | `--mcp-port`                 | `MIKROTIK_MCP__PORT`                              | `8000`                |
| Allowed `Host` headers     | `--mcp-allowed-hosts`        | `MIKROTIK_MCP__ALLOWED_HOSTS`                     | _(empty)_             |
| Allowed `Origin` headers   | `--mcp-allowed-origins`      | `MIKROTIK_MCP__ALLOWED_ORIGINS`                   | _(empty)_             |
| CORS allow-list for `/mcp` | `--mcp-cors-origins`         | `MIKROTIK_MCP__CORS_ORIGINS`                      | _(MCP-host defaults)_ |
| HTTP session idle timeout  | `--mcp-session-idle-timeout` | `MIKROTIK_MCP__SESSION_IDLE_TIMEOUT`              | `86400000` ms (24 h)  |
| Read-only mode             | `--read-only`                | `MIKROTIK_READ_ONLY`                              | `false`               |
| App Views                  | `--app-views`                | `MIKROTIK_MCP__APP_VIEWS`                         | `false`               |
| Capability gating          | `--capability-gating`        | `MIKROTIK_MCP__CAPABILITY_GATING`                 | `annotate`            |

Transport values are `stdio`, `streamable-http`, or `sse`. The HTTP bind host,
port, and allow-lists only apply to the HTTP transports; they're ignored for
`stdio`.

Capability gating is `off`, `annotate` (default) or `filter` — how to treat tools
the target device cannot run. `filter` is honoured only in single-device mode.
See **[docs/capabilities.md](/docs/guides/capabilities)**.

`--mcp-cors-origins` controls CORS on the `/mcp` endpoint, needed by the
**ChatGPT Apps** connector. Empty allows the built-in MCP-host origins
(ChatGPT, Claude); pass a comma-separated list to add your own, or `*` for any.

**Read-only mode** registers only `readOnlyHint` tools — inspection only, every
write/destructive tool is withheld. Turn it on whenever the server is exposed
publicly (e.g. a ChatGPT Apps connector) before authentication is in place. See
[Deploying to ChatGPT Apps](/docs/guides/docker#deploying-to-chatgpt-apps).

**App Views** controls whether read tools (`list_*`/`get_*`/`show_*`/`print_*`)
emit MCP App view metadata (`_meta.ui`). When enabled, these tools render
interactive table/detail widgets in supporting MCP hosts — but they also add
`(renders an MCP App view)` to every tool description, which can bloat the LLM
context. Disabled by default for a lean tool surface. Enable via the config file
(`mcp.appViews: true`), environment, CLI flag, or the dashboard's Modules view.

The `__` (double underscore) in the env var names is the nested-key delimiter.

## Tool surface (curation)

The server exposes several hundred tools across ~110 modules. MCP clients
discover tools by relevance search and only feed a **capped candidate set** to
the model, so on a surface this large a query can crowd out simple read tools
(e.g. `list_wireguard_*` losing to `build_wireguard_mesh`). If the model claims a
tool "doesn't exist" or can't be found, that's almost always retrieval bloat, not
a missing tool. Narrowing the surface to the scopes a deployment actually uses
makes every matching tool surface reliably.

Filter by module **slug** or **group** (see the module list in
[Tools reference](/docs/reference)):

| Setting         | CLI flag                   | Environment variable               | Default  |
| --------------- | -------------------------- | ---------------------------------- | -------- |
| Enable modules  | `--tools-enabled-modules`  | `MIKROTIK_TOOLS__ENABLED_MODULES`  | _(all)_  |
| Disable modules | `--tools-disabled-modules` | `MIKROTIK_TOOLS__DISABLED_MODULES` | _(none)_ |
| Enable groups   | `--tools-enabled-groups`   | `MIKROTIK_TOOLS__ENABLED_GROUPS`   | _(all)_  |
| Disable groups  | `--tools-disabled-groups`  | `MIKROTIK_TOOLS__DISABLED_GROUPS`  | _(none)_ |

Env/flag values are comma-separated lists; a JSON config file's `tools` block
(arrays) overrides them. Matching is case-insensitive. **Semantics:** when any
allow-list (`enabledModules`/`enabledGroups`) is non-empty, only matching modules
register and everything else drops. The deny-lists are then subtracted and **win**
over the allow-lists. Empty everywhere = the full surface (the default — zero
behaviour change).

Groups are: `Interfaces`, `Switch`, `Addressing & Routing`, `Dynamic Routing`,
`IPv6`, `Security`, `QoS`, `VPN & Tunneling`, `AAA`, `Tools`, `System & Ops`,
`MCP Apps`.

```bash
# Only expose addressing/routing + VPN scopes (smallest surface)
mikrotik-mcp serve --tools-enabled-groups "Addressing & Routing,VPN & Tunneling"

# Full surface minus the noisy diagnostic tools
MIKROTIK_TOOLS__DISABLED_GROUPS="Tools" mikrotik-mcp serve
```

Or in a JSON config file:

```json
{
  "tools": {
    "enabledGroups": ["VPN & Tunneling", "Security"],
    "disabledModules": ["wireguard-mesh"]
  }
}
```

> Read-only mode and tool curation compose: curation picks the modules, then
> read-only drops every write/destructive tool from what remains.

## Memory engine

Use **Memory → Settings** or the `memory.engine` object. Storage is controlled separately by `memory.enabled` and `memory.dbPath`. By default, memory recall and tool search share **BGE-M3** locally. Hybrid recall combines keyword and vector results. **MS MARCO** reranks close memory matches. Install both models in **Memory → Models & indexes**. Together they need about 610 MB of model files. Allow extra RAM for CPU inference and time to rebuild the indexes when switching profiles.

Existing settings take precedence for each field. **Reset** in **Memory → Settings** restores the current default for that field. On hosts with limited RAM, use the following lighter example with offline imports only.

```json
{
  "memory": {
    "enabled": true,
    "engine": {
      "profile": "mini",
      "toolProfile": "mini",
      "rerank": false,
      "mode": "hybrid",
      "downloads": false,
      "allowCloudMemory": false,
      "allowCloudTools": false
    }
  }
}
```

### Startup readiness

On startup, the CLI opens the enabled hybrid memory queue. It checks the selected local memory profile, the tool profile if semantic tool search is enabled, and any enabled reranking or image model. Shared profiles count once. External providers do not require local model files. Files are downloaded only after an operator requests installation.

During initial setup, MCP still handles initialization and tool discovery. A tool call that must wait returns an error before approval or execution. Its text and `_meta["mikrotik/memorySetup"]` include the phase, `retryAt` in UTC and `retryAfterSeconds`. Wait until that time before retrying. If `operatorActionRequired` is true, resolve the issue first. No request is queued for automatic execution.

Use **Memory → Models & indexes** to install files, repair a failed index or allow calls for this server session. Closing the dialog alone keeps the wait in effect. After startup, ordinary background updates do not suspend calls. Without a dashboard, a missing model or other manual step leaves keyword search available so the service cannot wait indefinitely for an unavailable control.

### Model files and providers

#### Custom embedding providers

In **Memory → Models & indexes → Embedding providers**, choose **Add provider** and enter an OpenAI-compatible base URL such as `https://example.com/v1`. HTTPS is required except for loopback servers. Leave the key empty for an unauthenticated local server.

Use **Find models** to preview `GET /models` without saving credentials. **Connect & load** fetches the latest list and saves the connection. The selector highlights likely embedding models by name. Choose **Show all** for custom names or **Refresh models** to reload the catalog. **Verify model** sends one synthetic input to `POST /embeddings` to check the response and determine the vector dimension. Chat-only models cannot be used for embeddings.

Choose **Memory**, **Tool catalog** or **Use for both** and review the data transfer before applying. Memory sends text and queries, while tool search sends tool descriptions and queries. Providers may bill for requests. Switching to a new profile builds a separate index. To disconnect, change the selected profiles in Settings first.

The server keeps credentials in `~/.mikrotik-mcp/embedding-providers.json` (override with `MIKROTIK_EMBEDDING_PROVIDERS`). The file contains plaintext credentials. Restrict its permissions and keep it outside version control. The main config references a profile digest bound to the connection, endpoint, model and dimension. Preserve both files when migrating a server.

#### Local models

| Local ID  | Model                                 | Role                                             |
| --------- | ------------------------------------- | ------------------------------------------------ |
| `mini`    | paraphrase-multilingual-MiniLM-L12-v2 | Multilingual, 384 dimensions                     |
| `mpnet`   | paraphrase-multilingual-mpnet-base-v2 | Multilingual, 768 dimensions                     |
| `bge`     | bge-m3                                | Default multilingual model, 1024 dimensions      |
| `english` | all-MiniLM-L6-v2                      | English, 384 dimensions                          |
| `rerank`  | ms-marco-MiniLM-L-6-v2                | Enabled by default for close memory matches      |
| `clip`    | clip-vit-base-patch32                 | Optional 512-dimensional image and text matching |

- **Files.** `MIKROTIK_MODELS_DIR` defaults to `~/.mikrotik-mcp/models`. Use **Models & indexes → Install** on a connected host. The server verifies sizes and SHA-256 against `src/embeddings/models.json` before activation. Copy the complete `<id>/<revision>` directory to the same location on an offline host before startup. Alternatively copy its contents, including the `onnx` subdirectory, to `imports/<id>/` below the model root and click **Import**. The revision and relative filenames must match the running build. Keep enough free space for staging. The model directory must be writable only by trusted operators.
- **Catalog checkpoints.** The server writes verified batches for local models and custom providers next to the vector cache in a `.parts` directory. Normal startup resumes completed batches. Only batches with identical model revision, dimensions, ordered names and input texts qualify for reuse. A change to one tool invalidates its whole batch because quantization may depend on neighboring inputs. A manual rebuild bypasses both caches. The last complete index stays available during a rebuild.
- **BGE performance checks.** Run `bun --no-env-file scripts/bench-catalog-cache.ts` with BGE installed to compare concurrency, checkpoint reuse and incremental updates in a temporary directory. Run `bun --no-env-file scripts/bench-catalog.ts` to compare WASM with the optional native CPU provider and CoreML on macOS. Native outputs are isolated from the serving index. Search uses the reference WASM provider on Windows, macOS and Linux. For verification only, set `MIKROTIK_BGE_PROVIDER=cpu` or `MIKROTIK_BGE_PROVIDER=coreml` (macOS). This runs an extra comparison against WASM on each batch, disables the candidate in that worker on any mismatch and falls back when native bindings are missing. Leave it unset for normal operation.
- **Concurrent transfers.** In **Memory → Models & indexes**, use **Install** or **Re-download** on one card, or choose **Download models** to start a selection together. Each model has its own progress, cancellation and retry. A model can have one transfer at a time. New installs reserve quota while in progress. A pinned replacement needs temporary disk space but adds no permanent usage. Existing files remain available until verification succeeds.
- **Parallel indexing.** Memory and the tool catalog share a pool of local ONNX workers. The server samples idle CPU and available RAM before dispatching more batches. It can run several copies of the same model. The total ceiling is `workerLimit` (default 4, maximum 4). Set it to 1 for serial local inference. **Memory → Models & indexes** shows active indexing workers by task and estimated host capacity.
- **Memory budget.** `ramMB` adds a soft process budget. Admission accounts for RSS and reserves four times each loading model's file size. Zero keeps automatic host checks without a separate process limit. A single batch can still run on a busy host. Use container limits for a hard cap. Each additional worker loads another copy of the model.
- **Batching.** Automatic scheduling preserves `batchSize` (default 8), model selection, input order and vector checks. Remote providers stay at one batch at a time per index. Idle replicas retire after 10 seconds. The primary worker uses `idleSeconds` (default 300). The model storage quota `diskMB` defaults to 3072. `downloads` permits manual downloads. Startup never downloads weights.
- **Retrieval.** `mode` defaults to `hybrid` and also accepts `lexical`. Hybrid search keeps up to 100 vector `candidates` by default. `minimumSimilarity` defaults to 0.35 and `graphDepth` to 1 (0–2). `timeoutMs` gives each inference step up to 30,000 ms by default. When the two best vector scores differ by less than 0.1, `rerank` reorders up to `rerankLimit` matches (16 by default). The automatic pass requires a Latin-script query and Latin-script text in every shortlisted match. Persian and mixed-script searches keep their multilingual vector order. The Recall debugger can force a pass for comparison. `images` defaults to off. `mcp.semanticSearch` controls the separate tool catalog.
- **Providers.** `ollama` uses `nomic-embed-text` at `127.0.0.1:11434` on the server. `openai` uses `text-embedding-3-small` and server-side `OPENAI_API_KEY`. Explicitly allow cloud processing for each selected corpus. This sends queries and indexed text for that corpus to the external provider. Keep both switches off for local operation. Never paste credentials into memories.
- **Retention.** `autoRecord` records tool metadata (pruned to `activityLimit` rows, default 10,000, at most once per minute) and `lessons` enables lesson tracking. `duplicateThreshold` defaults to 0.85. `autoArchive` defaults to off. When enabled the hourly task considers stale, unpinned activity and failure entries, excluding stable keys and high importance. `retentionDays` defaults to 180 and increases with reuse. Archived entries remain recoverable.
- **Previous memory index.** Under **Models & indexes → Memory index**, choose **Delete index** on the `previous` row and confirm the generation number. This permanently removes that version’s vectors and queued jobs. Rollback to that version becomes unavailable. The active index, memories, tool catalog and model files are preserved.
- **Migration.** Opening a pre-index knowledge database creates a timestamped backup alongside it before migration. Keep the backup private. Confirm directory permissions and available space. Restart with the old release and a copy of the backup at a separate database path if a full restore is needed. Stop writers before changing database files. A model rollback only changes the index. It does not undo later record edits.

## Logging

| Setting       | Environment variable | Default | Values                           |
| ------------- | -------------------- | ------- | -------------------------------- |
| Log verbosity | `MIKROTIK_LOG_LEVEL` | `error` | `debug`, `info`, `warn`, `error` |

All log output is written to **stderr** (never stdout, which carries the
JSON-RPC protocol stream on the stdio transport). Each line is prefixed with
`[mikrotik-mcp]` and the level; color is added automatically when stderr is a
TTY. Set `MIKROTIK_LOG_LEVEL=debug` to see every command the server issues.

The default level is `error`, so the log holds only failures. You can also set
the level with `logLevel` in the config file, with `--log-level`, or in the
dashboard under **Config → General → Log level**, where a change applies at
once. The environment variable and the flag win over the config file.

## Authentication: key file vs. password

The SSH client accepts a private key, a password, or both. Resolution:

1. **Inline private key** (`MIKROTIK_PRIVATE_KEY` / `--private-key`) — a PEM
   string. Takes precedence over a key file.
2. **Key file** (`MIKROTIK_KEY_FILENAME` / `--key-filename`) — a path read from
   disk at connect time. If the file can't be read, the connection fails with a
   logged error.
3. **Key passphrase** (`MIKROTIK_KEY_PASSPHRASE` / `--key-passphrase`) — supply
   this when the private key (file or inline) is **encrypted**. It is ignored
   when no key is configured.
4. **Password** (`MIKROTIK_PASSWORD` / `--password`) — added to the SSH config
   when present. The key is tried first; a password can be supplied as a fallback.

`auth-check` prints which mode it used (`Auth mode: SSH key` or `password`) so
you can confirm at a glance.

**Recommendation:** prefer key-based auth, especially in containers, where a
plaintext password in the environment is visible via `docker inspect`. The
server emits a security warning when it detects a plaintext password while
running inside a container. See [Security](/docs/guides/security).

## S3 backup storage (optional)

The S3 backup tools ship device backups and config exports to any
S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces, …)
using Bun's native S3 client. The feature is **opt-in**: with no S3 settings
the tools simply report that storage is disabled and do nothing.

Credentials follow Bun's native lookup order — `S3_*` first, then `AWS_*` as a
fallback — and can be overridden by flags or a JSON config `s3` block.

| Setting               | CLI flag                  | Environment variable                             | Default    |
| --------------------- | ------------------------- | ------------------------------------------------ | ---------- |
| Access key ID         | `--s3-access-key-id`      | `S3_ACCESS_KEY_ID` / `AWS_ACCESS_KEY_ID`         | _(unset)_  |
| Secret access key     | `--s3-secret-access-key`  | `S3_SECRET_ACCESS_KEY` / `AWS_SECRET_ACCESS_KEY` | _(unset)_  |
| Session token         | `--s3-session-token`      | `S3_SESSION_TOKEN` / `AWS_SESSION_TOKEN`         | _(unset)_  |
| Region                | `--s3-region`             | `S3_REGION` / `AWS_REGION`                       | _(unset)_  |
| Endpoint (R2/MinIO/…) | `--s3-endpoint`           | `S3_ENDPOINT` / `AWS_ENDPOINT`                   | _(AWS S3)_ |
| Bucket                | `--s3-bucket`             | `S3_BUCKET` / `AWS_BUCKET`                       | _(unset)_  |
| Key prefix            | `--s3-prefix`             | `MIKROTIK_S3_PREFIX`                             | _(empty)_  |
| Presigned-URL TTL (s) | `--s3-presign-expires-in` | `MIKROTIK_S3_PRESIGN_EXPIRES_IN`                 | `3600`     |

S3 is considered configured once a **bucket**, **endpoint**, or **access key**
is present.

### Per-device layout

Backups are organised per device so each router's files live under their own
"folder": object keys default to `<prefix>/<device>/<filename>` (e.g.
`mikrotik/site-a/daily.backup`). `list_s3_backups` defaults to the current
device's prefix; pass an explicit `prefix` (including `""` for the whole
bucket) to look elsewhere.

### How transfers work

Uploads and downloads are performed by the **device itself** via `/tool fetch`
against a short-lived presigned URL generated by the Bun S3 client, so large or
binary backups stream straight between the router and S3 without passing
through the MCP server. Object listing, `stat` and deletion are done
server-side with the native Bun S3 client.

### JSON config block

When using a config file (`--config` / `MIKROTIK_CONFIG_FILE`), add an `s3`
block alongside `devices`:

```json
{
  "defaultDevice": "site-a",
  "devices": { "site-a": { "host": "203.0.113.10", "keyFilename": "/keys/a" } },
  "s3": {
    "bucket": "my-mikrotik-backups",
    "region": "us-east-1",
    "prefix": "mikrotik/",
    "endpoint": "https://<account-id>.r2.cloudflarestorage.com"
  }
}
```

## Example

A fully explicit invocation over the streamable-HTTP transport, bound to
localhost with key auth:

```bash
mikrotik-mcp serve \
  --host 192.168.88.1 \
  --username automation \
  --key-filename ~/.ssh/mikrotik_ed25519 \
  --transport streamable-http \
  --mcp-host 127.0.0.1 \
  --mcp-port 8000
```

The same thing via environment variables:

```bash
export MIKROTIK_HOST=192.168.88.1
export MIKROTIK_USERNAME=automation
export MIKROTIK_KEY_FILENAME=~/.ssh/mikrotik_ed25519
export MIKROTIK_MCP__TRANSPORT=streamable-http
export MIKROTIK_MCP__HOST=127.0.0.1
export MIKROTIK_MCP__PORT=8000
mikrotik-mcp serve
```
