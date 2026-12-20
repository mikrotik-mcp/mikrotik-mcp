---
title: "Command Explorer"
description: "Look up a CLI property or trace a command across RouterOS versions."
---

Open **RouterOS Intelligence → Command Explorer** (`#/command-explorer`). Look up a CLI property or trace a command across RouterOS versions.

![Command Explorer on the isolated sample dashboard](/screenshots/command-explorer.jpg)

Build an example path from left to right. Choose a menu and command, then select a property to search for its definition. **Trace history** sends the exact path to the history view. Copying an example copies only the lookup path.

Choose **CLI properties** to search field definitions by name, such as `allowed-address`. For **Command history**, enter an exact path such as `/interface/wireguard`. The release grid records command presence. An absent path can reflect missing packages or an incomplete command tree.

Open **Connections** on this page to verify the local Rosetta database and enable the Atlas tool module.
