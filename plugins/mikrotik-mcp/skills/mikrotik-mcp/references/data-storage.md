# Local data storage

Confirm which server instance owns the dashboard before editing a file. The following defaults are relative to the account running the server. An operator can override paths in configuration.

| Location                          | What can persist there                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `~/.mikrotik-mcp/plugin.json`     | Devices and dashboard settings after setup. If `MIKROTIK_CONFIG_FILE` points elsewhere, dashboard edits write to that file.                             |
| `~/.mikrotik-mcp/events.db`       | Dashboard call history, timing and captured data according to recording and redaction settings. `MIKROTIK_DASHBOARD__DB_PATH` selects a different path. |
| `~/.mikrotik-mcp/memory.db`       | Saved network facts, observations and history used by Memory.                                                                                           |
| `~/.mikrotik-mcp/snapshots.db`    | Configuration snapshots used to compare changes.                                                                                                        |
| `~/.mikrotik-mcp/flows.db`        | Flow records when collection is enabled.                                                                                                                |
| `~/.mikrotik-mcp/feedback.db`     | Locally stored feedback records.                                                                                                                        |
| `~/.mikrotik-mcp/config-history/` | Saved configuration revisions. Earlier revisions can contain old settings.                                                                              |
| `~/.mikrotik-mcp/backups/`        | Local backup artifacts. `MIKROTIK_BACKUP_DIR` can override this directory.                                                                              |

Only the features in use need their respective stores. SSH keys and referenced secrets can live outside these paths. Restrict access to the service account and treat exports, database files and backups as sensitive even when the dashboard masks credentials.

For troubleshooting, share a small redacted excerpt. Before a cleanup, identify the active paths and confirm the requested retention period. Removing a local copy leaves remote backups and client chat history in place.
