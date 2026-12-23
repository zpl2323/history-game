// 他的故事 History —— 权威 WebSocket 服务器（跨设备多人联机）。
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyCommand, viewFor, createGame, nextPhase } from '../js/engine.js';
import { makeSeed } from '../js/prng.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PORT = process.env.PORT || 8000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const httpServer = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') path = '/index.html';
    const file = join(ROOT, path);
    if (!file.startsWith(ROOT)) { res.writeHead(403).end('Forbidden'); return; }
    const data = await readFile(file);
    const type = MIME[extname(file)] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store, no-cache, must-revalidate' };
    if (/\.(js|css|html|json|svg)$/.test(file) && data.length > 512) {
      const gz = gzipSync(data);
      if (gz.length < data.length) {
        headers['Content-Encoding'] = 'gzip';
        res.writeHead(200, headers);
        res.end(gz);
        return;
      }
    }
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
});

const wss = new WebSocketServer({ server: httpServer });

const rooms = new Map();
const clients = new Map();

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeCode() {
  let c = '';
  for (let i = 0; i < 6; i++) c += CHARS[Math.floor(Math.random() * CHARS.length)];
  return c;
}

function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function roomSummary(room) {
  return {
    code: room.code, hostId: room.hostId, password: !!room.password,
    players: room.players.map(p => ({ id: p.id, name: p.name, ready: p.ready })),
    started: room.started,
  };
}

function broadcastRoom(room, msg) {
  for (const [ws, c] of clients) if (c.code === room.code) send(ws, msg);
}

function broadcastToPlayer(room, pid, msg) {
  for (const [ws, c] of clients) if (c.code === room.code && c.id === pid) send(ws, msg);
}

function broadcastStates(room) {
  if (!room.state) return;
  for (const p of room.players) {
    broadcastToPlayer(room, p.id, { t: 'game.state', state: viewFor(room.state, p.id) });
  }
}

function roomList() {
  return Object.fromEntries(
    [...rooms.values()].filter(r => !r.started).map(r => [r.code, roomSummary(r)])
  );
}

function handleCommand(room, playerId, cmd) {
  const res = applyCommand(room.state, playerId, cmd);
  broadcastStates(room);
  broadcastToPlayer(room, playerId, { t: 'command.result', res });
}

function handleNext(room, playerId) {
  const res = nextPhase(room.state);
  broadcastStates(room);
  broadcastToPlayer(room, playerId, { t: 'command.result', res });
}

wss.on('connection', (ws) => {
  const client = { id: null, name: '', code: null };
  clients.set(ws, client);

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || !msg.t) return;
    const c = clients.get(ws);
    if (!c) return;

    switch (msg.t) {
      case 'hello': {
        c.id = msg.id; c.name = msg.name || '';
        send(ws, { t: 'hello.ack', rooms: roomList() });
        break;
      }
      case 'room.list': {
        send(ws, { t: 'room.list', rooms: roomList() });
        break;
      }
      case 'room.create': {
        if (!c.id) return;
        c.name = msg.name || c.name || '玩家';
        const code = makeCode();
        const room = { code, hostId: c.id, password: msg.password || '', players: [], state: null, started: false };
        rooms.set(code, room);
        c.code = code;
        if (!room.players.some(p => p.id === c.id)) room.players.push({ id: c.id, name: c.name, ready: false });
        send(ws, { t: 'room.joined', room: roomSummary(room) });
        broadcastRoom(room, { t: 'room.list', rooms: roomList() });
        break;
      }
      case 'room.join': {
        if (!c.id) return;
        c.name = msg.name || c.name || '玩家';
        const code = String(msg.code || '').toUpperCase().trim();
        const room = rooms.get(code);
        if (!room) { send(ws, { t: 'room.join.result', ok: false, error: '房间不存在' }); break; }
        if (room.started) { send(ws, { t: 'room.join.result', ok: false, error: '对局已开始' }); break; }
        if (room.password && room.password !== (msg.password || '')) { send(ws, { t: 'room.join.result', ok: false, error: '密码错误' }); break; }
        if (room.players.length >= 8) { send(ws, { t: 'room.join.result', ok: false, error: '房间已满' }); break; }
        if (!room.players.some(p => p.id === c.id)) room.players.push({ id: c.id, name: c.name, ready: false });
        c.code = code;
        send(ws, { t: 'room.join.result', ok: true, room: roomSummary(room) });
        broadcastRoom(room, { t: 'room.changed', room: roomSummary(room) });
        broadcastRoom(room, { t: 'room.list', rooms: roomList() });
        break;
      }
      case 'room.leave': {
        const room = rooms.get(c.code);
        if (room) {
          room.players = room.players.filter(p => p.id !== c.id);
          if (!room.players.length) rooms.delete(room.code);
          else {
            if (room.hostId === c.id) room.hostId = room.players[0].id;
            broadcastRoom(room, { t: 'room.changed', room: roomSummary(room) });
          }
        }
        c.code = null;
        send(ws, { t: 'room.list', rooms: roomList() });
        break;
      }
      case 'room.ready': {
        const room = rooms.get(c.code);
        if (!room) break;
        const me = room.players.find(p => p.id === c.id);
        if (me) me.ready = !!msg.ready;
        broadcastRoom(room, { t: 'room.changed', room: roomSummary(room) });
        break;
      }
      case 'room.start': {
        const room = rooms.get(c.code);
        if (!room || room.hostId !== c.id) { send(ws, { t: 'room.start.result', ok: false, error: '仅房主可开局' }); break; }
        if (room.players.length < 4 || room.players.length > 8) { send(ws, { t: 'room.start.result', ok: false, error: '人数需 4–8' }); break; }
        if (!room.players.every(p => p.ready)) { send(ws, { t: 'room.start.result', ok: false, error: '玩家未全部准备' }); break; }
        const list = room.players.map(p => ({ id: p.id, name: p.name }));
        room.state = createGame(list, makeSeed());
        room.started = true;
        send(ws, { t: 'room.start.result', ok: true });
        broadcastRoom(room, { t: 'room.changed', room: roomSummary(room) });
        broadcastStates(room);
        break;
      }
      case 'game.command': {
        const room = rooms.get(c.code);
        if (!room || !room.state) break;
        handleCommand(room, c.id, msg.cmd);
        break;
      }
      case 'game.next': {
        const room = rooms.get(c.code);
        if (!room || !room.state) break;
        handleNext(room, c.id);
        break;
      }
    }
  });

  ws.on('close', () => {
    const c = clients.get(ws);
    if (!c) return;
    const room = c.code ? rooms.get(c.code) : null;
    if (room) {
      room.players = room.players.filter(p => p.id !== c.id);
      if (!room.players.length) rooms.delete(room.code);
      else {
        if (room.hostId === c.id) room.hostId = room.players[0].id;
        broadcastRoom(room, { t: 'room.changed', room: roomSummary(room) });
      }
    }
    clients.delete(ws);
  });
});

httpServer.listen(PORT, () => {
  console.log(`[history-server] 监听 http://0.0.0.0:${PORT}  (WebSocket 同端口 /ws)`);
});
