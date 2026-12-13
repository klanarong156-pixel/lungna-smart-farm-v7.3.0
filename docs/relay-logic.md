# Relay Logic — V7.3.0 MQTT v2 pin map

| UI | Firmware ID | NodeMCU pin / GPIO | ON | OFF | MQTT status |
|---|---|---|---|---|---|
| ปั๊มน้ำ | `pump` | D5 / GPIO14 | LOW | HIGH | `smartfarm/v2/relay/pump/status` |
| โซน 1 | `zone1` | D6 / GPIO12 | LOW | HIGH | `smartfarm/v2/relay/zone1/status` |
| ไฟบ้าน | `lighthome` | D7 / GPIO13 | LOW | HIGH | `smartfarm/v2/relay/lighthome/status` |
| ไฟศาลา | `lightsala` | D0 / GPIO16 | LOW | HIGH | `smartfarm/v2/relay/lightsala/status` |

Other I/O: DS3231 SDA=D2/GPIO4, SCL=D1/GPIO5; DHT11 data=D4/GPIO2; AP setup button=D3/GPIO0. Active-low relay logic is retained. Dashboard pin labels follow this table.

## Wiring and boot safety

- D0/GPIO16 has no reliable internal pull-up during reset. Use an external 10 kΩ pull-up from D0/relay input to 3.3 V so the active-low relay stays OFF while the ESP8266 resets; verify the relay interface is electrically compatible with 3.3 V or use an appropriate transistor/isolated driver. Firmware preloads D0 OFF and configures it before initializing the remaining relay pins. This is not a substitute for a hardware interlock, contactor, overload, or pump dry-run/float protection.
- D4/GPIO2 is a boot strap pin and must be high at boot; keep the DHT11 data line pulled up to 3.3 V (typically 4.7–10 kΩ, subject to the sensor board design).
- D3/GPIO0 is a boot strap pin. The normally-open AP button connects D3 to GND and is only pressed after the board has booted; never hold it while powering on or resetting. Hold for 2 seconds to open `SmartFarm_Setup`; it does not clear saved Wi-Fi credentials and is blocked while any relay is ON. The portal uses a random temporary WPA2 password printed to the local Serial Monitor at 115200 baud; keep the log private.
- The former separate physical Wi-Fi-reset button is removed because D1 is now RTC SCL. Send `RESET_WIFI` over the Serial Monitor to clear saved Wi-Fi; `OPEN_AP` opens the setup portal. The Serial port uses 115200 baud.
- Confirm relay module polarity and safe power-up with loads disconnected before attaching a pump or mains-powered equipment. Firmware/source tests cannot prove physical relay behavior.

## Dashboard and MQTT behavior

- `null` means no known state; never convert a disconnect to OFF.
- Commands are QoS 1, non-retained `ON`/`OFF`; PUBACK alone is not device acknowledgement. The Dashboard waits for matching live relay status (up to 9 seconds).
- Commands are disabled when MQTT/ESP is offline or heartbeat is stale, and high-impact actuator actions require confirmation.
- Schedules, AUTO/MANUAL mode, persistent emergency stop, OTA safe state and pump maximum runtime remain enforced by Firmware. Emergency reset does not resume AUTO; a separate explicit AUTO command is required.
