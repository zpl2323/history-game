// Deterministic PRNG (mulberry32 + seeding) for reproducible games.
export class PRNG {
  constructor(seed) {
    this.seed = seed;
    this.state = this._hash(seed);
    this.calls = [];
  }

  _hash(str) {
    let h = 1779033703 ^ String(str).length;
    for (let i = 0; i < String(str).length; i++) {
      h = Math.imul(h ^ String(str).charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  }

  next() {
    let t = (this.state += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  _roll(tag) { const v = this.next(); this.calls.push({ tag, v }); return v; }

  int(n) { return Math.floor(this._roll('int') * n); }
  chance(p, tag) { return this._roll(tag || 'chance') < p; }
  die(sides, tag) { return this.int(sides) + 1; }
  dice(n, sides, mode, tag) {
    const rolls = Array.from({ length: n }, () => this.die(sides, tag));
    if (mode === 'high') return Math.max(...rolls);
    return rolls.reduce((a, b) => a + b, 0);
  }
  pick(arr) { return arr[this.int(arr.length)]; }
  shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}

export function makeSeed() {
  return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
}
