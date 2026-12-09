---
title: "Partitions & Hardware Resources"
description: "Flash dual-boot partitions and USB/PCI/IRQ hardware inventory (`/partitions`, `/system resource usb|pci|irq`)."
---

## Tools

- [List RouterOS Flash Partitions](#list_partitions)
- [Activate RouterOS Boot Partition](#activate_partition)
- [Repartition RouterOS Flash](#repartition_flash)
- [Get USB, PCI & IRQ Hardware Resources](#get_system_hardware_resources)

## list_partitions

**List RouterOS Flash Partitions** · Risk: **read**

Lists RouterOS dual-boot flash partitions (`/partitions print detail`) — active/running partition, fallback-to, version, and size.

No tool-specific parameters.

## activate_partition

**Activate RouterOS Boot Partition** · Risk: **write-idempotent**

Marks a flash partition as active for the next reboot (`/partitions activate <name>`) or copies the active partition to another partition when `copy_from` is specified.

| Parameter   | Required | Definition                                                                                       |
| ----------- | -------- | ------------------------------------------------------------------------------------------------ |
| `name`      | Yes      | Target partition name, e.g. 'part1' `{"type":"string"}`                                          |
| `copy_from` | No       | If set, runs `/partitions copy-to <name> from=<copy_from>` before activating `{"type":"string"}` |

## repartition_flash

**Repartition RouterOS Flash** · Risk: **destructive**

Splits or merges RouterOS flash into `partitions` count (`/partitions repartition partitions=<n>`). Destructive operation requiring a reboot — always back up configuration first.

| Parameter    | Required | Definition                                                                            |
| ------------ | -------- | ------------------------------------------------------------------------------------- |
| `partitions` | Yes      | Desired number of flash partitions (1-8) `{"type":"integer","minimum":1,"maximum":8}` |

## get_system_hardware_resources

**Get USB, PCI & IRQ Hardware Resources** · Risk: **read**

Reads low-level hardware inventory and interrupt distribution: `/system resource usb print detail`, `/system resource pci print detail`, and `/system resource irq print`.

| Parameter | Required | Definition                                                                                                      |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `section` | Yes      | Hardware section to inspect (default: all) `{"default":"all","type":"string","enum":["all","usb","pci","irq"]}` |
