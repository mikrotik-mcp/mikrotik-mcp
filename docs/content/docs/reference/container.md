---
title: "Containers"
description: "Shared container safety knowledge and exact-target OCI lifecycle (`/container`), global config (registry/tmpdir/RAM), named env lists, and volume mounts."
---

## Tools

- [Get RouterOS Container Guide](#get_routeros_container_guide)
- [Edit a shared container mount](#update_container_mount)
- [Run, signal, update or archive an existing container](#maintain_container)
- [Run a fixed diagnostic inside a container](#exec_container_command)
- [List Container VETH Interfaces](#list_veth_interfaces)
- [Create a Container VETH Interface](#create_veth_interface)
- [Remove Container VETH Interface](#remove_veth_interface)
- [List Containers](#list_containers)
- [Count Container Archive References](#count_container_file_references)
- [Get Container Detail](#get_container)
- [Add Container](#add_container)
- [Update Container](#update_container)
- [Start Container](#start_container)
- [Stop Container](#stop_container)
- [Restart Container](#restart_container)
- [Remove Container](#remove_container)
- [Get Container Global Config](#get_container_config)
- [Set Container Global Config](#set_container_config)
- [List Container Env Metadata](#list_container_envs)
- [Add Container Env Variable](#add_container_env)
- [Edit one container environment entry](#update_container_env)
- [Remove Container Env Variable](#remove_container_env)
- [List Container Mounts](#list_container_mounts)
- [Add Container Mount](#add_container_mount)
- [Remove Container Mount](#remove_container_mount)

## get_routeros_container_guide

**Get RouterOS Container Guide** · Risk: **read**

Read shared version-aware container knowledge: prerequisites, image compatibility, VETH isolation, lifecycle, secrets and troubleshooting. No device access. Use before auditing, deploying or changing containers.

| Parameter | Required | Definition                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `topic`   | No       | `{"default":"all","type":"string","enum":["all","prerequisites","images","networking","lifecycle","security","troubleshooting"]}` |

## update_container_mount

**Edit a shared container mount** · Risk: **dangerous**

Edit only the mode, disabled flag or comment of one mount by ID. Review all consumers and any need for restarts first. Does not change source or destination paths or restart a container.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | Yes      | `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`                                                                                                                                 |
| `mode`           | No       | `{"type":"string","enum":["ro","rw","ro,noexec","rw,noexec"]}`                                                                                                                    |
| `disabled`       | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`        | No       | `{"type":"string","maxLength":512}`                                                                                                                                               |
| `unset`          | No       | `{"maxItems":1,"type":"array","items":{"type":"string","const":"comment"}}`                                                                                                       |
| `confirm_target` | Yes      | Repeat the selected mount ID. `{"type":"string"}`                                                                                                                                 |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## maintain_container

**Run, signal, update or archive an existing container** · Risk: **dangerous**

Operate on a trusted container by fresh ID. Run starts a stopped container with existing image settings detached. Kill signals a running container (default 15-SIGTERM). Other signals can suspend it, terminate it immediately or cause a core dump. Update uses the configured source. Save writes a new root .tar archive without root changes by default. Explicit commit includes root files, settings and potentially sensitive environment values. Keep archives private. Verify storage, image trust and recovery. No command, entrypoint, TTY or user overrides.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | Yes      | `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `action`         | Yes      | `{"type":"string","enum":["run","kill","update","save"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `signal`         | No       | For kill only. Append this exact signal to confirm_target when supplied. `{"type":"string","enum":["1-SIGHUP","2-SIGINT","3-SIGQUIT","4-SIGILL","5-SIGTRAP","6-SIGABTR","7-SIGBUS","8-SIGFPE","9-SIGKILL","10-SIGUSR1","11-SIGSEGV","12-SIGUSR2","13-SIGPIPE","14-SIGALRM","15-SIGTERM","16-SIGSTKFLT","17-SIGCHLD","18-SIGCONT","19-SIGSTOP","20-SIGTSTP","21-SIGTTIN","22-SIGTTOU","23-SIGURG","24-SIGXCPU","25-SIGXFSZ","26-SIGVTALRM","27-SIGPROF","28-SIGWINCH","29-SIGIO","30-SIGPWR","31-SIGSYS"]}` |
| `archive`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.tar$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `image_name`     | No       | Image name for save, optionally including a tag. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[A-Za-z0-9][A-Za-z0-9._:/-]*$"}`                                                                                                                                                                                                                                                                                                                                                              |
| `commit`         | No       | For save, include the root filesystem and settings. May expose secrets in the archive. `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                |
| `confirm_target` | Yes      | Repeat action and ID, append any explicit kill signal. For save append the archive, optional image name and the word commit if true. Separate with spaces. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                             |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                          |

## exec_container_command

**Run a fixed diagnostic inside a container** · Risk: **dangerous**

Run one fixed diagnostic inside one confirmed running container by exact ID, name or tag. Use trusted images only. The memory diagnostic requires sh and awk. It reads cgroup usage, limit, anonymous and file bytes plus up to 32 procfs PID/RSS pairs, excluding command lines, environment and raw file contents. Missing counters are unavailable. tls_peer checks one approved HTTPS host in 5 seconds using sh, timeout, awk and OpenSSL with hostname and chain verification. Returns public subject, issuer and validity only. Other choices use no-sh for uptime, architecture, UTC, TCP listeners or disk space. No caller-supplied shell commands.

| Parameter    | Required | Definition                                                                                                                                                                                                                                                                               |
| ------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`                                                                                                                                                                                    |
| `name`       | No       | Exact unique container name `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `tag`        | No       | Exact unique image tag, not a regex; prefer id when images are shared `{"type":"string","minLength":1}`                                                                                                                                                                                  |
| `diagnostic` | Yes      | `{"type":"string","enum":["uptime","architecture","utc","storage","listeners","memory","tls_peer"]}`                                                                                                                                                                                     |
| `host`       | No       | Approved DNS hostname for tls_peer only, HTTPS port 443. `{"type":"string","maxLength":253,"allOf":[{"pattern":"^(?=.{1,253}\\.?$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[-0-9a-zA-Z]{0,61}[0-9a-zA-Z])?)*\\.?$"},{"pattern":"^[a-z0-9.-]+\\.[a-z]{2,63}$"}]}` |
| `confirm`    | Yes      | `{"type":"boolean"}`                                                                                                                                                                                                                                                                     |
| `reason`     | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                        |

## list_veth_interfaces

**List Container VETH Interfaces** · Risk: **read**

List virtual Ethernet interfaces for containers (/interface veth), including container-side IP addresses and the IPv4 gateway. Supply an exact name and detail=true for MACs, IPv6 gateway and running state.

| Parameter  | Required | Definition                                                          |
| ---------- | -------- | ------------------------------------------------------------------- |
| `show_ids` | No       | Show stable IDs for cleanup_migration_resource `{"type":"boolean"}` |
| `name`     | No       | Exact VETH interface name `{"type":"string","minLength":1}`         |
| `detail`   | No       | `{"default":false,"type":"boolean"}`                                |

## create_veth_interface

**Create a Container VETH Interface** · Risk: **write**

Create a standalone virtual Ethernet interface (/interface veth add) with optional static container-side IP addresses and optional default gateways. Use add_bridge_port to attach it to an existing bridge.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dhcp`                  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `mac_address`           | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `container_mac_address` | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `name`                  | Yes      | VETH interface name (no whitespace, e.g. 'veth1') `{"type":"string","pattern":"^\\S+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `address`               | No       | Container IP with prefix, or a list of IPv4/IPv6 addresses with prefixes `{"anyOf":[{"anyOf":[{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"},{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}]},{"minItems":1,"type":"array","items":{"anyOf":[{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"},{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}]}}]}` |
| `gateway`               | No       | IPv4 gateway inside the container `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `gateway6`              | No       | IPv6 gateway inside the container `{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `comment`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## remove_veth_interface

**Remove Container VETH Interface** · Risk: **destructive**

Remove one VETH interface by exact name after its container has been removed. Verifies that no container uses the interface and checks its absence after removal.

| Parameter | Required | Definition                                                  |
| --------- | -------- | ----------------------------------------------------------- |
| `name`    | Yes      | Exact VETH interface name `{"type":"string","minLength":1}` |

## list_containers

**List Containers** · Risk: **read**

Discover container .ids, exact names/tags and lifecycle status/flags. Pull/start/stop are asynchronous; running is not application health. Sensitive env/command/config fields are masked. Use get_routeros_container_guide before changes.

| Parameter       | Required | Definition                                                                                            |
| --------------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `terse`         | No       | Return redacted native terse layout for the first 100 matches, capped at 16 KiB. `{"type":"boolean"}` |
| `name_filter`   | No       | RouterOS name regex, escaped as a command value `{"type":"string"}`                                   |
| `tag_filter`    | No       | `{"type":"string"}`                                                                                   |
| `flag_filter`   | No       | Exact lifecycle flag on newer RouterOS versions `{"type":"string","enum":["running","stopped"]}`      |
| `status_filter` | No       | Legacy status regex; newer releases may expose flags instead `{"type":"string"}`                      |
| `detail`        | No       | `{"default":false,"type":"boolean"}`                                                                  |

## count_container_file_references

**Count Container Archive References** · Risk: **read**

Count containers whose file property exactly matches a RouterOS archive path (/container print count-only where file=...). A zero count does not rule out script or scheduler references.

| Parameter | Required | Definition                                                                             |
| --------- | -------- | -------------------------------------------------------------------------------------- |
| `file`    | Yes      | Exact RouterOS archive path including storage prefix `{"type":"string","minLength":1}` |

## get_container

**Get Container Detail** · Risk: **read**

Read one exact, unique container by stable id, name or exact tag; rejects ambiguity. Sensitive env, command and image-config fields are masked. Missing state is unknown, not stopped.

| Parameter        | Required | Definition                                                                                                                                                                                                 |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`                                                                                                      |
| `name`           | No       | Exact unique container name `{"type":"string","minLength":1}`                                                                                                                                              |
| `tag`            | No       | Exact unique image tag, not a regex; prefer id when images are shared `{"type":"string","minLength":1}`                                                                                                    |
| `runtime_fields` | No       | Read individual lifecycle, image, mount, resource and network properties, including defaults omitted from print detail. Unavailable properties are marked explicitly. `{"default":false,"type":"boolean"}` |

## add_container

**Add Container** · Risk: **write**

Create one container after approved prerequisite, image/storage and network review. Requires exactly one image source, a unique name, VETH and dedicated root_dir. No package installation, device-mode, NAT or firewall changes are implicit. Use supported image-save archives; no blanket single-layer restriction. Explicit legacy envlist/mounts aliases are available; inspect target syntax before writing. Returns a pending extraction request, not a healthy deployment; poll before starting.

| Parameter                    | Required | Definition                                                                                            |
| ---------------------------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `domain_name`                | No       | `{"type":"string","minLength":1}`                                                                     |
| `hosts`                      | No       | Container host entries in host=ip format `{"type":"string","minLength":1}`                            |
| `tmpfs`                      | No       | Temporary mounts in size@dir format, e.g. 64M@/tmp `{"type":"string","minLength":1}`                  |
| `ignore_remote_image_change` | No       | `{"type":"boolean"}`                                                                                  |
| `healthcheck_cmd`            | No       | Override the image healthcheck command. Use only a trusted command. `{"type":"string","minLength":1}` |
| `shell`                      | No       | Container shell override used when running commands `{"type":"string","minLength":1}`                 |
| `labels`                     | No       | RouterOS key=value container labels, without secrets `{"type":"string","minLength":1}`                |
| `restart_policy`             | No       | `{"type":"string","enum":["no","on-failure","always"]}`                                               |
| `restart_interval`           | No       | `{"type":"string","minLength":1}`                                                                     |
| `restart_max_count`          | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                 |
| `healthcheck_interval`       | No       | `{"type":"string","minLength":1}`                                                                     |
| `healthcheck_retries`        | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                      |
| `healthcheck_timeout`        | No       | `{"type":"string","minLength":1}`                                                                     |
| `healthcheck_start_interval` | No       | `{"type":"string","minLength":1}`                                                                     |
| `healthcheck_start_period`   | No       | `{"type":"string","minLength":1}`                                                                     |
| `stop_on_unhealthy`          | No       | `{"type":"boolean"}`                                                                                  |
| `shm_size`                   | No       | `{"type":"string","minLength":1}`                                                                     |
| `swap_max`                   | No       | `{"type":"string","minLength":1}`                                                                     |
| `check_certificate`          | No       | `{"type":"boolean"}`                                                                                  |
| `stop_time`                  | No       | `{"type":"string","minLength":1}`                                                                     |
| `interface`                  | Yes      | Previously configured VETH `{"type":"string","minLength":1}`                                          |
| `layer_dir`                  | No       | Layer directory for this container only `{"type":"string","minLength":1}`                             |
| `root_dir`                   | Yes      | Dedicated root path on verified storage `{"type":"string","minLength":1}`                             |
| `env`                        | No       | Sensitive inline environment; verify support on the target `{"type":"string"}`                        |
| `envlists`                   | No       | Current CLI named environment lists `{"type":"string"}`                                               |
| `envlist`                    | No       | Legacy singular envlist; exclusive with envlists `{"type":"string"}`                                  |
| `mount`                      | No       | Inline mount expression supported by the target; not Docker syntax `{"type":"string"}`                |
| `mountlists`                 | No       | Current CLI named mount lists `{"type":"string"}`                                                     |
| `mounts`                     | No       | Legacy mounts reference; exclusive with mountlists `{"type":"string"}`                                |
| `cmd`                        | No       | Command override; may contain secrets `{"type":"string"}`                                             |
| `entrypoint`                 | No       | Entrypoint override; may contain secrets `{"type":"string"}`                                          |
| `workdir`                    | No       | `{"type":"string"}`                                                                                   |
| `hostname`                   | No       | `{"type":"string"}`                                                                                   |
| `dns`                        | No       | `{"type":"string"}`                                                                                   |
| `user`                       | No       | `{"type":"string"}`                                                                                   |
| `stop_signal`                | No       | `{"type":"string"}`                                                                                   |
| `devices`                    | No       | Device passthrough; extra privilege requires explicit review `{"type":"string"}`                      |
| `cpu_list`                   | No       | `{"type":"string"}`                                                                                   |
| `memory_high`                | No       | Soft memory pressure threshold, not a hard cap `{"type":"string"}`                                    |
| `memory_max`                 | No       | Hard memory limit only where supported; can terminate processes `{"type":"string"}`                   |
| `logging`                    | No       | `{"type":"boolean"}`                                                                                  |
| `start_on_boot`              | No       | `{"type":"boolean"}`                                                                                  |
| `comment`                    | No       | `{"type":"string"}`                                                                                   |
| `name`                       | Yes      | Unique name for read-back and ambiguous-write recovery `{"type":"string","minLength":1}`              |
| `remote_image`               | No       | Reviewed architecture-compatible image with pinned version/digest `{"type":"string","minLength":1}`   |
| `file`                       | No       | Uploaded Docker/Podman saved image archive supported by the target `{"type":"string","minLength":1}`  |

## update_container

**Update Container** · Risk: **write-idempotent**

Update exactly one container. Runtime settings require positive fully-stopped evidence. RouterOS accepts logging, comment and start_on_boot on a running container and may restart it when applying the change. Check lifecycle and application health afterwards. Named env/mount lists can affect other consumers.

| Parameter                    | Required | Definition                                                                                              |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `domain_name`                | No       | `{"type":"string","minLength":1}`                                                                       |
| `hosts`                      | No       | Container host entries in host=ip format `{"type":"string","minLength":1}`                              |
| `tmpfs`                      | No       | Temporary mounts in size@dir format, e.g. 64M@/tmp `{"type":"string","minLength":1}`                    |
| `ignore_remote_image_change` | No       | `{"type":"boolean"}`                                                                                    |
| `healthcheck_cmd`            | No       | Override the image healthcheck command. Use only a trusted command. `{"type":"string","minLength":1}`   |
| `shell`                      | No       | Container shell override used when running commands `{"type":"string","minLength":1}`                   |
| `labels`                     | No       | RouterOS key=value container labels, without secrets `{"type":"string","minLength":1}`                  |
| `restart_policy`             | No       | `{"type":"string","enum":["no","on-failure","always"]}`                                                 |
| `restart_interval`           | No       | `{"type":"string","minLength":1}`                                                                       |
| `restart_max_count`          | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                   |
| `healthcheck_interval`       | No       | `{"type":"string","minLength":1}`                                                                       |
| `healthcheck_retries`        | No       | `{"type":"integer","minimum":1,"maximum":65535}`                                                        |
| `healthcheck_timeout`        | No       | `{"type":"string","minLength":1}`                                                                       |
| `healthcheck_start_interval` | No       | `{"type":"string","minLength":1}`                                                                       |
| `healthcheck_start_period`   | No       | `{"type":"string","minLength":1}`                                                                       |
| `stop_on_unhealthy`          | No       | `{"type":"boolean"}`                                                                                    |
| `shm_size`                   | No       | `{"type":"string","minLength":1}`                                                                       |
| `swap_max`                   | No       | `{"type":"string","minLength":1}`                                                                       |
| `check_certificate`          | No       | `{"type":"boolean"}`                                                                                    |
| `stop_time`                  | No       | `{"type":"string","minLength":1}`                                                                       |
| `id`                         | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`   |
| `name`                       | No       | Exact unique container name `{"type":"string","minLength":1}`                                           |
| `tag`                        | No       | Exact unique image tag, not a regex; prefer id when images are shared `{"type":"string","minLength":1}` |
| `interface`                  | No       | VETH interface(s); verify target syntax and image interface names `{"type":"string","minLength":1}`     |
| `layer_dir`                  | No       | Layer directory for this container only `{"type":"string","minLength":1}`                               |
| `root_dir`                   | No       | Dedicated root path on appropriate storage, not internal flash `{"type":"string","minLength":1}`        |
| `env`                        | No       | Sensitive inline environment; verify support on the target `{"type":"string"}`                          |
| `envlists`                   | No       | Current CLI named environment lists `{"type":"string"}`                                                 |
| `envlist`                    | No       | Legacy singular envlist; exclusive with envlists `{"type":"string"}`                                    |
| `mount`                      | No       | Inline mount expression supported by the target; not Docker syntax `{"type":"string"}`                  |
| `mountlists`                 | No       | Current CLI named mount lists `{"type":"string"}`                                                       |
| `mounts`                     | No       | Legacy mounts reference; exclusive with mountlists `{"type":"string"}`                                  |
| `cmd`                        | No       | Command override; may contain secrets `{"type":"string"}`                                               |
| `entrypoint`                 | No       | Entrypoint override; may contain secrets `{"type":"string"}`                                            |
| `workdir`                    | No       | `{"type":"string"}`                                                                                     |
| `hostname`                   | No       | `{"type":"string"}`                                                                                     |
| `dns`                        | No       | `{"type":"string"}`                                                                                     |
| `user`                       | No       | `{"type":"string"}`                                                                                     |
| `stop_signal`                | No       | `{"type":"string"}`                                                                                     |
| `devices`                    | No       | Device passthrough; extra privilege requires explicit review `{"type":"string"}`                        |
| `cpu_list`                   | No       | `{"type":"string"}`                                                                                     |
| `memory_high`                | No       | Soft memory pressure threshold, not a hard cap `{"type":"string"}`                                      |
| `memory_max`                 | No       | Hard memory limit only where supported; can terminate processes `{"type":"string"}`                     |
| `logging`                    | No       | `{"type":"boolean"}`                                                                                    |
| `start_on_boot`              | No       | `{"type":"boolean"}`                                                                                    |
| `comment`                    | No       | `{"type":"string"}`                                                                                     |

## start_container

**Start Container** · Risk: **write**

start exactly one container by stable id, exact unique name or tag. Start requires positive stopped evidence. Asynchronous: inspect state with bounded polling; accepted does not mean healthy/completed.

| Parameter | Required | Definition                                                                                              |
| --------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `id`      | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`   |
| `name`    | No       | Exact unique container name `{"type":"string","minLength":1}`                                           |
| `tag`     | No       | Exact unique image tag, not a regex; prefer id when images are shared `{"type":"string","minLength":1}` |

## stop_container

**Stop Container** · Risk: **write**

stop exactly one container by stable id, exact unique name or tag. Start requires positive stopped evidence. Asynchronous: inspect state with bounded polling; accepted does not mean healthy/completed.

| Parameter | Required | Definition                                                                                              |
| --------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `id`      | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`   |
| `name`    | No       | Exact unique container name `{"type":"string","minLength":1}`                                           |
| `tag`     | No       | Exact unique image tag, not a regex; prefer id when images are shared `{"type":"string","minLength":1}` |

## restart_container

**Restart Container** · Risk: **write**

restart exactly one container by stable id, exact unique name or tag. Start requires positive stopped evidence. Asynchronous: inspect state with bounded polling; accepted does not mean healthy/completed.

| Parameter | Required | Definition                                                                                              |
| --------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `id`      | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`   |
| `name`    | No       | Exact unique container name `{"type":"string","minLength":1}`                                           |
| `tag`     | No       | Exact unique image tag, not a regex; prefer id when images are shared `{"type":"string","minLength":1}` |

## remove_container

**Remove Container** · Risk: **destructive**

Remove exactly one container after confirming it is stopped or its image extraction has failed. Back up application data first; do not assume root-dir survives removal. Does not separately delete volumes/layers. Verify absence; never blindly retry an ambiguous write.

| Parameter | Required | Definition                                                                                              |
| --------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `id`      | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}`   |
| `name`    | No       | Exact unique container name `{"type":"string","minLength":1}`                                           |
| `tag`     | No       | Exact unique image tag, not a regex; prefer id when images are shared `{"type":"string","minLength":1}` |

## get_container_config

**Get Container Global Config** · Risk: **read**

Read registry, extraction storage and memory settings. Registry credentials are masked. Settings are router-wide and may affect every container.

No tool-specific parameters.

## set_container_config

**Set Container Global Config** · Risk: **write-idempotent**

Update router-wide registry/extraction/storage/memory settings and read back. Use verified storage and HTTPS registry; may affect other workloads. memory_high is a soft threshold. ram_high is a compatibility input alias for the same RouterOS memory-high property.

| Parameter      | Required | Definition                                                                  |
| -------------- | -------- | --------------------------------------------------------------------------- |
| `memory_max`   | No       | `{"type":"string","minLength":1}`                                           |
| `swap_max`     | No       | `{"type":"string","minLength":1}`                                           |
| `registry_url` | No       | `{"type":"string"}`                                                         |
| `tmpdir`       | No       | `{"type":"string"}`                                                         |
| `layer_dir`    | No       | `{"type":"string"}`                                                         |
| `memory_high`  | No       | `{"type":"string"}`                                                         |
| `ram_high`     | No       | Deprecated alias of memory_high; never sent as ram-high `{"type":"string"}` |
| `username`     | No       | `{"type":"string"}`                                                         |
| `password`     | No       | `{"type":"string"}`                                                         |

## list_container_envs

**List Container Env Metadata** · Risk: **read**

List environment .ids, list names and keys WITHOUT retrieving values. Treat every value as potentially secret. Shared lists may have multiple container consumers.

| Parameter     | Required | Definition                          |
| ------------- | -------- | ----------------------------------- |
| `list_filter` | No       | Exact list name `{"type":"string"}` |

## add_container_env

**Add Container Env Variable** · Risk: **write**

Add a sensitive value to a named env list. Current CLI groups by list; check target syntax. Review all consumers before changing a shared list. Existing running containers may need an approved stop/start; no implicit restart.

| Parameter | Required | Definition                        |
| --------- | -------- | --------------------------------- |
| `list`    | Yes      | `{"type":"string","minLength":1}` |
| `key`     | Yes      | `{"type":"string","minLength":1}` |
| `value`   | Yes      | `{"type":"string"}`               |

## update_container_env

**Edit one container environment entry** · Risk: **destructive**

Edit one environment variable selected by stable ID or unique list and key. Treat values as secrets. Confirm all consumers of the shared list. Optional move or rename requires both new_list and new_key. No implicit restart or value read-back.

| Parameter  | Required | Definition                                                                                            |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `id`       | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}` |
| `list`     | No       | `{"type":"string","minLength":1}`                                                                     |
| `key`      | No       | `{"type":"string","minLength":1}`                                                                     |
| `new_list` | No       | `{"type":"string","minLength":1}`                                                                     |
| `new_key`  | No       | `{"type":"string","minLength":1}`                                                                     |
| `value`    | No       | `{"type":"string"}`                                                                                   |
| `disabled` | No       | `{"type":"boolean"}`                                                                                  |
| `comment`  | No       | `{"type":"string"}`                                                                                   |
| `unset`    | No       | `{"maxItems":1,"type":"array","items":{"type":"string","const":"comment"}}`                           |
| `confirm`  | Yes      | `{"type":"boolean"}`                                                                                  |

## remove_container_env

**Remove Container Env Variable** · Risk: **destructive**

Remove one env entry by stable id OR exact list+key. Reject duplicates/unreadable selection. Review containers consuming this list first; no implicit restart.

| Parameter | Required | Definition                                                                                            |
| --------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `id`      | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}` |
| `list`    | No       | `{"type":"string","minLength":1}`                                                                     |
| `key`     | No       | `{"type":"string","minLength":1}`                                                                     |

## list_container_mounts

**List Container Mounts** · Risk: **read**

Read mount metadata. Current CLI groups by list; legacy CLI may use name. No application files are read. A list can contain several mounts.

| Parameter     | Required | Definition                                                          |
| ------------- | -------- | ------------------------------------------------------------------- |
| `show_ids`    | No       | Show stable IDs for cleanup_migration_resource `{"type":"boolean"}` |
| `list_filter` | No       | `{"type":"string","minLength":1}`                                   |
| `name_filter` | No       | Legacy exact name filter `{"type":"string","minLength":1}`          |

## add_container_mount

**Add Container Mount** · Risk: **write**

Add a persistent mount using current list= OR legacy name=, never both. Verify target syntax first. Use appropriate storage; a missing source may be populated from the image. Review consumers; this neither formats storage nor restarts containers.

| Parameter | Required | Definition                                                                                                                                    |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `list`    | No       | Current CLI mount-list name `{"type":"string","minLength":1}`                                                                                 |
| `name`    | No       | Legacy CLI mount name; do not use for current list syntax `{"type":"string","minLength":1}`                                                   |
| `comment` | No       | Use mcp-migration:<tag> on temporary mounts, VETHs and tmpfs disks for scoped cleanup. `{"type":"string","maxLength":512}`                    |
| `src`     | Yes      | `{"type":"string","minLength":1}`                                                                                                             |
| `dst`     | Yes      | `{"type":"string","minLength":1}`                                                                                                             |
| `mode`    | No       | Mount access mode on supported RouterOS versions. Use ro for read-only access. `{"type":"string","enum":["ro","rw","ro,noexec","rw,noexec"]}` |

## remove_container_mount

**Remove Container Mount** · Risk: **destructive**

Remove one mount definition by stable id or unique list/name, optionally narrowed by src/dst. Rejects multi-entry lists. Review shared consumers first; no host files are deleted by this tool.

| Parameter | Required | Definition                                                                                            |
| --------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `id`      | No       | Stable .id from fresh discovery; never a row number `{"type":"string","pattern":"^\\*[\\da-fA-F]+$"}` |
| `list`    | No       | `{"type":"string","minLength":1}`                                                                     |
| `name`    | No       | `{"type":"string","minLength":1}`                                                                     |
| `src`     | No       | `{"type":"string","minLength":1}`                                                                     |
| `dst`     | No       | `{"type":"string","minLength":1}`                                                                     |
