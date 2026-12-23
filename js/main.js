import { Session as LocalSession } from './net.js';
import { Session as WsSession } from './net-ws.js';
import { UI } from './ui.js';
import { makeSeed } from './prng.js';

const $ = id => document.getElementById(id);
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(id).classList.add('active');
}

const WS_MODE = new URLSearchParams(location.search).get('ws') === '1';

let session, ui;

function currentRoom() {
  if (session.room) return session.room;
  return session.rooms()[session.code];
}

function renderRooms(rooms) {
  const list = Object.values(rooms || {}).filter(r => !r.started);
  $('room-list').innerHTML = list.length ? list.map(r => `
    <div class="room-item" data-code="${r.code}">
      <div><span class="code">${r.code}</span><div class="meta">${r.players[0]?.name || '?'} 的房间 · ${r.password ? '🔒' : '公开'}</div></div>
      <span class="meta">${r.players.length}/8</span>
    </div>`).join('') : '<div class="empty">暂无房间，创建一个吧</div>';
  document.querySelectorAll('.room-item').forEach(item => {
    item.onclick = () => {
      const name = $('nickname').value.trim() || '玩家';
      const code = item.dataset.code;
      const room = rooms[code];
      const pass = room.password ? prompt('房间密码：') || '' : '';
      session.joinRoom(code, name, pass);
    };
  });
}

function enterGame() {
  show('screen-game');
  if (session.state) ui.setState(session.state);
}

const handlers = {
  onRooms: renderRooms,
  onEnterRoom: room => {
    show('screen-room');
    renderRoom(room);
  },
  onRoomChanged: room => { if (room) renderRoom(room); },
  onLeaveRoom: () => show('screen-lobby'),
  onJoinError: err => { if (err) alert(err); },
  onState: state => {
    if (ui) ui.setState(state);
    if (WS_MODE && state && !$('screen-game').classList.contains('active')) show('screen-game');
  },
  onCommandResult: res => { if (res) { if (res.ok === false) ui?.toast(res.error); else if (res.effect) ui?.toast(res.effect); } },
  onHostChange: isHost => { if (ui) { ui.toast('已成为房主'); ui.render(); } },
};

session = WS_MODE ? new WsSession(handlers) : new LocalSession(handlers);
ui = new UI(session);
window.__game = { session, ui };
renderRooms(session.rooms());

function renderRoom(room) {
  if (!room) return;
  $('room-code').textContent = room.code;
  $('room-players').innerHTML = room.players.map((p, i) => `
    <div class="player-slot">
      <div class="avatar" style="background:${['#C9503F','#3E7FA8','#7BA05B','#D98B4A','#8E3B6B','#4B9BD0','#B78A3A','#6A7B8C'][i % 8]}">${p.name.slice(0, 1)}</div>
      <div class="nm">${p.name} ${p.id === room.hostId ? '<span class="host-tag">房主</span>' : ''}</div>
      <span class="ready-tag ${p.ready ? 'on' : ''}">${p.ready ? '已准备' : '未准备'}</span>
    </div>`).join('');
  const allReady = room.players.length >= 4 && room.players.every(p => p.ready);
  $('room-status').textContent = room.started ? '游戏已开始' : (allReady ? '全员准备，可以开局' : `还需 ${Math.max(0, 4 - room.players.length)} 名玩家，且全员准备`);
  $('btn-start').disabled = room.hostId !== session.id || !allReady;
  const me = room.players.find(p => p.id === session.id);
  $('btn-ready').textContent = me?.ready ? '取消准备' : '准备';
}

if (!WS_MODE) {
  session.bc.addEventListener('message', () => {
    const room = currentRoom();
    if (room && $('screen-room').classList.contains('active')) renderRoom(room);
  });
}

$('btn-create').onclick = () => {
  const name = $('nickname').value.trim() || '玩家';
  session.createRoom(name, $('create-pass').value.trim());
};
$('btn-join').onclick = () => {
  const name = $('nickname').value.trim() || '玩家';
  session.joinRoom($('join-code').value, name, $('join-pass').value.trim());
};
$('btn-refresh').onclick = () => renderRooms(session.rooms());
$('btn-ready').onclick = () => {
  const room = currentRoom();
  const me = room?.players.find(p => p.id === session.id);
  session.setReady(!me?.ready);
};
$('btn-start').onclick = () => {
  const res = session.startGame();
  if (res && res.ok === false) alert(res.error);
  else if (!WS_MODE) enterGame();
};
$('btn-leave').onclick = () => session.leaveRoom();

if (WS_MODE) {
  document.querySelector('.sandbox-box').style.display = 'none';
} else {
  $('btn-sandbox').onclick = () => {
    const n = +$('sandbox-count').value;
    const names = Array.from({ length: n }, (_, i) => i === 0 ? ($('nickname').value.trim() || '你') : `玩家${i + 1}`);
    session.sandbox(names, makeSeed());
    enterGame();
  };
}
