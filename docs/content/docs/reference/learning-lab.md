---
title: "Interactive Learning Lab"
description: "Guided offline RouterOS exercises, packet practice, saved progress and a grounded tutor."
---

## Tools

- [Explore Interactive Learning Lab](#learning_lab)
- [Trace a practice packet](#learning_lab_packet)
- [Ask the learning tutor](#learning_lab_tutor)
- [Check a lesson step and save progress](#learning_lab_submit)
- [Reset a practice lesson](#learning_lab_reset)

## learning_lab

**Explore Interactive Learning Lab** · Risk: **read**

List offline MikroTik lessons, resume progress or preview an answer. Start with no arguments. Use lesson and step IDs, then demo for a worked example. Never runs a router command.

| Parameter  | Required | Definition                                                                                                                                                                     |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `routeros` | No       | Practice RouterOS release, e.g. 6.49.18 or 7.25.3. Never probes a router. `{"default":"7.25.3","type":"string","pattern":"^(6\|7)\\.(0\|[1-9]\\d?)(\\.(0\|[1-9]\\d{0,2}))?$"}` |
| `mcp`      | No       | Use the running MCP build or rehearse a historical feature set. `{"default":"installed","type":"string","enum":["installed","7.19.0","7.10.0"]}`                               |
| `learner`  | No       | Shared workspace progress label. Use a nickname, never a secret. `{"default":"local","type":"string","pattern":"^[a-zA-Z0-9_-]{1,32}$"}`                                       |
| `lesson`   | No       | Lesson ID. Omit to resume the last unfinished lesson. `{"type":"string","minLength":1,"maxLength":48}`                                                                         |
| `step`     | No       | Step ID for preview or review. Omit for the next unfinished step. `{"type":"string","minLength":1,"maxLength":48}`                                                             |
| `answer`   | No       | Try an answer without recording progress. `{"type":"string","minLength":1,"maxLength":160}`                                                                                    |
| `demo`     | No       | Show a worked example with the expected outcome. Does not advance progress. `{"type":"boolean"}`                                                                               |

## learning_lab_packet

**Trace a practice packet** · Risk: **read**

Trace a synthetic TCP packet through a sample RouterOS firewall. LAN crosses the router, WAN targets the router. No live export or router connection.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                   |
| --------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packet`  | Yes      | `{"type":"object","properties":{"side":{"type":"string","enum":["LAN","WAN"]},"port":{"type":"integer","minimum":1,"maximum":65535},"policy":{"type":"string","enum":["baseline","open-ssh","deny-web"]}},"required":["side","port","policy"],"additionalProperties":false}` |

## learning_lab_tutor

**Ask the learning tutor** · Risk: **read**

Ask about a practice step or an MCP tool. Retrieve lesson guidance and current schema fields. Only supply model when the user requests local Ollama inference. Never submit secrets. No router I/O.

| Parameter  | Required | Definition                                                                                                                                                                             |
| ---------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routeros` | No       | Practice RouterOS release, e.g. 6.49.18 or 7.25.3. Never probes a router. `{"default":"7.25.3","type":"string","pattern":"^(6\|7)\\.(0\|[1-9]\\d?)(\\.(0\|[1-9]\\d{0,2}))?$"}`         |
| `mcp`      | No       | Use the running MCP build or rehearse a historical feature set. `{"default":"installed","type":"string","enum":["installed","7.19.0","7.10.0"]}`                                       |
| `question` | Yes      | Ask about the lesson or a tool. Never include credentials or real network data. `{"type":"string","minLength":1,"maxLength":600}`                                                      |
| `lesson`   | No       | `{"type":"string","maxLength":48}`                                                                                                                                                     |
| `step`     | No       | `{"type":"string","maxLength":48}`                                                                                                                                                     |
| `attempt`  | No       | Optional practice answer for this lesson and step. Only the grading explanation enters the model prompt. `{"type":"string","minLength":1,"maxLength":160}`                             |
| `model`    | No       | Explicitly opt into a locally installed Ollama model on the MCP host. Omit for offline reference answers. `{"type":"string","minLength":1,"maxLength":100,"pattern":"^[\\w.\\-/:]+$"}` |

## learning_lab_submit

**Check a lesson step and save progress** · Risk: **write**

Validate one current step in order and save its attempt and completion counters in the selected workspace learner profile. Check feedback.passed. No router I/O.

| Parameter  | Required | Definition                                                                                                                                                                     |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `routeros` | No       | Practice RouterOS release, e.g. 6.49.18 or 7.25.3. Never probes a router. `{"default":"7.25.3","type":"string","pattern":"^(6\|7)\\.(0\|[1-9]\\d?)(\\.(0\|[1-9]\\d{0,2}))?$"}` |
| `mcp`      | No       | Use the running MCP build or rehearse a historical feature set. `{"default":"installed","type":"string","enum":["installed","7.19.0","7.10.0"]}`                               |
| `learner`  | No       | Shared workspace progress label. Use a nickname, never a secret. `{"default":"local","type":"string","pattern":"^[a-zA-Z0-9_-]{1,32}$"}`                                       |
| `lesson`   | Yes      | `{"type":"string","minLength":1,"maxLength":48}`                                                                                                                               |
| `step`     | Yes      | `{"type":"string","minLength":1,"maxLength":48}`                                                                                                                               |
| `answer`   | Yes      | Use an option value or the requested practice input. Never include real router data. `{"type":"string","minLength":1,"maxLength":160}`                                         |

## learning_lab_reset

**Reset a practice lesson** · Risk: **destructive**

Clear only the specified workspace learner’s lesson counters on this version track after explicit confirmation. No router I/O.

| Parameter  | Required | Definition                                                                                                                                                                     |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `routeros` | No       | Practice RouterOS release, e.g. 6.49.18 or 7.25.3. Never probes a router. `{"default":"7.25.3","type":"string","pattern":"^(6\|7)\\.(0\|[1-9]\\d?)(\\.(0\|[1-9]\\d{0,2}))?$"}` |
| `mcp`      | No       | Use the running MCP build or rehearse a historical feature set. `{"default":"installed","type":"string","enum":["installed","7.19.0","7.10.0"]}`                               |
| `learner`  | No       | Shared workspace progress label. Use a nickname, never a secret. `{"default":"local","type":"string","pattern":"^[a-zA-Z0-9_-]{1,32}$"}`                                       |
| `lesson`   | Yes      | `{"type":"string","minLength":1,"maxLength":48}`                                                                                                                               |
| `confirm`  | Yes      | `{"type":"boolean","const":true}`                                                                                                                                              |
