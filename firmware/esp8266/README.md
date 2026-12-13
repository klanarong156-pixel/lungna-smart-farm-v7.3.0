# ESP8266 Firmware V7.3.0

Source: `src/main.ino` · target `nodemcuv2` · firmware string `V7.3.0-MQTT-V2-PINMAP`. This revision uses MQTT namespace `smartfarm/v2/`, declares `mqtt_protocol: 2` in device status, and applies the approved pin map.

- Relay: D5 pump, D6 zone1, D7 house light, D0 pavilion light; active-low.
- DS3231: SDA D2, SCL D1. DHT11 data: D4. AP setup button: D3 to GND (press only after boot).
- Wi-Fi reset is available through Serial command `RESET_WIFI`; `OPEN_AP` or the D3-to-GND button held for 2 seconds after boot opens the provisioning portal. The AP uses a random temporary WPA2 password printed to Serial at 115200 baud; keep that log private.
- D0 requires a 10 kΩ pull-up to 3.3 V during reset; D4/GPIO2 must be high at boot; do not hold the D3/GPIO0 setup button during reset/power-on. See `docs/relay-logic.md`.
- ESP MQTT transport remains certificate-validated TLS on port 8883; Dashboard uses WSS 8084 `/mqtt`.

Build: install PlatformIO, then run `pio run -e nodemcuv2` from this directory. The checked-in CA/hostname are connection metadata, not MQTT login credentials. Broker credentials are entered during device provisioning and are not embedded in source.

The MQTT protocol v2 rollout is coordinated: deploy Dashboard and update EMQX ACLs for `smartfarm/v2/#` before flashing. This firmware does not subscribe to legacy unversioned command topics. Build success does not prove relay polarity, wiring, ESP boot behavior, broker ACL, or pump safety; test with loads disconnected first.
