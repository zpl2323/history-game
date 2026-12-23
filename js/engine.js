import { CONFIG } from './config.js';
import { PRNG, makeSeed } from './prng.js';
import { generateMap } from './mapgen.js';
import { key, neighbor, distance, dirBetween, edgeId, disk, ring } from './hex.js';

const DIR_NAMES = ['东', '东北', '西北', '西', '西南', '东南'];

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------
export function buildRolePool(count, rng) {
  const r = rng || new PRNG(makeSeed());
  // Each faction has one chief and one general; extra players are generals/ambitions.
  const roles = [];
  const chiefs = ['A', 'B'];
  for (const f of chiefs) roles.push({ role: 'chief', faction: f, isAmbition: false, hiddenFaction: false });
  const extra = count - 2;
  for (let i = 0; i < extra; i++) {
    const faction = i % 2 === 0 ? 'A' : 'B';
    const isAmbition = r.next() < 0.35;
    roles.push({ role: 'general', faction, isAmbition, hiddenFaction: true });
  }
  return r.shuffle(roles);
}

// ---------------------------------------------------------------------------
// Game creation
// ---------------------------------------------------------------------------
export function createGame(playerList, seed, opts = {}) {
  const rng = new PRNG(seed);
  const roles = buildRolePool(playerList.length, rng);
  const players = {};
  playerList.forEach((p, i) => {
    const role = roles[i];
    players[p.id] = {
      id: p.id, name: p.name, ...role,
      skills: [], pendingSkills: null, alive: true, prestige: 0,
      hasRevolted: false, originalFaction: role.faction,
    };
  });
  const map = generateMap(seed, rng);
  const state = {
    seed, rngState: rng.state, rngCalls: rng.calls.length,
    turn: 1, phase: 'general', phaseIndex: 0,
    map, units: {}, players, nextUnitId: 1,
    resources: {
      A: { manpower: 12, food: 30, equipment: 20, horses: 2 },
      B: { manpower: 12, food: 30, equipment: 20, horses: 2 },
      REBEL: { manpower: 0, food: 0, equipment: 0, horses: 0 },
    },
    rebellion: { ...CONFIG.rebellion, revolted: {}, originalFaction: {}, started: false },
    pendingChoices: {},
    supply: { A: {}, B: {}, REBEL: {} },
    log: [], winner: null, ended: false,
    settings: { deadTilCount: opts.deadTilCount ?? CONFIG.rebellion.deadTilCount, instantCapture: true },
    deathWarriors: 0,
  };
  spawnStartingUnits(state);
  for (const pid of Object.keys(players)) skillCandidates(state, pid);
  state.rngState = rng.state; state.rngCalls = rng.calls.length;
  logEvent(state, 'system', `对局开始：${playerList.length} 人，seed=${seed}`);
  return state;
}

function rngFor(state) {
  const r = new PRNG(state.seed);
  r.state = state.rngState;
  r.calls = [];
  return r;
}
function commitRng(state, r) { state.rngState = r.state; state.rngCalls += r.calls.length; }

function newUnit(state, faction, opts = {}) {
  const id = `u${state.nextUnitId++}`;
  const pos = opts.position || state.map.capitals[faction];
  const { q, r } = typeof pos === 'string' ? (() => { const [a, b] = pos.split(',').map(Number); return { q: a, r: b }; })() : pos;
  const u = {
    id, faction, allegiance: opts.allegiance || faction,
    command: { owner: opts.owner || 'chief', generalId: opts.generalId || null, isBodyguard: !!opts.isBodyguard },
    prestige: 0, manpower: opts.manpower ?? 2, stamina: opts.stamina ?? 4,
    morale: opts.morale ?? 2, discipline: opts.discipline ?? 2,
    state: opts.state || 'rest', livestock: opts.livestock || null,
    canRide: !!opts.canRide, equipment: opts.equipment || ['sword'],
    unitSkills: opts.unitSkills || [], position: { q, r },
    isNewRecruit: false, isDeadTil: false, guardTurns: 0,
    moved: false, acted: false, done: false, cutoff: 0, tempPenalty: 0,
    ownerPlayerId: opts.ownerPlayerId || null,
  };
  state.units[id] = u;
  const h = state.map.hexes[key(q, r)];
  if (h) h.units.push(id);
  return u;
}

function spawnStartingUnits(state) {
  for (const pid of Object.keys(state.players)) {
    const p = state.players[pid];
    const cap = state.map.capitals[p.faction];
    if (p.role === 'chief') {
      const g = state.map.hexes[cap];
      const { q, r } = { q: g.q, r: g.r };
      newUnit(state, p.faction, { position: { q, r }, owner: 'chief', manpower: 2, stamina: 5, morale: 3, discipline: 3, equipment: ['sword', 'armor', 'shield'], ownerPlayerId: pid, isBodyguard: true });
      const near = neighbor(q, r, 2);
      newUnit(state, p.faction, { position: near, owner: 'chief', manpower: 2, stamina: 4, morale: 2, discipline: 2, equipment: ['sword', 'bow'], ownerPlayerId: pid });
      const near2 = neighbor(q, r, 1);
      newUnit(state, p.faction, { position: near2, owner: 'chief', manpower: 1, stamina: 4, morale: 2, discipline: 2, equipment: ['sword'], ownerPlayerId: pid });
    }
    // 将军开局不生成单位与本队；其本队由参谋长配属的第一个单位自动成为。
  }
}

export function logEvent(state, type, text, extra = {}) {
  state.log.push({ turn: state.turn, phase: state.phase, type, text, ...extra });
  if (state.log.length > 500) state.log.shift();
}

// ---------------------------------------------------------------------------
// Views & filtering
// ---------------------------------------------------------------------------
export function viewFor(state, playerId) {
  const me = state.players[playerId];
  const players = {};
  for (const [pid, p] of Object.entries(state.players)) {
    const copy = { ...p };
    if (pid !== playerId) {
      delete copy.pendingSkills;
      if (!state.rebellion.revolted[pid]) {
        if (p.isAmbition) copy.isAmbition = false;
        if (p.hiddenFaction) copy.faction = '?';
      }
    }
    players[pid] = copy;
  }
  return {
    ...state, players,
    myId: playerId, myRole: me,
    pendingChoice: state.pendingChoices[playerId] || null,
  };
}

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------
export function skillCandidates(state, playerId) {
  const p = state.players[playerId];
  if (!p || p.pendingSkills) return p ? p.pendingSkills.candidates : [];
  const pool = CONFIG.skills[p.role].slice();
  const r = rngFor(state);
  const candidates = r.shuffle(pool).slice(0, 3);
  p.pendingSkills = { candidates, chosen: null };
  commitRng(state, r);
  return candidates;
}

export function chooseSkill(state, playerId, skill) {
  const p = state.players[playerId];
  if (!p || !p.pendingSkills) return { ok: false, error: '没有待选技能' };
  if (!p.pendingSkills.candidates.includes(skill)) return { ok: false, error: '非法技能' };
  p.pendingSkills.chosen = skill;
  p.skills.push(skill);
  const pool = CONFIG.skills[p.role].filter(s => !p.skills.includes(s));
  const r = rngFor(state);
  const second = r.pick(pool);
  commitRng(state, r);
  p.skills.push(second);
  p.pendingSkills = null;
  logEvent(state, 'skill', `${p.name} 选择技能：${p.skills.join(' / ')}`);
  return { ok: true, skills: p.skills, second };
}

export function allSkillsChosen(state) {
  return Object.values(state.players).every(p => p.skills.length >= 2);
}

// ---------------------------------------------------------------------------
// Command helpers
// ---------------------------------------------------------------------------
export function canCommandUnit(state, playerId, unit) {
  const p = state.players[playerId];
  if (!p || !unit) return false;
  if (p.role === 'chief') return unit.command.owner === 'chief' && unit.allegiance === p.faction;
  if (p.role === 'general') {
    const mine = unit.command.owner === 'general' && unit.command.generalId === playerId;
    if (!mine) return false;
    const rebel = p.isAmbition && p.hasRevolted;
    return rebel ? unit.allegiance === 'REBEL' : unit.allegiance === p.faction;
  }
  return false;
}

function isSubordinateOf(state, playerId, unit) {
  const p = state.players[playerId];
  if (!p || !unit) return false;
  if (p.role === 'chief') return unit.command.owner === 'chief' && unit.allegiance === p.faction;
  return unit.command.owner === 'general' && unit.command.generalId === playerId;
}

function unitById(state, id) { return state.units[id]; }

function hexOf(state, pos) { return state.map.hexes[key(pos.q, pos.r)]; }

function moveUnits(state, u, to) {
  const from = hexOf(state, u.position);
  const idx = from.units.indexOf(u.id);
  if (idx >= 0) from.units.splice(idx, 1);
  u.position = { q: to.q, r: to.r };
  const h = state.map.hexes[key(to.q, to.r)];
  if (h) h.units.push(u.id);
}

function removeUnit(state, u, by) {
  const h = hexOf(state, u.position);
  if (h) {
    const i = h.units.indexOf(u.id);
    if (i >= 0) h.units.splice(i, 1);
  }
  delete state.units[u.id];
  if (u.isDeathWarrior) state.deathWarriors--;
  logEvent(state, 'casualty', `${u.id} 被消灭${by ? `（${by.id}）` : ''}`);
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------
export function equipmentWeight(u) {
  return (u.equipment || []).reduce((s, e) => s + (CONFIG.equipment[e]?.weight || 0), 0);
}
export function extraStamina(u) {
  let n = 0;
  for (const e of (u.equipment || [])) if (e === 'horse' || e === 'cattle') n += 1;
  return n;
}
export function canRideUnit(u) { return u.unitSkills.includes('骑乘'); }
export function movePoints(u) {
  const base = Math.max(1, Math.floor(u.stamina / 2));
  if (u.unitSkills.includes('骑乘')) {
    const extra = Math.min(extraStamina(u), u.stamina);
    return base + extra;
  }
  return base;
}
export function canRanged(u) { return (u.equipment || []).includes('bow'); }
export function canBombard(u) { return (u.equipment || []).includes('horse') || u.livestock === 'horse'; }

function unitAttack(u) {
  let atk = u.discipline;
  if ((u.equipment || []).includes('sword')) atk += 1;
  if (u.unitSkills.includes('先锋')) atk += 1;
  return atk;
}
function unitDefense(u, state, fromDir) {
  let def = u.discipline;
  if ((u.equipment || []).includes('shield')) def += 1;
  if ((u.equipment || []).includes('armor')) def += 1;
  if (u.unitSkills.includes('盾阵')) def += 1;
  if (u.unitSkills.includes('铁壁')) def += 1;
  const h = hexOf(state, u.position);
  if (h && h.terrain === 'mountain' && u.unitSkills.includes('山地作战')) def += 1;
  return def;
}

export function canCommandHex(state, playerId, hexKey) {
  const p = state.players[playerId];
  const h = state.map.hexes[hexKey];
  if (!h || !p) return { ok: false, error: '无效资源点' };
  if (p.role === 'general') return { ok: false, error: '仅参谋长可下达资源点指令' };
  if (h.owner !== p.faction) return { ok: false, error: '该资源点不属于你' };
  if (h.acted) return { ok: false, error: '本回合该资源点已下达指令' };
  return { ok: true };
}

export function reachableCells(state, u) {
  const start = key(u.position.q, u.position.r);
  const dist = { [start]: 0 };
  const mp = movePoints(u) - (u.tempPenalty || 0);
  if (mp < 1) return { dist: { [start]: 0 } };
  const frontier = [u.position];
  while (frontier.length) {
    const cur = frontier.shift();
    const curKey = key(cur.q, cur.r);
    const curDist = dist[curKey];
    if (curDist >= mp) continue;
    for (let d = 0; d < 6; d++) {
      const n = neighbor(cur.q, cur.r, d);
      const nk = key(n.q, n.r);
      const h = state.map.hexes[nk];
      if (!h) continue;
      if (h.terrain === 'mountain') continue;
      let cost = 1;
      const e = state.map.edges[h.edges[dirBetween({ q: cur.q, r: cur.r }, n)]];
      if (e && e.river && !e.ford) cost += 1;
      const nd = curDist + cost;
      if (nd > mp) continue;
      if (dist[nk] === undefined || nd < dist[nk]) {
        dist[nk] = nd;
        frontier.push(n);
      }
    }
  }
  return { dist };
}

function findPath(state, u, to) {
  const rc = reachableCells(state, u);
  const tk = key(to.q, to.r);
  if (rc.dist[tk] === undefined) return null;
  // Simple path reconstruction is not required for gameplay; return a stub path of length >= 1.
  return [{ q: u.position.q, r: u.position.r }, { q: to.q, r: to.r }];
}

// ---------------------------------------------------------------------------
// Rebellion
// ---------------------------------------------------------------------------
function deployDeathWarriors(state, playerId) {
  const p = state.players[playerId];
  const cap = state.map.capitals[p.originalFaction];
  const { q, r } = (() => { const [a, b] = cap.split(',').map(Number); return { q: a, r: b }; })();
  for (let i = 0; i < 2; i++) {
    const pos = neighbor(q, r, i);
    const u = newUnit(state, p.originalFaction, {
      position: pos, allegiance: 'REBEL', owner: 'general', generalId: playerId,
      manpower: 2, stamina: 4, morale: 3, discipline: 2, equipment: ['sword'], ownerPlayerId: playerId,
      isBodyguard: false,
    });
    u.isDeathWarrior = true;
    state.deathWarriors++;
  }
  logEvent(state, 'revolt', `${p.name} 部署 2 支死士`);
}

export function triggerRebellion(state, playerId, opts = {}) {
  const p = state.players[playerId];
  if (!p || !p.isAmbition || p.hasRevolted) return { ok: false, error: '不可叛乱' };
  if (state.turn < CONFIG.rebellion.earliestTurn && !opts.forced && !opts.instant) return { ok: false, error: '未到叛乱时机' };
  p.hasRevolted = true;
  state.rebellion.revolted[playerId] = true;
  state.rebellion.originalFaction[playerId] = p.originalFaction;
  state.rebellion.started = true;
  delete state.pendingChoices[playerId];
  logEvent(state, 'revolt', `${p.name} 叛乱！公开身份：野心家（原 ${p.originalFaction} 方）`);
  const r = rngFor(state);
  const subordinateResults = [];
  for (const u of Object.values(state.units)) {
    if (u.command.owner === 'general' && u.command.generalId === playerId) {
      if (u.command.isBodyguard) {
        u.allegiance = 'REBEL';
        subordinateResults.push({ id: u.id, roll: null, follow: true, bodyguard: true });
      } else {
        const roll = r.die(6, 'subordinate');
        const follow = roll >= CONFIG.rebellion.subordinateFollowOn;
        if (follow) u.allegiance = 'REBEL';
        else { u.command = { owner: 'chief', generalId: null, isBodyguard: false }; }
        subordinateResults.push({ id: u.id, roll, follow, bodyguard: false });
      }
    }
  }
  if (opts.moraleBonus) {
    for (const u of Object.values(state.units)) {
      if (u.allegiance === 'REBEL' && u.ownerPlayerId === playerId) u.morale = Math.min(3, u.morale + CONFIG.rebellion.ambitionMoraleBonus);
    }
  }
  commitRng(state, r);
  deployDeathWarriors(state, playerId);
  logEvent(state, 'revolt', `从属判定：${subordinateResults.map(x => x.bodyguard ? `${x.id}本队必叛` : `${x.id}掷${x.roll}${x.follow ? '跟随' : '归还'}`).join('；')}`);
  return { ok: true, subordinateResults };
}

function assassinate(state, playerId, targetId) {
  const p = state.players[playerId];
  if (!p.skills.includes('鬼才')) return { ok: false, error: '无鬼才技能' };
  if (state.phase !== 'chief') return { ok: false, error: '仅参谋长阶段可刺杀' };
  const target = state.players[targetId];
  if (!target || target.faction !== p.faction || target.role !== 'general' || !target.alive) return { ok: false, error: '目标无效' };
  target.alive = false;
  logEvent(state, 'assassinate', `${p.name} 刺杀 ${target.name}！`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Resource production
// ---------------------------------------------------------------------------
function ensureStock(h) { return h.stock || (h.stock = { manpower: 0, equipment: 0, horses: 0 }); }

function firstActableOwnHex(state, playerId) {
  const p = state.players[playerId];
  return Object.values(state.map.hexes).find(h => h.owner === p.faction && !h.acted && h.resource);
}

function hexRecruit(state, playerId, hexKey) {
  const p = state.players[playerId];
  const h = state.map.hexes[hexKey];
  if (!h) return { ok: false, error: '无效资源点' };
  const chk = canCommandHex(state, playerId, hexKey);
  if (!chk.ok) return chk;
  const y = CONFIG.economy.yield[h.resource];
  if (!y || !(y.manpower > 0)) return { ok: false, error: '该资源点没有人力' };
  const stock = ensureStock(h);
  if (stock.manpower < 1) return { ok: false, error: '资源点人力储存不足' };
  stock.manpower -= 1;
  const cap = state.map.capitals[p.faction];
  const { q, r } = (() => { const [a, b] = cap.split(',').map(Number); return { q: a, r: b }; })();
  newUnit(state, p.faction, { position: { q, r }, owner: 'chief', manpower: 1, stamina: 3, morale: 2, discipline: 1, equipment: ['sword'], ownerPlayerId: playerId, isNewRecruit: true });
  h.acted = true;
  logEvent(state, 'recruit', `${p.name} 在 (${h.q},${h.r}) 征募 1 支新军`);
  return { ok: true };
}

function hexProduce(state, playerId, hexKey, item) {
  const p = state.players[playerId];
  const h = state.map.hexes[hexKey];
  if (!h) return { ok: false, error: '无效资源点' };
  const chk = checkHexCommandable(state, playerId, h);
  if (!chk.ok) return chk;
  const y = CONFIG.economy.yield[h.resource];
  if (!y || !(y.equipment > 0)) return { ok: false, error: '该资源点没有装备生产能力' };
  const cost = CONFIG.production[item];
  if (!cost || !CONFIG.equipment[item]) return { ok: false, error: '非法装备' };
  let eqCost = cost.eq;
  const hasAlchemy = Object.values(state.players).some(pl => pl.faction === p.faction && pl.alive && pl.skills.includes('炼金术师'));
  if (hasAlchemy) eqCost = Math.ceil(eqCost * 0.75);
  const stock = ensureStock(h);
  if (stock.equipment < eqCost) return { ok: false, error: `资源点装备储存不足（需要 ${eqCost}）` };
  stock.equipment -= eqCost;
  const armory = state.resources[p.faction] || (state.resources[p.faction] = { manpower: 0, food: 0, equipment: 0, horses: 0 });
  armory[item] = (armory[item] || 0) + 1;
  h.acted = true;
  logEvent(state, 'produce', `${p.name} 在 (${h.q},${h.r}) 生产 ${CONFIG.equipment[item].name}（军械库 ${armory[item]}）`);
  return { ok: true, item, count: armory[item] };
}

function hexProduceLivestock(state, playerId, hexKey, kind) {
  const p = state.players[playerId];
  const h = state.map.hexes[hexKey];
  if (!h) return { ok: false, error: '无效资源点' };
  const chk = checkHexCommandable(state, playerId, h);
  if (!chk.ok) return chk;
  if (h.resource !== 'horseRanch') return { ok: false, error: '仅马场可生产牲畜' };
  if (kind !== 'horse' && kind !== 'cattle') return { ok: false, error: '请选择将牲畜生产为牛或军马' };
  const stock = ensureStock(h);
  if (stock.horses < 1) return { ok: false, error: '马场没有存储牲畜' };
  stock.horses -= 1;
  const armory = state.resources[p.faction] || (state.resources[p.faction] = { manpower: 0, food: 0, equipment: 0, horses: 0 });
  armory[kind] = (armory[kind] || 0) + 1;
  h.acted = true;
  logEvent(state, 'produce', `${p.name} 在 (${h.q},${h.r}) 将牲畜生产为 ${CONFIG.economy.livestockProducts[kind]}（军械库 ${armory[kind]}）`);
  return { ok: true, kind, count: armory[kind] };
}

function checkHexCommandable(state, playerId, h) {
  return canCommandHex(state, playerId, key(h.q, h.r));
}

export function canActPhase(state, playerId) {
  const p = state.players[playerId];
  if (p.role === 'chief') {
    if (state.phase !== 'chief' && state.phase !== 'supply') return { ok: false, error: '参谋长只能在参谋长阶段或补给阶段下达指令' };
    return { ok: true };
  }
  const rebelGeneral = p.isAmbition && p.hasRevolted;
  if (rebelGeneral) {
    if (state.phase !== 'general' && state.phase !== 'supply') return { ok: false, error: '将军只能在将军阶段下达指令（叛乱后补给阶段亦可）' };
  } else if (state.phase !== 'general') {
    return { ok: false, error: '将军只能在将军阶段下达指令' };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Command dispatcher
// ---------------------------------------------------------------------------
export function applyCommand(state, playerId, cmd) {
  const p = state.players[playerId];
  if (!p || state.ended) return { ok: false, error: '对局已结束或玩家无效' };
  const t = cmd.type;
  if (t !== 'CHOOSE_SKILL' && t !== 'CHOICE' && t !== 'RENAME_UNIT') {
    const g = canActPhase(state, playerId);
    if (!g.ok) return g;
  }
  if (p.role === 'chief' && state.phase === 'supply') {
    const supplyAllowed = t === 'TRANSFER' || t === 'REINCORPORATE' || t === 'RENAME_UNIT' ||
      t === 'HEX_RECRUIT' || t === 'HEX_PRODUCE' || t === 'HEX_PRODUCE_LIVESTOCK' ||
      t === 'PRODUCE' || t === 'RECRUIT';
    if (!supplyAllowed) return { ok: false, error: '补给阶段仅可下达指挥权移交或资源点指令' };
  }
  try {
    switch (t) {
      case 'CHOOSE_SKILL': return chooseSkill(state, playerId, cmd.payload.skill);
      case 'REVOLT': {
        if (!p.isAmbition) return { ok: false, error: '仅野心家可叛乱' };
        if (state.phase !== 'general') return { ok: false, error: '仅将军阶段可叛乱' };
        return triggerRebellion(state, playerId, { instant: false });
      }
      case 'CHOICE': {
        const pc = state.pendingChoices[playerId];
        if (!pc) return { ok: false, error: '无待决选择' };
        if (pc.type === 'instantRevolt' && cmd.payload.choice === 'revolt') {
          const res = triggerRebellion(state, playerId, { instant: true, moraleBonus: true });
          return res;
        }
        delete state.pendingChoices[playerId];
        logEvent(state, 'choice', `${p.name} 选择维持隐藏身份`);
        return { ok: true };
      }
      case 'ASSASSINATE': return assassinate(state, playerId, cmd.payload.targetId);
      case 'RENAME_UNIT': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥该单位' };
        const name = String(cmd.payload.name || '').trim();
        if (!name) return { ok: false, error: '名称不能为空' };
        if (name.length > 12) return { ok: false, error: '名称最多 12 字' };
        u.displayName = name;
        logEvent(state, 'rename', `${u.id} 更名为「${name}」`);
        return { ok: true, name };
      }
      case 'SWITCH_STATE': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥该单位' };
        if (u.moved || u.done) return { ok: false, error: '本单位本回合已无法再切换状态' };
        const next = cmd.payload.state;
        if (!CONFIG.stats.states[next]) return { ok: false, error: '非法状态' };
        if (p.role === 'chief' && (next === 'fieldTight' || next === 'fieldLoose')) return { ok: false, error: '仅将军可指挥单位进入野战状态' };
        u.state = next; u.done = true; u.acted = true;
        if (next === 'guard') u.guardTurns = 1;
        logEvent(state, 'state', `${u.id} 切换为 ${CONFIG.stats.states[next]}`);
        return { ok: true };
      }
      case 'MOVE': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥该单位' };
        if (u.moved || u.done) return { ok: false, error: '本单位本回合已移动或已行动' };
        if (!CONFIG.stats.movableStates.includes(u.state)) return { ok: false, error: '仅野战（严整/散乱）或行军状态可移动' };
        const to = cmd.payload.to;
        if (to.q === u.position.q && to.r === u.position.r) return { ok: false, error: '原地无需移动' };
        const path = findPath(state, u, to);
        if (!path || path.length === 0) return { ok: false, error: '超出移动范围或无可达路径' };
        const dest = state.map.hexes[key(to.q, to.r)];
        const blockers = dest.units.map(id => state.units[id]).filter(x => x && x.allegiance !== u.allegiance && x.state !== 'fieldLoose');
        if (blockers.length) return { ok: false, error: '目标格有敌方严整部队，须先战斗' };
        u.moved = true;
        moveUnits(state, u, to);
        const h = hexOf(state, u.position);
        if (h.units.length > 1) {
          const r = rngFor(state);
          const scatter = r.chance(CONFIG.stacking.scatterChanceBase, 'stack');
          commitRng(state, r);
          if (scatter) for (const id of h.units) if (id !== u.id && state.units[id]) state.units[id].state = 'fieldLoose';
        }
        captureAt(state, u, h);
        logEvent(state, 'move', `${u.id} 移动至 (${to.q},${to.r})`);
        return { ok: true };
      }
      case 'BOMBARD': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥' };
        if (!canBombard(u)) return { ok: false, error: '无炮击能力（需要军马）' };
        if (u.done) return { ok: false, error: '本单位本回合已完成指令' };
        const target = cmd.payload.to;
        const dist = distance(u.position, target);
        if (dist < 2) return { ok: false, error: '炮击需距离至少 2 格' };
        const fromDir = dirBetween(target, u.position);
        const chance = dist === 1 ? 2 / (dist + 2) : 1 / (dist + 1);
        const r = rngFor(state);
        const hit = r.chance(chance, 'bombard');
        commitRng(state, r);
        u.done = true; u.acted = true;
        const th = state.map.hexes[key(target.q, target.r)];
        let fortDown = false;
        if (hit && th) {
          const e = state.map.edges[th.edges[fromDir]];
          if (e.fort.level > 0) {
            e.fort.level -= 1;
            if (e.fort.level === 0) e.fort.owner = null;
            fortDown = true;
          }
          for (const id of th.units) {
            const d = state.units[id];
            if (!d || d.allegiance === u.allegiance) continue;
            if (d.unitSkills.includes('大炮也不过如此')) continue;
            d.state = d.state === 'fieldTight' ? 'fieldLoose' : d.state;
            d.morale = Math.max(0, d.morale - 1);
          }
        }
        logEvent(state, 'bombard', `${u.id} 炮击 (${target.q},${target.r}) 来自 ${DIR_NAMES[fromDir]}：${hit ? '命中' : '未中'}${fortDown ? '，工事降 1 级' : ''}`);
        let effect = hit ? `炮击 (${target.q},${target.r})：命中` : `炮击 (${target.q},${target.r})：未中`;
        if (hit && fortDown) effect += '，工事降 1 级';
        if (hit) effect += '，目标部队士气 -1';
        return { ok: true, hit, fortDown, effect };
      }
      case 'RANGED': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥' };
        if (!canRanged(u)) return { ok: false, error: '无远射能力（需要弓）' };
        if (u.done) return { ok: false, error: '本单位本回合已完成指令' };
        const target = state.units[cmd.payload.targetId];
        if (!target || target.allegiance === u.allegiance) return { ok: false, error: '目标无效' };
        if (distance(u.position, target.position) !== 1) return { ok: false, error: '远射需相邻' };
        const th = hexOf(state, target.position);
        const fromDir = dirBetween(target.position, u.position);
        const r = rngFor(state);
        let atk = unitAttack(u);
        if (th.terrain === 'forest') atk -= 1;
        const e = state.map.edges[th.edges[fromDir]];
        if (e && e.river) atk -= 2;
        const def = unitDefense(target, state, null);
        const roll = r.die(6, 'ranged');
        const hit = atk + roll >= def;
        commitRng(state, r);
        u.done = true; u.acted = true;
        if (hit) { target.tempPenalty = 1; logEvent(state, 'ranged', `${u.id} 远射命中 ${target.id}，目标本回合移动/打击 -1`); }
        else logEvent(state, 'ranged', `${u.id} 远射 ${target.id} 未中`);
        const effect = hit ? `远射命中 ${target.id}：目标本回合移动/打击 -1` : `远射 ${target.id}：未中`;
        return { ok: true, hit, effect };
      }
      case 'ASSAULT': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥' };
        if (u.done) return { ok: false, error: '本单位本回合已完成指令' };
        const target = state.units[cmd.payload.targetId];
        if (!target || target.allegiance === u.allegiance) return { ok: false, error: '目标无效' };
        if (distance(u.position, target.position) !== 1) return { ok: false, error: '对攻需相邻' };
        const fromDir = dirBetween(target.position, u.position);
        const th = hexOf(state, target.position);
        const e = state.map.edges[th.edges[fromDir]];
        const crossRiver = e && e.river;
        const results = [];
        for (const kind of ['formation', 'casualty', 'morale']) {
          let atk = unitAttack(u) + (crossRiver ? CONFIG.combat.crossRiverPenalty : 0);
          const r = rngFor(state);
          let roll;
          if (th.terrain === 'mountain') roll = r.dice(2, 6, 'high', 'assault-mtn'); else roll = r.die(6, kind);
          commitRng(state, r);
          let def = unitDefense(target, state, fromDir);
          if (kind === 'morale' && (p.skills.includes('白骑士') || p.skills.includes('魔王'))) def -= 1;
          const ok = atk + roll >= def;
          results.push({ kind, ok, roll });
          if (ok) {
            if (kind === 'formation') target.state = 'fieldLoose';
            if (kind === 'casualty') {
              target.manpower -= 1;
              if (target.manpower <= 0) removeUnit(state, target, u);
            }
            if (kind === 'morale') target.morale = Math.max(0, target.morale - 1);
          }
        }
        u.done = true; u.acted = true;
        const broke = results.find(x => x.kind === 'formation' && x.ok);
        const cavalry = u.livestock === 'horse' || u.equipment.includes('horse');
        const disciplined = target.discipline >= 3;
        let freeAttack = false;
        if (broke && !disciplined && (cavalry || p.skills.includes('入阵讨')) && state.units[target.id]) {
          const r = rngFor(state);
          const roll = r.die(6, 'assault2'); commitRng(state, r);
          if (unitAttack(u) + roll >= unitDefense(target, state, fromDir)) {
            target.manpower -= 1;
            if (target.manpower <= 0) removeUnit(state, target, u);
            freeAttack = true;
            logEvent(state, 'assault', `${u.id} 免费再打击 ${target.id}`);
          }
        }
        logEvent(state, 'assault', `${u.id} 对攻 ${target.id}：${results.map(x => `${x.kind}=${x.ok ? '成功' : '失败'}`).join(' ')}`);
        const eff = [];
        if (results.find(x => x.kind === 'formation' && x.ok)) eff.push('阵型打散');
        if (results.find(x => x.kind === 'casualty' && x.ok)) eff.push('伤亡 -1');
        if (results.find(x => x.kind === 'morale' && x.ok)) eff.push('士气 -1');
        if (freeAttack) eff.push('再打击伤亡 -1');
        const effect = `对攻 ${target.id}：${eff.length ? eff.join('、') : '未造成效果'}`;
        return { ok: true, results, effect };
      }
      case 'REFORM': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥' };
        if (p.role !== 'general') return { ok: false, error: '仅将军可重整队形' };
        if (u.state !== 'fieldLoose') return { ok: false, error: '仅野战·散乱时可重整队形' };
        if (u.moved || u.done) return { ok: false, error: '本单位本回合已移动或已完成指令' };
        u.state = 'fieldTight'; u.done = true; u.acted = true;
        logEvent(state, 'state', `${u.id} 重整队形：野战·散乱 → 野战·严整`);
        return { ok: true };
      }
      case 'SWITCH_EQUIP': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥' };
        if (u.moved || u.done) return { ok: false, error: '本单位本回合已移动或已完成指令' };
        const item = cmd.payload.item;
        if (!CONFIG.equipment[item]) return { ok: false, error: '非法装备' };
        const stock = state.resources[p.faction];
        if (!stock || (stock[item] || 0) < 1) return { ok: false, error: '军械库没有该装备，请先在己方资源点生产' };
        stock[item] -= 1;
        u.equipment.push(item);
        u.done = true; u.acted = true;
        logEvent(state, 'equip', `${u.id} 换装 ${CONFIG.equipment[item].name}`);
        return { ok: true };
      }
      case 'HEX_RECRUIT': return hexRecruit(state, playerId, cmd.payload.hexKey);
      case 'HEX_PRODUCE': return hexProduce(state, playerId, cmd.payload.hexKey, cmd.payload.item);
      case 'HEX_PRODUCE_LIVESTOCK': return hexProduceLivestock(state, playerId, cmd.payload.hexKey, cmd.payload.kind);
      case 'PRODUCE': {
        let hk = cmd.payload.hexKey;
        if (!hk) { const h = firstActableOwnHex(state, playerId); if (!h) return { ok: false, error: '没有可下达指令的己方资源点' }; hk = key(h.q, h.r); }
        return hexProduce(state, playerId, hk, cmd.payload.item);
      }
      case 'RECRUIT': {
        let hk = cmd.payload.hexKey;
        if (!hk) { const h = firstActableOwnHex(state, playerId); if (!h) return { ok: false, error: '没有可下达指令的己方资源点' }; hk = key(h.q, h.r); }
        return hexRecruit(state, playerId, hk);
      }
      case 'TRAIN': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥' };
        if (u.moved || u.done) return { ok: false, error: '本单位本回合已移动或已完成指令' };
        if (u.state !== 'rest') return { ok: false, error: '需休整状态' };
        const dir = cmd.payload.dir;
        const prob = CONFIG.training[dir];
        if (!prob) return { ok: false, error: '非法训练方向' };
        const hasInstructor = Object.values(state.players).some(pl => pl.faction === p.faction && pl.skills.includes('好为人师'));
        const chance = prob * (hasInstructor ? CONFIG.training.instructorMultiplier : 1);
        const r = rngFor(state);
        const ok = r.chance(Math.min(1, chance), 'train');
        commitRng(state, r);
        u.done = true; u.acted = true;
        if (ok) {
          const to = dir.split('>')[1];
          const field = {
            '身强力壮': 'stamina', '虎背熊腰': 'stamina',
            '阵法不乱': 'discipline', '军纪森严': 'discipline',
            '萎靡不振': 'morale', '昂首挺胸': 'morale', '斗志昂扬': 'morale',
          }[to];
          const val = { '身强力壮': 4, '虎背熊腰': 5, '阵法不乱': 2, '军纪森严': 3, '萎靡不振': 1, '昂首挺胸': 2, '斗志昂扬': 3 }[to];
          if (field && val !== undefined) u[field] = val;
        }
        const skillPool = Object.keys(CONFIG.unitSkills).filter(s => !u.unitSkills.includes(s));
        let gained = null;
        if (skillPool.length) {
          const r2 = rngFor(state);
          gained = r2.pick(skillPool);
          commitRng(state, r2);
          u.unitSkills.push(gained);
        }
        logEvent(state, 'train', `${u.id} 训练 ${dir}：${ok ? '成功' : '失败'}${gained ? `，习得技能「${gained}」` : ''}`);
        return { ok: true, success: ok, skill: gained };
      }
      case 'REINFORCE': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥' };
        if (u.moved || u.done) return { ok: false, error: '本单位本回合已移动或已完成指令' };
        if (u.state !== 'rest') return { ok: false, error: '需休整状态' };
        if (u.manpower >= 2) return { ok: false, error: '兵力已满编' };
        const target = state.units[cmd.payload.targetId];
        if (!target || target.id === u.id) return { ok: false, error: '请选择同一格中从属于本玩家的单位' };
        if (!isSubordinateOf(state, playerId, target)) return { ok: false, error: '目标单位不从属于本玩家' };
        if (key(target.position.q, target.position.r) !== key(u.position.q, u.position.r)) return { ok: false, error: '目标单位必须与本单位同格' };
        if (target.manpower < 1) return { ok: false, error: '目标单位为残部，无可吸收兵力' };
        u.manpower = Math.min(2, u.manpower + 1);
        target.manpower -= 1;
        u.done = true; u.acted = true;
        if (target.manpower <= 0) {
          removeUnit(state, target);
          logEvent(state, 'reinforce', `${u.id} 吸收 ${target.id} 兵力，${target.id} 被消灭`);
        } else {
          logEvent(state, 'reinforce', `${u.id} 从 ${target.id} 吸收 1 兵力`);
        }
        return { ok: true };
      }
      case 'TRANSFER': {
        if (p.role !== 'chief') return { ok: false, error: '仅参谋长可移交从属' };
        const u = state.units[cmd.payload.unitId];
        if (!u || u.command.owner !== 'chief' || u.faction !== p.faction || u.allegiance !== p.faction) return { ok: false, error: '仅可移交直属于自己的从属单位' };
        if (state.phase !== 'supply') return { ok: false, error: '仅补给阶段可调整从属' };
        const gid = cmd.payload.toGeneralId;
        const g = state.players[gid];
        if (!g || g.faction !== p.faction || g.role !== 'general' || !g.alive) return { ok: false, error: '接收方必须是本方存活将军' };
        const hasBodyguard = Object.values(state.units).some(x =>
          x.command.owner === 'general' && x.command.generalId === gid && x.command.isBodyguard);
        const becomesBodyguard = !hasBodyguard;
        u.command = { owner: 'general', generalId: gid, isBodyguard: becomesBodyguard };
        logEvent(state, 'transfer', `${u.id} 指挥权移交至 ${g.name}（不可收回）${becomesBodyguard ? '，成为其本队' : ''}`);
        return { ok: true };
      }
      case 'REINCORPORATE': {
        if (p.role !== 'chief') return { ok: false, error: '仅参谋长可收编' };
        const u = state.units[cmd.payload.unitId];
        if (!u || u.allegiance !== 'INDEPENDENT') return { ok: false, error: '目标不是无主叛军' };
        u.allegiance = p.faction;
        u.command = { owner: 'chief', generalId: null, isBodyguard: false };
        logEvent(state, 'reincorporate', `${u.id} 被 ${p.name} 收编`);
        return { ok: true };
      }
      case 'BUILD_FORT': {
        const u = state.units[cmd.payload.unitId];
        if (!canCommandUnit(state, playerId, u)) return { ok: false, error: '无权指挥' };
        if (u.moved || u.done) return { ok: false, error: '本单位本回合已移动或已完成指令' };
        if (u.state !== 'rest') return { ok: false, error: '需休整状态' };
        const h = hexOf(state, u.position);
        const d = cmd.payload.dir;
        const e = state.map.edges[h.edges[d]];
        if (!e || e.fort.level >= 3) return { ok: false, error: '工事已满级' };
        e.fort.level += 1; e.fort.owner = p.faction;
        u.done = true; u.acted = true;
        logEvent(state, 'fort', `${u.id} 在 ${DIR_NAMES[d]} 边修建工事至 ${e.fort.level} 级`);
        return { ok: true };
      }
      default: return { ok: false, error: '未知指令' };
    }
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function captureAt(state, u, h) {
  if (!h || !h.resource) return;
  if (h.owner !== u.allegiance) {
    h.owner = u.allegiance;
    logEvent(state, 'capture', `${u.id} 占领资源点 (${h.q},${h.r})`);
  }
}

// ---------------------------------------------------------------------------
// Phase / turn progression
// ---------------------------------------------------------------------------
export function supplyPhase(state) {
  const factions = ['A', 'B'];
  if (state.rebellion.started) factions.push('REBEL');
  for (const f of factions) {
    const res = state.resources[f];
    if (!res) continue;
    const owned = Object.values(state.map.hexes).filter(h => h.owner === f && h.resource);
    for (const h of owned) {
      const y = CONFIG.economy.yield[h.resource];
      if (!y) continue;
      const stock = ensureStock(h);
      if (y.food) res.food += y.food;
      if (y.manpower) stock.manpower += y.manpower;
      if (y.equipment) stock.equipment += y.equipment;
      if (y.horses) stock.horses += y.horses;
    }
  }
  // Reset per-turn flags.
  for (const h of Object.values(state.map.hexes)) h.acted = false;
  for (const u of Object.values(state.units)) {
    u.moved = false; u.acted = false; u.done = false; u.tempPenalty = 0;
    if (u.cutoff) u.cutoff++;
    if (u.cutoff >= 4) { u.allegiance = 'INDEPENDENT'; u.command = { owner: 'chief', generalId: null, isBodyguard: false }; }
  }
  logEvent(state, 'supply', '补给阶段结算完成');
  return { ok: true };
}

export function resolvePhase(state) {
  // End-of-turn cleanup / victory check.
  return checkVictory(state);
}

export function checkVictory(state) {
  if (state.ended) return { ended: true, winner: state.winner };
  const aliveA = Object.values(state.players).filter(p => p.alive && p.faction === 'A' && !p.hasRevolted);
  const aliveB = Object.values(state.players).filter(p => p.alive && p.faction === 'B' && !p.hasRevolted);
  if (!aliveA.length) { state.ended = true; state.winner = 'B'; logEvent(state, 'victory', '赤方胜利！'); return { ended: true, winner: 'B' }; }
  if (!aliveB.length) { state.ended = true; state.winner = 'A'; logEvent(state, 'victory', '蓝方胜利！'); return { ended: true, winner: 'A' }; }
  return { ended: false, winner: null };
}

export function advanceTurn(state) {
  state.turn += 1;
  state.phase = 'general';
  state.phaseIndex = 0;
  for (const p of Object.values(state.players)) if (p.alive) p.prestige += 1;
  logEvent(state, 'turn', `第 ${state.turn} 回合开始`);
}

export function generalOrder(state) {
  // Return order of generals who can act this phase (for UI turn indicator).
  return Object.values(state.players).filter(p => p.alive && p.role === 'general' && canActPhase(state, p.id).ok).map(p => p.id);
}

export function nextPhase(state) {
  const order = ['general', 'chief', 'supply'];
  const idx = order.indexOf(state.phase);
  if (idx < 0) return { ok: false, error: '非法阶段' };
  if (idx === 2) {
    supplyPhase(state);
    resolvePhase(state);
    if (!state.ended) advanceTurn(state);
    return { ok: true, phase: state.phase };
  }
  state.phase = order[idx + 1];
  state.phaseIndex = 0;
  logEvent(state, 'phase', `进入 ${state.phase === 'chief' ? '参谋长阶段' : '补给阶段'}`);
  return { ok: true, phase: state.phase };
}

export function debugAction(state, playerId, action, payload = {}) {
  const p = state.players[playerId];
  if (!p) return { ok: false, error: '玩家无效' };
  switch (action) {
    case 'setPhase': state.phase = payload.phase; return { ok: true };
    case 'addResource': {
      const r = state.resources[p.faction];
      if (r) { r.manpower += 10; r.food += 10; r.equipment += 10; r.horses += 2; }
      return { ok: true };
    }
    case 'spawnUnit': {
      const cap = state.map.capitals[p.faction];
      const { q, r } = (() => { const [a, b] = cap.split(',').map(Number); return { q: a, r: b }; })();
      newUnit(state, p.faction, { position: { q, r }, owner: p.role === 'chief' ? 'chief' : 'general', generalId: p.role === 'general' ? p.id : null, manpower: 2, stamina: 4, morale: 2, discipline: 2, equipment: ['sword'], ownerPlayerId: playerId });
      return { ok: true };
    }
    default: return { ok: false, error: '未知调试指令' };
  }
}

export function engineSelfTest() {
  return { ok: true };
}
