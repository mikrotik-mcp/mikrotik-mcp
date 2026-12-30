---
title: "Backup"
description: "Binary backups, text exports, file transfer and restore."
---

## Tools

- [List Router File Metadata](#list_files)
- [Create System Backup](#create_backup)
- [List Backup Files](#list_backups)
- [Create Full Configuration Export](#create_export)
- [Export Configuration Section](#export_section)
- [Download File from Device](#download_file)
- [Upload File to Device](#upload_file)
- [Restore System Backup](#restore_backup)
- [Import RouterOS Configuration Script](#import_configuration)
- [Remove File from Device](#remove_file)
- [Get Backup File Details](#backup_info)
- [Create a file or directory](#create_router_file)
- [Copy, rename, replace or reset a router file](#manage_router_file)
- [Preview public text files or a directory listing](#preview_router_file)
- [Manage an encrypted MikroTik cloud backup](#manage_cloud_backup)
- [Transfer a local Dude or User Manager database](#transfer_routeros_database)
- [Import or export a local WireGuard or OpenVPN profile](#transfer_local_vpn_profile)
- [Save one private Back To Home client profile on the router](#save_back_to_home_profile)

## list_files

**List Router File Metadata** · Risk: **read**

List files and directories of any type on the router, including USB and container storage. Returns names, types and sizes without reading contents. Use backup_info for an exact filename and its timestamp.

| Parameter     | Required | Definition                                                                                                                                                                   |
| ------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`        | No       | RouterOS /file directory, e.g. flash/logs. Use / for the root. Setting path lists direct children by default. `{"type":"string","maxLength":1024,"pattern":"^[^\\p{Cc}]*$"}` |
| `recursive`   | No       | For /file, include subdirectories. Defaults to true without path and false with path. `{"type":"boolean"}`                                                                   |
| `relative`    | No       | For /file, display and filter names relative to path. File IDs stay unchanged. `{"type":"boolean"}`                                                                          |
| `show_hidden` | No       | Include hidden entries in /file listings. `{"type":"boolean"}`                                                                                                               |
| `name_filter` | No       | RouterOS name regex, e.g. home-socks5 `{"type":"string","minLength":1}`                                                                                                      |
| `size_bytes`  | No       | Return JSON with integer size_bytes, or null when no size is reported. `{"type":"boolean"}`                                                                                  |

## create_backup

**Create System Backup** · Risk: **write**

Creates a binary system backup (`/system backup save`) — a full snapshot of all device configuration, suitable for disaster recovery and full-config restore. Unlike `create_export` or `export_section` which produce human-readable text files, this produces an opaque `.backup` binary that can only be applied via `restore_backup`. Name defaults to `backup_<device-datetime>` if omitted; `dont_encrypt=true` skips encryption; otherwise supply password_ref pointing to a dedicated host secret. Binary backups contain sensitive configuration. Returns file details of the created `.backup` file on success.

| Parameter          | Required | Definition                                                                                                                                                                        |
| ------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`             | No       | `{"type":"string"}`                                                                                                                                                               |
| `dont_encrypt`     | No       | `{"default":false,"type":"boolean"}`                                                                                                                                              |
| `password_ref`     | No       | Dedicated MCP host environment reference, e.g. env:MIKROTIK_BACKUP_PASSWORD. Never send the value. `{"type":"string","pattern":"^env:MIKROTIK_BACKUP_PASSWORD(?:_[A-Z0-9_]+)?$"}` |
| `include_password` | No       | Binary backups include sensitive settings. Use a sanitized export to omit them. `{"default":true,"type":"boolean"}`                                                               |

## list_backups

**List Backup Files** · Risk: **read**

Lists `.backup` binary files on the device filesystem (`/file print where type=backup`). By default shows only binary backup files; set `include_exports=true` to also include `.rsc` script files. Filter by name substring with `name_filter`. For detailed metadata on a specific file use `backup_info`. Returns a table of matching files or a not-found message.

| Parameter         | Required | Definition                           |
| ----------------- | -------- | ------------------------------------ |
| `name_filter`     | No       | `{"type":"string"}`                  |
| `include_exports` | No       | `{"default":false,"type":"boolean"}` |

## create_export

**Create Full Configuration Export** · Risk: **write**

Export a RouterOS .rsc script. Plain and compact exports omit defaults. Verbose includes defaults and takes precedence over compact. Use path for menu selection. For exact item matches with where, specify one table path. Existing router scripts require confirm_overwrite. Secrets are hidden by default. When storage is low the script is saved to the local vault.

| Parameter           | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `path`              | No       | Menu paths, comma-separated or as a list. Prefix exclusions with !. Within a section use relative paths or include the full section prefix. With where, select one table. `{"anyOf":[{"type":"string","minLength":1},{"minItems":1,"type":"array","items":{"type":"string","minLength":1}}]}`                                                                                                                                                                                              |
| `where`             | No       | Exact field matches joined with AND. Select one table with section or path, e.g. /ip/firewall/address-list with list=mylist. Requires child menu inspection to exclude submenus. Root and multi-menu filters are rejected. `{"minItems":1,"type":"array","items":{"type":"object","properties":{"field":{"type":"string","pattern":"^(?:[A-Za-z0-9][A-Za-z0-9./-]*\|\\.id)$"},"value":{"type":["string","number","boolean"]}},"required":["field","value"],"additionalProperties":false}}` |
| `file`              | No       | RouterOS file, with or without .rsc. Use file or name, never both. `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                       |
| `confirm_overwrite` | No       | To replace an existing router script, repeat its exact relative filename including .rsc. Verify a separate backup first. `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                 |
| `name`              | No       | Destination name, with or without the .rsc extension `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                     |
| `hide_sensitive`    | No       | Keep secrets hidden by default. Maps to RouterOS hide-sensitive on v6 and the inverse of show-sensitive on v7. `{"default":true,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                         |
| `verbose`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `compact`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `terse`             | No       | One command per line with full menu paths `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                             |
| `file_format`       | No       | RouterOS exports only .rsc scripts `{"default":"rsc","type":"string","const":"rsc"}`                                                                                                                                                                                                                                                                                                                                                                                                       |
| `export_type`       | No       | `{"default":"full","type":"string","enum":["full","compact","verbose"]}`                                                                                                                                                                                                                                                                                                                                                                                                                   |

## export_section

**Export Configuration Section** · Risk: **write**

Export one menu, such as ip firewall address-list, to a RouterOS .rsc script. Use where for exact matches on one table. Existing router scripts require confirm_overwrite. Secrets are hidden by default. When storage is low the script is saved to the local vault.

| Parameter           | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `path`              | No       | Menu paths, comma-separated or as a list. Prefix exclusions with !. Within a section use relative paths or include the full section prefix. With where, select one table. `{"anyOf":[{"type":"string","minLength":1},{"minItems":1,"type":"array","items":{"type":"string","minLength":1}}]}`                                                                                                                                                                                              |
| `where`             | No       | Exact field matches joined with AND. Select one table with section or path, e.g. /ip/firewall/address-list with list=mylist. Requires child menu inspection to exclude submenus. Root and multi-menu filters are rejected. `{"minItems":1,"type":"array","items":{"type":"object","properties":{"field":{"type":"string","pattern":"^(?:[A-Za-z0-9][A-Za-z0-9./-]*\|\\.id)$"},"value":{"type":["string","number","boolean"]}},"required":["field","value"],"additionalProperties":false}}` |
| `file`              | No       | RouterOS file, with or without .rsc. Use file or name, never both. `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                       |
| `confirm_overwrite` | No       | To replace an existing router script, repeat its exact relative filename including .rsc. Verify a separate backup first. `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                 |
| `name`              | No       | Destination name, with or without the .rsc extension `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                     |
| `hide_sensitive`    | No       | Keep secrets hidden by default. Maps to RouterOS hide-sensitive on v6 and the inverse of show-sensitive on v7. `{"default":true,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                         |
| `verbose`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `compact`           | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `terse`             | No       | One command per line with full menu paths `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                             |
| `section`           | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## download_file

**Download File from Device** · Risk: **read**

Downloads a file from the device filesystem over SFTP and returns its raw bytes base64-encoded as `FILE_CONTENT_BASE64:<data>`. Works for any file type — `.backup`, `.rsc`, `.p12` certificates, keys, etc. Verifies file existence first (`/file print count-only`). The SSH user MUST have the `read` policy (and `sensitive` for `.backup` / certificate files) on RouterOS for SFTP downloads to work. NOT available on MAC-Telnet devices (Layer-2 has no file transfer). To list available files use `list_backups`; for file metadata use `backup_info`; to push a file onto the device use `upload_file`.

| Parameter  | Required | Definition                                                                             |
| ---------- | -------- | -------------------------------------------------------------------------------------- |
| `filename` | Yes      | Name of the file on the device, e.g. 'cert.p12' or 'backup.backup' `{"type":"string"}` |

## upload_file

**Upload File to Device** · Risk: **write**

Transfer a file to the device filesystem over SFTP (the file subsystem RouterOS exposes on its SSH server) — this actually pushes the bytes, then verifies the file appears in `/file`. Use it to put a file on the router before another tool can use it: a `.rsc` config script (then apply with `import_configuration`), a `.backup` file (then `restore_backup`), or a certificate/key (then `import_certificate`). `filename` is the DESTINATION path on the device — root by default (e.g. `config.rsc`), or an external-disk path (e.g. `disk1/cert.pem`). `content_base64` is the file's raw bytes, base64-encoded (binary-safe — works for `.backup`/cert files, not just text). Overwrites any existing file of the same name. NOT available on MAC-Telnet devices (Layer-2 has no file transfer) — there, have the router pull the file itself with `/tool fetch` from a reachable URL.

| Parameter        | Required | Definition                                                                                |
| ---------------- | -------- | ----------------------------------------------------------------------------------------- |
| `filename`       | Yes      | Destination path on the device, e.g. 'config.rsc' or 'disk1/cert.pem' `{"type":"string"}` |
| `content_base64` | Yes      | File bytes, base64-encoded (binary-safe) `{"type":"string"}`                              |

## restore_backup

**Restore System Backup** · Risk: **dangerous**

Loads a `.backup` file from the device filesystem and replaces the running configuration (`/system backup load`). DANGEROUS: the device REBOOTS immediately — all current config is replaced with the snapshot. Verifies file existence first (`/file print count-only`). Provide `password` if the backup was created with encryption. For applying a text `.rsc` script without rebooting use `import_configuration`; to create a new backup first use `create_backup`.

| Parameter                              | Required | Definition                                                                                                                                                                        |
| -------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filename`                             | Yes      | `{"type":"string"}`                                                                                                                                                               |
| `password`                             | No       | `{"type":"string"}`                                                                                                                                                               |
| `force_v6_to_v7_configuration_upgrade` | No       | Convert configuration from a RouterOS v6 backup when loading on v7 `{"type":"boolean"}`                                                                                           |
| `reason`                               | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## import_configuration

**Import RouterOS Configuration Script** · Risk: **dangerous**

Check or execute a trusted .rsc file already on the device (/import file-name=...). Use dry_run=true to check syntax only. Otherwise commands run immediately and earlier lines can remain applied after an error. dry_run and from_line automatically select verbose=yes when omitted. Verbose script lines are withheld.

| Parameter         | Required | Definition                                                                                                                                                                        |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filename`        | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `run_after_reset` | No       | Deprecated. True is rejected because /import cannot defer execution. `{"type":"boolean"}`                                                                                         |
| `verbose`         | No       | `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no","progress"]}]}`                                                                                                 |
| `dry_run`         | No       | Check syntax without applying changes `{"type":"boolean"}`                                                                                                                        |
| `from_line`       | No       | First line to process, starting at 1 `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                         |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## remove_file

**Remove File from Device** · Risk: **dangerous**

Permanently deletes a named file from the device filesystem (`/file remove <filename>`). DANGEROUS: deletion is immediate and irreversible — applies to any file type (`.backup`, `.rsc`, logs, etc.). Verifies existence first via `/file print count-only`; returns success or a not-found message.

| Parameter  | Required | Definition                                                                                                                                                                        |
| ---------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filename` | Yes      | `{"type":"string"}`                                                                                                                                                               |
| `reason`   | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## backup_info

**Get Backup File Details** · Risk: **read**

Returns detailed metadata for a specific file on the device filesystem including size, type and the timestamp supported by this RouterOS release. File contents are never requested. Use `list_files` to search arbitrary files or `list_backups` for backups; to retrieve the file contents use `download_file`.

| Parameter  | Required | Definition          |
| ---------- | -------- | ------------------- |
| `filename` | Yes      | `{"type":"string"}` |

## create_router_file

**Create a file or directory** · Risk: **write**

Create a file or directory with /file add using a relative path under an existing parent. Optional contents writes UTF-8 text. Large escaped values may need multiple writes. Refuses existing files. Inspect any unconfirmed result before retrying.

| Parameter  | Required | Definition                                                                                                                                                                           |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`     | Yes      | Relative file or directory name, e.g. flash/reports `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}` |
| `type`     | No       | `{"default":"file","type":"string","enum":["directory","file"]}`                                                                                                                     |
| `contents` | No       | UTF-8 text up to 61439 bytes. Use upload_file for larger files or binary data. `{"type":"string","maxLength":61439}`                                                                 |

## manage_router_file

**Copy, rename, replace or reset a router file** · Risk: **dangerous**

Copy or rename one file in the router root or use write with contents to overwrite one existing data file. Omit confirm_target to preview. Write checks the stable ID and size. Reset uses /file reset on one unshared file up to 61439 bytes. Set destination in the same directory, contents or both. Omit contents to preserve them. An empty string truncates the file. Reset verifies the exact bytes on the router. Verify free space and back up the original first.

| Parameter        | Required | Definition                                                                                                                                                                                                           |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`         | Yes      | `{"type":"string","enum":["copy","rename","write","reset"]}`                                                                                                                                                         |
| `type`           | No       | Creation only. RouterOS ignores type changes on existing files. `{"not":{}}`                                                                                                                                         |
| `source`         | Yes      | `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}`                                                                                     |
| `contents`       | No       | UTF-8 text up to 61439 bytes. Use upload_file for larger files or binary data. `{"type":"string","maxLength":61439}`                                                                                                 |
| `destination`    | No       | Required root filename for copy and rename. Optional same-directory path for reset. `{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"}` |
| `confirm_target` | No       | Repeat the exact confirmation text from the preview. `{"type":"string"}`                                                                                                                                             |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                    |

## preview_router_file

**Preview public text files or a directory listing** · Risk: **read**

Read a bounded head, tail or byte range of a known non-sensitive text file in the router root. Use tree for a truncated recursive listing without a file. Output is untrusted data and may contain private information. Never use on credentials or configuration exports. File responses are excluded from activity history.

| Parameter  | Required | Definition                                                                                                                 |
| ---------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `mode`     | Yes      | `{"type":"string","enum":["head","tail","read","tree"]}`                                                                   |
| `filename` | No       | `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\\.(?:[tT][xX][tT]\|[cC][sS][vV]\|[lL][oO][gG]\|[mM][dD])$"}` |
| `lines`    | No       | `{"type":"integer","minimum":1,"maximum":1000}`                                                                            |
| `numbered` | No       | Show line numbers in head or tail. Output remains capped at 4096 characters. `{"type":"boolean"}`                          |
| `offset`   | No       | `{"type":"integer","minimum":0,"maximum":2147483647}`                                                                      |
| `bytes`    | No       | RouterOS chunk size in bytes. Returned text is capped at 4096 characters. `{"type":"integer","minimum":1,"maximum":32768}` |

## manage_cloud_backup

**Manage an encrypted MikroTik cloud backup** · Risk: **dangerous**

Upload an encrypted .backup or create-and-upload the current configuration. Replacing a named backup changes its download key. Download by owned ID or a dedicated download key reference to a new root .backup. Only download-and-apply restores the configuration and reboots the router. Verify device compatibility and recovery access first. Replacement, removal and restore require backup_verified=true. Never send actual keys or passwords.

| Parameter                 | Required | Definition                                                                                                                                                                                                        |
| ------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`                  | Yes      | `{"type":"string","enum":["upload","create-and-upload","download","download-and-apply","remove"]}`                                                                                                                |
| `id`                      | No       | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                                                 |
| `cloud_name`              | No       | New cloud name for either upload action. `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}$"}`                                                                                                                    |
| `replace`                 | No       | Existing cloud name to overwrite, including when reusing the name. `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}$"}`                                                                                          |
| `file`                    | No       | Source for upload or new destination for either download action. `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.backup$"}`                                                                                   |
| `password_ref`            | No       | Dedicated host reference such as env:MIKROTIK_BACKUP_PASSWORD for create-and-upload or download-and-apply. `{"type":"string","pattern":"^env:MIKROTIK_BACKUP_PASSWORD(?:_[A-Z0-9_]+)?$"}`                         |
| `secret_download_key_ref` | No       | For downloads from another router, supply env:MIKROTIK_BACKUP_DOWNLOAD_KEY or a suffixed reference instead of id. `{"type":"string","pattern":"^env:MIKROTIK_BACKUP_DOWNLOAD_KEY(?:_[A-Z0-9_]+)?$"}`              |
| `confirm_target`          | Yes      | Repeat action, cloud name (uploads) or ID or download key reference, then file if supplied. For replacement append replace and the old name. For restore append reboot. Separate with spaces. `{"type":"string"}` |
| `backup_verified`         | No       | `{"type":"boolean"}`                                                                                                                                                                                              |
| `reason`                  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                 |

## transfer_routeros_database

**Transfer a local Dude or User Manager database** · Risk: **dangerous**

Export or import a Dude .db, restore User Manager from .umb (replaces existing records), or migrate a trusted local legacy directory. Use a root file for import or export. Migration defaults to overwrite=no. With overwrite=true the router deletes current data before migration. Use the detected legacy directory, disable User Manager and payments and review the new confirmation token. Omit confirm_target to check the file. Verify another backup and plan downtime before any import. Use save_user_manager_database for a User Manager backup.

| Parameter         | Required | Definition                                                                                                                                                                                                      |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`          | Yes      | `{"type":"string","enum":["/dude/export-db","/dude/import-db","/user-manager/database/load","/user-manager/database/migrate-legacy-db"]}`                                                                       |
| `path`            | Yes      | Trusted local .db or .umb root file, or the legacy User Manager directory. `{"type":"string","maxLength":240,"pattern":"^\\/?[\\p{L}\\p{N}_-][\\p{L}\\p{N}_. -]*(?:\\/[\\p{L}\\p{N}_-][\\p{L}\\p{N}_. -]*)*$"}` |
| `overwrite`       | No       | Legacy migration only. Deletes current data first, even if migration then fails. Requires a separate verified backup and a fresh preview. `{"type":"boolean"}`                                                  |
| `confirm_target`  | No       | `{"type":"string"}`                                                                                                                                                                                             |
| `backup_verified` | No       | `{"type":"boolean"}`                                                                                                                                                                                            |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                               |

## transfer_local_vpn_profile

**Import or export a local WireGuard or OpenVPN profile** · Risk: **dangerous**

Transfer a trusted VPN profile on the router. For WireGuard, import a local file or inline config_string. Import can create enabled interfaces and change routing. Verify peer count and addresses. OpenVPN import verifies the reported client name and flags warnings. Exports may contain private keys. Restrict access to local storage, protect backups, collect the file securely and remove it when finished. Never returns profile text, QR images or key material. Use an unused export path. WireGuard exports verify the selected private key on the router.

| Parameter                 | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request`                 | Yes      | `{"oneOf":[{"type":"object","properties":{"action":{"type":"string","const":"wg-import"},"file":{"description":"Trusted local profile path up to 1 MiB. Omit for config_string.","type":"string","minLength":1,"maxLength":240},"config_string":{"description":"Sensitive inline WireGuard configuration on RouterOS 7.19+. Omit file and preview without confirm_target first.","type":"string","minLength":1,"maxLength":61439}},"required":["action"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"wg-export"},"id":{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"},"file":{"type":"string","minLength":1,"maxLength":240}},"required":["action","id","file"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"peer-export"},"id":{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"},"file":{"type":"string","minLength":1,"maxLength":240}},"required":["action","id","file"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"ovpn-import"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.ovpn$"},"skip_cert_import":{"description":"Ignore embedded certificates if already installed manually. Omit key_passphrase when true.","type":"boolean"},"username":{"type":"string","minLength":1,"maxLength":128},"password":{"type":"string","minLength":1,"maxLength":256},"key_passphrase":{"type":"string","minLength":1,"maxLength":256}},"required":["action","file","username","password"],"additionalProperties":false},{"type":"object","properties":{"action":{"type":"string","const":"ovpn-export"},"file":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.ovpn$"},"server":{"type":"string","pattern":"^[a-zA-Z0-9._-]{1,63}$"},"address":{"type":"string","pattern":"^[A-Za-z0-9.:-]{1,253}$"},"ca":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.(?:crt\|pem)$"},"certificate":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.(?:crt\|pem)$"},"client_key":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.(?:key\|pem)$"}},"required":["action","file","server","address","ca","certificate","client_key"],"additionalProperties":false}]}` |
| `confirm_target`          | No       | Repeat action, ID or server when exporting, and filename separated by spaces. For inline WireGuard, omit to preview, then repeat the exact target. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `sensitive_file_approved` | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `reason`                  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## save_back_to_home_profile

**Save one private Back To Home client profile on the router** · Risk: **dangerous**

Save the WireGuard text of a reviewed Back To Home user to a new local .conf. Requires supported cloud VPN firmware. The file may contain private keys and a file access token. Protect router storage and remove the file after secure collection. No profile or QR content returned.

| Parameter                 | Required | Definition                                                                                                                                                                        |
| ------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                      | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `user`                    | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9_.-]{1,63}$"}`                                                                                                                            |
| `file`                    | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,60}\\.conf$"}`                                                                                                                      |
| `confirm_target`          | Yes      | Repeat user ID, username and filename separated by spaces. `{"type":"string"}`                                                                                                    |
| `sensitive_file_approved` | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                 |
| `reason`                  | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
