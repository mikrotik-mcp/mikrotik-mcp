---
title: "Logging Config"
description: "Logging rules + actions: where each topic is logged (`/system logging`)."
---

## Tools

- [Add System Logging Rule](#add_logging_rule)
- [List System Logging Rules](#list_logging_rules)
- [Remove System Logging Rule](#remove_logging_rule)
- [Add System Logging Action](#add_logging_action)
- [List System Logging Actions](#list_logging_actions)
- [Change memory log retention](#set_logging_memory_lines)
- [Remove System Logging Action](#remove_logging_action)
- [Edit a logging rule](#update_logging_rule)
- [Reset a synthetic log fixture](#reset_diagnostic_log_fixture)

## add_logging_rule

**Add System Logging Rule** · Risk: **write**

Creates a system logging rule (`/system logging add`) that routes log messages matching specified topics to a named logging action — defines WHICH topics go WHERE. The `topics` field accepts comma-separated RouterOS topic strings (e.g. `"info"`, `"firewall,!debug"`). The referenced action must already exist; to define a physical log destination (memory, disk, remote syslog, email, echo or script) use `add_logging_action`. To inspect existing rules use `list_logging_rules`. Returns the created rule's detail by stable ID. A rule with empty topics matches all messages including debug.

| Parameter       | Required | Definition                                                                                                                                                           |
| --------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`     | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `regex`         | No       | Message pattern. Use regex_negated=true to exclude matches. `{"type":"string"}`                                                                                      |
| `regex_negated` | No       | Invert the regex match on RouterOS 7.26+. Supply regex without the negation operator. `{"type":"boolean"}`                                                           |
| `comment`       | No       | `{"type":"string"}`                                                                                                                                                  |
| `topics`        | Yes      | Comma-separated required topics, e.g. "info,!debug". The empty string matches every topic including debug. `{"type":"string"}`                                       |
| `action`        | No       | Logging action name (default 'memory') `{"type":"string"}`                                                                                                           |
| `prefix`        | No       | Text prepended to each matching log message `{"type":"string"}`                                                                                                      |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                                 |

## list_logging_rules

**List System Logging Rules** · Risk: **read**

Lists system logging rules with stable .id values (`/system logging print as-value`), optionally filtered by partial topics match or exact action name. Returns the topic-to-action routing table — each rule shows which log topics are forwarded to which named action. To see what each action does (its physical destination) use `list_logging_actions`. Returns matching rules or a 'no rules found' message.

| Parameter       | Required | Definition                               |
| --------------- | -------- | ---------------------------------------- |
| `topics_filter` | No       | Partial topics match `{"type":"string"}` |
| `action_filter` | No       | Exact action name `{"type":"string"}`    |

## remove_logging_rule

**Remove System Logging Rule** · Risk: **destructive**

Permanently removes a system logging rule (`/system logging remove`) by its `.id` — stops the matched topics from being routed to that action. Confirms the rule exists before deleting. `rule_id` is the `.id` value returned by `list_logging_rules` (e.g. `'*1'`). To remove a logging action (physical destination) instead use `remove_logging_action`.

| Parameter         | Required | Definition                                                                                    |
| ----------------- | -------- | --------------------------------------------------------------------------------------------- |
| `expected_action` | No       | Require the rule to still route to this exact action `{"type":"string","minLength":1}`        |
| `rule_id`         | Yes      | Internal .id of the logging rule, e.g. '*1' `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}` |

## add_logging_action

**Add System Logging Action** · Risk: **write**

Creates a system logging action (`/system logging action add`) defining a physical log destination — the named target referenced by logging rules. `target` selects the destination type: `memory` (in-RAM buffer), `disk` (file), `echo` (terminal), `remote` (remote log server), cmr, email or script. For script, supply a reviewed saved script name and confirm_scripts=true. It runs on matching messages when a rule references this action. Target-specific parameters: `remote`/`remote_port`/`bsd_syslog`/`syslog_facility`/`syslog_severity` for remote syslog; `disk_file_name`/`disk_lines_per_file` for disk; `memory_lines` for memory; `email_to` for email. Once created, reference this action by name in `add_logging_rule`. To list existing actions use `list_logging_actions`. Returns the created action's detail.

| Parameter             | Required | Definition                                                                                                                                                                                           |
| --------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`           | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                 |
| `comment`             | No       | `{"type":"string"}`                                                                                                                                                                                  |
| `remote_protocol`     | No       | `{"type":"string","enum":["udp","tcp","tls"]}`                                                                                                                                                       |
| `remote_log_format`   | No       | `{"type":"string","enum":["default","syslog","cef"]}`                                                                                                                                                |
| `check_certificate`   | No       | `{"type":"boolean"}`                                                                                                                                                                                 |
| `vrf`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                    |
| `email_cc`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                    |
| `email_start_tls`     | No       | `{"type":"boolean"}`                                                                                                                                                                                 |
| `add_topics_string`   | No       | `{"type":"boolean"}`                                                                                                                                                                                 |
| `cef_event_delimiter` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                    |
| `name`                | Yes      | Name for the new logging action `{"type":"string"}`                                                                                                                                                  |
| `target`              | Yes      | Where log messages are written `{"type":"string","enum":["memory","disk","echo","remote","email","cmr","script"]}`                                                                                   |
| `script`              | No       | Reviewed /system script name with permission checks enabled. `{"type":"string","pattern":"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$"}`                                                                     |
| `confirm_scripts`     | No       | Confirm that the named scripts have been reviewed for automatic execution. `{"type":"boolean"}`                                                                                                      |
| `remote`              | No       | Remote syslog server address (target=remote) `{"type":"string"}`                                                                                                                                     |
| `remote_port`         | No       | Remote log server port. Zero clears the explicit port. `{"type":"integer","minimum":0,"maximum":65535}`                                                                                              |
| `src_address`         | No       | Source address used when sending to remote syslog (target=remote) `{"type":"string"}`                                                                                                                |
| `bsd_syslog`          | No       | Use BSD-style syslog format `{"type":"boolean"}`                                                                                                                                                     |
| `syslog_facility`     | No       | `{"type":"string","enum":["kern","user","mail","daemon","auth","syslog","lpr","news","uucp","cron","authpriv","ftp","ntp","local0","local1","local2","local3","local4","local5","local6","local7"]}` |
| `syslog_severity`     | No       | `{"type":"string","enum":["auto","emergency","alert","critical","error","warning","notice","info","debug","emerg","crit","err","warn"]}`                                                             |
| `syslog_time_format`  | No       | Syslog timestamp format, bsd-syslog or iso8601. Accepts bsd as an alias. `{"type":"string","enum":["bsd","bsd-syslog","iso8601"]}`                                                                   |
| `disk_file_name`      | No       | File name for target=disk `{"type":"string"}`                                                                                                                                                        |
| `disk_lines_per_file` | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                     |
| `disk_file_count`     | No       | Number of files used to store log (target=disk) `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                     |
| `disk_stop_on_full`   | No       | Stop saving once disk-lines-per-file is reached (target=disk) `{"type":"boolean"}`                                                                                                                   |
| `memory_lines`        | No       | Lines kept for target=memory `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                        |
| `memory_stop_on_full` | No       | Stop saving once memory-lines is reached (target=memory) `{"type":"boolean"}`                                                                                                                        |
| `remember`            | No       | Keep messages not yet displayed in console (target=memory) `{"type":"boolean"}`                                                                                                                      |
| `email_to`            | No       | Recipient address for target=email `{"type":"string"}`                                                                                                                                               |
| `disabled`            | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                 |

## list_logging_actions

**List System Logging Actions** · Risk: **read**

Lists system logging actions (`/system logging action print`), with stable .id values. Use name for exact lookup or name_filter for a partial match. Returns the named destinations available for use in logging rules — each entry shows target type (memory, disk, echo, remote, email) and its configuration. To see the topic-routing rules that reference these actions use `list_logging_rules`. Returns matching actions or a 'no actions found' message.

| Parameter     | Required | Definition                                                       |
| ------------- | -------- | ---------------------------------------------------------------- |
| `name`        | No       | Exact action name, e.g. memory `{"type":"string","minLength":1}` |
| `name_filter` | No       | Partial name match `{"type":"string"}`                           |

## set_logging_memory_lines

**Change memory log retention** · Risk: **dangerous**

Set memory-lines for one confirmed memory action from list_logging_actions. Reducing retention can discard old log entries. Verifies the name, stable ID, target and resulting capacity.

| Parameter      | Required | Definition                                                                                                                                                                        |
| -------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `name`         | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `memory_lines` | Yes      | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                  |
| `confirm`      | Yes      | `{"type":"boolean"}`                                                                                                                                                              |
| `reason`       | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## remove_logging_action

**Remove System Logging Action** · Risk: **destructive**

Permanently removes a system logging action (`/system logging action remove`) by its name — deletes the physical log destination definition. Confirms the action exists before deleting. `name` is the action name from `list_logging_actions`. Warning: removing an action still referenced by active logging rules leaves those rules with an invalid target — remove or update dependent rules first using `remove_logging_rule`. To remove a logging rule (topic filter) instead use `remove_logging_rule`.

| Parameter | Required | Definition                                               |
| --------- | -------- | -------------------------------------------------------- |
| `name`    | Yes      | Name of the logging action to remove `{"type":"string"}` |

## update_logging_rule

**Edit a logging rule** · Risk: **dangerous**

Edit topics, action, prefix or regex on a single existing logging rule. Check that the selected logging action exists first. Confirm a fresh stable .id. Only supplied properties change. Clear the comment with unset.

| Parameter       | Required | Definition                                                                                                                                                                        |
| --------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `confirm`       | Yes      | `{"type":"boolean"}`                                                                                                                                                              |
| `unset`         | No       | `{"maxItems":1,"type":"array","items":{"type":"string","const":"comment"}}`                                                                                                       |
| `topics`        | No       | Empty string matches all topics including debug. Omit to keep the current topics. `{"type":"string"}`                                                                             |
| `action`        | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `prefix`        | No       | `{"type":"string"}`                                                                                                                                                               |
| `regex`         | No       | Message pattern. Use regex_negated=true to exclude matches. `{"type":"string"}`                                                                                                   |
| `regex_negated` | No       | Invert the regex match on RouterOS 7.26+. Supply regex without the negation operator. `{"type":"boolean"}`                                                                        |
| `comment`       | No       | `{"type":"string"}`                                                                                                                                                               |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `reason`        | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## reset_diagnostic_log_fixture

**Reset a synthetic log fixture** · Risk: **dangerous**

Clear only a dedicated synthetic memory action marked MCP test fixture. For mcp-fixture require no attached rules. For RouterOS requiring alphanumeric names, mcpfixture must be full, stop on full and have exactly one rule restricted to the test message. Verify the count before clearing.

| Parameter         | Required | Definition                                                                                                                                                                        |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expected_lines`  | Yes      | `{"type":"integer","minimum":1,"maximum":100}`                                                                                                                                    |
| `confirm_fixture` | Yes      | `{"type":"string","enum":["mcp-fixture","mcpfixture"]}`                                                                                                                           |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
