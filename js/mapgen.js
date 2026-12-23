import { key, disk, ring, edgeId, neighbor } from './hex.js';
import { PRNG } from './prng.js';

// Generate a hex map with two faction capitals, terrain, rivers, and resource sites.
export function generateMap(seed, rng) {
  const r = rng || new PRNG(seed);
  const hexes = {};
  const edges = {};
  const radius = 5;
  const center = { q: 0, r: 0 };

  for (const cell of disk(center, radius)) {
    hexes[key(cell.q, cell.r)] = {
      q: cell.q, r: cell.r,
      terrain: 'plain', resource: null, owner: null,
      units: [], edges: {}, capitalOf: null, acted: false, suppression: null,
    };
  }

  // Terrain assignment.
  for (const h of Object.values(hexes)) {
    const dist = Math.abs(h.q) + Math.abs(h.r) + Math.abs(-h.q - h.r) / 2;
    const roll = r.next();
    if (roll < 0.16) h.terrain = 'forest';
    else if (roll < 0.24) h.terrain = 'mountain';
  }

  // Capitals on opposite sides.
  const caps = [
    { q: -radius, r: 0 },
    { q: radius, r: 0 },
  ];
  hexes[key(caps[0].q, caps[0].r)].terrain = 'capital';
  hexes[key(caps[0].q, caps[0].r)].capitalOf = 'A';
  hexes[key(caps[0].q, caps[0].r)].owner = 'A';
  hexes[key(caps[1].q, caps[1].r)].terrain = 'capital';
  hexes[key(caps[1].q, caps[1].r)].capitalOf = 'B';
  hexes[key(caps[1].q, caps[1].r)].owner = 'B';

  // Rivers: a few random straight-ish lines across the map.
  const riverCount = 3;
  for (let i = 0; i < riverCount; i++) {
    let q = r.int(2 * radius) - radius, r2 = r.int(2 * radius) - radius;
    const dir = r.int(6);
    const len = 3 + r.int(4);
    let prev = null;
    for (let s = 0; s < len; s++) {
      const h = hexes[key(q, r2)];
      if (h) {
        if (prev) {
          for (let d = 0; d < 6; d++) {
            const n = neighbor(h.q, h.r, d);
            if (n.q === prev.q && n.r === prev.r) {
              const id = edgeId(h.q, h.r, d);
              if (!edges[id]) edges[id] = { river: false, ford: false, fort: { level: 0, owner: null } };
              edges[id].river = true;
              // occasionally a ford
              if (r.next() < 0.25) edges[id].ford = true;
            }
          }
        }
      }
      prev = h || null;
      const dd = DIRS6[(dir + r.int(3) - 1 + 6) % 6];
      q += dd.q; r2 += dd.r;
    }
  }

  // Ensure every hex has 6 edge entries.
  for (const h of Object.values(hexes)) {
    for (let d = 0; d < 6; d++) {
      const id = edgeId(h.q, h.r, d);
      h.edges[d] = id;
      if (!edges[id]) edges[id] = { river: false, ford: false, fort: { level: 0, owner: null } };
    }
  }

  // Resource sites on non-capital, non-mountain cells.
  const resources = ['farm', 'farm', 'mine', 'village', 'horseRanch'];
  let idx = 0;
  for (const h of Object.values(hexes)) {
    if (h.capitalOf || h.terrain === 'mountain') continue;
    if (r.next() < 0.22) {
      h.resource = resources[idx % resources.length];
      idx++;
    }
  }

  return { hexes, edges, capitals: { A: `${caps[0].q},${caps[0].r}`, B: `${caps[1].q},${caps[1].r}` }, radius };
}

const DIRS6 = [
  { q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 },
  { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 },
];
