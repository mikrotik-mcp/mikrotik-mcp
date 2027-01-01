---
title: "IoT, LoRa, GPS & UPS"
description: "MQTT/Bluetooth/GPIO/Modbus IoT, LoRaWAN gateways, GPS coordinates, and UPS monitoring (`/iot`, `/lora`, `/system gps`, `/system ups`)."
---

## Tools

- [List IoT MQTT Brokers](#list_iot_mqtt_brokers)
- [Add IoT MQTT Broker](#add_iot_mqtt_broker)
- [Publish IoT MQTT Message](#publish_iot_mqtt)
- [Read IoT subsystem status or MQTT settings](#get_iot_status)
- [List LoRaWAN Gateways, Servers & Traffic](#list_lora)
- [Get System GPS Settings & Live Coordinates](#get_system_gps)
- [Update System GPS Settings](#update_system_gps)
- [List & Monitor System UPS Units](#list_system_ups)
- [Add System UPS Monitor](#add_system_ups)
- [Remove System UPS](#remove_system_ups)
- [Manage one configured MQTT broker session](#manage_iot_mqtt_session)
- [Manage a configured Bluetooth peripheral](#manage_bluetooth_peripheral)
- [Read holding registers on an authorized Modbus instrument](#read_modbus_holding_registers)
- [Decode metrics from one Bluetooth sensor sample](#decode_bluetooth_sensor_sample)
- [Request one fixed LoRa bench test](#test_lora_lab_transmitter)

## list_iot_mqtt_brokers

**List IoT MQTT Brokers** · Risk: **read**

Lists configured MQTT brokers (`/iot mqtt brokers print detail`). Requires the `iot` extra package.

No tool-specific parameters.

## add_iot_mqtt_broker

**Add IoT MQTT Broker** · Risk: **write**

Adds an MQTT broker connection (`/iot mqtt brokers add`) for IoT telemetry publishing.

| Parameter                | Required | Definition                                                                                                                                                                                                                                                                               |
| ------------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`              | No       | Stable source .id. Supply a new name, address, client_id and auto_connect=false. Copies inherit port and TLS. Omitted username, password and will topic/message are cleared. Review broker certificate and settings before connecting. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `certificate`            | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                        |
| `will_topic`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                        |
| `will_retain`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                     |
| `will_message`           | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                      |
| `will_qos`               | No       | `{"type":"integer","minimum":0,"maximum":2}`                                                                                                                                                                                                                                             |
| `keep_alive`             | No       | `{"type":"integer","minimum":30,"maximum":64800}`                                                                                                                                                                                                                                        |
| `parallel_scripts_limit` | No       | Concurrent on-message script limit, 3 to 1000 or off `{"anyOf":[{"type":"integer","minimum":3,"maximum":1000},{"type":"string","const":"off"}]}`                                                                                                                                         |
| `name`                   | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                                                      |
| `address`                | Yes      | Broker hostname or IP `{"type":"string"}`                                                                                                                                                                                                                                                |
| `port`                   | No       | Default 1883 for new brokers. `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                                                                           |
| `username`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                      |
| `password`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                      |
| `ssl`                    | No       | Default false for new brokers. `{"type":"boolean"}`                                                                                                                                                                                                                                      |
| `auto_connect`           | No       | `{"default":true,"type":"boolean"}`                                                                                                                                                                                                                                                      |
| `client_id`              | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                      |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                      |

## publish_iot_mqtt

**Publish IoT MQTT Message** · Risk: **write**

Publishes a payload to an MQTT topic via a configured broker (`/iot mqtt publish`).

| Parameter          | Required | Definition                                                       |
| ------------------ | -------- | ---------------------------------------------------------------- |
| `broker`           | Yes      | Configured broker name `{"type":"string"}`                       |
| `topic`            | Yes      | MQTT topic path `{"type":"string"}`                              |
| `message`          | Yes      | Payload string `{"type":"string"}`                               |
| `qos`              | No       | `{"default":"0","type":"string","enum":["0","1","2"]}`           |
| `retain`           | No       | `{"default":false,"type":"boolean"}`                             |
| `disconnect_after` | No       | Disconnect this broker after publishing `{"type":"boolean"}`     |
| `force`            | No       | Connect first if the broker is disconnected `{"type":"boolean"}` |

## get_iot_status

**Read IoT subsystem status or MQTT settings** · Risk: **read**

Read Bluetooth, digital and analog GPIO and Modbus by default. Select one section for an independent read. Use mqtt for /iot mqtt print, which may have no fields. Use list_iot_mqtt_brokers to list brokers.

| Parameter | Required | Definition                                                                            |
| --------- | -------- | ------------------------------------------------------------------------------------- |
| `section` | No       | `{"type":"string","enum":["bluetooth","gpio_digital","gpio_analog","modbus","mqtt"]}` |

## list_lora

**List LoRaWAN Gateways, Servers & Traffic** · Risk: **read**

Inspects LoRaWAN gateway interfaces (`/iot lora print detail`), network servers (`/iot lora servers print`), and recent LoRa packets (`/iot lora traffic print`). Requires the IoT package. Falls back to the legacy /lora menu on unsupported commands.

| Parameter         | Required | Definition                           |
| ----------------- | -------- | ------------------------------------ |
| `include_traffic` | No       | `{"default":false,"type":"boolean"}` |

## get_system_gps

**Get System GPS Settings & Live Coordinates** · Risk: **read**

Reads GPS configuration (`/system gps print`) and live fix (`/system gps monitor once`) — latitude, longitude, altitude, speed, satellites, and validity. Saved modem initialization commands are omitted.

| Parameter  | Required | Definition                                                                                                                                                                                                                                                                                                                                                                  |
| ---------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `view`     | No       | Select only settings or a single live sample. Omit for both. Monitor options imply monitor only. `{"type":"string","enum":["settings","monitor"]}`                                                                                                                                                                                                                          |
| `proplist` | No       | Only these live fields. Use valid and satellites to omit location. Missing measurements are omitted. `{"minItems":1,"maxItems":13,"type":"array","items":{"type":"string","enum":["date-and-time","latitude","longitude","altitude","speed","destination-bearing","true-bearing","magnetic-bearing","valid","satellites","fix-quality","horizontal-dilution","data-age"]}}` |
| `as_value` | No       | Return the one-shot monitor sample as JSON on RouterOS with :serialize support. `{"type":"boolean"}`                                                                                                                                                                                                                                                                        |

## update_system_gps

**Update System GPS Settings** · Risk: **write-idempotent**

Configure /system gps set, including GPS antenna selection on supported boards and ordered Huawei or BG77 startup commands. These run on GPS initialization. BG77 GNSS priority may interrupt cellular connectivity. Check the modem model before applying.

| Parameter            | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init_channel`       | No       | GPS command channel. 4294967295 clears the explicit selection on RouterOS 7.26rc4. `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `init_string`        | No       | A documented GPS command or an ordered list. Keep a comma inside a BG77 command. Empty list or empty string clears the list. BG77 gnssconfig takes effect after a modem reboot. `{"anyOf":[{"type":"string","enum":["AT^WPDST=1","AT^WPDGP","AT+QGPS=1","AT+QGPSEND","AT+QGPSCFG=\"priority\",0","AT+QGPSCFG=\"priority\",1","AT+QGPSCFG=\"gnssconfig\",1","AT+QGPSCFG=\"gnssconfig\",2","AT+QGPSCFG=\"gnssconfig\",3","AT+QGPSCFG=\"gnssconfig\",4","AT+QGPSCFG=\"gnssconfig\",5"]},{"type":"string","const":"AT^WPDST=1,AT^WPDGP"},{"type":"string","const":""},{"type":"array","items":{"type":"string","enum":["AT^WPDST=1","AT^WPDGP","AT+QGPS=1","AT+QGPSEND","AT+QGPSCFG=\"priority\",0","AT+QGPSCFG=\"priority\",1","AT+QGPSCFG=\"gnssconfig\",1","AT+QGPSCFG=\"gnssconfig\",2","AT+QGPSCFG=\"gnssconfig\",3","AT+QGPSCFG=\"gnssconfig\",4","AT+QGPSCFG=\"gnssconfig\",5"]}}]}` |
| `gps_antenna_select` | No       | Requires a board with switchable GPS antennas (rb-gps). `{"type":"string","enum":["internal","external"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `enabled`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `port`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `channel`            | No       | `{"type":"integer","minimum":0,"maximum":4294967295}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `coordinate_format`  | No       | `{"type":"string","enum":["dd","dms","ddmm"]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `set_system_time`    | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## list_system_ups

**List & Monitor System UPS Units** · Risk: **read**

Lists APC/USB/serial UPS units (`/system ups print detail`) and optionally runs `/system ups monitor once`.

| Parameter      | Required | Definition                                                                 |
| -------------- | -------- | -------------------------------------------------------------------------- |
| `monitor_name` | No       | Optional UPS name to monitor live battery/load metrics `{"type":"string"}` |

## add_system_ups

**Add System UPS Monitor** · Risk: **write**

Registers a connected UPS unit (`/system ups add`) for battery monitoring and graceful hibernation.

| Parameter            | Required | Definition                                                                                                                                                           |
| -------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`          | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `comment`            | No       | `{"type":"string"}`                                                                                                                                                  |
| `check_capabilities` | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `alarm_setting`      | No       | `{"type":"string","enum":["immediate","delayed","low-battery","none"]}`                                                                                              |
| `name`               | Yes      | `{"type":"string","minLength":1}`                                                                                                                                    |
| `port`               | No       | Serial/USB port, e.g. 'usbhid1' or 'serial0'. Omit only when staging disabled or copying an existing monitor. `{"type":"string","minLength":1}`                      |
| `min_runtime`        | No       | Use never or a RouterOS duration in whole seconds (0..4294967294). `{"type":"string"}`                                                                               |
| `offline_time`       | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                  |
| `disabled`           | No       | `{"type":"boolean"}`                                                                                                                                                 |

## remove_system_ups

**Remove System UPS** · Risk: **destructive**

Removes a UPS entry (`/system ups remove [find name=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## manage_iot_mqtt_session

**Manage one configured MQTT broker session** · Risk: **dangerous**

Connect or disconnect one configured broker, or subscribe or unsubscribe a single exact topic. With force=true, subscribe connects a disconnected broker first. Review any existing broker event scripts first. No wildcards, publish or payload inspection.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `broker`         | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9._-]{1,64}$"}`                                                                                                                            |
| `action`         | Yes      | `{"type":"string","enum":["connect","disconnect","subscribe","unsubscribe"]}`                                                                                                     |
| `topic`          | No       | `{"type":"string","minLength":1,"maxLength":200,"pattern":"^[A-Za-z0-9_./-]+$"}`                                                                                                  |
| `qos`            | No       | `{"type":"integer","minimum":0,"maximum":2}`                                                                                                                                      |
| `force`          | No       | Subscribe only. Connect first if disconnected. `{"type":"boolean"}`                                                                                                               |
| `confirm_target` | Yes      | Repeat action, broker and applicable topic separated by spaces. `{"type":"string"}`                                                                                               |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## manage_bluetooth_peripheral

**Manage a configured Bluetooth peripheral** · Risk: **dangerous**

Use only an authorized, preconfigured peripheral by exact name. Connect, disconnect, read one characteristic, subscribe or unsubscribe to notifications or indications, or write up to 20 bytes to a reviewed characteristic. Supply exactly one of data_hex, data_str or data_bytes for writes. Check the device specification first. No discovery, pairing or automated retries. Reads return a bounded value to the client only. Write without response cannot verify delivery.

| Parameter        | Required | Definition                                                                                                                                                                        |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `peripheral`     | Yes      | `{"type":"string","pattern":"^[A-Za-z0-9_.-]{1,64}$"}`                                                                                                                            |
| `action`         | Yes      | `{"type":"string","enum":["connect","disconnect","read","write","write-no-resp","subscribe","unsubscribe"]}`                                                                      |
| `uuid`           | No       | `{"type":"string","pattern":"^(?:[A-Fa-f0-9]{4}\|[A-Fa-f0-9]{8}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{12})$"}`                                                 |
| `type`           | No       | `{"type":"string","enum":["indication","notification"]}`                                                                                                                          |
| `data_hex`       | No       | `{"type":"string","pattern":"^(?:[a-fA-F0-9]{2}){1,20}$"}`                                                                                                                        |
| `data_str`       | No       | Text encoded as UTF-8, up to 20 bytes. `{"type":"string","minLength":1,"maxLength":20}`                                                                                           |
| `data_bytes`     | No       | One to twenty unsigned bytes, in transmission order. `{"minItems":1,"maxItems":20,"type":"array","items":{"type":"integer","minimum":0,"maximum":255}}`                           |
| `confirm_write`  | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `confirm_target` | Yes      | Repeat action, peripheral and applicable UUID separated by spaces. `{"type":"string"}`                                                                                            |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## read_modbus_holding_registers

**Read holding registers on an authorized Modbus instrument** · Risk: **dangerous**

Read 1 to 8 known holding registers on one authorized instrument. Use the instrument register map. Native TCP (default port 502) or serial RTU with fixed function 3. For RTU, supply register and count or encode that pair as data or values. No broadcast, arbitrary function, discovery or write. Confirm the transport and exact address range before reading.

| Parameter             | Required | Definition                                                                                                                                                                                           |
| --------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transport`           | Yes      | `{"type":"string","enum":["tcp","rtu"]}`                                                                                                                                                             |
| `ip`                  | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                         |
| `port`                | No       | TCP only. Defaults to 502. `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                          |
| `timeout_ms`          | No       | TCP response timeout in milliseconds. Use 10..10000. RouterOS 7.17.2 also accepts 0..9. `{"type":"integer","minimum":0,"maximum":10000}`                                                             |
| `rx_switch_offset_us` | No       | RTU only. Signed transmit to receive switch offset in microseconds for this request. `{"type":"integer","minimum":-2147483648,"maximum":2147483647}`                                                 |
| `unit`                | Yes      | `{"type":"integer","minimum":1,"maximum":247}`                                                                                                                                                       |
| `register`            | No       | First holding register. Required with count unless RTU data or values supply the pair. `{"type":"integer","minimum":0,"maximum":65535}`                                                              |
| `count`               | No       | Read 1 to 8 consecutive registers. `{"type":"integer","minimum":1,"maximum":8}`                                                                                                                      |
| `function`            | No       | Only Modbus function 3 (read holding registers). `{"type":"number","const":3}`                                                                                                                       |
| `data`                | No       | RTU only. Start register and count as two 16-bit hexadecimal words, e.g. 20000001. `{"type":"string","pattern":"^[0-9a-fA-F]{8}$"}`                                                                  |
| `values`              | No       | RTU only. Start register and count as four big-endian bytes, e.g. [32,0,0,1]. Use instead of data. `{"minItems":4,"maxItems":4,"type":"array","items":{"type":"integer","minimum":0,"maximum":255}}` |
| `as_value`            | No       | Return the one-shot sample as JSON on RouterOS with :serialize support. `{"type":"boolean"}`                                                                                                         |
| `confirm_target`      | Yes      | Repeat transport, IP if TCP (append :port for a non-default port), unit, start register and count separated by spaces. `{"type":"string"}`                                                           |
| `reason`              | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                    |

## decode_bluetooth_sensor_sample

**Decode metrics from one Bluetooth sensor sample** · Risk: **read**

Decode one supplied Bluetooth advertisement on the router. Returns only numeric metrics in °C, V, percent, seconds, g, dBm and packet counts. No radio scan or device identifiers.

| Parameter  | Required | Definition                                                                                                                                                       |
| ---------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mtik_key` | No       | Your encrypted MikroTik tag's 32 hexadecimal characters. RouterOS cannot confirm that this is the correct key. `{"type":"string","pattern":"^[0-9a-fA-F]{32}$"}` |
| `data_hex` | Yes      | One advertisement from your sensor, in hexadecimal without separators. `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}){1,255}$"}`                               |

## test_lora_lab_transmitter

**Request one fixed LoRa bench test** · Risk: **dangerous**

Send one fixed test marker on an authorized, shielded bench with one enabled LoRa radio. Use only a device-approved test channel, in the integer format of the RouterOS CLI example. Fixed 0 dBm request, SF7, 125 kHz and MOD_LORA. No payload input, continuous carrier or retry. Confirm the RF setup and device support independently before use.

| Parameter                | Required | Definition                                                                                                                                                                        |
| ------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `device_id`              | Yes      | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                                    |
| `frequency_hz`           | Yes      | `{"type":"integer","minimum":100000000,"maximum":1000000000}`                                                                                                                     |
| `confirm_shielded_bench` | Yes      | `{"type":"boolean","const":true}`                                                                                                                                                 |
| `confirm_channel`        | Yes      | Repeat the approved device ID, a space and test frequency in Hz. `{"type":"string"}`                                                                                              |
| `reason`                 | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
