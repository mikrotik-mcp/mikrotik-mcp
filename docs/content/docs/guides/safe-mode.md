---
title: "Safe Mode"
description: "Practical setup, operations and limits for Safe Mode."
---

RouterOS **Safe Mode** records reversible configuration changes while protection
remains active. Always take a backup and retain independent management access:
closing an SSH session requests rollback, but does not prove rollback completed.

This server exposes Safe Mode as five tools and routes commands through a
persistent SSH session while it's active.

## How it works

Under the hood, Safe Mode is activated by sending **Ctrl+X** (`0x18`) to an
interactive RouterOS shell. Sending Ctrl+X a second time commits the pending
changes and exits Safe Mode. The prompt changes to mark the state:

```
[admin@MikroTik] >            normal
[admin@MikroTik] <SAFE> >     safe mode active
```

The server keeps **one long-lived SSH shell** open for the duration of a Safe
Mode window. This matters: a normal tool call opens a fresh one-shot SSH channel,
runs its command, and closes it — such channels can't share Safe Mode state.
So while Safe Mode is active, the [connector](/docs/guides/architecture) detects it and
funnels every command through that single persistent session, so all your
changes accumulate inside the same transactional context. Concurrent tool calls
are serialized onto the channel so their I/O never interleaves.

## The tools

| Tool                    | Risk  | What it does                                                                       |
| ----------------------- | ----- | ---------------------------------------------------------------------------------- |
| `safe_mode_status`      | read  | Reports whether Safe Mode is currently active.                                     |
| `enable_safe_mode`      | write | Opens the persistent shell and activates Safe Mode (Ctrl+X).                       |
| `commit_safe_mode`      | write | Sends Ctrl+X again to persist all pending changes, then closes the session.        |
| `rollback_safe_mode`    | write | Closes the session **without** committing, triggering RouterOS's automatic revert. |
| `set_safe_mode_timeout` | write | Sets per-device MCP command and idle deadlines in milliseconds.                    |

## Custom command timeouts

Call `set_safe_mode_timeout` with `commandTimeoutMs` and `idleTimeoutMs` before
or during a session. Both must be integer milliseconds satisfying
`1000 <= idleTimeoutMs <= commandTimeoutMs <= 600000`.
Defaults are 120000ms total and 15000ms silence. For a slow export, for example,
use 300000ms total and 30000ms silence. The idle deadline resets on output;
the absolute deadline does not. Settings affect subsequent commands only and
reset on MCP restart. They do not change RouterOS rollback or MCP client deadlines.

After a timeout or unexpected loss of the `<SAFE>` prompt, further commands and
commit are blocked. Increasing the timeout does not clear this uncertainty.
Request rollback, compare the router against the saved snapshot, and only then
start a fresh session. Never blindly replay a timed-out write.

## Typical workflow

1. **Enable** — call `enable_safe_mode`. The server connects, opens an
   interactive shell, waits for the prompt, sends Ctrl+X, and confirms the
   `<SAFE>` prompt appeared.
2. **Make changes** — call any write/destructive tools as usual (e.g. firewall
   rules). The connector automatically routes them through the Safe Mode
   session. Nothing is persisted yet.
3. **Verify** — confirm you still have connectivity and the change behaves as
   intended. This is the moment Safe Mode exists for: if your firewall edit just
   cut your own access, you simply stop and the change reverts on its own.
4. **Commit or roll back**:
   - `commit_safe_mode` — persists everything and exits Safe Mode.
   - `rollback_safe_mode` — discards everything by closing the session.

## Rollback limitations

Rollback may be delayed after a disconnect. Protection can also be released
outside MCP; a disconnected channel cannot establish whether changes persisted.
The tool reports rollback as **unverified**, not as successfully restored.
Inspect live configuration against your backup before retrying any change.
`safe_mode_status` reports the last observed local session state, not a fresh
router inspection. Batch writes do not automatically replay after a mid-batch
failure, even when direct fallback was permitted for activation failure.

This is why the built-in [prompts](/docs/guides/prompts) (`harden-router`,
`setup-guest-wifi`, `setup-wireguard-vpn`) instruct the model to wrap risky
firewall edits in Safe Mode: apply, verify connectivity, then commit.

## When to use it

- Before editing the firewall **input** or **forward** chains on a remote device.
- Before changing the interface/IP you're managing the device through.
- Any multi-step change where a partial/wrong result could orphan your access.

For low-risk, single read-only or clearly safe changes, Safe Mode is unnecessary
overhead — `safe_mode_status` will confirm it's inactive and changes apply
immediately.

## Across several devices

Safe Mode is **per device**. A change that must land on more than one router
(both ends of a tunnel, a peering, a fleet ACL) needs the coordinator on top of
it: see **[Cross-Device Transactions](/docs/guides/transactions)**, which holds one Safe
Mode session per participant, verifies while everything is still uncommitted, and
then commits in a declared order — reporting `COMMITTED`, `ABORTED` or `PARTIAL`.

## Confirming a change from the router's log

After every tool that can change a router, the server reads the router's own
change log (`/system history`) and adds the new entries to the result:

```text
Scheduler 'nightly' enabled successfully.

Router change log: 1 new entry (newest first):
  - scheduler changed  admin  write  2026-11-19 05:00:00
```

When the router recorded nothing, the result says so:

```text
Router change log: no change recorded for this call. If you expected a
configuration change, it did not happen (for example, the item was not found).
```

This comes from the router, not from the tool, so a tool cannot report a change
that did not happen.

Limits to know:

- The log is evidence, not proof. An action that changes no configuration (a
  reboot, a file transfer, a script run, a cache flush) leaves no entry.
- On a busy router, entries from failover scripts or other administrators in
  the same seconds are listed too. They cannot be told apart.
- It costs two short reads for each change. A read that fails or takes more
  than 8 seconds is skipped; it never fails the change.
- Turn it off with `"verifyWrites": false`, `--verify-writes false` or
  `MIKROTIK_VERIFY_WRITES=false`.

## Checking a command before it runs

`validate_routeros_command` parses RouterOS text on the router without running
it, and reports the first problem with its line and column:

```text
Not valid on this router: bad parameter actoin at line 1, column 48. The command was not run.
```

The check uses the router's own parser (`:parse`), so the answer is exact for
that router's RouterOS version and packages. `/interface wireless print` is
valid on a router with the `wireless` package and not valid on one with `wifi`.

`run_routeros_command` makes the same check first and refuses a command the
router does not know; nothing runs. Pass `check_syntax=false` to skip it.

Every raw command is classified as **DANGEROUS**. Supply `reason` for the audit log, even with `check_syntax=false`. When using `invoke_tool`, put `reason` inside the target's `arguments`. If approvals are enabled at the default threshold, the server waits for approval before contacting the router.

Every raw fallback requires a successful local Feedback recording before execution. When dedicated tools match, explain the unsupported operation in `fallback_reason`. Keep secrets out of both fields.

Limits to know:

- Values that are only looked up when the command runs are not checked: an
  interface that does not exist, an address that is already in use.
- When the check itself cannot run (a timeout), `run_routeros_command` runs the
  command as before, and `validate_routeros_command` says that it could not
  confirm or refuse it.
