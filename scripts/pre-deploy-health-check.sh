#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

log() { printf '\n[health-check] %s\n' "$1"; }
fail() { printf '\n[health-check] FAILED: %s\n' "$1" >&2; exit 1; }
warn() { printf '[health-check] WARNING: %s\n' "$1" >&2; }

usage() {
  cat <<'EOF'
Usage: ./scripts/pre-deploy-health-check.sh [options]

Safe by default: no firmware flash and no MQTT command publish.

Options:
  --allow-dirty       Allow a non-clean git working tree.
  --build-firmware    Build firmware with PlatformIO if pio is installed.
  --live-mqtt         Run the read-only MQTT health check; requires credentials
                      in MQTT_URL, MQTT_USERNAME and MQTT_PASSWORD.
  --help              Show this help.

Equivalent environment variables:
  ALLOW_DIRTY=1       Same as --allow-dirty.
  BUILD_FIRMWARE=1    Same as --build-firmware.
  MQTT_HEALTHCHECK=1  Same as --live-mqtt.
  MQTT_HEALTHCHECK_TIMEOUT_MS=30000 (5,000-120,000 ms)
  EXPECTED_FIRMWARE=V7.3.0-MQTT-V2-PINMAP
EOF
}

allow_dirty="${ALLOW_DIRTY:-0}"
build_firmware="${BUILD_FIRMWARE:-0}"
run_mqtt="${MQTT_HEALTHCHECK:-0}"

while (($#)); do
  case "$1" in
    --allow-dirty) allow_dirty=1 ;;
    --build-firmware) build_firmware=1 ;;
    --live-mqtt) run_mqtt=1 ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; fail "unknown option: $1" ;;
  esac
  shift
done

command -v git >/dev/null 2>&1 || fail 'git is required'
command -v node >/dev/null 2>&1 || fail 'Node.js is required'
command -v python3 >/dev/null 2>&1 || fail 'Python 3 is required'

log 'Checking repository state'
if [[ "$allow_dirty" != "1" ]]; then
  if [[ -n "$(git status --porcelain)" ]]; then
    git status --short >&2
    fail 'working tree is not clean; review or commit changes, or use --allow-dirty deliberately'
  fi
else
  warn 'working tree check bypassed by --allow-dirty'
fi

log 'Checking tracked firmware sources for unsafe production settings'
if git grep -nE 'setInsecure[[:space:]]*\(' -- firmware dashboard >/dev/null 2>&1; then
  git grep -nE 'setInsecure[[:space:]]*\(' -- firmware dashboard >&2 || true
  fail 'setInsecure() found in firmware/dashboard source'
fi

secrets_header='firmware/esp8266/src/emqx_secrets.h'
[[ -f "$secrets_header" ]] || fail "$secrets_header is missing"
if grep -nE 'MQTT_(PASSWORD|PASS|USERNAME|USER)|OTA_(PASSWORD|PASS)|BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY|gh[pousr]_[A-Za-z0-9]+' "$secrets_header" >/dev/null; then
  grep -nE 'MQTT_(PASSWORD|PASS|USERNAME|USER)|OTA_(PASSWORD|PASS)|BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY|gh[pousr]_[A-Za-z0-9]+' "$secrets_header" >&2 || true
  fail 'credential-like material found in firmware secret header'
fi

log 'Running repository pre-deploy gate'
# The wrapper owns the optional live check below; keep the underlying gate
# static so MQTT_HEALTHCHECK=1 cannot cause a duplicate broker session.
MQTT_HEALTHCHECK=0 ./scripts/pre-deploy-check.sh

if [[ "$build_firmware" == "1" ]]; then
  command -v pio >/dev/null 2>&1 || fail 'PlatformIO (pio) is required for --build-firmware'
  log 'Building firmware without flashing hardware'
  (
    cd firmware/esp8266
    pio run -e nodemcuv2
  )
else
  log 'Skipping firmware build (use --build-firmware to compile; this never flashes)'
fi

if [[ "$run_mqtt" == "1" ]]; then
  [[ -d node_modules/mqtt ]] || fail 'MQTT health check requires npm ci first'
  : "${MQTT_URL:?MQTT_URL is required for --live-mqtt}"
  : "${MQTT_USERNAME:?MQTT_USERNAME is required for --live-mqtt}"
  : "${MQTT_PASSWORD:?MQTT_PASSWORD is required for --live-mqtt}"
  log 'Running read-only MQTT health check; no relay/mode/schedule commands are published'
  MQTT_HEALTHCHECK=1 node scripts/mqtt-health-check.cjs
else
  log 'Skipping live MQTT check (use --live-mqtt only with a test broker/device and read-only intent)'
fi

log 'PASS: pre-deploy health checks completed; no firmware was flashed'
