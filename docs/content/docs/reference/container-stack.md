---
title: "Container Lifecycle"
description: "The steps around the basic container tools: read container logs, upgrade an image and keep the data in its mounts, and deploy several containers from one description."
---

## Tools

- [Check or remove one temporary container migration resource](#cleanup_migration_resource)
- [Preview container cleanup dependencies](#preview_container_cleanup)
- [Checksum a staged container archive range](#checksum_container_archive)
- [Read Container Logs](#get_container_logs)
- [Upgrade a Container's Image](#upgrade_container_image)
- [Deploy Containers From One Description](#deploy_container_stack)

## cleanup_migration_resource

**Check or remove one temporary container migration resource** · Risk: **destructive**

RouterOS 7.21+ with mountlists. Preview by default. Remove one mount definition, VETH or empty tmpfs by stable ID, exact name and matching mcp-migration:<tag> comment. Check consumers again during removal. Stop and remove the helper first. Disable selected schedules with disable_scheduler. Literal checks cannot detect computed script references. Never formats storage or removes host files.

| Parameter        | Required | Definition                                                                                                                      |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `kind`           | Yes      | `{"type":"string","enum":["mount","veth","tmpfs"]}`                                                                             |
| `id`             | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                               |
| `name`           | Yes      | Exact mount list, VETH name or tmpfs slot `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$"}`                     |
| `tag`            | Yes      | The suffix of the mcp-migration:<tag> comment set at creation `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$"}` |
| `confirm_target` | No       | Omit to preview. To remove repeat the exact confirmation from the preview. `{"type":"string"}`                                  |

## preview_container_cleanup

**Preview container cleanup dependencies** · Risk: **read**

Before start_container or cleanup, inspect one exact helper name, storage, VETH, explicit mount lists and possible script, scheduler and logging references. Use add_container with mountlists and start_on_boot=false. Compare expected_mount_ids before starting. Use cleanup_migration_resource for tagged temporary resources. Show stop, per-container and separately approved global layer changes and archive removal scope. No writes. References are literal hints, not proof of exclusive use.

| Parameter            | Required | Definition                                                                                                                                                              |
| -------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`               | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$"}`                                                                                                       |
| `expected_mount_ids` | No       | All expected named mount IDs, including every entry of each list `{"minItems":1,"maxItems":100,"type":"array","items":{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}}` |
| `file`               | No       | `{"type":"string","maxLength":240,"pattern":"^(?:[\\w-][\\w.-]*\\/)*[\\w-][\\w.-]*\\.(?:tar(?:\\.gz\|\\.xz\|\\.zst)?\|tgz)$"}`                                          |
| `layer_dir`          | No       | `{"type":"string","minLength":1}`                                                                                                                                       |
| `global_layer_dir`   | No       | `{"type":"string","minLength":1}`                                                                                                                                       |

## checksum_container_archive

**Checksum a staged container archive range** · Risk: **read**

Read only a SHA-512 checksum and byte count for a bounded binary range on RouterOS. No file contents transferred. A sampled range does not verify the whole image.

| Parameter | Required | Definition                                                                                                                     |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `file`    | Yes      | `{"type":"string","maxLength":240,"pattern":"^(?:[\\w-][\\w.-]*\\/)*[\\w-][\\w.-]*\\.(?:tar(?:\\.gz\|\\.xz\|\\.zst)?\|tgz)$"}` |
| `offset`  | No       | `{"default":0,"type":"integer","minimum":0,"maximum":2147483647}`                                                              |
| `bytes`   | No       | `{"default":32768,"type":"integer","minimum":1,"maximum":32768}`                                                               |

## get_container_logs

**Read Container Logs** · Risk: **read**

Reads what containers wrote to the RouterOS log. A container's output reaches the log only when it was created or updated with `logging=yes`; the lines carry the `container` topic. Use it to see why a container stops, restarts or fails to start. `contains` keeps only the lines with that text (for example an error word or a process name), and `lines` limits the answer to the newest lines. RouterOS does not tag a line with the container's name, so with several logging containers the lines are mixed; filter with `contains`. Returns the newest matching lines, or says that there are none and why that may be.

| Parameter  | Required | Definition                                                        |
| ---------- | -------- | ----------------------------------------------------------------- |
| `contains` | No       | Keep only lines with this text `{"type":"string","maxLength":80}` |
| `lines`    | No       | `{"default":50,"type":"integer","minimum":1,"maximum":500}`       |

## upgrade_container_image

**Upgrade a Container's Image** · Risk: **write**

Pulls the newest image for an existing container and keeps its settings (`/container repull`). The container must be stopped; pass `stop=true` to stop it first. What survives: everything in the container's MOUNTS, its env list and its settings. What is LOST: files the container wrote inside its own root directory, because the image is unpacked again. So a container with no mount is refused unless you pass `accept_data_loss=true`. DEFAULTS TO A DRY RUN (`apply=false`) that shows the image, the mounts that protect data, and the steps. The pull runs in the background: check `get_container` until the status is `stopped`, then `start_container`. On a RouterOS version without `repull`, the tool says so and changes nothing.

| Parameter          | Required | Definition                                                                                                                                                                                     |
| ------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`             | Yes      | Container name `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$"}`                                                                                                               |
| `file`             | No       | Repull a staged local image archive instead of the remote image `{"type":"string","maxLength":240,"pattern":"^(?:[\\w-][\\w.-]*\\/)*[\\w-][\\w.-]*\\.(?:tar(?:\\.gz\|\\.xz\|\\.zst)?\|tgz)$"}` |
| `stop`             | No       | Stop the container first when it runs `{"default":false,"type":"boolean"}`                                                                                                                     |
| `accept_data_loss` | No       | Allow the upgrade of a container that has no mount `{"default":false,"type":"boolean"}`                                                                                                        |
| `apply`            | No       | false = show the plan; true = upgrade `{"default":false,"type":"boolean"}`                                                                                                                     |

## deploy_container_stack

**Deploy Containers From One Description** · Risk: **write**

Creates one or more containers from a single description, as a compose file does. For each service it creates the veth interface (and adds it to a bridge when you name one), an env list, the mounts, and the container itself with the image, in the right order. DEFAULTS TO A DRY RUN (`apply=false`) that returns every command, with env values hidden. Before it writes anything, every command is parsed on the router; if one is not valid for that RouterOS version, nothing is written. It picks the setting names the router knows (`envlists`/`mountlists`, or the older `envlist`/`mounts`). A service whose container name already exists is skipped, so the tool can be run again after a failure. It does NOT start the containers: the image is pulled in the background, so wait until `get_container` shows `stopped`, then `start_container`. The router must have the container package and container mode enabled (`get_routeros_container_guide`). It does not add firewall or NAT rules for the containers.

| Parameter  | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services` | Yes      | `{"minItems":1,"maxItems":12,"type":"array","items":{"type":"object","properties":{"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$","description":"Container name; also names its env list and mounts"},"image":{"description":"Registry image to pull. Supply exactly one of image or file.","type":"string","minLength":1},"file":{"description":"Local image archive already on the router, instead of image.","type":"string","maxLength":240,"pattern":"^(?:[\\w-][\\w.-]*\\/)*[\\w-][\\w.-]*\\.(?:tar(?:\\.gz\|\\.xz\|\\.zst)?\|tgz)$"},"veth":{"type":"object","properties":{"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$"},"address":{"type":"string","description":"Address with prefix, e.g. '172.20.0.2/24'"},"gateway":{"type":"string","description":"Gateway, e.g. '172.20.0.1'"},"bridge":{"description":"Add the veth as a port of this existing bridge","type":"string"}},"required":["name","address","gateway"],"description":"The container's network interface, created when it does not exist"},"env":{"default":{},"type":"object","propertyNames":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]{0,80}$"},"additionalProperties":{"type":"string"}},"mounts":{"default":[],"type":"array","items":{"type":"object","properties":{"name":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$","description":"Mount name (used by older RouterOS versions)"},"src":{"type":"string","minLength":1,"description":"Path on the router, e.g. '/usb1/pihole/etc'"},"dst":{"type":"string","minLength":1,"description":"Path in the container, e.g. '/etc/pihole'"}},"required":["name","src","dst"]}},"root_dir":{"description":"Where the image is unpacked, e.g. 'usb1/pihole/root'","type":"string"},"cmd":{"type":"string"},"logging":{"default":true,"type":"boolean"},"start_on_boot":{"default":true,"type":"boolean"}},"required":["name","veth"]}}` |
| `apply`    | No       | false = show the commands; true = create `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
