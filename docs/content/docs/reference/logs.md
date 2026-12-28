---
title: "Logs"
description: "Log retrieval, search, statistics and export (`/log`)."
---

## Tools

- [Fetch System Log Entries](#get_logs)
- [Fetch Log Entries by Severity](#get_logs_by_severity)
- [Fetch Log Entries by Topic](#get_logs_by_topic)
- [Search Log Messages by Keyword](#search_logs)
- [Fetch System Event Log Entries](#get_system_events)
- [Fetch Security-Related Log Entries](#get_security_logs)
- [Write a RouterOS log message](#write_log_message)
- [Check Router Log Clearing Limitation](#clear_logs)
- [Get Log Entry Statistics](#get_log_statistics)
- [Export Log Entries to a Device File](#export_logs)
- [Fetch Log Entries Within a Recent Time Window](#monitor_logs)

## get_logs

**Fetch System Log Entries** · Risk: **read**

Fetch RouterOS log entries (`/log print`) with any combination of topic, severity, message, prefix, time, and buffer filters — the general-purpose log reader for arbitrary filter combinations. For a single severity level use `get_logs_by_severity`; for a single named facility use `get_logs_by_topic`; for full-text message search use `search_logs`; for security-keyword presets spanning multiple topics use `get_security_logs`; for login/reboot/config events use `get_system_events`. `print_as`: `value` (default) and `terse` give one line for each entry (time, topics, message); `detail` gives each entry as key=value lines. `limit` keeps the N most recent ENTRIES. `time_filter` is a RouterOS duration string (e.g. `1h`, `30m`, `2d`); `topics` accepts comma-separated RouterOS topic names (e.g. `system,firewall`).

| Parameter         | Required | Definition                                                                                                                                                                                                                                      |
| ----------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `count_only`      | No       | Count all matches on the router without transferring messages. Ignores limit. `{"type":"boolean"}`                                                                                                                                              |
| `topics`          | No       | `{"type":"string"}`                                                                                                                                                                                                                             |
| `buffer`          | No       | Exact RouterOS log buffer name, such as memory. `{"type":"string","minLength":1}`                                                                                                                                                               |
| `action`          | No       | Compatibility alias for buffer. Supply only one name. `{"type":"string","minLength":1}`                                                                                                                                                         |
| `time_filter`     | No       | `{"type":"string","pattern":"^\\d+(?:[wdhms](?:\\d+[wdhms])*)?$"}`                                                                                                                                                                              |
| `message_filter`  | No       | RouterOS regex combined with topics using AND. For certificate events ending in a specific issuer use topics="certificate" and message_filter="TLS.*issuer=Example CA$". Adapt the topic and message format to your device. `{"type":"string"}` |
| `prefix_filter`   | No       | `{"type":"string"}`                                                                                                                                                                                                                             |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":9007199254740991}`                                                                                                                                                                                     |
| `follow`          | No       | Read history and then new entries on a bounded SSH channel. `{"default":false,"type":"boolean"}`                                                                                                                                                |
| `follow_only`     | No       | Read only entries arriving during the SSH sample. `{"type":"boolean"}`                                                                                                                                                                          |
| `follow_seconds`  | No       | Sampling time for follow or follow_only. Defaults to 5 seconds. `{"type":"integer","minimum":1,"maximum":30}`                                                                                                                                   |
| `with_extra_info` | No       | Include additional fields such as login source addresses. Already included in detail. `{"type":"boolean"}`                                                                                                                                      |
| `print_as`        | No       | `{"default":"value","type":"string","enum":["value","detail","terse"]}`                                                                                                                                                                         |

## get_logs_by_severity

**Fetch Log Entries by Severity** · Risk: **read**

Fetch RouterOS log entries (`/log print where topics~"<level>"`) filtered by severity level — maps each choice to the corresponding RouterOS topic(s): debug→debug, info→info, warning→warning, error→error,critical, critical→critical. Use when you know the severity but not a specific topic or message keyword. For combined topic+message filtering use `get_logs`; for a named facility use `get_logs_by_topic`; for security keywords across multiple topics use `get_security_logs`. Returns matching log lines; `limit` caps to the N most recent lines; `time_filter` is a RouterOS duration string (e.g. `1h`, `30m`).

| Parameter     | Required | Definition                                                               |
| ------------- | -------- | ------------------------------------------------------------------------ |
| `severity`    | Yes      | `{"type":"string","enum":["debug","info","warning","error","critical"]}` |
| `time_filter` | No       | `{"type":"string","pattern":"^\\d+(?:[wdhms](?:\\d+[wdhms])*)?$"}`       |
| `limit`       | No       | `{"type":"integer","minimum":1,"maximum":9007199254740991}`              |

## get_logs_by_topic

**Fetch Log Entries by Topic** · Risk: **read**

Fetch RouterOS log entries (`/log print where topics~"<topic>"`) for a single named RouterOS topic/facility (e.g. `system`, `dhcp`, `firewall`, `interface`, `wireless`). Use when you need all entries for one facility regardless of severity or message content. For multiple topics or message filtering use `get_logs`; for severity-level filtering use `get_logs_by_severity`; for security-keyword presets use `get_security_logs`. Returns matching log lines; `limit` caps to the N most recent lines; `time_filter` is a RouterOS duration string (e.g. `1h`).

| Parameter     | Required | Definition                                                         |
| ------------- | -------- | ------------------------------------------------------------------ |
| `topic`       | Yes      | `{"type":"string"}`                                                |
| `time_filter` | No       | `{"type":"string","pattern":"^\\d+(?:[wdhms](?:\\d+[wdhms])*)?$"}` |
| `limit`       | No       | `{"type":"integer","minimum":1,"maximum":9007199254740991}`        |

## search_logs

**Search Log Messages by Keyword** · Risk: **read**

Search RouterOS log entries (`/log print where message~"<term>"`) for lines containing a keyword or substring — case-insensitive full-text search across all log message bodies. Use when you have a string to match in the log body (e.g. an IP address, MAC address, username, or error text). For topic-scoped reads use `get_logs_by_topic`; for severity-scoped reads use `get_logs_by_severity`; for security-keyword presets use `get_security_logs`. Returns matching log lines; `limit` caps to the N most recent matches; `time_filter` is a RouterOS duration string (e.g. `1h`).

| Parameter        | Required | Definition                                                         |
| ---------------- | -------- | ------------------------------------------------------------------ |
| `search_term`    | Yes      | `{"type":"string"}`                                                |
| `time_filter`    | No       | `{"type":"string","pattern":"^\\d+(?:[wdhms](?:\\d+[wdhms])*)?$"}` |
| `case_sensitive` | No       | `{"default":false,"type":"boolean"}`                               |
| `limit`          | No       | `{"type":"integer","minimum":1,"maximum":9007199254740991}`        |

## get_system_events

**Fetch System Event Log Entries** · Risk: **read**

Fetch RouterOS log entries (`/log print where topics~"system"`) for system-level events, optionally narrowed by `event_type` (login, logout, reboot, config-change, backup, restore, upgrade) which maps to a `message~` keyword filter. Use for auditing administrative actions such as logins and configuration changes. For security events spanning multiple topics (firewall, error, warning) use `get_security_logs`; for arbitrary message keyword searches use `search_logs`; for full filter control use `get_logs`. Returns matching system-topic log lines; `limit` caps to the N most recent lines; `time_filter` is a RouterOS duration string (e.g. `1h`).

| Parameter     | Required | Definition                                                         |
| ------------- | -------- | ------------------------------------------------------------------ |
| `event_type`  | No       | `{"type":"string"}`                                                |
| `time_filter` | No       | `{"type":"string","pattern":"^\\d+(?:[wdhms](?:\\d+[wdhms])*)?$"}` |
| `limit`       | No       | `{"type":"integer","minimum":1,"maximum":9007199254740991}`        |

## get_security_logs

**Fetch Security-Related Log Entries** · Risk: **read**

Fetch RouterOS log entries (`/log print where (topics~"system" or topics~"firewall" or topics~"warning" or topics~"error") and message~"(login|logout|failed|denied|blocked|attack|invalid|unauthorized)"`) — a preset multi-topic security keyword search. Use to investigate login failures, blocked connections, and potential attacks without manually specifying individual filters. For single-topic reads use `get_logs_by_topic`; for system admin events only use `get_system_events`; for arbitrary keyword searches use `search_logs`; for full filter control use `get_logs`. Returns matching entries; `limit` caps to the N most recent lines; `time_filter` is a RouterOS duration string (e.g. `1h`).

| Parameter     | Required | Definition                                                         |
| ------------- | -------- | ------------------------------------------------------------------ |
| `time_filter` | No       | `{"type":"string","pattern":"^\\d+(?:[wdhms](?:\\d+[wdhms])*)?$"}` |
| `limit`       | No       | `{"type":"integer","minimum":1,"maximum":9007199254740991}`        |

## write_log_message

**Write a RouterOS log message** · Risk: **write**

Submit a single message through /log info, warning, error or debug with the script topic. Logging rules determine storage and forwarding. Do not include secrets. Each call writes a new event.

| Parameter | Required | Definition                                                    |
| --------- | -------- | ------------------------------------------------------------- |
| `level`   | Yes      | `{"type":"string","enum":["info","warning","error","debug"]}` |
| `message` | Yes      | `{"type":"string","minLength":1,"maxLength":1024}`            |

## clear_logs

**Check Router Log Clearing Limitation** · Risk: **destructive**

Compatibility endpoint. Reports the current log count and returns an error because clearing the entire log buffer is unsupported. Does not delete entries. Use export_logs to preserve logs or get_logs to read them.

No tool-specific parameters.

## get_log_statistics

**Get Log Entry Statistics** · Risk: **read**

Summarize RouterOS log volume by running `/log print count-only` — reports total entry count, per-topic counts for info/warning/error/system/dhcp/firewall/interface, entries in the last hour, and entries in the last 24 hours. Use to get a quick activity overview without retrieving all log lines. For reading actual log content use `get_logs`; for exporting entries to a device file use `export_logs`. Returns a formatted statistics block with totals per topic and recency counts.

No tool-specific parameters.

## export_logs

**Export Log Entries to a Device File** · Risk: **write**

Export RouterOS log entries to a file on the device filesystem (`/log print file=<name>`) with optional topic and time filters. Use when you need a persistent log file on the router for later retrieval (e.g. via FTP or SCP). For reading log entries directly to the MCP client use `get_logs`; for a quick count summary use `get_log_statistics`. `filename` defaults to `logs_export_<unix-timestamp>`; `time_filter` is a RouterOS duration string (e.g. `1h`); `topics` accepts a single RouterOS topic name. Plain text uses .txt and supports append and with_extra_info. CSV requires RouterOS 7 with :serialize and writes time, topics and message to a new .csv file. Formula-like messages receive a leading apostrophe.

| Parameter         | Required | Definition                                                                        |
| ----------------- | -------- | --------------------------------------------------------------------------------- |
| `filename`        | No       | `{"type":"string"}`                                                               |
| `topics`          | No       | `{"type":"string"}`                                                               |
| `time_filter`     | No       | `{"type":"string","pattern":"^\\d+(?:[wdhms](?:\\d+[wdhms])*)?$"}`                |
| `format`          | No       | `{"default":"plain","type":"string","enum":["plain","csv"]}`                      |
| `buffer`          | No       | Exact RouterOS log buffer name, such as memory. `{"type":"string","minLength":1}` |
| `append`          | No       | Append plain text to an explicitly named file. `{"type":"boolean"}`               |
| `with_extra_info` | No       | Include RouterOS extra fields in plain text. `{"type":"boolean"}`                 |

## monitor_logs

**Fetch Log Entries Within a Recent Time Window** · Risk: **read**

Fetch RouterOS log entries (`/log print where <entry is newer than duration>`) recorded within the last N seconds (1–60, capped at 60) — a snapshot of recent activity rather than a true streaming tail (non-interactive SSH exec cannot block on `follow`). Use to observe what was logged during a short recent window without a full `get_logs` query. For persistent reads with broader filter options use `get_logs`; for full-text message search use `search_logs`. Optional `topics` and `buffer` filters narrow results. Returns up to 100 of the most recent matching log lines.

| Parameter  | Required | Definition                                                                              |
| ---------- | -------- | --------------------------------------------------------------------------------------- |
| `topics`   | No       | `{"type":"string"}`                                                                     |
| `buffer`   | No       | Exact RouterOS log buffer name, such as memory. `{"type":"string","minLength":1}`       |
| `action`   | No       | Compatibility alias for buffer. Supply only one name. `{"type":"string","minLength":1}` |
| `duration` | No       | `{"default":10,"type":"integer","minimum":1,"maximum":9007199254740991}`                |
