---
title: "Veyr"
description: "Device-scoped completed connections and causal protocol observations."
---

## Tools

- [veyr next observation](#veyr_next_observation)
- [veyr get observations](#veyr_get_observations)
- [veyr get health](#veyr_get_health)
- [veyr get stats](#veyr_get_stats)
- [veyr get capabilities](#veyr_get_capabilities)
- [veyr get feature schema](#veyr_get_feature_schema)
- [veyr get device coverage](#veyr_get_device_coverage)
- [veyr get observation evidence](#veyr_get_observation_evidence)
- [veyr validate observation](#veyr_validate_observation)

## veyr_next_observation

**veyr next observation** · Risk: **read**

Read one fresh completed protocol observation for Veyr.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |

## veyr_get_observations

**veyr get observations** · Risk: **read**

Read a bounded batch of Veyr observations with cursor pagination.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |

## veyr_get_health

**veyr get health** · Risk: **read**

Inspect sensor warm-up, errors and queue health.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |

## veyr_get_stats

**veyr get stats** · Risk: **read**

Inspect device Veyr counters and queue depth.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |

## veyr_get_capabilities

**veyr get capabilities** · Risk: **read**

Check Veyr protocol compatibility and prerequisites.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |

## veyr_get_feature_schema

**veyr get feature schema** · Risk: **read**

Describe ordered Veyr features and strict live schema.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |

## veyr_get_device_coverage

**veyr get device coverage** · Risk: **read**

Inspect mapped exporter visibility and sensor coverage.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |

## veyr_get_observation_evidence

**veyr get observation evidence** · Risk: **read**

Look up short-lived redacted connection evidence by event_id.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |

## veyr_validate_observation

**veyr validate observation** · Risk: **read**

Validate a live Veyr request without enqueuing it.

| Parameter         | Required | Definition                                                  |
| ----------------- | -------- | ----------------------------------------------------------- |
| `device`          | Yes      | `{"type":"string","minLength":1,"maxLength":256}`           |
| `window_ms`       | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `limit`           | No       | `{"type":"integer","minimum":1,"maximum":100}`              |
| `cursor`          | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `consumer_id`     | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `since_ms`        | No       | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
| `max_age_ms`      | No       | `{"type":"integer","minimum":1,"maximum":120000}`           |
| `feature_version` | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `event_id`        | No       | `{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}`       |
| `request`         | No       | `{}`                                                        |
