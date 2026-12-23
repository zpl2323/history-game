// WebSocket 传输层：连接权威后端服务器，实现跨设备多人联机。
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
    this._rooms = {};
    this.room = null;
    this._connected = false;
    this._pending = [];
    this.bc = { addEventListener: () => {}, postMessage: () => {}, close: () => {} };
    this._connect();
  }

  _connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws`;
    let ws;
    try { ws = new WebSocket(url); } catch { this._scheduleReconnect(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this._connected = true;
      ws.send(JSON.stringify({ t: 'hello', id: this.id, name: this.name }));
      for (const m of this._pending) ws.send(JSON.stringify(m));
      this._pending = [];
    };
    ws.onmessage = e => this._onMessage(JSON.parse(e.data));
    ws.onclose = () => { this._connected = false; this._scheduleReconnect(); };
    ws.onerror = () => {};
  }

  _scheduleReconnect() {
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = setTimeout(() => this._connect(), 1500);
  }

  _send(obj) {
    if (this._connected && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
    else this._pending.push(obj);
  }

  _onMessage(msg) {
    if (!msg || !msg.t) return;
    switch (msg.t) {
      case 'hello.ack': this._rooms = msg.rooms; this.handlers.onRooms?.(this._rooms); break;
      case 'room.list': this._rooms = msg.rooms; this.handlers.onRooms?.(this._rooms); break;
      case 'room.joined': this.room = msg.room; this.code = msg.room.code; this.isHost = msg.room.hostId === this.id; this.handlers.onEnterRoom?.(this.room); break;
      case 'room.join.result':
        if (msg.ok) { this.room = msg.room; this.code = msg.room.code; this.isHost = msg.room.hostId === this.id; this.handlers.onEnterRoom?.(this.room); }
        else this.handlers.onJoinError?.(msg.error);
        break;
      case 'room.changed': this.room = msg.room; if (this.code === msg.room.code) this.handlers.onRoomChanged?.(this.room); this.handlers.onRooms?.(this._rooms); break;
      case 'game.state': this.state = msg.state; this.handlers.onState?.(this.state); break;
      case 'command.result': this.handlers.onCommandResult?.(msg.res); break;
      case 'room.start.result': if (!msg.ok) this.handlers.onCommandResult?.(msg); break;
    }
  }

  roomsList() { return this._rooms; }
  rooms() { return this._rooms; }

  createRoom(name, password = '') {
    this.name = name; sessionStorage.setItem('history_name', name);
    this._send({ t: 'room.create', name, password });
  }

  joinRoom(code, name, password = '') {
    this.name = name; sessionStorage.setItem('history_name', name);
    this._send({ t: 'room.join', code, name, password });
    return { ok: true, pending: true };
  }

  leaveRoom() {
    this._send({ t: 'room.leave' });
    this.code = null; this.room = null; this.state = null; this.isHost = false;
    this.handlers.onLeaveRoom?.();
  }

  setReady(ready) { this._send({ t: 'room.ready', ready }); }

  startGame() { this._send({ t: 'room.start' }); return { ok: true, pending: true }; }

  sandbox() { return { ok: false, error: '请使用本地模式进行单人沙盒' }; }

  sendCommand(cmd) { this._send({ t: 'game.command', cmd }); return { ok: true, pending: true }; }

  nextPhase() { this._send({ t: 'game.next' }); return { ok: true, pending: true }; }

  destroy() { clearTimeout(this._reconnectTimer); try { this.ws?.close(); } catch {} }
}
