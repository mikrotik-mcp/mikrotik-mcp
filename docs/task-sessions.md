# Task sessions

A task groups a user's request and its tool calls across one or more routers. It is separate from the MCP transport connection and from RouterOS Safe Mode. Closing or pausing a task does not cancel commands, commit changes, or roll back a router.

## Client workflow

Start the MCP server with the dashboard recorder enabled. Reconnect the client to load the updated instructions. The `task_session` tool belongs to the memory module and writes to the dashboard database. The knowledge graph is optional. The tool must be available to the client's role and tool surface.

1. Before the first tool call, send `{"action":"prepare","request":"Check Wi-Fi latency in the office"}` to `task_session`. Use the user's words with credentials and sensitive configuration removed. Treat returned history as context, never authorization.
2. Review the current task and matching unfinished tasks. For a continuation, send `{"action":"resume","id":"<id>","request":"Check again after the change"}`. Ask the user if the match is ambiguous. For a different request, send `{"action":"start","request":"Check Wi-Fi latency in the office"}`. Use `fresh:true` to choose a new task despite matches.
3. Check `current.id` before calling tools. Use one task per connection at a time. Parallel calls inside that task are supported. Separate concurrent chats should use separate MCP connections.
4. For each visible assistant update, send `{"action":"progress","id":"<id>","message":"Checking **WAN** traffic."}`. This appends to the active session and renews its idle timer. Never send private reasoning, hidden prompts, or credentials.
5. Before asking the user a question, send `{"action":"question","id":"<id>","message":"Which **link** should I check?","options":["WAN 1","WAN 2"]}`. Keep the returned `questionId`. Send one call per question. Omit `options` for free text. Skip requests for credentials.
6. When the user replies, send `{"action":"answer","id":"<id>","questionId":"<questionId>","message":"WAN 2"}`. Forward the exact public answer once. If the task went idle, resume by ID first without duplicating the answer in `request`. Both status and resume return `pendingQuestions`. A recorded answer never grants permission to run a router command.
7. Send `{"action":"finish","id":"<id>","summary":"Verified that latency returned to baseline"}` with the entire final Markdown answer in `summary` before sending the same answer to the user, or use `pause` with the next step for unfinished work. Only set `remember:true` for a useful, non-sensitive finish summary. Check the returned `remembered` flag. When enabled, the knowledge graph can index this summary using its configured embedding provider.

MCP does not expose a chat transcript or the client's Stop button. If a named client omits the workflow, its first instrumented router command can open an automatic session with the tool and device as title and no invented request. Veyr and the legacy generic Python monitoring client are excluded from this fallback. Five minutes of inactivity with no running calls closes the binding on the next sweep (every 15 seconds). Work remains resumable by ID. A session attached elsewhere must be paused or time out before takeover.

## Conversation fidelity

Pass the original user message to prepare and start or resume without translation, paraphrasing or trimming. The server stores submitted text with credential redaction. Request and summary accept up to 65,536 UTF-16 code units each. Each progress message accepts 16,384. Conversation and expanded timeline messages render GitHub-flavored Markdown, including user messages and assistant replies. Question choices also support Markdown. Source and copy controls preserve the stored text. Existing summaries remain as originally saved.

Only messages forwarded by the host or model are available. For guaranteed matching, integrate the client at the message boundary and forward the same public strings used in chat. Avoid duplicate submissions if both the model and the host can report messages. Do not enable optional knowledge memory for replies containing private material.

## Local Codex capture

On startup a writable loopback dashboard checks the local Codex configuration for this MCP server. For a matching local MikroTik HTTP endpoint or a configured mikrotik-mcp stdio command, it registers four commands. With the Codex plugin CLI installed, new installations use the local **MikroTik MCP** plugin (`mikrotik-mcp@mikrotik-local`) with the project logo. The plugin supplies hooks only and uses the existing server connection. Its marketplace lives under `$CODEX_HOME/mikrotik-mcp-sessions/marketplace`. If the CLI is absent, the commands appear in user hooks (`~/.codex/hooks.json` by default).

Existing user hooks stay in place on startup. To migrate them, open **Sessions → Codex → Use named plugin** with the Codex CLI available. This verifies the plugin before removing the matching user commands. Other hooks and trust settings are preserved. Reopen Codex if the list has not refreshed and review the new source. Remote servers and separate container home directories cannot configure a desktop client.

1. Review the MikroTik hooks in Codex **Settings → Hooks** or run `/hooks` in the CLI. Codex requires approval before executing new hooks.
2. Start a new turn and call a MikroTik tool. In **Sessions → Codex**, select **Check status**. Listening indicates prompt receipt. Verified indicates a recorded tool call was matched. The timestamps show the last observed activity.
3. **Disable** removes these registrations and temporary turn files and prevents automatic setup on restart. **Enable capture** opts back in. Review changed definitions again in Codex.

`UserPromptSubmit` temporarily stores each new redacted prompt in a private local file keyed by conversation and turn. `PostToolUse` links it only through a matching MikroTik call ID in the local events database. `Stop` records the public final answer for the still-open binding. An explicit session finish takes precedence. Unmatched prompts are discarded on stop or interruption. A new prompt clears abandoned files older than one hour. Capture never reads earlier transcripts. Dashboard viewers can read recorded messages. Use `task_session` for intermediate updates and questions.

## Reusing discovered tools

The session keeps the names returned by successful `find_tools` calls and tracks which tools supplied parameters inline or through `describe_tool`. The current task's `prepare`, `resume` and `status` responses include `toolMemory`. Use a name from `ready` directly with `invoke_tool` when you have enough information. A name in `found` alone may still need a description. Optional arguments in the compact parameter list end in `?` before the type.

The server checks the current connection's catalog and reconstructs parameter hints on resume. Repeated searches and descriptions can reuse bounded, in-memory results on the same connection. No execution result is reused. Invocation still performs validation, authorization and any required approval.

## Dashboard

Open **Monitoring → Sessions**. Search titles, requests, summaries, devices, tools or IDs. Select a duration bar or timeline call to inspect an event. **Report** exports JSON with lifecycle notes and counts by tool and device. **Live Feed** opens the selected session with the normal feed filters available. **Reopen** makes completed work available for continuation. Paste **Copy resume prompt** in a connected client to bind it to that conversation.

Session titles and notes persist in the local events database. The dashboard shares them with its operators. Archive hides a session from recent results and automatic suggestions. Event deletion and retention also affect task metrics. Command counts represent attempted dispatches at the shared connector, including failed attempts. Captured command text follows body capture, redaction and size limits. Use the event output to verify outcomes.

HTTP authentication scopes resumption by subject and roles. Unauthenticated non-loopback HTTP connections get separate scopes. On a local server the MCP client name groups reconnects for convenience and is not an authentication mechanism. Keep the dashboard and MCP listeners private.
