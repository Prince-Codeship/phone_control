import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT ?? 8080);

type Role = 'device' | 'client';

interface AuthMessage {
  type: 'auth';
  role: Role;
  deviceId: string;
  token: string;
}

interface DeviceSession {
  ws: WebSocket;
  token: string;
  clients: Set<WebSocket>;
}

interface PendingClient {
  ws: WebSocket;
  token: string;
  deviceId: string;
}

const devices = new Map<string, DeviceSession>();
const pendingClients = new Map<string, Set<PendingClient>>();
const socketMeta = new WeakMap<
  WebSocket,
  { role: Role; deviceId: string; token: string }
>();

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function notifyClientsDeviceStatus(deviceId: string, online: boolean): void {
  const session = devices.get(deviceId);
  if (session) {
    for (const client of session.clients) {
      sendJson(client, { type: 'device_status', online });
    }
  }
  const waiting = pendingClients.get(deviceId);
  if (waiting) {
    for (const p of waiting) {
      sendJson(p.ws, { type: 'device_status', online });
    }
  }
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, connectedDevices: devices.size }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Mobile Remote Companion Relay Server');
});

const wss = new WebSocketServer({
  server,
  maxPayload: 32 * 1024 * 1024, // 32 MB for file & media transfers
});

// Keep Render/proxy WebSocket connections alive with a 20s heartbeat
setInterval(() => {
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.ping();
    }
  }
}, 20_000);

wss.on('connection', (ws) => {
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

      if (!deviceId || !token || (auth.role !== 'device' && auth.role !== 'client')) {
        sendJson(ws, { type: 'error', message: 'Invalid auth fields' });
        ws.close(4003, 'Invalid auth');
        return;
      }

      clearTimeout(authTimeout);

      if (auth.role === 'device') {
        const existing = devices.get(deviceId);
        if (existing && existing.token !== token) {
          sendJson(ws, { type: 'error', message: 'Token mismatch for deviceId' });
          ws.close(4004, 'Forbidden');
          return;
        }

        const clients = existing?.clients ?? new Set<WebSocket>();
        if (existing && existing.ws !== ws && existing.ws.readyState === WebSocket.OPEN) {
          existing.ws.close(4000, 'Replaced by new device connection');
        }

        // Move any waiting clients whose token matches into the active session
        const waiting = pendingClients.get(deviceId);
        if (waiting) {
          for (const p of waiting) {
            if (p.token === token && p.ws.readyState === WebSocket.OPEN) {
              clients.add(p.ws);
            } else if (p.ws.readyState === WebSocket.OPEN) {
              sendJson(p.ws, { type: 'error', message: 'Token mismatch with device' });
              p.ws.close(4004, 'Token mismatch');
            }
          }
          pendingClients.delete(deviceId);
        }

        devices.set(deviceId, { ws, token, clients });
        socketMeta.set(ws, { role: 'device', deviceId, token });
        sendJson(ws, { type: 'auth_ok', role: 'device', deviceId });
        notifyClientsDeviceStatus(deviceId, true);
        console.log(`[relay] Device connected: ${deviceId}`);
      } else {
        // Client authentication
        const session = devices.get(deviceId);
        if (session) {
          if (session.token !== token) {
            sendJson(ws, { type: 'error', message: 'Invalid pairing token' });
            ws.close(4004, 'Forbidden');
            return;
          }
          session.clients.add(ws);
          socketMeta.set(ws, { role: 'client', deviceId, token });
          sendJson(ws, { type: 'auth_ok', role: 'client', deviceId, deviceOnline: true });
          console.log(`[relay] Client connected to online device: ${deviceId}`);
        } else {
          let waiting = pendingClients.get(deviceId);
          if (!waiting) {
            waiting = new Set();
            pendingClients.set(deviceId, waiting);
          }
          waiting.add({ ws, token, deviceId });
          socketMeta.set(ws, { role: 'client', deviceId, token });
          sendJson(ws, { type: 'auth_ok', role: 'client', deviceId, deviceOnline: false });
          console.log(`[relay] Client waiting for offline device: ${deviceId}`);
        }
      }
      return;
    }

    // Authenticated message routing
    if (meta.role === 'client') {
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
      // From device -> broadcast to all authenticated clients for this deviceId
      const session = devices.get(meta.deviceId);
      if (session) {
        for (const client of session.clients) {
          sendJson(client, msg);
        }
      }
    }
  });

  ws.on('close', () => {
    clearTimeout(authTimeout);
    const meta = socketMeta.get(ws);
    if (!meta) return;

    if (meta.role === 'device') {
      const session = devices.get(meta.deviceId);
      if (session && session.ws === ws) {
        // Move connected clients back to pending so they auto-resume when device reconnects
        if (session.clients.size > 0) {
          let waiting = pendingClients.get(meta.deviceId);
          if (!waiting) {
            waiting = new Set();
            pendingClients.set(meta.deviceId, waiting);
          }
          for (const c of session.clients) {
            if (c.readyState === WebSocket.OPEN) {
              waiting.add({ ws: c, token: meta.token, deviceId: meta.deviceId });
            }
          }
        }
        devices.delete(meta.deviceId);
        notifyClientsDeviceStatus(meta.deviceId, false);
        console.log(`[relay] Device disconnected: ${meta.deviceId}`);
      }
    } else {
      const session = devices.get(meta.deviceId);
      session?.clients.delete(ws);
      const waiting = pendingClients.get(meta.deviceId);
      if (waiting) {
        for (const p of waiting) {
          if (p.ws === ws) waiting.delete(p);
        }
        if (waiting.size === 0) pendingClients.delete(meta.deviceId);
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[relay] Listening on http://0.0.0.0:${PORT}`);
});
