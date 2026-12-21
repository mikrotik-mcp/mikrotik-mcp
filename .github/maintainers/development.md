# Contributing to MikroTik MCP

The project is plain TypeScript on Bun — no build step is needed to run it from
source. Bun runs the `.ts` entry points directly.

## Prerequisites

- **[Bun](https://bun.sh) ≥ 1.4.5** (the repo pins `bun@1.5.0` via
  `packageManager`).

```bash
git clone https://github.com/mikrotik-mcp/mikrotik-mcp.git
cd mikrotik-mcp
bun install
```

## Common scripts

All scripts are defined in `package.json`.

| Command                     | What it does                                                                |
| --------------------------- | --------------------------------------------------------------------------- |
| `bun run start`             | Run the server from source (`src/cli.ts serve`, stdio).                     |
| `bun run auth-check`        | Run the SSH connectivity probe from source.                                 |
| `bun run inspect`           | Open the [MCP Inspector](https://mikrotik-mcp.usestrict.dev/docs/guides/inspector) UI against the dev server. |
| `bun run inspect:config`    | Inspector UI using `mcp-inspector.config.json`.                             |
| `bun run inspect:cli`       | Headless `tools/list` via the Inspector (CI smoke test).                    |
| `bun run test`              | Run the offline Vitest suite.                                               |
| `bun run test:types`        | Type-check the whole project (`tsc --noEmit`).                              |
| `bun run build`             | Bundle to `dist/` with **bunup** and mark the CLI executable.               |
| `bun run dev`               | `bunup --watch` — rebuild on change.                                        |
| `bun run gen:schemas`       | Regenerate the JSON Schemas under `schemas/`.                               |
| `bun run gen:docs`          | Regenerate `docs/content/docs/reference/`.                                  |
| `bun run gen`               | Run both generators (`gen:schemas` then `gen:docs`).                        |
| `bun run lint` / `lint:fix` | ESLint over `src/**/*.ts`.                                                  |
| `bun run format`            | Prettier over all `*.ts`.                                                   |

## Testing & type-checking

Type-checking uses **TypeScript 7**: `@typescript/native` is an npm alias for
`typescript@^7.1.2` and supplies the local `tsc` executable. Run `bun install`
before checking types so scripts use the project compiler.

The `typescript` dependency aliases `@typescript/typescript6`, which preserves
the compiler API needed by build tools such as bunup's declaration tooling.
It supplies `tsc6` without replacing TypeScript 7's `tsc`. This follows the
[official side-by-side setup](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/).
Both packages are development dependencies; the Bun server does not require a
TypeScript compiler at runtime.

Vite+ supplies the Vitest runner. Keep `@vitest/ui` and `@vitest/coverage-v8`
at the same version as the installed runner (check `vp test --version`),
rather than upgrading those plugins independently to the newest major.

MCP App frontends use `ext-apps` 2 with its `@modelcontextprotocol/client` and
`@modelcontextprotocol/core` peers. The server still uses SDK 1 and registers
HTML resources directly with `server.registerResource`, preserving the MCP Apps
MIME type; the `ext-apps` 2 server helper is typed for SDK 2.

```bash
bun run test        # offline Vitest suite
bun run test:types  # TypeScript 7: tsc --noEmit
bun run test:bun    # native SQLite and WebSocket integration tests
bun run test:coverage       # one-shot V8 report, no watch server
bun run test:coverage:report # both suites and a combined summary, without a threshold
bun run test:coverage:check # requires 90.01% for each Vitest metric
bun run test:coverage:combined # requires more than 90% combined line coverage
```

### Coverage reports

The Vite+ test runner needs Node 26.1 or later for SQLite serialization.
Vitest runs the portable store tests against SQLite through a test-only adapter.
`bun run test:bun` also runs those tests against the native Bun driver.
The server and package scripts still use Bun.

Vitest measures TypeScript under `src/`, including files that no test imports.
Declaration files, the dashboard UI, Raycast, scripts and the docs site are outside
this scope. The HTML report, JSON summary and `coverage/lcov.info` describe the unit
suite. The combined line count in `coverage/summary.md` adds only lines that Bun
covered and Vitest missed in the same source file. Each line counts once.

Linux CI runs both suites with coverage and keeps the `test-coverage` artifact
for 14 days. The report does not enforce the optional local thresholds above.
After both OS jobs pass on a push to `master`, a separate job updates
`unit-lines.json` on the `coverage-badge` branch when the percentage changes.
The [Shields.io endpoint](https://shields.io/badges/endpoint-badge) renders this
small public file. The first run creates the branch with the built-in GitHub
Actions token. Pull requests cannot publish badges.

## Building

```bash
bun run build       # -> dist/ (bundled), chmod +x dist/cli.js
```

The published package ships `dist/`, `prompts/`, and `schemas/` (the `files`
array in `package.json`). The `bin` entry maps `mikrotik-mcp` →
`dist/cli.js`. `prepack` rebuilds before publishing.

## Generated schemas & docs

The `schemas/` JSON Schemas and `docs/content/docs/reference/` are **derived from the
live source** — the same Zod shapes and tool definitions the server validates
against — so they can't drift from the implementation. Regenerate after changing
any tool or the config schema:

```bash
bun run gen         # schemas + docs
```

Generators:

- `scripts/gen-schemas.ts` → `schemas/config.schema.json`,
  `schemas/tool-catalog.json`, `schemas/tools/<name>.json`, `schemas/README.md`.
- `scripts/gen-tool-docs.ts` → `docs/content/docs/reference/`.

Do not hand-edit those outputs; edit the source and regenerate.

## Project layout

```
src/
  cli.ts            CLI entry point (serve / auth-check / tools / version)
  config.ts         env + flag resolution -> validated MikrotikConfig
  server.ts         assembles the McpServer (tools + prompts + instructions)
  logger.ts         leveled logger -> stderr (MIKROTIK_LOG_LEVEL)
  paths.ts          resolves prompts/ and schemas/ dirs (dev or dist)
  version.ts        version (from package.json) + server name
  index.ts          library entry (dist/index.js)
  core/
    registry.ts     defineTool() + risk presets + registration
    connector.ts    the single command choke point (Safe Mode routing)
    routeros.ts     Cmd builder + injection-safe quoting helpers
    context.ts      per-call logging context
    runtime.ts      process-wide config store (setConfig/getConfig)
  ssh/
    client.ts       ssh2 client: run() one-shot, shell() persistent
    safe-mode.ts    persistent Ctrl+X Safe Mode session manager
  transport/
    stdio.ts        stdio transport
    http.ts         streamable-http / sse via Bun.serve, /mcp + /health
  tools/            24 subsystem modules + index.ts (allToolModules)
  prompts/
    index.ts        markdown-frontmatter prompt loader
prompts/            the prompt markdown files (shipped)
schemas/            generated JSON Schemas (shipped)
scripts/            gen-schemas.ts, gen-tool-docs.ts
docs/               this documentation
```

## Conventions

- A tool's identity is its `name` field; the registry throws on duplicates.
- Tools never print to stdout — logging goes through `ctx`/`logger` to stderr,
  keeping the stdio JSON-RPC stream clean.
- New tools use `defineTool()` with the correct risk preset and build commands
  with `Cmd` (never string concatenation) so quoting stays injection-safe.
