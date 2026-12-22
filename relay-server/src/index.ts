import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT ?? 8080);
const DATA_DIR = process.env.RELAY_DATA_DIR ?? path.resolve(process.cwd(), 'data');
const PINNED_DEVICE_ID = process.env.RELAY_DEVICE_ID?.trim() || '';
const PINNED_AUTH_HASH_HEX = process.env.RELAY_AUTH_HASH?.trim().toLowerCase() || '';
const MAX_STORED_ENVELOPES = 500;
const MAX_ENVELOPE_BYTES = 2 * 1024 * 1024; // Up to 2 MB per encrypted gallery/contacts/calls snapshot
const ALLOWED_VAULT_PREFIXES = ['gallery_', 'contacts_', 'calls_'] as const;

type Role = 'device' | 'client';

interface AuthMessage {
  type: 'auth';
  role: Role;
  deviceId: string;
  token: string;
}

interface EncryptedEnvelope {
  type: 'e2ee';
  iv: string;
  ct: string;
  vaultKey?: string;
  storedAt: number;
}

interface DeviceSession {
  ws: WebSocket;
  tokenHash: Buffer;
  client: WebSocket | null; // Strict 1-to-1: max 1 active client IP per device
  clientIp: string | null;
}

interface PendingClient {
  ws: WebSocket;
  tokenHash: Buffer;
  ip: string;
}

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

const devices = new Map<string, DeviceSession>();
const pendingClients = new Map<string, PendingClient>();
const socketMeta = new WeakMap<
  WebSocket,
  { role: Role; deviceId: string; ip: string; msgCount: number; windowStart: number }
>();

// Rate limiting & brute-force tracking per IP
const ipConnHistory = new Map<string, number[]>();
const ipActiveCount = new Map<string, number>();
const ipAuthFailures = new Map<string, { count: number; bannedUntil: number }>();

const MAX_CONNS_PER_MIN = 20;
const MAX_CONCURRENT_PER_IP = 4;
const MAX_AUTH_FAILURES = 5;
const BAN_DURATION_MS = 15 * 60 * 1000;
const MSG_WINDOW_MS = 1_000;
const MAX_MSGS_PER_SEC_DEVICE = 80;
const MAX_MSGS_PER_SEC_CLIENT = 45;

function storePathFor(deviceId: string): string {
  const safeId = crypto.createHash('sha256').update(deviceId, 'utf8').digest('hex').slice(0, 24);
  return path.join(DATA_DIR, `vault_${safeId}.json`);
}

function loadEnvelopes(deviceId: string): EncryptedEnvelope[] {
  const file = storePathFor(deviceId);
  try {
    if (!fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as EncryptedEnvelope[]) : [];
  } catch {
    return [];
  }
}

function saveEnvelopes(deviceId: string, list: EncryptedEnvelope[]): void {
  const file = storePathFor(deviceId);
  try {
    fs.writeFileSync(file, JSON.stringify(list), { mode: 0o600 });
  } catch {
    // Ignore disk write errors
  }
}

function isAllowedVaultKey(vaultKey: unknown): vaultKey is string {
  if (typeof vaultKey !== 'string' || !vaultKey) return false;
  return ALLOWED_VAULT_PREFIXES.some((prefix) => vaultKey.startsWith(prefix));
}

function storeAllowedEnvelope(deviceId: string, msg: Record<string, unknown>): void {
  if (msg.type !== 'e2ee' || typeof msg.iv !== 'string' || typeof msg.ct !== 'string') {
    return; // Never store unencrypted payloads
  }
  if (!isAllowedVaultKey(msg.vaultKey)) {
    return; // Only store gallery, contacts, and call logs in DB — nothing else
  }
  if (msg.ct.length > MAX_ENVELOPE_BYTES) {
    return;
  }
  const list = loadEnvelopes(deviceId);
  const entry: EncryptedEnvelope = {
    type: 'e2ee',
    iv: msg.iv,
    ct: msg.ct,
    vaultKey: msg.vaultKey,
    storedAt: Date.now(),
  };
  const existingIdx = list.findIndex((item) => item.vaultKey === msg.vaultKey);
  if (existingIdx >= 0) {
    list[existingIdx] = entry;
  } else {
    list.push(entry);
  }
  if (list.length > MAX_STORED_ENVELOPES) {
    // Keep core snapshot keys (contacts_list, call_logs_history, gallery_list) and trim oldest thumbnails/events
    const pinned = list.filter(
      (e) => e.vaultKey === 'contacts_list' || e.vaultKey === 'calls_history' || e.vaultKey === 'gallery_list'
    );
    const rest = list.filter(
      (e) => e.vaultKey !== 'contacts_list' && e.vaultKey !== 'calls_history' && e.vaultKey !== 'gallery_list'
    );
    const keepRest = rest.slice(-(MAX_STORED_ENVELOPES - pinned.length));
    saveEnvelopes(deviceId, [...pinned, ...keepRest]);
    return;
  }
  saveEnvelopes(deviceId, list);
}

function replayStoredEnvelopes(ws: WebSocket, deviceId: string): void {
  const list = loadEnvelopes(deviceId);
  for (const env of list) {
    sendJson(ws, { type: 'e2ee', iv: env.iv, ct: env.ct });
  }
}

function getClientIp(req: http.IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function hashToken(token: string): Buffer {
  return crypto.createHash('sha256').update(token, 'utf8').digest();
}

function tokensEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyPinnedCredentials(deviceId: string, token: string): boolean {
  if (PINNED_DEVICE_ID && deviceId !== PINNED_DEVICE_ID) {
    return false;
  }
  if (PINNED_AUTH_HASH_HEX) {
    if (!/^[0-9a-f]{64}$/.test(PINNED_AUTH_HASH_HEX)) return false;
    const expected = Buffer.from(PINNED_AUTH_HASH_HEX, 'hex');
    const provided = Buffer.from(token.toLowerCase(), 'hex');
    // Support either raw relayAuthToken (64-hex SHA256) or hashing if non-hex
    if (provided.length === 32 && /^[0-9a-f]{64}$/i.test(token)) {
      return tokensEqual(provided, expected);
    }
    return tokensEqual(hashToken(token), expected);
  }
  return true;
}

function isIpBanned(ip: string): boolean {
  const rec = ipAuthFailures.get(ip);
  if (!rec) return false;
  if (Date.now() > rec.bannedUntil) {
    if (rec.bannedUntil > 0) ipAuthFailures.delete(ip);
    return false;
  }
  return rec.count >= MAX_AUTH_FAILURES;
}

function recordAuthFailure(ip: string): void {
  const prev = ipAuthFailures.get(ip) ?? { count: 0, bannedUntil: 0 };
  const nextCount = prev.count + 1;
  ipAuthFailures.set(ip, {
    count: nextCount,
    bannedUntil: nextCount >= MAX_AUTH_FAILURES ? Date.now() + BAN_DURATION_MS : 0,
  });
}

function clearAuthFailures(ip: string): void {
  ipAuthFailures.delete(ip);
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function notifyClientDeviceStatus(deviceId: string, online: boolean): void {
  const session = devices.get(deviceId);
  if (session?.client) {
    sendJson(session.client, { type: 'device_status', online });
  }
  const waiting = pendingClients.get(deviceId);
  if (waiting) {
    sendJson(waiting.ws, { type: 'device_status', online });
  }
}

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Mobile Remote Companion Encrypted Relay');
});

const wss = new WebSocketServer({
  server,
  maxPayload: 26 * 1024 * 1024, // 26 MB max frame
});

// Keep Render/proxy WebSocket connections alive with a 20s heartbeat
setInterval(() => {
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.ping();
    }
  }
}, 20_000);

// Periodic cleanup of stale IP rate-limit maps
setInterval(() => {
  const now = Date.now();
  for (const [ip, times] of ipConnHistory) {
    const fresh = times.filter((t) => now - t < 60_000);
    if (fresh.length === 0) ipConnHistory.delete(ip);
    else ipConnHistory.set(ip, fresh);
  }
  for (const [ip, rec] of ipAuthFailures) {
    if (rec.bannedUntil > 0 && now > rec.bannedUntil) {
      ipAuthFailures.delete(ip);
    }
  }
}, 60_000);

wss.on('connection', (ws, req) => {
  const ip = getClientIp(req);

  if (isIpBanned(ip)) {
    sendJson(ws, { type: 'error', message: 'Too many failed auth attempts. Try again later.' });
    ws.close(4029, 'Banned');
    return;
  }

  const now = Date.now();
  const recentConns = (ipConnHistory.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recentConns.length >= MAX_CONNS_PER_MIN) {
    sendJson(ws, { type: 'error', message: 'Connection rate limit exceeded' });
    ws.close(4029, 'Rate limited');
    return;
  }
  recentConns.push(now);
  ipConnHistory.set(ip, recentConns);

  const active = ipActiveCount.get(ip) ?? 0;
  if (active >= MAX_CONCURRENT_PER_IP) {
    sendJson(ws, { type: 'error', message: 'Too many concurrent connections from this IP' });
    ws.close(4029, 'Too many concurrent connections');
    return;
  }
  ipActiveCount.set(ip, active + 1);

  const authTimeout = setTimeout(() => {
    if (!socketMeta.has(ws)) {
      sendJson(ws, { type: 'error', message: 'Authentication timeout' });
      ws.close(4001, 'Auth timeout');
    }
  }, 10_000);

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    } catch {
      sendJson(ws, { type: 'error', message: 'Invalid JSON payload' });
      return;
    }

    const meta = socketMeta.get(ws);
    if (!meta) {
      if (msg.type !== 'auth') {
        sendJson(ws, { type: 'error', message: 'Must authenticate first' });
        ws.close(4002, 'Unauthenticated');
        return;
      }

      const auth = msg as unknown as AuthMessage;
      const deviceId = typeof auth.deviceId === 'string' ? auth.deviceId.trim() : '';
      const token = typeof auth.token === 'string' ? auth.token.trim() : '';

      if (!deviceId || deviceId.length > 64 || !token || (auth.role !== 'device' && auth.role !== 'client')) {
        recordAuthFailure(ip);
        sendJson(ws, { type: 'error', message: 'Invalid auth fields' });
        ws.close(4003, 'Invalid auth');
        return;
      }

      if (!verifyPinnedCredentials(deviceId, token)) {
        recordAuthFailure(ip);
        sendJson(ws, { type: 'error', message: 'Unauthorized device or token' });
        ws.close(4004, 'Forbidden');
        return;
      }

      clearTimeout(authTimeout);
      const tokenHash = hashToken(token);

      if (auth.role === 'device') {
        const existing = devices.get(deviceId);
        if (existing && !tokensEqual(existing.tokenHash, tokenHash)) {
          recordAuthFailure(ip);
          sendJson(ws, { type: 'error', message: 'Token mismatch for deviceId' });
          ws.close(4004, 'Forbidden');
          return;
        }

        let pairedClient: WebSocket | null = existing?.client ?? null;
        let pairedClientIp: string | null = existing?.clientIp ?? null;
        if (existing && existing.ws !== ws && existing.ws.readyState === WebSocket.OPEN) {
          existing.ws.close(4000, 'Replaced by new device connection');
        }

        const waiting = pendingClients.get(deviceId);
        if (waiting) {
          if (tokensEqual(waiting.tokenHash, tokenHash) && waiting.ws.readyState === WebSocket.OPEN) {
            if (!pairedClient || pairedClient.readyState !== WebSocket.OPEN || pairedClientIp === waiting.ip) {
              if (pairedClient && pairedClient !== waiting.ws && pairedClient.readyState === WebSocket.OPEN) {
                pairedClient.close(4000, 'Replaced by same-IP reconnect');
              }
              pairedClient = waiting.ws;
              pairedClientIp = waiting.ip;
            } else {
              sendJson(waiting.ws, {
                type: 'error',
                message: '1-to-1 lock: Another PC is already connected to this phone',
              });
              waiting.ws.close(4009, '1-to-1 lock');
            }
          } else if (waiting.ws.readyState === WebSocket.OPEN) {
            sendJson(waiting.ws, { type: 'error', message: 'Token mismatch with device' });
            waiting.ws.close(4004, 'Token mismatch');
          }
          pendingClients.delete(deviceId);
        }

        clearAuthFailures(ip);
        devices.set(deviceId, { ws, tokenHash, client: pairedClient, clientIp: pairedClientIp });
        socketMeta.set(ws, { role: 'device', deviceId, ip, msgCount: 0, windowStart: Date.now() });
        sendJson(ws, { type: 'auth_ok', role: 'device', deviceId });
        notifyClientDeviceStatus(deviceId, true);
        console.log(`[relay] Device connected: ${deviceId}`);
      } else {
        // Strict 1-to-1 client authentication (1 IP = 1 PC; same IP can always reconnect seamlessly)
        const session = devices.get(deviceId);
        if (session) {
          if (!tokensEqual(session.tokenHash, tokenHash)) {
            recordAuthFailure(ip);
            sendJson(ws, { type: 'error', message: 'Invalid pairing token' });
            ws.close(4004, 'Forbidden');
            return;
          }
          if (session.client && session.client !== ws && session.client.readyState === WebSocket.OPEN) {
            if (session.clientIp === ip) {
              session.client.close(4000, 'Replaced by same-IP reconnect');
            } else {
              sendJson(ws, {
                type: 'error',
                message: '1-to-1 lock: Another PC is already connected to this phone',
              });
              ws.close(4009, '1-to-1 lock');
              return;
            }
          }
          clearAuthFailures(ip);
          session.client = ws;
          session.clientIp = ip;
          socketMeta.set(ws, { role: 'client', deviceId, ip, msgCount: 0, windowStart: Date.now() });
          sendJson(ws, { type: 'auth_ok', role: 'client', deviceId, deviceOnline: true });
          replayStoredEnvelopes(ws, deviceId);
          console.log(`[relay] 1-to-1 client connected (${ip}) to online device: ${deviceId}`);
        } else {
          const waiting = pendingClients.get(deviceId);
          if (waiting && waiting.ws !== ws && waiting.ws.readyState === WebSocket.OPEN) {
            if (waiting.ip === ip) {
              waiting.ws.close(4000, 'Replaced by same-IP reconnect');
            } else {
              sendJson(ws, {
                type: 'error',
                message: '1-to-1 lock: Another PC is already waiting for this phone',
              });
              ws.close(4009, '1-to-1 lock');
              return;
            }
          }
          clearAuthFailures(ip);
          pendingClients.set(deviceId, { ws, tokenHash, ip });
          socketMeta.set(ws, { role: 'client', deviceId, ip, msgCount: 0, windowStart: Date.now() });
          sendJson(ws, { type: 'auth_ok', role: 'client', deviceId, deviceOnline: false });
          replayStoredEnvelopes(ws, deviceId);
          console.log(`[relay] 1-to-1 client waiting (${ip}) for offline device: ${deviceId}`);
        }
      }
      return;
    }

    // Per-socket message rate limit
    const tNow = Date.now();
    if (tNow - meta.windowStart > MSG_WINDOW_MS) {
      meta.windowStart = tNow;
      meta.msgCount = 0;
    }
    meta.msgCount += 1;
    const limit = meta.role === 'device' ? MAX_MSGS_PER_SEC_DEVICE : MAX_MSGS_PER_SEC_CLIENT;
    if (meta.msgCount > limit) {
      sendJson(ws, { type: 'error', message: 'Message rate limit exceeded' });
      return;
    }

    if (meta.role === 'client') {
      if (msg.type === 'clear_encrypted_store') {
        saveEnvelopes(meta.deviceId, []);
        sendJson(ws, { type: 'store_cleared', ok: true });
        return;
      }

      const session = devices.get(meta.deviceId);
      if (!session || session.ws.readyState !== WebSocket.OPEN) {
        sendJson(ws, {
          type: 'error',
          message: 'Device is offline',
          requestId: msg.requestId ?? null,
        });
        return;
      }
      sendJson(session.ws, msg);
    } else {
      // Persist allowed DB categories (gallery, contacts, call logs) regardless of whether client is online
      storeAllowedEnvelope(meta.deviceId, msg);
      const session = devices.get(meta.deviceId);
      if (session?.client && session.client.readyState === WebSocket.OPEN) {
        sendJson(session.client, msg);
      }
    }
  });

  ws.on('close', () => {
    clearTimeout(authTimeout);
    const curActive = ipActiveCount.get(ip) ?? 1;
    if (curActive <= 1) ipActiveCount.delete(ip);
    else ipActiveCount.set(ip, curActive - 1);

    const meta = socketMeta.get(ws);
    if (!meta) return;

    if (meta.role === 'device') {
      const session = devices.get(meta.deviceId);
      if (session && session.ws === ws) {
        if (session.client && session.client.readyState === WebSocket.OPEN) {
          const curClient = session.client;
          const clientMeta = socketMeta.get(curClient);
          if (clientMeta) {
            pendingClients.set(meta.deviceId, {
              ws: curClient,
              tokenHash: session.tokenHash,
              ip: clientMeta.ip,
            });
          }
        }
        devices.delete(meta.deviceId);
        notifyClientDeviceStatus(meta.deviceId, false);
        console.log(`[relay] Device disconnected: ${meta.deviceId}`);
      }
    } else {
      const session = devices.get(meta.deviceId);
      if (session && session.client === ws) {
        session.client = null;
        session.clientIp = null;
      }
      const waiting = pendingClients.get(meta.deviceId);
      if (waiting && waiting.ws === ws) {
        pendingClients.delete(meta.deviceId);
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[relay] Encrypted 1-to-1 Backend listening on http://0.0.0.0:${PORT}`);
});
