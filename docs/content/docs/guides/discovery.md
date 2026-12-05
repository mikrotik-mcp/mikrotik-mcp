---
title: "Neighbor discovery and topology"
description: "Find directly connected devices and onboard a neighbor from the topology dashboard."
---

Find MikroTik devices on the local network (by MAC, before they even have an IP),
visualise how they interconnect, and onboard new ones — all from MNDP (MikroTik
Neighbor Discovery Protocol) and `/ip neighbor`.

## Discover devices from a managed router

Select a connected router, then open **Network → Topology** or call `list_neighbors`.
The router reports identities, addresses and MACs from its neighbor cache. Open a
neighbor on the map to inspect it or prepare a device configuration. For a first
router on a segment without an IP address, obtain its MAC from the device label
or the Neighbors tab in WinBox and configure [MAC-Telnet](/docs/guides/transports).

## Neighbors / MNDP tools

The **Neighbors / MNDP** module (System & Ops) reads the device's own discovery
cache:

| Tool                              | Risk             | What it does                                                             |
| --------------------------------- | ---------------- | ------------------------------------------------------------------------ |
| `list_neighbors`                  | READ             | Directly-attached devices discovered via MNDP/CDP/LLDP (`/ip neighbor`). |
| `get_neighbor_discovery_settings` | READ             | Which interface-list/protocols participate.                              |
| `set_neighbor_discovery_settings` | WRITE_IDEMPOTENT | Tune discovery (controls what appears on the map).                       |

## The topology map (dashboard)

With the [observability dashboard](/docs/guides/observability) running, the **Network
topology** panel draws a live Layer-2 map built from each device's neighbour
cache:

- configured devices on an inner ring with **inline CPU/memory health**,
- discovered neighbours fanned around them — solid links between devices you
  manage, dashed links to **onboardable** neighbours (matched to nothing
  configured),
- click an onboardable neighbour for a ready-to-paste device-config stub, or
  **"Add to config →"** to open it pre-filled in [Config Studio](/docs/guides/config-studio).

A neighbour that matches a configured device (by MAC / IP / identity) folds into
that device node, yielding device↔device links — so the map shows your real
fabric, and expands itself as you discover more.

Served at `GET /api/topology`. The neighbour data is read over the SSH connection
the health probe already holds, so it adds no extra connections.
