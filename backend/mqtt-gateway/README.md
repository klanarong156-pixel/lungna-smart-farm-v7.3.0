# Smart Farm MQTT Gateway

Cloud Run-compatible WebSocket gateway that validates Firebase ID tokens and live Realtime Database membership before opening a server-side EMQX connection. The browser never receives EMQX credentials. ESP8266 remains a direct MQTT/TLS client using its existing per-device credential and MQTT v2 contract.

## Runtime and security behavior

- Node.js 24.12+; WebSocket endpoint `/ws`; health endpoint `/healthz`.
- Requires `FIREBASE_DATABASE_URL`, `ALLOWED_ORIGINS`, `EMQX_HOST`, `EMQX_USERNAME`, and `EMQX_PASSWORD`.
- Uses Application Default Credentials (Cloud Run service account) for Firebase Admin; do not add a service-account JSON key to the repository/container.
- Each WebSocket must first send `{ "type": "auth", "idToken": "<Firebase ID token>" }`. Gateway verifies revocation and checks `/members/{uid}` for `active: true` and role `owner`, `operator`, or `viewer`.
- Viewer may subscribe to the exact read allowlist only. Owner/operator may publish the four relay, mode, and schedule command types with strict payload, QoS 1 and retain=false validation.
- Membership/role is rechecked every 60 seconds. A session is capped at 50 minutes; reconnect obtains a refreshed Firebase token.
- EMQX connection uses TLS port 8883. Keep the gateway EMQX account server-side, least-privileged, and unable to write unrelated namespaces. Do not use ESP device credentials for the gateway.

## Local tests

```sh
npm ci
npm test
```

The tests use mock Firebase/broker services and local WebSocket connections; they do not test a live Firebase project, EMQX account, Cloud Run deployment, or physical ESP8266.

## Deploy to Google Cloud Run

Use the Google Cloud project and region that own the Firebase project and EMQX deployment. This repository intentionally does not contain project IDs, credentials, or the resulting service URL.

1. Create/choose a Cloud Run service account with only the Firebase Realtime Database access it needs (prefer a custom least-privilege role or database rules/server-side IAM configuration approved for this project).
2. Add the five environment values above to the service configuration. Put the EMQX username/password in Secret Manager and map them to `EMQX_USERNAME`/`EMQX_PASSWORD`; do not pass them as build args or commit them.
3. Build/deploy this directory with Cloud Run, container port `8080`, ingress enabled, and WebSockets supported by the HTTPS endpoint. Use a concurrency/max-instance setting appropriate to the active socket count; this process maintains one upstream MQTT client per dashboard session and has an in-memory limit of 500 sockets per instance.
4. Set `ALLOWED_ORIGINS` to the exact HTTPS origin(s) of the deployed dashboard (no path), for example `https://<owner>.github.io`. For custom domain include its exact origin separately.
5. Verify `GET https://<service-url>/healthz` returns `{"status":"ok"}`. Then set `SmartFarmConfig.mqtt.gatewayUrl` in `dashboard/js/config.js` to `wss://<service-url>/ws` (the URL is public, not a secret), bump the service-worker cache version, and deploy the dashboard.
6. Ensure the EMQX gateway principal can subscribe only to the listed status topics and publish only to command topics; preserve the ESP device principal's current publish/subscribe contract. A shared EMQX principal is not equivalent to per-user ACL: per-user identity/role enforcement occurs at this gateway.
7. Test login/read-only Viewer, Operator command/ACK behavior, Owner behavior, disabled membership and reconnect/token refresh. Test relay safety and unchanged ESP behavior on real hardware before production use.

## Important current status

No live Cloud Run deployment, EMQX account configuration, Firebase production IAM setup, or hardware test has been performed as part of the repository change. Until a real service URL is configured in `dashboard/js/config.js` and deployment succeeds, the Dashboard gateway connection is intentionally unavailable.
