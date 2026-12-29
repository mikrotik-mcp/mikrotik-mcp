---
title: "Config"
description: "Effective configuration & safe editor"
---

## Edit MCP settings safely

Open **MCP workspace → Config** (`#config`) to inspect effective settings, edit server configuration, browse the schema field guide and manage version history. Router connections are edited separately on [Devices](/docs/dashboard/devices).

### Form or JSON

Open the editor and choose **Form** or **JSON**. Both use server schema validation; read the field-specific errors before saving. The form includes dedicated service-probe and module controls. This editor changes MCP settings, not RouterOS configuration.

1. Edit a draft and choose **Preview diff**.
2. Select the auto-revert window; the initial window is 60 seconds. Choosing no window removes that timed protection.
3. **Save**, then verify the result and select **Keep changes** before the countdown expires, or **Revert now**.
4. Closing an unsaved draft asks whether to discard it. A pending save must be settled first.

Some settings are applied live, while startup listeners or client tool metadata may require a server restart or MCP reconnect. Follow the save response and [configuration guide](/docs/guides/configuration); a valid schema alone does not prove a new endpoint is reachable.

### Bun workers

Open **Edit config → Observability Dashboard → Maximum Bun workers** to set `dashboard.maxWorkers`. The default `0` reserves one CPU core for the host and limits the pool to one worker per GiB of RAM, with a minimum of one and a maximum of 64. Linux container limits are included. Set a value from 1 to 64 to choose a fixed ceiling. The equivalent CLI flag is `--dashboard-max-workers` and the environment variable is `MIKROTIK_DASHBOARD__MAX_WORKERS`.

The configuration summary shows the current worker count, effective limit and queued processing jobs. Workers start on demand. Lowering the limit lets running jobs finish. Local models keep their own smaller replica and RAM limits within the same budget. File-backed flow storage, flow reports and dashboard analytics run in Bun workers. In-memory databases stay on the owning thread.

### Field Guide

Search configuration paths or descriptions. Entries show types, required markers, defaults and enum values from the server schema. This is the reference for the running server, not an independent configuration editor.

### Version history

**Save checkpoint** creates a named version. History displays automatic/checkpoint entries, stored size, retention and differences against the current configuration. **Diff** expands the comparison; **Restore → Confirm restore** applies a historical MCP configuration. Check whether the result was persisted or only applied live.

Deleting a checkpoint removes that saved version, not router backups. Configuration history is separate from [Snapshots](/docs/dashboard/snapshots) and the [backup vault](/docs/dashboard/backups).

See [Config Studio](/docs/guides/config-studio) for persistence, secrets and recovery.

## Screen preview

![Full-page dashboard preview with IP addresses and snapshot/backup names blurred](/screenshots/config.jpg)

IP addresses, snapshot/backup names and AAA/OpenVPN usernames are blurred in this full-page capture.
