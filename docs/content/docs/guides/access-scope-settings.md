---
title: "Access Scope settings"
description: "Practical setup, operations and limits for Access Scope settings."
---

Open **Protect → Access Scope** to manage the MCP server's permission boundary
without editing JSON. This controls tool calls in the running server process;
it does not modify RouterOS users, firewall rules or router configuration.

## Configure the operator policy

- **Enforcement:** enable or disable the configured access policy. Disabled rules
  are retained as configuration but are not enforced by that base policy.
- **Policy label:** an optional note shown with access denials.
- **Maximum risk:** allow reads, ordinary writes, destructive operations or the
  highest-risk operations. WRITE and WRITE_IDEMPOTENT share the same ceiling:
  being safe to retry does not make a write read-only.
- **Router boundaries:** allow all configured routers or explicitly select a
  group, then block exceptions. Blocks take precedence. “All” includes future
  configured routers. An empty selected group cannot be submitted as “all”.
- **Tool rules:** search the catalog in the BeUI Combobox and select exact tools,
  or type a glob such as `get_*`, `*_wireguard_*` or `remove_*` and choose
  **Add pattern**. Each removable token shows its current catalog match count.
  Glob rules stay as patterns, including future matching tools; zero-match
  patterns are allowed. Search covers the full catalog, with up to 80 results
  shown at once. An empty allow-list means all names; block patterns take
  precedence. Matching is whole-name and case-insensitive; only `*` is a
  wildcard (zero or more characters). These rules do not inspect tool arguments.

The Read only and Routine changes shortcuts adjust enforcement and the risk
ceiling without discarding existing device or tool rules.

## Preview before applying

The **Permission lens** evaluates the draft against the same access evaluator
used by MCP calls. Choose a router and search for a tool to see the decision and
its reason. Counts cover the catalog at the selected target, not actual traffic.
Tools with no device context ignore the router selection; an omitted target for
a device-bound tool uses the configured default router.

The preview includes active session restrictions and server read-only mode.
Passing this check does not guarantee that a tool is exposed, that approvals or
arguments are valid, or that a device supports it. It executes no tools, contacts
no router, and does not create denial-history entries.

## Apply, keep or revert

1. Select **Review changes** and inspect the exact before/after settings.
2. Select **Apply for 60 seconds**. The server backs up its configuration, saves
   only the access-policy change into the full existing configuration, applies
   it to subsequent calls, and arms a rollback timer.
3. Select **Keep changes** to make it permanent, or **Revert now** to restore the
   previous configuration. Without confirmation, the running server reverts it
   after 60 seconds, even if the browser tab closes.

Refresh recovers an existing pending confirmation. A second pending configuration
change cannot be started here. If another editor or a session changes the policy
after loading, the revision check rejects the stale draft; reload and review it
again. A timed-out save has an uncertain outcome: refresh before retrying.

The rollback timer lives in the server process, not in a durable job queue. A
server crash or restart during the confirmation window cannot run that timer;
the written file and its backup remain. If the process was launched using only
environment or inline configuration, later launches must use the saved config
file to retain dashboard changes. Existing in-flight calls are not cancelled.

## Understand the runtime layers

The page shows the saved operator policy separately from the effective policy.
Runtime narrowing requested through `narrow_access_scope` survives configuration
updates. This editor cannot reset that narrowing. Session expiry is shown when
present, but is not a base-policy setting. Server-wide read-only mode remains a
separate guard and is not changed by this editor.

Blocked call history contains up to 50 recent real denials, newest first. It is
held in memory and resets when the server restarts. No entries can mean no denied
calls, rather than missing router telemetry; failed loading is shown separately.

## Administrative boundary

Editing uses the dashboard's existing administrative access, including its bearer
token when configured. Access Scope restricts MCP calls, not dashboard operators.
Protect the dashboard with its token and a trusted bind address/network; do not
expose an unauthenticated dashboard as a public management interface.

The settings API exposes only policy data, configured device names and disabled
flags, and catalog metadata—not device hosts, passwords or SSH keys. Writes are
JSON-only and reject cross-site browser requests. No endpoint grants a model the
ability to widen its own scope.

## Approvals: a person decides each risky change

With approvals on, a tool call at or above a chosen risk does not run. It
becomes a request that waits on the Access page. After you approve it, the model
calls the same tool again with the same arguments, and that one call runs.

```json
{
  "approvals": {
    "enabled": true,
    "minRisk": "DESTRUCTIVE",
    "ttlMinutes": 30,
    "notify": ["telegram"]
  }
}
```

| Setting      | Default       | Meaning                                                               |
| ------------ | ------------- | --------------------------------------------------------------------- |
| `enabled`    | `false`       |                                                                       |
| `minRisk`    | `DESTRUCTIVE` | `WRITE` asks for every change. `DANGEROUS` asks only for the gravest. |
| `ttlMinutes` | `30`          | How long a request, and then its approval, stays valid.               |
| `notify`     | `[]`          | Alert channels that are told about each new request.                  |
| `persist`    | `false`       | Save the queue in a private SQLite file and require dashboard review. |
| `fourEyes`   | `false`       | Require an independent authenticated administrator to decide.         |

### Approval scope

- **One exact call.** The tool, the router and the arguments are hashed
  together. An approval cannot be spent on other arguments or another router.
- **One use.** After the call runs, the same call needs a new request.
- **A limited time.** A request that is not decided, and an approval that is
  not used, expire.

The request shows redacted arguments and an optional reason. Never put secrets in notes. In the default in-memory mode a client with elicitation support can confirm a pending request directly. A rejected request cannot be approved by elicitation. The optional modes below require a dashboard decision.

### Persistent and independent review

```json
{
  "approvals": {
    "enabled": true,
    "minRisk": "WRITE",
    "persist": true,
    "fourEyes": true,
    "ttlMinutes": 30
  }
}
```

- For a new saved queue, [Approval Center](/docs/dashboard/approval-center) can generate a private key on the server. To supply it yourself, set `MIKROTIK_APPROVAL_KEY` to a stable, private high-entropy secret of at least 32 characters before starting the service. Keep the same key across restarts. The database is `~/.mikrotik-mcp/approvals.db`. Protect it and its backups. The queue retains up to 200 recent entries, clearing old records after 24 hours beyond expiry. Use the audit log for long-term reporting.
- For independent review, enable authenticated HTTP MCP with a trusted issuer and audience. Give each person a unique, stable JWT `sub`. Anonymous and stdio requests cannot satisfy this mode. A reviewer needs a valid expiring JWT with an explicit admin role and a different subject from the requester.
- In **Access → Approvals** or [Approval Center](/docs/dashboard/approval-center), inspect the router, arguments and request reason. Enter the reviewer's JWT in the password field for independent review, add an optional note and choose approve or reject. The browser sends the JWT in a separate request header, never in the URL. Use HTTPS or loopback. Keep the dashboard token separate and protect administrator access to server configuration.
- The original requester retries the exact same call before expiry. Concurrent retries consume at most one approval. Enabling persistence or independent review disables direct client confirmation. Restart the service after changing these settings. Without persistence, a restart clears the queue.
- Without independent review, any authorized dashboard operator can decide requests. Keep the dashboard enabled and restricted to trusted operators.
- The dashboard's own pages (Terminal, Files, the config editor) are operator
  actions and do not wait for approval.
