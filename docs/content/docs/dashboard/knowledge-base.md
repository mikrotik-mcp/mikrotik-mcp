---
title: "Knowledge Base"
description: "Search RouterOS manuals, worked examples and warnings."
---

Open **RouterOS Intelligence → Knowledge Base** (`#/knowledge-base`). Search RouterOS manuals, worked examples and warnings.

![Knowledge Base on the isolated sample dashboard](/screenshots/knowledge-base.jpg)

Select a result in the left pane to open the full local article. Choose a segment below the reader toolbar to jump to a heading. **Focus on article** hides the list and **Show results** restores it without losing your place. On narrow screens the list moves above the article. For long articles, **Continue reading** appends the next part in place.

Try `WireGuard` or choose a suggested topic. Switch between **Manual**, **Examples** and **Warnings** to search the same words in each collection. All search terms must match. For an example, use **Read page** to see its context and **Show example** to return to the code. **Source** opens the published document. Review examples before running them.

RouterOS examples and tagged command blocks in the manual use the terminal's offline syntax highlighting. WireGuard configuration files keep their INI highlighting even inside a multiline `wg-import config-string` command. **Copy example** copies the original text, including indentation and line breaks. Highlighting does not run or validate commands on your router.

Rosetta connects automatically after [installation](/docs/dashboard/atlas#default-database). Without a database, choose a topic to prepare the MCP arguments. Open **Connections** to select a local file or enable the Atlas tool module.

## Daily updates

The bar under the topic shortcuts shows the installed Rosetta version, last check and number of newer stable releases. The server checks every 24 hours and installs the newest snapshot automatically. It catches up at startup if a check was missed. A custom file stays fixed.

Open **Changelog** to see the next check or retry time. Use the timeline and arrows to browse the 12 most recent stable Rosetta releases. Select a headline to read the details or **Expand all** to review the release. **Data & build** groups database statistics, CLI reference data and build information when present. Releases with only technical notes show them directly. Use **Full release notes** for the complete upstream entry, including text beyond the local preview.

For RouterOS firmware changes, use [Version Intelligence](/docs/dashboard/version-intelligence).

After an update, the panel shows how many releases were applied together and how many manual pages were added, edited or removed. Expand a category to see up to 30 titles. The comparison uses full article paths and checks titles, text and code against the previous snapshot. Moving an article to another path counts as a removal and an addition.
