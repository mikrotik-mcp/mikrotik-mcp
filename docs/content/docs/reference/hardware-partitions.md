---
title: "Partitions & Hardware Resources"
description: "Flash dual-boot partitions and USB/PCI/IRQ hardware inventory (`/partitions`, `/system resource usb|pci|irq`)."
---

## Tools

- [List RouterOS Flash Partitions](#list_partitions)
- [Activate RouterOS Boot Partition](#activate_partition)
- [Repartition RouterOS Flash](#repartition_flash)
- [Get USB, PCI & IRQ Hardware Resources](#get_system_hardware_resources)
- [Request one model-specific RouterBOARD maintenance operation](#maintain_routerboard_state)

## list_partitions

**List RouterOS Flash Partitions** · Risk: **read**

Lists RouterOS dual-boot flash partitions (`/partitions print detail`) — active/running partition, fallback-to, version, and size.

No tool-specific parameters.

## activate_partition

**Activate RouterOS Boot Partition** · Risk: **dangerous**

Select a boot partition for the next reboot. Optional copy_from must name the currently running partition. Copying erases the destination and replaces it with the running OS and configuration before activation. Verify a separate backup before confirming an overwrite.

| Parameter           | Required | Definition                                                                                                                                                                        |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`              | Yes      | Target partition name `{"type":"string","minLength":1}`                                                                                                                           |
| `copy_from`         | No       | Expected running partition name `{"type":"string","minLength":1}`                                                                                                                 |
| `confirm_overwrite` | No       | Repeat the destination name to erase it when copying. `{"type":"string"}`                                                                                                         |
| `reason`            | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## repartition_flash

**Repartition RouterOS Flash** · Risk: **destructive**

Splits or merges RouterOS flash into `partitions` count (`/partitions repartition partitions=<n>`). Reformats storage, keeps only the active partition and reboots the router. Verify a separate backup first.

| Parameter    | Required | Definition                                                                            |
| ------------ | -------- | ------------------------------------------------------------------------------------- |
| `partitions` | Yes      | Desired number of flash partitions (1-8) `{"type":"integer","minimum":1,"maximum":8}` |

## get_system_hardware_resources

**Get USB, PCI & IRQ Hardware Resources** · Risk: **read**

Reads low-level hardware inventory and interrupt distribution: `/system resource usb print detail`, `/system resource pci print detail`, and `/system resource irq print`.

| Parameter | Required | Definition                                                                                                      |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `section` | No       | Hardware section to inspect (default: all) `{"default":"all","type":"string","enum":["all","usb","pci","irq"]}` |

## maintain_routerboard_state

**Request one model-specific RouterBOARD maintenance operation** · Risk: **dangerous**

Save configuration to or restore from a non-running partition by name, reset one 60 GHz interface by ID, or flush the entire unicast FDB on a supporting switch. No support fallback. Review interruption and overwrite risk, verify a separate backup and recovery path before confirming. Omit confirm_target to preview.

| Parameter           | Required | Definition                                                                                                                                                                        |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`            | Yes      | `{"type":"string","enum":["save-config-to","restore-config-from","reset-configuration","flush"]}`                                                                                 |
| `partition`         | No       | `{"type":"string","pattern":"^[A-Za-z][A-Za-z0-9_-]{0,40}$"}`                                                                                                                     |
| `id`                | No       | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `confirm_target`    | No       | `{"type":"string"}`                                                                                                                                                               |
| `recovery_verified` | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `reason`            | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
