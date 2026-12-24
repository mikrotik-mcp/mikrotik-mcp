---
title: "RouterOS CLI"
description: "Use run_routeros_command for an authorized operation only when dedicated tools lack the capability or have a confirmed defect. The server records each fallback in Feedback before execution."
---

## Tools

- [Run a RouterOS Command (raw CLI)](#run_routeros_command)
- [Validate a RouterOS Command (no execution)](#validate_routeros_command)

## run_routeros_command

**Run a RouterOS Command (raw CLI)** · Risk: **dangerous**

⚠️ LAST RESORT — do NOT call this tool directly. ALWAYS call `find_tools` first to locate the dedicated tool for your task, then run it via `invoke_tool`. Dedicated tools provide schema validation, structured output, and operation-specific risk annotations. Raw CLI always requires an audit reason. Use raw CLI only for an authorized operation after checking that no dedicated tool or combination covers it, or identifying a defect in the matching tool. An access denial also applies to raw CLI. Describe the missing capability in fallback_reason without secrets. The server records a local Feedback issue before execution. If recording fails, the command is refused. Do not file a second report.

When you do use it: pass one RouterOS CLI command exactly as typed in the terminal. The command is executed as-is with NO validation — it can be destructive, so review carefully. By default the command is first parsed on the router WITHOUT running it; a command the router does not know (a wrong menu, a misspelled parameter, RouterOS v6 syntax) is refused with the place of the problem, and nothing runs. Verify changes with dedicated read tools. For multi-command scripts use add_script + run_script instead.

| Parameter         | Required | Definition                                                                                                                                                                                       |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `command`         | Yes      | Full RouterOS CLI command exactly as typed, e.g. '/ip address print' `{"type":"string"}`                                                                                                         |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                |
| `fallback_reason` | No       | Required when dedicated tools match. Explain the missing operation or confirmed defect, without secrets. Never use to bypass an access denial. `{"type":"string","minLength":1,"maxLength":500}` |
| `check_syntax`    | Yes      | Parse the command on the router first and refuse it when it is not valid `{"default":true,"type":"boolean"}`                                                                                     |

## validate_routeros_command

**Validate a RouterOS Command (no execution)** · Risk: **read**

Checks RouterOS CLI text on the router WITHOUT running it. The router's own parser compiles the text (`:parse`) and reports the first problem with its line and column: an unknown menu, a misspelled parameter, a syntax error, or RouterOS v6 syntax on a v7 router. Use it before you run or propose a command or a script you wrote yourself, so a wrong command is caught before it reaches a change. The answer is exact for that router's RouterOS version and packages. It does NOT check values that are only looked up at run time (an interface that does not exist, an address already in use). Accepts one command or a multi-line script. Returns 'valid' or the problem and where it is.

| Parameter     | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `command`     | Yes      | A RouterOS command, or a script of several lines `{"type":"string"}`                                                                                                                                                                                                                                                                                                                               |
| `mock_queues` | No       | Offline only. Simulate /queue tree or /queue simple print [count-only] where name=... or enable/disable/remove [find name=...]. Use fixtures from one menu. `{"maxItems":100,"type":"array","items":{"type":"object","properties":{"name":{"type":"string","minLength":1},"disabled":{"type":"boolean"},"parent":{"type":"string"}},"required":["name","disabled"],"additionalProperties":false}}` |
