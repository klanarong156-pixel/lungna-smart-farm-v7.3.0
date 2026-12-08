# Dashboard behavior and access

Dashboard uses Firebase Email/Password + an active `/members/{uid}` record before loading MQTT.js or the application modules. Member records require `active: true` and one of `owner`, `operator`, `viewer`; membership is watched during the session and access is removed if it changes. No public sign-up is provided. See [firebase-auth-setup.md](firebase-auth-setup.md).

## Navigation and roles

Primary views are overview, sensors, water control, alerts/events, reports/finance, and settings. Mobile uses large touch targets for control. Viewer can inspect telemetry and the water page but cannot send relay/mode/schedule commands; operator can control equipment and connect MQTT; owner has full system settings and local finance access. Role checks in the browser are UX guards, not a server-side authorization boundary.

## Live data and safety

Only firmware-reported data is shown. DHT11 is the supported environmental sensor; no soil moisture or simulated readings are generated. Broker connection status is separate from ESP heartbeat liveness. Relay actions require live ESP state, confirmation and matching device status acknowledgement; MQTT PUBACK alone is not success. Emergency and scheduling logic remain enforced by ESP8266.

## MQTT and hardware version

Current Dashboard and Firmware use `smartfarm/v2/` topics and `mqtt_protocol: 2`; topics, payloads, QoS, retain and ACK behavior are specified in [mqtt-topics.md](mqtt-topics.md). Dashboard uses WSS 8084 `/mqtt`; ESP uses TLS 8883. Update EMQX ACLs for the v2 namespace before flashing/deploying.

Current firmware pin map: relays D5/D6/D7/D0 (active-low); DS3231 SDA D2/SCL D1; DHT11 D4; AP setup D3. See [relay-logic.md](relay-logic.md) for boot strap and wiring requirements. This map is source-level only until verified with the actual NodeMCU/relay board and loads disconnected.
