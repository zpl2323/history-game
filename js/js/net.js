// Cross-tab multiplayer: room registry in localStorage, realtime messages via BroadcastChannel.
import { applyCommand, viewFor, createGame, nextPhase } from './engine.js';
import { makeSeed } from './prng.js';

const ROOMS_KEY = 'history_rooms_v1';
const CHANNEL = 'history_history_game_v1';

function readRooms() {
  try { return JSON.parse(localStorage.getItem(ROOMS_KEY) || '{}'); } catch { return {}; }
}
function writeRooms(r) { localStorage.setItem(ROOMS_KEY, JSON.stringify(r)); }
function gameKey(code) { return `history_game_${code}`; }
function readGame(code) {
  try { return JSON.parse(localStorage.getItem(gameKey(code)) || 'null'); } catch { return null; }
}
function writeGame(code, s) { localStorage.setItem(gameKey(code), JSON.stringify(s)); }

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

function newId() {
  let id = sessionStorage.getItem('history_pid');
  if (!id) { id = 'p' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('history_pid', id); }
  return id;
}

export class Session {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.id = newId();
    this.name = sessionStorage.getItem('history_name') || '';
    this.code = null;
    this.state = null;
    this.fullState = null;
    this.isHost = false;
    this.bc = new BroadcastChannel(CHANNEL);
    this.bc.onmessage = e => this._onMessage(e.data);
    window.addEventListener('storage', e => {
      if (e.key === ROOMS_KEY) this.handlers.onRooms?.(readRooms());
    });
    this._tick = setInterval(() => this._heartbeat(), 1500);
  }

  rooms() { return readRooms(); }

  _putRoom(room) {
    const rooms = readRooms();
    rooms[room.code] = room;
    writeRooms(rooms);
    this.handlers.onRooms?.(rooms);
    this.bc.postMessage({ t: 'room.changed', code: room.code });
  }

  createRoom(name, password = '') {
    this.name = name; sessionStorage.setItem('history_name', name);
    this.code = makeCode();
    const room = {
      code: this.code, hostId: this.id, password,
      players: [{ id: this.id, name, ready: false }], started: false,
      created: Date.now(),
    };
    this._putRoom(room);
    this.isHost = true;
    this.handlers.onEnterRoom?.(room);
    return room;
  }

  joinRoom(code, name, password = '') {
    code = String(code).toUpperCase().trim();
    const rooms = readRooms();
    const room = rooms[code];
    if (!room) return { ok: false, error: '房间不存在' };
    if (room.started) return { ok: false, error: '对局已开始' };
    if (room.password && room.password !== password) return { ok: false, error: '密码错误' };
    if (room.players.length >= 8) return { ok: false, error: '房间已满' };
    if (!room.players.some(p => p.id === this.id)) room.players.push({ id: this.id, name, ready: false });
    this.name = name; sessionStorage.setItem('history_name', name);
    this.code = code;
    this._putRoom(room);
    this.handlers.onEnterRoom?.(room);
    return { ok: true, room };
  }

  leaveRoom() {
    if (!this.code) return;
    const rooms = readRooms();
    const room = rooms[this.code];
    if (room) {
      room.players = room.players.filter(p => p.id !== this.id);
      if (!room.players.length) delete rooms[this.code];
      else {
        if (room.hostId === this.id) room.hostId = room.players[0].id;
        writeRooms(rooms);
        this.bc.postMessage({ t: 'room.changed', code: this.code });
      }
      if (!room.players.length) writeRooms(rooms);
    }
    this.code = null; this.state = null; this.fullState = null; this.isHost = false;
    this.handlers.onLeaveRoom?.();
  }

  setReady(ready) {
    const rooms = readRooms(); const room = rooms[this.code];
    if (!room) return;
    const me = room.players.find(p => p.id === this.id);
    if (me) me.ready = ready;
    this._putRoom(room);
  }

  startGame(opts = {}) {
    const rooms = readRooms(); const room = rooms[this.code];
    if (!room || room.hostId !== this.id) return { ok: false, error: '仅房主可开局' };
    if (room.players.length < 4 || room.players.length > 8) return { ok: false, error: '人数需 4–8' };
    if (!room.players.every(p => p.ready) && !opts.force) return { ok: false, error: '玩家未全部准备' };
    const seed = opts.seed || makeSeed();
    const list = room.players.map(p => ({ id: p.id, name: p.name }));
    const full = createGame(list, seed, opts.settings || {});
    this.fullState = full;
    writeGame(this.code, full);
    room.started = true; room.seed = seed;
    this._putRoom(room);
    this.isHost = true;
    this._broadcastStates();
    return { ok: true, seed };
  }

  sandbox(playerNames, seed = makeSeed(), opts = {}) {
    const list = playerNames.map((name, i) => ({ id: i === 0 ? this.id : `s${i}`, name }));
    const full = createGame(list, seed, opts.settings || {});
    this.fullState = full;
    this.isHost = true;
    this.code = 'SOLO';
    this.name = playerNames[0];
    this._broadcastStates();
    return full;
  }

  _broadcastStates() {
    if (!this.fullState) return;
    for (const pid of Object.keys(this.fullState.players)) {
      const view = viewFor(this.fullState, pid);
      if (pid === this.id) this.state = view;
      this.bc.postMessage({ t: 'game.state', code: this.code, to: pid, state: view });
    }
    if (this.state) this.handlers.onState?.(this.state);
  }

  sendCommand(cmd) {
    if (!this.code) return { ok: false, error: '未加入房间' };
    if (this.isHost && this.fullState) {
      const res = applyCommand(this.fullState, this.id, cmd);
      writeGame(this.code, this.fullState);
      this._broadcastStates();
      return res;
    }
    this.bc.postMessage({ t: 'game.command', code: this.code, from: this.id, cmd });
    return { ok: true, pending: true };
  }

  nextPhase() {
    if (!this.code) return { ok: false, error: '未加入房间' };
    if (!this.isHost || !this.fullState) {
      this.bc.postMessage({ t: 'game.next', code: this.code, from: this.id });
      return { ok: true, pending: true };
    }
    const res = nextPhase(this.fullState);
    if (res && res.ok === false) return res;
    writeGame(this.code, this.fullState);
    this._broadcastStates();
    return { ok: true, ...(res || {}) };
  }

  _onMessage(msg) {
    if (!msg || !msg.t) return;
    if (msg.t === 'room.changed') { this.handlers.onRooms?.(readRooms()); return; }
    if (msg.code && this.code && msg.code !== this.code) return;
    if (msg.t === 'game.command') {
      if (!this.isHost || !this.fullState) return;
      const res = applyCommand(this.fullState, msg.from, msg.cmd);
      writeGame(this.code, this.fullState);
      this._broadcastStates();
      this.bc.postMessage({ t: 'command.result', to: msg.from, res });
      return;
    }
    if (msg.t === 'game.next') {
      if (!this.isHost || !this.fullState) return;
      nextPhase(this.fullState);
      writeGame(this.code, this.fullState);
      this._broadcastStates();
      return;
    }
    if (msg.t === 'command.result' && msg.to === this.id) {
      this.handlers.onCommandResult?.(msg.res);
      return;
    }
    if (msg.t === 'game.state' && msg.to === this.id) {
      this.state = msg.state;
      this.handlers.onState?.(this.state);
      return;
    }
    if (msg.t === 'heartbeat') {
      const rooms = readRooms(); const room = rooms[this.code];
      if (room && room.hostId === this.id) this.bc.postMessage({ t: 'host.alive', code: this.code });
    }
    if (msg.t === 'host.alive') this._lastHostSeen = Date.now();
  }

  _heartbeat() {
    if (!this.code) return;
    const rooms = readRooms(); const room = rooms[this.code];
    if (!room) return;
    if (this.isHost) this.bc.postMessage({ t: 'host.alive', code: this.code });
    else {
      this.bc.postMessage({ t: 'heartbeat', code: this.code, from: this.id });
      if (this._lastHostSeen && Date.now() - this._lastHostSeen > 6000 && room.started) {
        room.hostId = this.id;
        writeRooms(rooms);
        this.isHost = true;
        this.fullState = readGame(this.code);
        this.handlers.onHostChange?.(true);
        this._broadcastStates();
      }
    }
  }

  destroy() { clearInterval(this._tick); this.bc.close(); }
}
