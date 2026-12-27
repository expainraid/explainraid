import { xor, qSyndrome } from "./gf.js";

// Deterministic pseudo-random bytes so the page is stable across reloads.
let seed = 7;
export const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) & 0xff; };

export const LEVELS = {
  raid0: { name: "RAID 0", tolerance: 0, minN: 2 },
  raid1: { name: "RAID 1", tolerance: Infinity, minN: 2 },
  raid4: { name: "RAID 4", tolerance: 1, minN: 3 },
  raid5: { name: "RAID 5", tolerance: 1, minN: 3 },
  raid6: { name: "RAID 6", tolerance: 2, minN: 4 },
};

// Returns grid[stripe][disk] = { type: 'D'|'P'|'Q'|'M', idx, value }
export function buildLayout(level, n, stripes) {
  const grid = [];
  let blk = 0;
  for (let s = 0; s < stripes; s++) {
    const row = new Array(n);
    if (level === "raid0") {
      for (let d = 0; d < n; d++) row[d] = { type: "D", idx: blk++, value: rnd() };
    } else if (level === "raid1") {
      const v = rnd(), i = blk++;
      for (let d = 0; d < n; d++) row[d] = { type: d === 0 ? "D" : "M", idx: i, value: v };
    } else {
      // Parity disk position: fixed for RAID 4, rotating (left-symmetric) for 5/6.
      const p = level === "raid4" ? n - 1 : (n - 1 - (s % n) + n) % n;
      const q = level === "raid6" ? (p + 1) % n : -1;
      const nData = n - (level === "raid6" ? 2 : 1);
      // Left-symmetric: data starts right after the parity block(s) and wraps.
      let d = level === "raid4" ? 0 : ((level === "raid6" ? q : p) + 1) % n;
      const data = [];
      for (let k = 0; k < nData; k++) {
        while (d === p || d === q) d = (d + 1) % n;
        const v = rnd(); data.push(v);
        row[d] = { type: "D", idx: blk++, value: v, k };
        d = (d + 1) % n;
      }
      row[p] = { type: "P", idx: s, value: xor(data) };
      if (q >= 0) row[q] = { type: "Q", idx: s, value: qSyndrome(data) };
    }
    grid.push(row);
  }
  return grid;
}

// Try to recover the cells of one stripe that sit on failed disks.
// Returns an array (per disk) of recovered values or null when unrecoverable.
export function recoverStripe(level, row, failed) {
  const lost = row.map((_, d) => failed.has(d));
  const nLost = lost.filter(Boolean).length;
  const out = row.map((c, d) => (lost[d] ? null : c.value));
  if (nLost === 0) return out;
  if (level === "raid0") return out;
  if (level === "raid1") {
    const alive = out.find(v => v !== null);
    return alive === undefined ? out : out.map(() => alive);
  }
  if (level === "raid4" || level === "raid5") {
    if (nLost > 1) return out;
    const d = lost.indexOf(true);
    out[d] = xor(out.filter(v => v !== null)); // XOR of all survivors
    return out;
  }
  // RAID 6: solve P and Q equations by exhaustive search over the unknown bytes.
  // (Real implementations use closed-form GF algebra; search is equivalent and obvious.)
  if (nLost > 2) return out;
  const unknown = lost.map((l, d) => (l ? d : -1)).filter(d => d >= 0);
  const check = vals => {
    const data = [], at = {};
    row.forEach((c, d) => { const v = vals[d]; if (c.type === "D") data[c.k] = v; else at[c.type] = v; });
    return xor(data) === at.P && qSyndrome(data) === at.Q;
  };
  const vals = out.slice();
  const limit = 256 ** unknown.length;
  for (let t = 0; t < limit; t++) {
    vals[unknown[0]] = t & 0xff;
    if (unknown[1] !== undefined) vals[unknown[1]] = t >> 8;
    if (check(vals)) return vals;
  }
  return out;
}

export const hex = v => "0x" + v.toString(16).padStart(2, "0");
