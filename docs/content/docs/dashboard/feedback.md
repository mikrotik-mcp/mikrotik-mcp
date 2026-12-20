---
title: "Feedback"
description: "Triage recurring reports about tools, missing parameters and workarounds."
---

![Feedback dashboard with synthetic lab data](/screenshots/feedback.jpg)

Open **MCP workspace → Feedback** to see all four columns of the board. Select a report title to open its details without leaving the board.

## Automatic raw CLI reports

Before `run_routeros_command` dispatches a fallback, MCP records a local **Missing tool** issue tagged `raw-fallback`. The report links to the call ID and device. Describe the missing capability in `fallback_reason` without including command arguments or credentials. Matching reports add a sighting to the same issue. There is no need to call `submit_feedback` again.

Rejected requests and syntax errors caught before dispatch do not create reports. A failure during execution keeps the report. If Feedback is disabled or the report cannot be saved, MCP refuses the raw command. GitHub publication remains a separate action.

## Read the statistics

The figures above the board cover **all reports**, even when a search, filter or page limits the visible cards. On a narrow screen, select **Show breakdown** to expand the charts.

- **Resolved** measures the share of reports marked Resolved. Reports marked Won’t fix remain in the total. **Awaiting resolution** combines Open and In progress. Active blockers are the blocker reports in those two columns.
- **Report mix** shows how many reports fall into each category or impact level. Switch between **Category** and **Impact**, then select a label to filter the board. Select it again to remove that filter.
- **Sightings** counts every occurrence, including repeats of an existing report. The bars compare the three most frequently reported operations by sightings. Select a named operation to filter its cards. **Filters** lists up to ten operations.

Use **Clear filters** to return to the whole board, or **Reset all filters** when the filters panel is open.

## Triage on the board

- Drag a card between **Open**, **In progress**, **Resolved** and **Won’t fix**. On a phone or with a keyboard, open the card’s three-dot menu and choose a move action. The board restores a card if saving its move fails.
- When all visible reports have one status, the board expands that column and keeps the other statuses available as drop targets. Use **+** in a column to file a report there.
- Select cards with their checkboxes, or select a column with its header checkbox. Dragging a selected card moves the visible selection together. Moving to **Resolved** requests a sync to Memory. Check the report for the saved resolution and sync result.
- The copy icon copies the troubleshooting prompt. Review it for sensitive information before sharing it.
- Search with terms like `kind:bug` or `tool:list_interfaces`. Open **Filters** to group by impact, category or router. Board pages show up to 100 reports. Advanced filters and grouping apply to the loaded page.

When feedback collection is disabled the API cannot accept a report. A saved workaround can be synced to knowledge memory when the integration is enabled. Check the tool schema and reproduce the smallest safe case before changing status. Review the fix against the reported input before marking a report resolved. Exclude credentials, device names and sensitive raw command output from examples.
