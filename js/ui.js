import {
  skillCandidates, debugAction, canCommandUnit, canCommandHex, canActPhase,
  reachableCells, movePoints, equipmentWeight, extraStamina, canRideUnit, canRanged, canBombard,
} from './engine.js';
import { CONFIG } from './config.js';
import { key, distance, neighbor } from './hex.js';

const FACTION_NAMES = { A: '蓝方', B: '赤方', REBEL: '叛军', INDEP: '机动部队', INDEPENDENT: '机动部队', '?': '机动部队' };

function colorOf(f) {
  return { A: '#C9503F', B: '#3E7FA8', REBEL: '#8E3B6B', INDEP: '#8A8A8A', INDEPENDENT: '#8A8A8A', '?': '#8A8A8A' }[f] || '#888';
}
function el(id) { return document.getElementById(id); }
function svg(name, attrs) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
function equipName(e) { return CONFIG.equipment[e]?.name || e; }

const statName = {
  manpower: v => ['', '残部', '单兵', '满编'][Math.min(3, v)],
  morale: v => ['低迷', '平常', '高昂', '激昂'][Math.min(3, v)],
  discipline: v => ['涣散', '一般', '严整', '精锐'][Math.min(3, v)],
  stamina: v => ['力竭', '疲惫', '正常', '充沛'][Math.min(3, Math.max(0, v - 1))],
};

export class UI {
  constructor(session) {
    this.session = session;
    this.state = null;
    this.selected = null;
    this.selectedHex = null;
    this.view = { x: 0, y: 0, scale: 1 };
    this.fitView = null;
    this._menuAnchor = { left: 0, top: 0, width: 0, height: 0 };
    this._bind();
    this.render();
  }

  setState(state) {
    this.state = state;
    if (!this.selected || !state.units[this.selected]) this.selected = null;
    this.render();
  }

  canCommand(u) { return canCommandUnit(this.state, this.session.id, u); }

  toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
  }

  send(cmd) {
    const res = this.session.sendCommand(cmd);
    if (res && res.ok === false) this.toast(res.error);
    else if (res && res.effect) this.toast(res.effect);
  }

  _bind() {
    el('zoom-in').onclick = () => this._zoom(0.8);
    el('zoom-out').onclick = () => this._zoom(1.25);
    el('zoom-fit').onclick = () => { if (this.fitView) { this.view = { ...this.fitView }; this._applyView(); } };
    const toggle = el('btn-panel-toggle');
    if (toggle) {
      toggle.onclick = () => {
        const layout = document.querySelector('.game-layout');
        const l = layout.classList.contains('panel-left');
        const r = layout.classList.contains('panel-right');
        layout.classList.remove('panel-left', 'panel-right');
        if (!l && !r) layout.classList.add('panel-left');
        else if (l) { layout.classList.add('panel-right'); toggle.classList.add('left'); }
        else toggle.classList.remove('left');
      };
    }
    el('btn-next-phase').onclick = () => this.session.nextPhase();
    el('btn-exit').onclick = () => { if (confirm('退出对局？')) location.reload(); };
    el('btn-debug').onclick = () => el('debug-panel').classList.toggle('hidden');
    el('btn-debug-close').onclick = () => el('debug-panel').classList.add('hidden');
    el('btn-result-close').onclick = () => el('modal-result').classList.add('hidden');
    el('modal-skill').addEventListener('click', e => { if (e.target === el('modal-skill')) return; });
    this._bindBoard();
  }

  _bindBoard() {
    const board = el('board');
    let dragging = false, moved = false, sx = 0, sy = 0;
    board.addEventListener('pointerdown', e => {
      if (e.target.closest('.unit-menu')) return;
      dragging = true; moved = false; sx = e.clientX; sy = e.clientY;
      board.setPointerCapture(e.pointerId);
    });
    board.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      this.view.x += dx; this.view.y += dy;
      sx = e.clientX; sy = e.clientY;
      this._applyView();
    });
    board.addEventListener('pointerup', e => {
      dragging = false;
      if (!moved) this._onBoardClick(e);
    });
    board.addEventListener('wheel', e => {
      e.preventDefault();
      this._zoom(e.deltaY < 0 ? 0.9 : 1.1);
    });
    board.addEventListener('touchmove', e => { if (e.touches.length === 1) e.preventDefault(); }, { passive: false });
  }

  _zoom(f) {
    this.view.scale = Math.max(0.3, Math.min(3, this.view.scale * f));
    this._applyView();
  }

  _applyView() {
    const board = el('board');
    board.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.scale})`;
  }

  _onBoardClick(e) {
    const board = el('board');
    const rect = board.getBoundingClientRect();
    const x = (e.clientX - rect.left - this.view.x) / this.view.scale;
    const y = (e.clientY - rect.top - this.view.y) / this.view.scale;
    const cell = this._cellAt(x, y);
    if (!cell) { this.selected = null; this.selectedHex = null; this.render(); return; }
    const h = this.state.map.hexes[cell];
    if (h && h.units.length) {
      this.selected = h.units[h.units.length - 1];
      this.selectedHex = null;
    } else {
      this.selectedHex = cell;
      this.selected = null;
    }
    this.render();
  }

  _cellAt(x, y) {
    if (!this.state) return null;
    const size = 24;
    let best = null, bestDist = 1e9;
    for (const h of Object.values(this.state.map.hexes)) {
      const cx = h.q * size * 1.5;
      const cy = (h.r * size * Math.sqrt(3)) + (h.q * size * Math.sqrt(3) / 2);
      const d = Math.hypot(cx - x, cy - y);
      if (d < bestDist) { bestDist = d; best = key(h.q, h.r); }
    }
    return bestDist < size ? best : null;
  }

  render() {
    if (!this.state) return;
    this._renderTop();
    this._renderBoard();
    this._renderPlayers();
    this._renderResources();
    this._renderUnitInfo();
    this._renderCommands();
    this._renderLog();
    this._renderTurnIndicator();
    this._renderSkillModal();
    this._renderDebug();
  }

  _renderTop() {
    const s = this.state;
    el('turn-badge').textContent = `第 ${s.turn}/40 回合`;
    el('phase-badge').textContent = { general: '将军阶段', chief: '参谋长阶段', supply: '补给阶段' }[s.phase] || s.phase;
    this._renderIdentity();
  }

  _renderIdentity() {
    const s = this.state;
    const me = s.myRole;
    const rev = s.rebellion.revolted[me.id];
    const factionName = rev ? '叛军' : (me.faction === '?' ? '机动部队' : FACTION_NAMES[me.faction]);
    el('identity-card').innerHTML = `<span style="color:${colorOf(me.faction === '?' ? 'INDEP' : me.faction)}">${me.name}</span> · ${me.role === 'chief' ? '参谋长' : '将军'} · ${factionName}${me.isAmbition ? '（野心家）' : ''} · 技能：${me.skills.join(' / ') || '待选择'}`;
  }

  _renderBoard() {
    const s = this.state;
    const board = el('board');
    board.innerHTML = '';
    if (!this.fitView) {
      this.fitView = { x: 0, y: 0, scale: 1 };
      this.view = { ...this.fitView };
      this._applyView();
    }
    const size = 24;
    const edgeLayer = svg('g', {});
    const hexLayer = svg('g', {});
    const unitLayer = svg('g', {});
    board.appendChild(edgeLayer);
    board.appendChild(hexLayer);
    board.appendChild(unitLayer);

    for (const h of Object.values(s.map.hexes)) {
      const cx = h.q * size * 1.5;
      const cy = h.r * size * Math.sqrt(3) + h.q * size * Math.sqrt(3) / 2;
      const points = [];
      for (let d = 0; d < 6; d++) {
        const ang = Math.PI / 180 * (60 * d - 30);
        points.push(`${cx + size * Math.cos(ang)},${cy + size * Math.sin(ang)}`);
      }
      const fill = { plain: '#E8E1C9', forest: '#BFD6AC', mountain: '#C9C0B0', capital: '#E8D5A8', river: '#BCD6E0' }[h.terrain] || '#E8E1C9';
      const hex = svg('polygon', { points: points.join(' '), fill, stroke: '#B8AE8E', 'stroke-width': 1 });
      hex.setAttribute('data-key', key(h.q, h.r));
      hexLayer.appendChild(hex);
      const icon = { plain: '', forest: '🌲', mountain: '⛰', capital: '🏰' }[h.terrain] || '';
      if (icon) {
        const t = svg('text', { x: cx, y: cy + 4, 'text-anchor': 'middle', 'font-size': '13' });
        t.textContent = icon;
        hexLayer.appendChild(t);
      }
      if (h.resource) {
        const resIcon = { farm: '🌾', mine: '⛏', village: '🏘', horseRanch: '🐴' }[h.resource] || '';
        const t2 = svg('text', { x: cx, y: cy + 14, 'text-anchor': 'middle', 'font-size': '9' });
        t2.textContent = resIcon;
        hexLayer.appendChild(t2);
      }
      if (h.owner) {
        const ring = svg('circle', { cx, cy: cy + 6, r: 16, fill: 'none', stroke: colorOf(h.owner), 'stroke-width': 2.5, opacity: '.55' });
        hexLayer.appendChild(ring);
      }
    }

    for (const u of Object.values(s.units)) {
      const h = this.state.map.hexes[key(u.position.q, u.position.r)];
      if (!h) continue;
      const x = h.q * size * 1.5;
      const c = { x, y: h.r * size * Math.sqrt(3) + h.q * size * Math.sqrt(3) / 2 };
      const mine = this.canCommand(u);
      const g = svg('g', {});
      g.appendChild(svg('circle', { cx: x, cy: c.y - 4, r: 12, fill: colorOf(u.allegiance), stroke: mine ? '#FFD24A' : '#fff', 'stroke-width': mine ? 2.5 : 1.5 }));
      const pips = Math.min(3, u.manpower);
      for (let i = 0; i < pips; i++) {
        g.appendChild(svg('circle', { cx: x - 4 + i * 4, cy: c.y + 8, r: 2, fill: '#fff' }));
      }
      if (u.unitSkills.includes('盾阵')) {
        g.appendChild(svg('rect', { x: x - 2.6, y: c.y - 3, width: 5.2, height: 7, rx: 2, fill: '#fff' }));
      }
      if (u.command.isBodyguard) {
        const ownerPid = u.command.owner === 'general' ? u.command.generalId : u.ownerPlayerId;
        const ownerName = s.players[ownerPid]?.name || '';
        const ch = (ownerName.trim()[0] || '★');
        const fx = x + 9;
        g.appendChild(svg('line', { x1: fx, y1: c.y - 19, x2: fx, y2: c.y + 9, stroke: '#8A5A1E', 'stroke-width': 2 }));
        g.appendChild(svg('polygon', { points: `${fx},${c.y - 19} ${fx + 15},${c.y - 15.2} ${fx},${c.y - 11.4}`, fill: '#E0A93B', stroke: '#B8860B', 'stroke-width': 1 }));
        g.appendChild(svg('text', { x: fx + 3, y: c.y - 14.6, class: 'flag-char' }, ch));
      }
      if (u.isDeathWarrior) g.appendChild(svg('text', { x, y: c.y + 13, class: 'hex-label', fill: '#8E3B6B' }, '匕'));
      g.appendChild(svg('title', {}, `${u.displayName || u.id} ${FACTION_NAMES[u.allegiance] || u.allegiance} 兵力${statName.manpower(u.manpower)} ${CONFIG.stats.states[u.state]}${mine ? '（你可指挥）' : ''}`));
      unitLayer.appendChild(g);
    }
  }

  _renderPlayers() {
    const s = this.state;
    const activeIds = new Set(Object.values(s.players)
      .filter(p => p.alive && canActPhase(s, p.id).ok)
      .map(p => p.id));
    el('players-list').innerHTML = Object.values(s.players).map(p => {
      const c = colorOf(p.faction === '?' ? 'INDEP' : p.faction);
      const rev = s.rebellion.revolted[p.id];
      const roleName = p.role === 'chief' ? '参谋长' : '将军';
      const factionName = rev ? '叛军' : (p.faction === '?' ? '机动部队' : FACTION_NAMES[p.faction]);
      const alive = p.alive ? '' : '（出局）';
      const turn = activeIds.has(p.id);
      return `<div class="player-row${turn ? ' is-turn' : ''}">
        <span class="chip" style="background:${c}"></span>
        <span class="p-name">${p.name}${alive}</span>
        <span class="p-role muted">${roleName}·${factionName}${rev ? '🔥' : ''}</span>
        ${turn ? '<span class="turn-mark" title="当前行动">▶</span>' : ''}
      </div>`;
    }).join('');
  }

  _renderTurnIndicator() {
    const s = this.state;
    const elt = el('turn-indicator');
    if (!elt) return;
    const names = Object.values(s.players)
      .filter(p => p.alive && canActPhase(s, p.id).ok)
      .map(p => p.name);
    const phName = { general: '将军阶段', chief: '参谋长阶段', supply: '补给阶段' }[s.phase] || s.phase;
    elt.textContent = names.length ? `⏳ ${phName} · 轮到：${names.join('、')}` : `${phName}：此阶段无玩家可行动，请推进阶段`;
  }

  _renderResources() {
    const s = this.state;
    const me = s.myRole;
    const r = s.resources[me.faction];
    if (!r) { el('resources').innerHTML = '<div class="muted">无资源数据</div>'; return; }
    const names = { manpower: '人力', food: '粮草', equipment: '装备', horses: '军马', horse: '军马', cattle: '耕牛', sword: '刀', bow: '弓', shield: '盾', armor: '甲' };
    el('resources').innerHTML = Object.entries(r).map(([k, v]) => `<div class="st-row"><span>${names[k] || k}</span><b>${v}</b></div>`).join('');
  }

  _unitStatusHTML(u) {
    const s = this.state;
    const w = equipmentWeight(u), mp = movePoints(u), extra = extraStamina(u), riding = canRideUnit(u);
    const eq = u.equipment.length ? u.equipment.map(e => `${equipName(e)}(重${CONFIG.equipment[e]?.weight || 0})`).join('、') : '无';
    const livestock = u.equipment.filter(e => e === 'horse' || e === 'cattle').map(e => equipName(e)).join('、') || '无';
    const formation = u.state === 'fieldTight' ? '严整' : (u.state === 'fieldLoose' ? '散乱' : '—（非野战状态）');
    const cmd = u.command.owner === 'chief' ? '参谋长' : (s.players[u.command.generalId]?.name || '将军');
    const dispName = u.displayName || u.id;
    return `
      <div class="st-title">${dispName} ${u.command.isBodyguard ? '★本队' : ''} ${u.isDeathWarrior ? '🗡死士' : ''}
        <span class="st-tag" style="color:${colorOf(u.allegiance)}">${FACTION_NAMES[u.allegiance] || u.allegiance}</span></div>
      <div class="st-row"><span>兵力等级</span><b>${statName.manpower(u.manpower)}</b></div>
      <div class="st-row"><span>士气等级</span><b>${statName.morale(u.morale)}</b></div>
      <div class="st-row"><span>纪律等级</span><b>${statName.discipline(u.discipline)}</b></div>
      <div class="st-row"><span>状态</span><b>${CONFIG.stats.states[u.state]}</b></div>
      <div class="st-row"><span>队形（野战）</span><b>${formation}</b></div>
      <div class="st-row"><span>装备</span><b>${eq}</b></div>
      <div class="st-row"><span>牲畜</span><b>${livestock}</b></div>
      ${extra ? `<div class="st-row"><span>额外体力</span><b>+${extra}（马匹/牛）</b></div>` : ''}
      <div class="st-row"><span>剩余体力</span><b>${u.stamina}（${statName.stamina(u.stamina)}）</b></div>
      <div class="st-row"><span>移动力</span><b>${mp}${riding ? '（骑乘加成计入）' : ''}</b></div>
      <div class="st-row"><span>技能</span><b>${u.unitSkills.length ? u.unitSkills.join('、') : '无'}</b></div>
      <div class="st-row"><span>指挥</span><b>${cmd}</b></div>
      ${u.cutoff ? `<div class="st-row"><span>断补</span><b>第 ${u.cutoff} 阶段</b></div>` : ''}
      ${u.moved && !u.done ? '<div class="st-row"><span>行动</span><b>本回合已移动（仅可作战）</b></div>' : ''}
      ${u.done ? '<div class="st-row"><span>行动</span><b>本回合已完成指令</b></div>' : ''}`;
  }

  _hexStatusHTML(h) {
    const t = CONFIG.terrain[h.terrain];
    const y = CONFIG.economy.yield[h.resource] || {};
    const st = h.stock || { manpower: 0, equipment: 0, horses: 0 };
    return `
      <div class="st-title">${t.icon || ''} ${t.name} (${h.q},${h.r}) ${h.capitalOf ? '★首都' : ''}</div>
      <div class="st-row"><span>归属</span><b style="color:${h.owner ? colorOf(h.owner) : 'var(--muted)'}">${h.owner ? FACTION_NAMES[h.owner] : '中立'}</b></div>
      <div class="st-row"><span>粮食产量</span><b>+${y.food || 0}/回合</b></div>
      <div class="st-row"><span>人力产量</span><b>+${y.manpower || 0}/回合</b></div>
      <div class="st-row"><span>装备产量</span><b>+${y.equipment || 0}/回合</b></div>
      <div class="st-row"><span>牲畜产量</span><b>+${y.horses || 0}/回合</b></div>
      <div class="st-row"><span>储存人力</span><b>${st.manpower || 0}</b></div>
      <div class="st-row"><span>储存装备</span><b>${st.equipment || 0}</b></div>
      <div class="st-row"><span>储存牲畜</span><b>${st.horses || 0}</b></div>
      <div class="st-row"><span>受压制</span><b>${h.suppression ? `是（剩 ${h.suppression.turns} 回合）` : '否'}</b></div>
      ${h.acted ? '<div class="st-row"><span>行动</span><b>本回合已下达指令</b></div>' : ''}`;
  }

  _renderUnitInfo() {
    const s = this.state;
    const u = this.selected ? s.units[this.selected] : null;
    if (u) {
      let rename = '';
      if (this.canCommand(u)) {
        rename = `<div class="rename-box">
          <input id="rename-input" maxlength="12" placeholder="给单位起个名字" value="${u.displayName || ''}" />
          <button id="rename-btn" class="btn small">改名</button>
        </div>`;
      }
      el('unit-info').innerHTML = `<div class="status-block">${this._unitStatusHTML(u)}</div>${rename}`;
      if (rename) {
        el('rename-btn').onclick = () => {
          const v = el('rename-input').value.trim();
          if (!v) { this.toast('名称不能为空'); return; }
          this.send({ type: 'RENAME_UNIT', payload: { unitId: u.id, name: v } });
        };
      }
      return;
    }
    const h = this.selectedHex ? s.map.hexes[this.selectedHex] : null;
    if (h) { el('unit-info').innerHTML = `<div class="status-block">${this._hexStatusHTML(h)}</div>`; return; }
    el('unit-info').innerHTML = '点击棋盘上的单位或己方资源点';
  }

  _renderCommands() {
    const s = this.state;
    const box = el('commands');
    box.innerHTML = '';
    const u = this.selected ? s.units[this.selected] : null;
    if (!u) { box.innerHTML = '<div class="muted">选择单位以查看命令</div>'; return; }
    const me = s.myRole;
    this._buildUnitCommands(box, 'main-', u);
  }

  _buildUnitCommands(box, prefix, u) {
    const s = this.state;
    const me = s.myRole;
    const add = (label, cmd, cls) => {
      const b = document.createElement('button');
      b.className = `btn ${cls || ''}`;
      b.textContent = label;
      b.dataset.cmd = cmd.cmd;
      b.onclick = () => this._execCommand(cmd);
      box.appendChild(b);
    };
    const select = (id, options) => {
      const sel = document.createElement('select');
      sel.id = prefix + id;
      for (const o of options) {
        const op = document.createElement('option');
        op.value = o.v; op.textContent = o.t;
        sel.appendChild(op);
      }
      box.appendChild(sel);
    };
    const val = id => document.getElementById(prefix + id)?.value;

    if (me.role === 'chief' && s.phase === 'supply') {
      if (u.command.owner === 'chief' && u.allegiance === me.faction) {
        const generals = Object.values(s.players).filter(p => p.faction === me.faction && p.role === 'general' && p.alive);
        select('transfer-sel', generals.map(g => ({ v: g.id, t: `移交 ${g.name}` })));
        add('移交从属', { cmd: 'TRANSFER' });
      }
      return;
    }

    if (!u.moved) {
      if (CONFIG.stats.movableStates.includes(u.state)) add('移动', { cmd: 'MOVE' }, 'primary');
      const stateOptions = Object.entries(CONFIG.stats.states)
        .filter(([k]) => !(me.role === 'chief' && (k === 'fieldTight' || k === 'fieldLoose')))
        .map(([k, name]) => ({ v: k, t: name }));
      select('state-sel', stateOptions);
      add('切换状态', { cmd: 'SWITCH_STATE' });
    }

    if (!u.done) {
      if (canRanged(u)) add('远射', { cmd: 'RANGED' });
      if (canBombard(u)) add('炮击', { cmd: 'BOMBARD' });
      add('对攻', { cmd: 'ASSAULT' });
    }

    if (u.state === 'rest' && !u.moved && !u.done) {
      const trainOpts = Object.entries(CONFIG.training).map(([k, name]) => ({ v: k, t: CONFIG.trainingNames[k] || k }));
      select('train-sel', trainOpts);
      add('训练', { cmd: 'TRAIN' });
      add('补员', { cmd: 'REINFORCE' });
      add('修建工事', { cmd: 'BUILD_FORT' });
    }

    if (me.role === 'chief') {
      const eqOpts = Object.keys(CONFIG.equipment).filter(e => !['horse', 'cattle'].includes(e)).map(e => ({ v: e, t: CONFIG.equipment[e].name }));
      select('equip-sel', eqOpts);
      add('换装', { cmd: 'SWITCH_EQUIP' });
    }

    if (u.state === 'fieldLoose' && me.role === 'general') {
      add('重整队形', { cmd: 'REFORM' });
    }

    if (me.role === 'chief' && s.phase === 'chief' && me.skills.includes('鬼才')) {
      const generals = Object.values(s.players).filter(p => p.faction === me.faction && p.role === 'general' && p.alive);
      if (generals.length) {
        select('assassin-sel', generals.map(g => ({ v: g.id, t: `刺杀 ${g.name}` })));
        add('刺杀', { cmd: 'ASSASSINATE' });
      }
    }

    if (me.role === 'chief') {
      const resOpts = Object.values(s.map.hexes).filter(h => h.owner === me.faction && h.resource && !h.acted).map(h => ({ v: key(h.q, h.r), t: `${h.q},${h.r} ${CONFIG.terrain[h.terrain].icon}` }));
      if (resOpts.length) {
        select('hex-sel', resOpts);
        add('征募', { cmd: 'HEX_RECRUIT' });
        const prodOpts = Object.keys(CONFIG.production).map(e => ({ v: e, t: CONFIG.equipment[e].name }));
        select('prod-sel', prodOpts);
        add('生产', { cmd: 'HEX_PRODUCE' });
        if (resOpts.some(h => h.v === keyOfRanch(s))) {
          select('lv-sel', [{ v: 'horse', t: '军马' }, { v: 'cattle', t: '耕牛' }]);
          add('产牲畜', { cmd: 'HEX_PRODUCE_LIVESTOCK' });
        }
      }
    }

    if (me.isAmbition && !me.hasRevolted && s.phase === 'general' && s.turn >= CONFIG.rebellion.earliestTurn) {
      add('叛乱', { cmd: 'REVOLT' }, 'primary');
    }
  }

  _execCommand(cmd) {
    const u = this.state.units[this.selected];
    const s = this.state;
    const me = s.myRole;
    const val = id => document.getElementById(id)?.value;
    switch (cmd.cmd) {
      case 'MOVE': {
        const rc = reachableCells(s, u);
        const targets = Object.keys(rc.dist).filter(k => k !== key(u.position.q, u.position.r));
        const first = targets[0];
        if (!first) { this.toast('无可移动目标'); return; }
        const [q, r] = first.split(',').map(Number);
        this.send({ type: 'MOVE', payload: { unitId: u.id, to: { q, r } } });
        this.render();
        break;
      }
      case 'SWITCH_STATE': {
        this.send({ type: 'SWITCH_STATE', payload: { unitId: u.id, state: val('main-state-sel') } });
        this.render();
        break;
      }
      case 'RANGED': {
        const target = this._pickAdjacentEnemy(u);
        if (!target) { this.toast('无相邻敌方单位'); return; }
        this.send({ type: 'RANGED', payload: { unitId: u.id, targetId: target.id } });
        this.render();
        break;
      }
      case 'BOMBARD': {
        const target = this._pickBombardTarget(u);
        if (!target) { this.toast('无炮击目标'); return; }
        this.send({ type: 'BOMBARD', payload: { unitId: u.id, to: { q: target.q, r: target.r } } });
        this.render();
        break;
      }
      case 'ASSAULT': {
        const target = this._pickAdjacentEnemy(u);
        if (!target) { this.toast('无相邻敌方单位'); return; }
        this.send({ type: 'ASSAULT', payload: { unitId: u.id, targetId: target.id } });
        this.render();
        break;
      }
      case 'REFORM': {
        this.send({ type: 'REFORM', payload: { unitId: u.id } });
        this.render();
        break;
      }
      case 'SWITCH_EQUIP': {
        this.send({ type: 'SWITCH_EQUIP', payload: { unitId: u.id, item: val('main-equip-sel') } });
        this.render();
        break;
      }
      case 'TRAIN': {
        this.send({ type: 'TRAIN', payload: { unitId: u.id, dir: val('main-train-sel') } });
        this.render();
        break;
      }
      case 'REINFORCE': {
        const same = Object.values(s.units).find(x => x.id !== u.id && this._subordinate(x) && key(x.position.q, x.position.r) === key(u.position.q, u.position.r));
        if (!same) { this.toast('无同格可吸收从属'); return; }
        this.send({ type: 'REINFORCE', payload: { unitId: u.id, targetId: same.id } });
        this.render();
        break;
      }
      case 'BUILD_FORT': {
        const d = Math.floor(Math.random() * 6);
        this.send({ type: 'BUILD_FORT', payload: { unitId: u.id, dir: d } });
        this.render();
        break;
      }
      case 'HEX_RECRUIT': {
        this.send({ type: 'HEX_RECRUIT', payload: { hexKey: val('main-hex-sel') } });
        this.render();
        break;
      }
      case 'HEX_PRODUCE': {
        this.send({ type: 'HEX_PRODUCE', payload: { hexKey: val('main-hex-sel'), item: val('main-prod-sel') } });
        this.render();
        break;
      }
      case 'HEX_PRODUCE_LIVESTOCK': {
        this.send({ type: 'HEX_PRODUCE_LIVESTOCK', payload: { hexKey: val('main-hex-sel'), kind: val('main-lv-sel') } });
        this.render();
        break;
      }
      case 'TRANSFER': {
        const v = val('main-transfer-sel');
        this.send({ type: 'TRANSFER', payload: { unitId: u.id, toGeneralId: v } });
        this.render();
        break;
      }
      case 'ASSASSINATE': {
        this.send({ type: 'ASSASSINATE', payload: { targetId: val('main-assassin-sel') } });
        this.render();
        break;
      }
      case 'REVOLT': {
        if (confirm('确定叛乱？将公开野心家身份并部署死士。')) {
          this.send({ type: 'REVOLT', payload: {} });
        }
        break;
      }
    }
  }

  _subordinate(u) {
    const s = this.state;
    const me = s.myRole;
    if (me.role === 'chief') return u.command.owner === 'chief' && u.allegiance === me.faction;
    return u.command.owner === 'general' && u.command.generalId === me.id;
  }

  _pickAdjacentEnemy(u) {
    const s = this.state;
    for (const t of Object.values(s.units)) {
      if (t.id === u.id || t.allegiance === u.allegiance) continue;
      if (distance(u.position, t.position) === 1) return t;
    }
    return null;
  }

  _pickBombardTarget(u) {
    const s = this.state;
    let best = null, bestDist = 1e9;
    for (const h of Object.values(s.map.hexes)) {
      const d = distance(u.position, h);
      if (d < 2) continue;
      if (d < bestDist) { bestDist = d; best = h; }
    }
    return best;
  }

  _renderLog() {
    const s = this.state;
    el('log').innerHTML = s.log.slice(-50).map(e => `<div class="ev"><span class="t">${e.turn}.${e.phase}</span>${e.text}</div>`).join('');
  }

  _renderSkillModal() {
    const s = this.state;
    const me = s.myRole;
    const modal = el('modal-skill');
    if (me && me.pendingSkills && !me.pendingSkills.chosen) {
      modal.classList.remove('hidden');
      el('skill-options').innerHTML = me.pendingSkills.candidates.map(sk => `
        <div class="skill-option" data-skill="${sk}">
          <div><div class="si-name">${sk}</div><div class="si-desc">${CONFIG.skillDesc[sk] || ''}</div></div>
        </div>`).join('');
      document.querySelectorAll('.skill-option').forEach(o => {
        o.onclick = () => {
          this.session.sendCommand({ type: 'CHOOSE_SKILL', payload: { skill: o.dataset.skill } });
          modal.classList.add('hidden');
        };
      });
    } else {
      modal.classList.add('hidden');
    }
  }

  _renderDebug() {
    const s = this.state;
    const me = s.myRole;
    const box = el('debug-actions');
    box.innerHTML = '';
    const add = (label, fn) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = fn;
      box.appendChild(b);
    };
    add('推进阶段', () => this.session.nextPhase());
    add('加资源', () => this.session.sendCommand({ type: 'DEBUG', payload: { action: 'addResource' } }));
    add('生成本队', () => this.session.sendCommand({ type: 'DEBUG', payload: { action: 'spawnUnit' } }));
  }
}

function keyOfRanch(s) {
  const h = Object.values(s.map.hexes).find(h => h.resource === 'horseRanch');
  return h ? key(h.q, h.r) : null;
}
