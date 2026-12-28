---
title: "Interactive Learning Lab"
description: "Learn MikroTik MCP with guided scenarios, synthetic packet traces, immediate feedback and an optional local AI tutor."
---

Open **Diagnostics → Guided practice → Learning Lab** (`#learning-lab`) or call [learning_lab](/docs/reference/learning-lab#learning_lab) with `{}`. The exercises use fixed sample data. They never open a router session, import a live export, install a rule, send traffic or deliver a notification. Other dashboard features such as background health checks continue to follow the server configuration.

![The client setup diagram, guided walkthrough and learning path](/screenshots/learning-lab.jpg)

## Start a lesson

1. Open the settings next to the page title. Keep the default learner `local` or enter a nickname. Choose a RouterOS version and an MCP track, then select **Switch track**. On a narrow screen, use the scenario menu.
2. Choose a scenario from **Learning path**. The segmented ring shows completed steps across the available lessons. Select a device or use **Walk through** and **Next node** to explore the diagram. Exploring a diagram never records a grade. Read its context and select an answer or enter the requested practice input. **Hint** gives a clue. **Worked example** explains a solution without recording a grade.
3. Choose **Check & save**. A wrong answer adds one attempt, explains the failure and leaves the step open. For simulator and planning exercises, expand **Inspect evidence** to see how the result was computed.
4. Choose **Next step** or **Next lesson**. You can open any step to review it. **Check preview** never changes the counters. **Resume** returns to the first unfinished step.
5. To start over, select **Reset** and confirm **Clear progress**. This affects only the selected lesson, learner and version combination.

## Scenario library

The default track has 25 steps. Choose a lesson by its ID in MCP.

| ID           | What you practice                                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `connect`    | Start a local stdio server for Claude or Codex, discover a tool and inspect it before use.                                         |
| `first-read` | Choose limited permissions, distinguish the inventory from a connection test and interpret a simulated resource read.              |
| `firewall`   | Identify the packet path and validate both LAN web access and WAN SSH denial on one synthetic firewall.                            |
| `dns`        | Inspect DNS, write arguments for an IPv4 lookup and choose the appropriate default route filter.                                   |
| `fleet`      | Target the correct branch and compare readings from the same observation period.                                                   |
| `wireguard`  | Filter peer data and investigate one-way traffic without exposing key material.                                                    |
| `safe-mode`  | Rehearse staging a change in SSH Safe Mode and rolling back lost management access.                                                |
| `capacity`   | Enter a proposed probe rate and run the [Network Lab](/docs/dashboard/network-lab) admission calculation against a running backup. |
| `decision`   | Review a VPN decision using the time evidence became available to the agent.                                                       |
| `workflow`   | Count consecutive CPU samples and preview an alert without contacting a recipient.                                                 |

## Run a packet experiment

In **Test a firewall change**, use the packet bench below the diagram. Try **WAN**, TCP port **22**, **Baseline**, then **Trace packet**. The destination belongs to the sample router. The input chain drops the packet. A stop marker appears on the blocked path. Select **West** to inspect the simulator summary. Select **Allow WAN SSH** and trace again to see the exception win. Check **LAN** port **443** with **Block LAN web** to see how the forward chain affects a transit packet.

The other lessons illustrate concepts, participants or event order. Only the packet bench displays a simulated forwarding decision. The diagrams respect the system setting for reduced motion.

The [offline simulator](/docs/guides/simulator) evaluates the sample rules. Inspect the trace and rule text to explain each verdict. The graded policy step requires both an explicit web accept and an explicit SSH drop. An unknown verdict cannot satisfy either expectation. A successful exercise proves nothing about a live configuration.

## Continue from MCP

These examples show a tool name and its arguments. Keep the same `learner`, `routeros` and `mcp` values between calls. Defaults are `local`, `7.25.3` and `installed`. The [tool reference](/docs/reference/learning-lab) lists each input.

```json
{ "name": "learning_lab", "arguments": { "learner": "sam", "lesson": "firewall" } }
```

Read `catalog`, `lesson`, `step` and `nextStep`. Use the option's `value` as the answer. Where `options` is empty, send a string as indicated by `placeholder`. For example the DNS step accepts the string `{"name":"example.com","type":"A"}`. The exercise checks the input locally and performs no lookup.

```json
{
  "name": "learning_lab_packet",
  "arguments": { "packet": { "side": "WAN", "port": 22, "policy": "baseline" } }
}
```

```json
{
  "name": "learning_lab",
  "arguments": { "learner": "sam", "lesson": "firewall", "step": "path", "demo": true }
}
```

Pass `answer` instead of `demo` to try a preview. Only submit the current step to save an attempt.

```json
{
  "name": "learning_lab_submit",
  "arguments": { "learner": "sam", "lesson": "firewall", "step": "path", "answer": "input" }
}
```

Inspect `feedback.passed`, `feedback.explanation` and any `feedback.evidence`. The response shows the step just graded. Call `learning_lab` with the learner to resume the most recently attempted unfinished lesson. A stale submission from another tab is rejected if the current step has changed. Reload the lesson before retrying.

```json
{
  "name": "learning_lab_reset",
  "arguments": { "learner": "sam", "lesson": "firewall", "confirm": true }
}
```

## Ask the tutor

```json
{
  "name": "learning_lab_tutor",
  "arguments": {
    "lesson": "firewall",
    "step": "path",
    "attempt": "forward",
    "question": "Why does this packet use input?"
  }
}
```

The default `reference` mode retrieves lesson guidance, the grading explanation, matching descriptions used in the tool documentation and installed schema fields. It links to the guide and the matching tool reference. Ask about an exact tool name for a parameter lookup. The dashboard includes the last unsuccessful answer when asking about that attempt. Answers are advisory. Only the exercise checker can grade a step.

For AI explanations, expand **Optional local AI** and enter the name of a model already installed in Ollama on the MCP host, or supply `model` to the tutor. This sends the question, selected reference material and any grading explanation to `http://127.0.0.1:11434/api/generate`. The service does not install models. Clear the model field for offline answers. A busy, unavailable or timed-out model returns `fallback` with the references. Check generated advice against its sources. The model has no tool execution path.

## Version tracks and data

- RouterOS versions accept numeric 6.x and 7.x releases, including patch versions. Version 6 uses a destination filter in the routing exercise. The WireGuard scenario requires 7.1 or later.
- `installed` uses the running curriculum. MCP `7.10.0` omits the workflow exercise and the key-free peer projection. Both historical tracks (`7.10.0` and `7.19.0`) rehearse single-timestamp decision evidence. The installed track distinguishes event time from `availableAt`. Tracks adapt lesson content only. They neither install those releases nor emulate their entire API. Tutor field lists describe the installed build.
- The browser retains the selected nickname and versions locally. The progress store keeps those identifiers, lesson ID, completion and attempt counts and last activity time in `<dashboard.dbPath>.learning.db`. Servers sharing the same file share progress. With `:memory:` it lasts for that process and configuration only. Changing the version selection opens a separate track. Returning restores its counters.
- Nicknames are shared labels, not accounts. Use 1–32 ASCII letters, numbers, underscores or hyphens. Anyone with access to the same workspace and sufficient permissions can use the same label. The progress database stores no answer text or questions. Normal MCP client and dashboard event logging may capture tool input and output. Use fictional data and never paste keys, passwords or router exports.
- Read-only servers allow preview, packet practice and tutor requests. Submission and reset require write access. The dashboard uses authenticated JSON POST requests under `/api/learning-lab/` when dashboard authentication is configured. Actions are `study`, `packet`, `tutor`, `submit` and `reset`. Each accepts the matching MCP arguments, with a 4 KiB request limit.
