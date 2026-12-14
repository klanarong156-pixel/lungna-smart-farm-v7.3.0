import http from 'node:http';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { initializeApp, applicationDefault, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import mqtt from 'mqtt';
import { READ_FILTERS, isAllowedReadFilter, normalizeRole, topicMatches, validateCommand } from './policy.mjs';

const WS_PATH = '/ws';
const MAX_WS_BYTES = 8192;
const AUTH_TIMEOUT_MS = 6000;
const MEMBERSHIP_RECHECK_MS = 60_000;
const MAX_SESSION_MS = 50 * 60_000;
const MAX_CONNECTIONS_PER_IP = 20;
const MAX_CONNECTIONS_PER_INSTANCE = 500;
const MAX_REQUEST_IDS = 1024;

function requiredEnv(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function parseOrigins(value) {
  return new Set(String(value || '').split(',').map(item => item.trim()).filter(Boolean));
}

function sendJson(ws, value) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value));
}

function safeClose(ws, code, reason) {
  if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
    try { ws.close(code, reason.slice(0, 120)); } catch { ws.terminate(); }
  }
}

function errorCode(error) {
  const text = String(error?.code || error?.message || '').toLowerCase();
  if (/not.?authorized|auth|username|password/.test(text)) return 'BROKER_AUTH_FAILED';
  if (/timeout|timed out/.test(text)) return 'BROKER_TIMEOUT';
  return 'BROKER_UNAVAILABLE';
}

function buildServices() {
  const databaseURL = requiredEnv('FIREBASE_DATABASE_URL');
  const app = getApps()[0] || initializeApp({ credential: applicationDefault(), databaseURL });
  const auth = getAuth(app);
  const database = getDatabase(app);
  const brokerHost = requiredEnv('EMQX_HOST').replace(/^mqtts?:\/\//i, '').replace(/:\d+$/, '');
  if (!/^[A-Za-z0-9.-]+$/.test(brokerHost) || brokerHost.startsWith('.') || brokerHost.endsWith('.') || brokerHost.includes('..')) throw new Error('EMQX_HOST must be a hostname only');
  const brokerUsername = requiredEnv('EMQX_USERNAME');
  const brokerPassword = requiredEnv('EMQX_PASSWORD');
  const allowedOrigins = parseOrigins(requiredEnv('ALLOWED_ORIGINS'));
  if (!allowedOrigins.size || [...allowedOrigins].some(origin => !/^https:\/\//.test(origin))) throw new Error('ALLOWED_ORIGINS must contain HTTPS origins');

  return {
    allowedOrigins,
    async authenticate(idToken) {
      if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 8192) throw Object.assign(new Error('invalid token'), { code: 'AUTH_DENIED' });
      const decoded = await auth.verifyIdToken(idToken, true);
      if (!decoded.uid) throw Object.assign(new Error('missing uid'), { code: 'AUTH_DENIED' });
      const snapshot = await database.ref(`/members/${decoded.uid}`).get();
      const role = normalizeRole(snapshot.exists() ? snapshot.val() : null);
      if (!role) throw Object.assign(new Error('inactive membership'), { code: 'MEMBERSHIP_DENIED' });
      return { uid: decoded.uid, role };
    },
    async currentRole(uid) {
      const snapshot = await database.ref(`/members/${uid}`).get();
      return normalizeRole(snapshot.exists() ? snapshot.val() : null);
    },
    connectBroker(uid) {
      const suffix = crypto.randomBytes(10).toString('hex');
      return mqtt.connect(`mqtts://${brokerHost}:8883`, {
        clientId: `SF-GATEWAY-${crypto.createHash('sha256').update(uid).digest('hex').slice(0, 10)}-${suffix}`,
        username: brokerUsername,
        password: brokerPassword,
        clean: true,
        reconnectPeriod: 2000,
        connectTimeout: 15_000,
        keepalive: 30,
        protocolVersion: 4,
        rejectUnauthorized: true
      });
    }
  };
}

export function createGatewayServer({ services, logger = console, now = Date.now } = {}) {
  if (!services?.authenticate || !services?.currentRole || !services?.connectBroker || !(services.allowedOrigins instanceof Set)) {
    throw new Error('Gateway services are incomplete');
  }

  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_BYTES, perMessageDeflate: false });
  const connectionsByIp = new Map();
  const sessions = new Set();

  server.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin;
    let pathname;
    try { pathname = new URL(req.url || '/', 'http://gateway.local').pathname; }
    catch { socket.destroy(); return; }
    // Do not trust the client-controlled leftmost X-Forwarded-For value for rate limiting.
    const ip = String(req.socket.remoteAddress || 'unknown');
    const activeForIp = connectionsByIp.get(ip) || 0;
    if (pathname !== WS_PATH || !origin || !services.allowedOrigins.has(origin) || activeForIp >= MAX_CONNECTIONS_PER_IP || sessions.size >= MAX_CONNECTIONS_PER_INSTANCE) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    connectionsByIp.set(ip, activeForIp + 1);
    wss.handleUpgrade(req, socket, head, ws => {
      ws.gatewayIp = ip;
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', ws => {
    const createdAt = now();
    const session = {
      ws,
      uid: null,
      role: null,
      broker: null,
      subscriptions: new Set(),
      seenRequestIds: new Set(),
      authenticated: false,
      closed: false,
      authenticating: false
    };
    sessions.add(session);

    const authTimer = setTimeout(() => safeClose(ws, 4401, 'authentication_required'), AUTH_TIMEOUT_MS);
    const maxAgeTimer = setTimeout(() => safeClose(ws, 4401, 'session_refresh_required'), MAX_SESSION_MS);
    let membershipTimer = null;

    const cleanup = () => {
      if (session.closed) return;
      session.closed = true;
      clearTimeout(authTimer);
      clearTimeout(maxAgeTimer);
      clearInterval(membershipTimer);
      sessions.delete(session);
      const count = Math.max(0, (connectionsByIp.get(ws.gatewayIp) || 1) - 1);
      if (count === 0) connectionsByIp.delete(ws.gatewayIp);
      else connectionsByIp.set(ws.gatewayIp, count);
      if (session.broker) {
        session.broker.removeAllListeners();
        session.broker.end(true);
        session.broker = null;
      }
    };

    ws.on('message', async (raw, isBinary) => {
      if (isBinary || raw.length > MAX_WS_BYTES) return safeClose(ws, 4400, 'invalid_message');
      let message;
      try { message = JSON.parse(raw.toString('utf8')); }
      catch { return safeClose(ws, 4400, 'invalid_json'); }

      if (!session.authenticated) {
        if (message?.type !== 'auth' || typeof message.idToken !== 'string') return safeClose(ws, 4401, 'authentication_required');
        if (session.authenticating) return safeClose(ws, 4401, 'authentication_in_progress');
        session.authenticating = true;
        try {
          const identity = await services.authenticate(message.idToken);
          if (session.closed || ws.readyState !== WebSocket.OPEN) return;
          session.uid = identity.uid;
          session.role = identity.role;
          session.authenticated = true;
          clearTimeout(authTimer);
          session.broker = services.connectBroker(session.uid);
          const broker = session.broker;
          broker.on('connect', () => {
            if (session.closed || session.broker !== broker) return;
            const topics = [...session.subscriptions];
            const done = error => {
              if (error) return safeClose(ws, 4503, 'broker_unavailable');
              sendJson(ws, { type: 'connected', role: session.role });
            };
            if (topics.length) broker.subscribe(topics.map(topic => ({ topic, qos: 0 })), (error, granted = []) => {
              if (!error && granted.some(item => item.qos === 128)) error = new Error('subscription rejected');
              done(error);
            });
            else done();
          });
          broker.on('reconnect', () => sendJson(ws, { type: 'status', state: 'reconnecting' }));
          broker.on('offline', () => sendJson(ws, { type: 'status', state: 'reconnecting' }));
          broker.on('message', (topic, payload, packet) => {
            if (session.closed || ![...session.subscriptions].some(filter => topicMatches(filter, topic))) return;
            sendJson(ws, { type: 'message', topic, payload: payload.toString('utf8'), retain: Boolean(packet?.retain) });
          });
          broker.on('error', error => {
            logger.warn?.('MQTT gateway upstream error', { uid: session.uid, code: errorCode(error) });
            if (!broker.connected && errorCode(error) === 'BROKER_AUTH_FAILED') {
              safeClose(ws, 4503, 'broker_auth_failed');
              return;
            }
            sendJson(ws, { type: 'status', state: 'broker_error', code: errorCode(error) });
          });
          membershipTimer = setInterval(async () => {
            try {
              const role = await services.currentRole(session.uid);
              if (!role || role !== session.role) safeClose(ws, 4403, 'membership_changed');
            } catch {
              safeClose(ws, 4500, 'membership_check_failed');
            }
          }, MEMBERSHIP_RECHECK_MS);
          membershipTimer.unref?.();
          return;
        } catch (error) {
          logger.warn?.('MQTT gateway authentication denied', { code: errorCode(error) });
          return safeClose(ws, error?.code === 'MEMBERSHIP_DENIED' ? 4403 : 4401, 'authentication_denied');
        } finally {
          session.authenticating = false;
        }
      }

      if (message?.type === 'subscribe') {
        if (!Array.isArray(message.topics) || message.topics.length < 1 || message.topics.length > READ_FILTERS.length || message.topics.some(topic => !isAllowedReadFilter(topic))) {
          return sendJson(ws, { type: 'suback', requestId: message.requestId || null, error: 'TOPIC_DENIED' });
        }
        const fresh = message.topics.filter(topic => !session.subscriptions.has(topic));
        fresh.forEach(topic => session.subscriptions.add(topic));
        const broker = session.broker;
        if (!broker || !broker.connected) return sendJson(ws, { type: 'suback', requestId: message.requestId || null, error: 'BROKER_UNAVAILABLE' });
        if (!fresh.length) return sendJson(ws, { type: 'suback', requestId: message.requestId || null, granted: message.topics });
        broker.subscribe(fresh.map(topic => ({ topic, qos: 0 })), error => {
          if (error) {
            fresh.forEach(topic => session.subscriptions.delete(topic));
            return sendJson(ws, { type: 'suback', requestId: message.requestId || null, error: 'SUBSCRIBE_FAILED' });
          }
          sendJson(ws, { type: 'suback', requestId: message.requestId || null, granted: fresh });
        });
        return;
      }

      if (message?.type === 'publish') {
        const requestId = message.requestId;
        if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId) || session.seenRequestIds.has(requestId)) {
          return sendJson(ws, { type: 'puback', requestId: requestId || null, error: 'INVALID_OR_DUPLICATE_REQUEST_ID' });
        }
        session.seenRequestIds.add(requestId);
        if (session.seenRequestIds.size > MAX_REQUEST_IDS) session.seenRequestIds.delete(session.seenRequestIds.values().next().value);
        const decision = validateCommand({
          role: session.role,
          topic: message.topic,
          payload: message.payload,
          qos: message.qos,
          retain: message.retain
        });
        if (!decision.ok) return sendJson(ws, { type: 'puback', requestId, error: decision.code });
        const broker = session.broker;
        if (!broker?.connected) return sendJson(ws, { type: 'puback', requestId, error: 'BROKER_UNAVAILABLE' });
        broker.publish(message.topic, message.payload, { qos: 1, retain: false }, error => {
          sendJson(ws, { type: 'puback', requestId, error: error ? errorCode(error) : null });
        });
        return;
      }

      safeClose(ws, 4400, 'unsupported_message');
    });

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  return { server, wss };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const services = buildServices();
  const { server } = createGatewayServer({ services });
  const port = Number(process.env.PORT || 8080);
  server.listen(port, '0.0.0.0', () => console.log(`Smart Farm MQTT gateway listening on ${port}`));
}
