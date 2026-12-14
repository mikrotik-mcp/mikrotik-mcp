---
title: "Feedback"
description: "Triage recurring reports about tools, missing parameters and workarounds."
---

![Feedback dashboard with synthetic lab data](/screenshots/feedback.jpg)

Open **MCP workspace → Feedback**. **Board** is the default view. **Queue** keeps the split list and reading pane. The resolution rate is the share of all reports marked **Resolved**. Repeat sightings of a report raise its occurrence count without creating a separate card.

## Triage on the board

- Drag a card between **Open**, **In progress**, **Resolved** and **Won’t fix**. On a phone or with a keyboard, open the card’s three-dot menu and choose a move action. The board restores a card if saving its move fails.
- When all visible reports have one status, the board expands that column and keeps the other statuses available as drop targets. Use **+** in a column to file a report there.
- Select cards with their checkboxes, or select a column with its header checkbox. Dragging a selected card moves the visible selection together. Moving to **Resolved** requests a sync to Memory. Check the report for the saved resolution and sync result.
- Click the title to read the report and its sightings. The copy icon copies the troubleshooting prompt. Review it for sensitive information before sharing it.
- Search with terms like `kind:bug` or `tool:list_interfaces`. Open **Filters** to group by impact, category or router. Board pages show up to 100 reports. Advanced filters and grouping apply to the loaded page.

When feedback collection is disabled the API cannot accept a report. A saved workaround can be synced to knowledge memory when the integration is enabled. Check the tool schema and reproduce the smallest safe case before changing status. Review the fix against the reported input before marking a report resolved. Exclude credentials, device names and sensitive raw command output from examples.
