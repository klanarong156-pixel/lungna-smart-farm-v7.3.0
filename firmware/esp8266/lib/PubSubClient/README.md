# Local PubSubClient patch

This folder vendors the `PubSubClient` 2.8.0 source from `knolleary/PubSubClient` under its included upstream license. The local patch exposes the MQTT PUBLISH RETAIN and DUP bits synchronously through `wasRetainedMessage()` and `wasDuplicateMessage()` while preserving the upstream callback signature. `main.ino` uses those flags to reject retained or broker-replayed duplicate command packets before executing commands.

Keep this patch small and review upstream updates carefully. The PlatformIO registry dependency is intentionally removed from `platformio.ini` so the local patched library is selected deterministically. MQTT topics and payloads are unchanged. MQTT 3.1.1/PubSubClient 2.8.0 does not provide message-expiry properties; time-based expiry requires a separately versioned command-envelope/protocol migration and is not claimed by this patch.
