// Hex grid helpers (axial coordinates q,r).
export const DIRS = [
  { q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 },
  { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 },
];

export function key(q, r) { return `${q},${r}`; }

export function neighbor(q, r, dir) {
  const d = DIRS[((dir % 6) + 6) % 6];
  return { q: q + d.q, r: r + d.r };
}

export function distance(a, b) {
  const dq = a.q - b.q, dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

export function dirBetween(from, to) {
  // direction from `to`'s perspective toward `from` (which neighbor of `to` is `from`)
  for (let d = 0; d < 6; d++) {
    const n = neighbor(to.q, to.r, d);
    if (n.q === from.q && n.r === from.r) return d;
  }
  return 0;
}

export function edgeId(q, r, d) {
  const n = neighbor(q, r, d);
  const a = key(q, r), b = key(n.q, n.r);
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// All cells within `radius` of center (cube distance <= radius).
export function ring(center, radius) {
  const cells = [];
  if (radius === 0) return [{ q: center.q, r: center.r }];
  let q = center.q + DIRS[4].q * radius, r = center.r + DIRS[4].r * radius;
  for (let d = 0; d < 6; d++) {
    for (let i = 0; i < radius; i++) {
      cells.push({ q, r });
      q += DIRS[d].q; r += DIRS[d].r;
    }
  }
  return cells;
}

export function disk(center, radius) {
  const cells = [];
  for (let i = 0; i <= radius; i++) cells.push(...ring(center, i));
  return cells;
}
