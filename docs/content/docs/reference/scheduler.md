---
title: "Scheduler / Scripts"
description: "Scheduled jobs and scripts (`/system scheduler`, `/system script`)."
---

## Tools

- [Create Scheduler Entry](#create_scheduler)
- [List Scheduler Entries](#list_schedulers)
- [Get Scheduler Entry Details](#get_scheduler)
- [Update Scheduler Entry](#update_scheduler)
- [Remove Scheduler Entry](#remove_scheduler)
- [Enable Scheduler Entry](#enable_scheduler)
- [Disable Scheduler Entry](#disable_scheduler)
- [Add Script to Repository](#add_script)
- [List Scripts in Repository](#list_scripts)
- [Count Script and Scheduler References](#count_script_references)
- [Check Stored Script Syntax](#check_stored_script)
- [Get Script Details](#get_script)
- [Update Script in Repository](#update_script)
- [Remove Script from Repository](#remove_script)
- [Run Script from Repository](#run_script)
- [List Global Script Environment Variables](#list_script_environment)
- [Remove Global Script Environment Variable](#remove_script_environment)
- [List Running Script Jobs](#list_script_jobs)
- [Stop One Running Script Job](#stop_script_job)

## create_scheduler

**Create Scheduler Entry** · Risk: **write**

Creates a scheduler entry (`/system scheduler add`) — time-driven automation that runs an inline script or calls a named script at a fixed interval or date/time. Use this to trigger recurring or one-shot tasks without an interactive session. For storing reusable scripts by name use add_script; to reference a stored script set on_event to its name. interval accepts RouterOS duration strings like '00:05:00' (every 5 minutes); '0' runs once or once per selected day. start_time accepts 'startup' or a wall-clock time like '12:00:00'; start_date accepts '2026-01-01' or 'jan/01/2026'. For copies, use an empty on_event to clear the source script or confirm a reviewed saved script name. Copies default to policy=read and return the verified ID. To suspend without deleting use disable_scheduler; to re-activate use enable_scheduler.

| Parameter         | Required | Definition                                                                                                                                                                                                                                                              |
| ----------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `days`            | No       | Weekdays such as mon,wed,fri, or always or never. Use intervals shorter than 1d when days is set. Omit for continuous scheduling. `{"type":"string","pattern":"^(?:never\|always\|(?:sun\|mon\|tue\|wed\|thu\|fri\|sat)(?:,(?:sun\|mon\|tue\|wed\|thu\|fri\|sat))*)$"}` |
| `interval`        | No       | Repeat interval in whole seconds, e.g. 5m. Zero runs once, or once each selected day. `{"type":"string","maxLength":128}`                                                                                                                                               |
| `start_time`      | No       | Local wall-clock time in whole seconds, or startup. A nonzero interval delays the first startup run. `{"type":"string","maxLength":128}`                                                                                                                                |
| `start_date`      | No       | First run date as YYYY-MM-DD or mmm/DD/YYYY, e.g. 2028-02-29 or feb/29/2028. Omit for startup. `{"type":"string"}`                                                                                                                                                      |
| `copy_from`       | No       | Copy a stable row .id to a new name with disabled=true. Use only reviewed saved script names with confirm_scripts=true. Omitted or empty event scripts are cleared. Review inherited settings before enabling. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`        |
| `confirm_scripts` | No       | Confirm that the named scripts have been reviewed for automatic execution. `{"type":"boolean"}`                                                                                                                                                                         |
| `name`            | Yes      | Name for the scheduler entry `{"type":"string","minLength":1}`                                                                                                                                                                                                          |
| `on_event`        | Yes      | Script source to run on event (may contain spaces/semicolons) `{"type":"string"}`                                                                                                                                                                                       |
| `policy`          | No       | Permission policy list, e.g. 'read,write,test,policy' `{"type":"string"}`                                                                                                                                                                                               |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                                     |
| `disabled`        | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                    |

## list_schedulers

**List Scheduler Entries** · Risk: **read**

Lists all scheduler entries (`/system scheduler print`) — every time-driven task configured on the device. Filter by exact_name or partial name_filter. Returns metadata without source, or just a count with count_only. To retrieve full detail for a single entry use get_scheduler. To list stored scripts (not schedulers) use list_scripts.

| Parameter     | Required | Definition                                                           |
| ------------- | -------- | -------------------------------------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}`                               |
| `exact_name`  | No       | Exact name instead of name_filter. `{"type":"string","minLength":1}` |
| `count_only`  | No       | Return just the number of matches. `{"type":"boolean"}`              |
| `show_ids`    | No       | Include stable IDs for reset, copy or disable. `{"type":"boolean"}`  |

## get_scheduler

**Get Scheduler Entry Details** · Risk: **read**

Retrieves full detail for a single scheduler entry (`/system scheduler print detail where name=...`). Use this to inspect the on-event script, interval, next-run time, and run-count of one specific entry. For all entries use list_schedulers. To look up stored system scripts use list_scripts.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## update_scheduler

**Update Scheduler Entry** · Risk: **write-idempotent**

Modifies an existing scheduler entry (`/system scheduler set [find name=...]`) in place without deleting and recreating it. Targets the entry by its current `name`; supply `new_name` to rename it. Any combination of `on_event`, `days`, `interval`, `start_time`, `start_date`, `policy`, `comment`, or `disabled` can be updated. To inspect the current entry first use get_scheduler. To update a stored script in `/system script` use update_script.

| Parameter    | Required | Definition                                                                                                                                                                                                                                                              |
| ------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `days`       | No       | Weekdays such as mon,wed,fri, or always or never. Use intervals shorter than 1d when days is set. Omit for continuous scheduling. `{"type":"string","pattern":"^(?:never\|always\|(?:sun\|mon\|tue\|wed\|thu\|fri\|sat)(?:,(?:sun\|mon\|tue\|wed\|thu\|fri\|sat))*)$"}` |
| `interval`   | No       | Repeat interval in whole seconds, e.g. 5m. Zero runs once, or once each selected day. `{"type":"string","maxLength":128}`                                                                                                                                               |
| `start_time` | No       | Local wall-clock time in whole seconds, or startup. A nonzero interval delays the first startup run. `{"type":"string","maxLength":128}`                                                                                                                                |
| `start_date` | No       | First run date as YYYY-MM-DD or mmm/DD/YYYY, e.g. 2028-02-29 or feb/29/2028. Omit for startup. `{"type":"string"}`                                                                                                                                                      |
| `unset`      | No       | Unset days to resume continuous scheduling. `{"maxItems":1,"type":"array","items":{"type":"string","const":"days"}}`                                                                                                                                                    |
| `name`       | Yes      | Current name of the scheduler entry to update `{"type":"string"}`                                                                                                                                                                                                       |
| `new_name`   | No       | New name if renaming the scheduler entry `{"type":"string"}`                                                                                                                                                                                                            |
| `on_event`   | No       | Updated script source or script name. An empty string clears the event. `{"type":"string"}`                                                                                                                                                                             |
| `policy`     | No       | Updated permission policy list, e.g. 'read,write,test,policy' `{"type":"string"}`                                                                                                                                                                                       |
| `comment`    | No       | `{"type":"string"}`                                                                                                                                                                                                                                                     |
| `disabled`   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                    |

## remove_scheduler

**Remove Scheduler Entry** · Risk: **destructive**

Permanently removes a scheduler entry (`/system scheduler remove`) by name after verifying it exists. Use this to delete a time-driven task from the device. To suspend without deleting use disable_scheduler. To remove a stored script (not a scheduler) use remove_script.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## enable_scheduler

**Enable Scheduler Entry** · Risk: **write-idempotent**

Enables a disabled scheduler entry (`/system scheduler enable`) by name, allowing it to fire again on its configured interval or schedule. Idempotent — safe to call when already enabled. To pause without deleting use disable_scheduler. To permanently delete use remove_scheduler.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## disable_scheduler

**Disable Scheduler Entry** · Risk: **write-idempotent**

Disables an active scheduler entry (`/system scheduler disable`) by name, preventing it from firing without removing it. Idempotent — safe to call when already disabled. To resume use enable_scheduler. To permanently delete use remove_scheduler.

| Parameter | Required | Definition                                                                                                                                     |
| --------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`    | Yes      | `{"type":"string","minLength":1}`                                                                                                              |
| `id`      | No       | Require the stable scheduler ID from preview_container_cleanup and verify the disabled state `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}` |

## add_script

**Add Script to Repository** · Risk: **write**

Stores a named script in the system script repository (`/system script add`) — reusable RouterOS code callable by name. Use this to keep logic out of on-event fields and share it across multiple schedulers or trigger on demand. To execute a stored script immediately use run_script. To schedule a script to run periodically use create_scheduler (set on_event to the script name). dont_require_permissions skips policy-permission checks of the caller. For copy_from review the source with get_script first, then supply confirm_scripts=true and a new name. Copies keep caller checks enabled, default to policy=read and inherit the original source and owner unless replaced. Copies and explicit owner writes verify settings without returning code.

| Parameter                  | Required | Definition                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                     | Yes      | Name for the script `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                   |
| `owner`                    | No       | Stored owner label. It does not authenticate a user or grant permissions. Empty clears the label. `{"type":"string","pattern":"^\\P{Cc}*$"}`                                                                                                                                                                                                            |
| `copy_from`                | No       | Stable source ID from list_scripts with show_ids=true. A stored script can be called immediately by existing hooks. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                   |
| `confirm_scripts`          | No       | Confirm that the named scripts have been reviewed for automatic execution. `{"type":"boolean"}`                                                                                                                                                                                                                                                         |
| `source`                   | No       | Required unless copying. Empty source can mark the script invalid. Script source code, VERBATIM (may contain spaces/semicolons/quotes — they are quoted and escaped for the console automatically). Never HTML-escape it: pass `<`, `>`, `&` as themselves, since `&lt;`/`&gt;`/`&amp;` are stored literally and break comparisons. `{"type":"string"}` |
| `policy`                   | No       | Permission policy list, e.g. 'read,write,test,policy' `{"type":"string"}`                                                                                                                                                                                                                                                                               |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                     |
| `dont_require_permissions` | No       | Run without checking the policy permissions of the caller `{"default":false,"type":"boolean"}`                                                                                                                                                                                                                                                          |

## list_scripts

**List Scripts in Repository** · Risk: **read**

Lists all stored scripts in the system script repository (`/system script print`). Optionally filters by partial name match via name_filter. Use this to see what named scripts are available for run_script or for referencing in a scheduler's on_event. To list scheduled tasks (not stored scripts) use list_schedulers.

| Parameter     | Required | Definition                                                                                    |
| ------------- | -------- | --------------------------------------------------------------------------------------------- |
| `name_filter` | No       | Partial name match `{"type":"string"}`                                                        |
| `exact_name`  | No       | Exact name instead of name_filter. `{"type":"string","minLength":1}`                          |
| `count_only`  | No       | Return just the number of matches. `{"type":"boolean"}`                                       |
| `show_ids`    | No       | List stable script IDs and metadata for copy_from without script source. `{"type":"boolean"}` |

## count_script_references

**Count Script and Scheduler References** · Risk: **read**

Count stored scripts and scheduler entries referencing a pattern before retiring a resource. Search source and on-event on the router without returning their contents. Comments can match.

| Parameter | Required | Definition                                                                                                                    |
| --------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `pattern` | Yes      | RouterOS regular expression for source and on-event. Do not supply secrets. `{"type":"string","minLength":1,"maxLength":256}` |

## check_stored_script

**Check Stored Script Syntax** · Risk: **read**

Compile the source of one stored RouterOS script by exact name with :parse, without running it, returning its source or changing the repository. Use before run_script.

| Parameter | Required | Definition                                                 |
| --------- | -------- | ---------------------------------------------------------- |
| `name`    | Yes      | Exact stored script name `{"type":"string","minLength":1}` |

## get_script

**Get Script Details** · Risk: **read**

Retrieves full detail — including the complete `source`, `policy`, `dont-require-permissions`, `run-count`, and `last-started` — for a single stored script (`/system script print detail where name=...`). Use source_only to read plain source without print formatting. Use check_stored_script for syntax checks without exposing source. To list all scripts use list_scripts.

| Parameter     | Required | Definition                                                                                     |
| ------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `name`        | Yes      | Exact name of the script to inspect `{"type":"string"}`                                        |
| `source_only` | No       | Read source text only. May include sensitive script data. `{"default":false,"type":"boolean"}` |

## update_script

**Update Script in Repository** · Risk: **write-idempotent**

Modifies an existing stored script in the system script repository (`/system script set numbers=<id>`) in place without deleting and recreating it. Targets the script by its current `name`; supply `new_name` to rename it. Any combination of `source`, `owner`, `policy`, `comment`, or `dont_require_permissions` can be updated, with automatic RouterOS console quoting and `$` / `"` / `\` / newline escaping. To inspect a script before editing use get_script; to run it on demand use run_script.

| Parameter                  | Required | Definition                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unset`                    | No       | Clear comment or policy. Clearing policy removes all script grants. Do not combine with replacement values for the same fields. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}`                                                                                                                                                         |
| `name`                     | Yes      | Current name of the script to update `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                              |
| `owner`                    | No       | Stored owner label. It does not authenticate a user or grant permissions. Empty clears the label. `{"type":"string","pattern":"^\\P{Cc}*$"}`                                                                                                                                                                                                                        |
| `expected_owner`           | No       | Guard an owner-only change. Supply only name, owner and expected_owner. The router checks the original ID, name and current owner before writing once. `{"type":"string","pattern":"^\\P{Cc}*$"}`                                                                                                                                                                   |
| `new_name`                 | No       | New name if renaming the script `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                   |
| `source`                   | No       | Empty source clears the code and can mark the script invalid. Updated script source code, VERBATIM (may contain spaces/semicolons/quotes/newlines — they are quoted and escaped for the console automatically). Never HTML-escape it: pass `<`, `>`, `&` as themselves, since `&lt;`/`&gt;`/`&amp;` are stored literally and break comparisons. `{"type":"string"}` |
| `policy`                   | No       | Updated permission policy list, e.g. 'read,write,test,policy' `{"type":"string"}`                                                                                                                                                                                                                                                                                   |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                 |
| `dont_require_permissions` | No       | Run without checking the policy permissions of the caller (yes/no) `{"type":"boolean"}`                                                                                                                                                                                                                                                                             |

## remove_script

**Remove Script from Repository** · Risk: **destructive**

Permanently removes a named script from the system script repository (`/system script remove`) after verifying it exists. Use this to clean up scripts no longer needed. Verify nothing references it via list_schedulers before removing — schedulers whose on-event names a deleted script will fail silently. To remove a scheduler entry (not a script) use remove_scheduler.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## run_script

**Run Script from Repository** · Risk: **write**

Executes a named script from the system script repository immediately (`/system script run`). Use this to trigger a stored script on demand without waiting for a scheduler. The script must already exist in the repository — to add one use add_script; to see available scripts use list_scripts. For recurring or time-based execution use create_scheduler. Returns the script's console output.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## list_script_environment

**List Global Script Environment Variables** · Risk: **read**

Lists live RouterOS global script variables (`/system script environment print detail`) — inspect runtime state, locks, counters, or cached alert text stored in `:global` variables by scripts and schedulers. Use format=environment for /environment print with native values. Use show_ids in detail mode for stable IDs. name_filter is only available in detail mode. If the output may contain credentials, only variable names are shown.

| Parameter     | Required | Definition                                                                                                                                                      |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name_filter` | No       | Partial variable name match `{"type":"string"}`                                                                                                                 |
| `exact_name`  | No       | Exact name instead of name_filter. `{"type":"string","minLength":1}`                                                                                            |
| `count_only`  | No       | Return just the number of matches. `{"type":"boolean"}`                                                                                                         |
| `typed`       | No       | Read one approved, non-sensitive exact_name as native JSON with type, value and decimal timestamp_ns. Requires RouterOS 7 with :serialize. `{"type":"boolean"}` |
| `format`      | No       | `{"type":"string","enum":["detail","environment"]}`                                                                                                             |
| `show_ids`    | No       | Show stable IDs in detail mode. `{"type":"boolean"}`                                                                                                            |

## remove_script_environment

**Remove Global Script Environment Variable** · Risk: **destructive**

Remove one live RouterOS global variable by exact name. Use list_script_environment with show_ids to check the current stable ID. A script may recreate the variable after removal.

| Parameter | Required | Definition                                                                                                       |
| --------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `name`    | Yes      | Exact global variable name to remove `{"type":"string","minLength":1}`                                           |
| `id`      | No       | Only remove the named variable if it still has this stable ID. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## list_script_jobs

**List Running Script Jobs** · Risk: **read**

List live /system script job metadata. Combine job_id, exact script name and count_only to check a match in one read without returning source or other jobs. A finished job counts as zero.

| Parameter    | Required | Definition                                                                               |
| ------------ | -------- | ---------------------------------------------------------------------------------------- |
| `job_id`     | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`        |
| `script`     | No       | Expected script name, matched exactly. `{"type":"string","minLength":1,"maxLength":255}` |
| `owner`      | No       | `{"type":"string","minLength":1}`                                                        |
| `count_only` | No       | `{"type":"boolean"}`                                                                     |

## stop_script_job

**Stop One Running Script Job** · Risk: **destructive**

Stop a running /system script job by its stable job_id from list_script_jobs. Does not remove the stored script or undo changes it already made. A scheduler may start a new job.

| Parameter | Required | Definition                                        |
| --------- | -------- | ------------------------------------------------- |
| `job_id`  | Yes      | `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
