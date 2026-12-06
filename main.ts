// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
// Kociemba two-phase algorithm, implemented from scratch in this file:
//   phase 1 reaches the G1 subgroup (oriented cube, E-slice edges in slice),
//   phase 2 solves inside G1. All pruning tables are generated at startup
//   (no shipped lookup tables), the search is budgeted by node count only
//   (never by the clock), so two runs are byte-identical.
// Input:  /input/<id>/cube.txt  (54-letter facelet string, Kociemba order)
// Output: /output/<id>/solution.txt (moves separated by spaces, HTM)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// The six face turns as cubie permutations / orientation changes.
// cp/co: corners URF UFL ULB UBR DFR DLF DBL DRB; ep/eo: edges
// UR UF UL UB DR DF DL DB FR FL BL BR. (The task's own cube definition.)
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// Move number m = face * 3 + power (0 quarter CW, 1 half, 2 quarter CCW).
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// Facelet indices (0-based, faces U R F D L B, 9 each) of each cubie.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
// Colours (as face indices) of each cubie in its home orientation.
const CORNER_COLOR = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
];
const EDGE_COLOR = [
  [0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2],
  [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1],
];
const FACE_IDX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

// Parse a 54-letter facelet string into cubie form {cp, co, ep, eo}.
function fromFacelets(s) {
  if (typeof s !== 'string' || s.length !== 54) return null;
  const f = new Array(54);
  for (let i = 0; i < 54; i++) {
    const v = FACE_IDX[s[i]];
    if (v === undefined) return null;
    f[i] = v;
  }
  for (let i = 0; i < 6; i++) if (f[9 * i + 4] !== i) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && f[CORNER_FACELET[i][ori]] !== 0 && f[CORNER_FACELET[i][ori]] !== 3) ori++;
    if (ori === 3) return null;
    const c0 = f[CORNER_FACELET[i][ori]];
    const c1 = f[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = f[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COLOR[k];
      if (cc[0] === c0 && cc[1] === c1 && cc[2] === c2) { j = k; break; }
    }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = f[EDGE_FACELET[i][0]], b = f[EDGE_FACELET[i][1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) {
      const ec = EDGE_COLOR[k];
      if (ec[0] === a && ec[1] === b) { j = k; o = 0; break; }
      if (ec[0] === b && ec[1] === a) { j = k; o = 1; break; }
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Apply one quarter turn of `face` to a cubie state, returning a fresh state.
function turnCubie(c, face) {
  const m = BASIC[face];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}
// Apply move number m (face*3+power) to a cubie state.
function applyMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  let out = c;
  for (let k = 0; k < times; k++) out = turnCubie(out, face);
  return out;
}

// ---- Coordinates ----
// twist: corner orientation, base-3 over the first 7 corners (0..2186).
// flip:  edge orientation, base-2 over the first 11 edges (0..2047).
// slice: positions of the 4 E-slice edges among the 12 slots (0..494).
// cp:    corner permutation, factorial number system (0..40319).
// epUD:  permutation of the 8 UD edges among their slots (0..40319).
// sp:    permutation of the 4 E-slice edges among their slots (0..23).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) BINOM[n][k] = 1;
    else if (k > n) BINOM[n][k] = 0;
    else BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}
function twistIdx(co) {
  let idx = 0;
  for (let i = 6; i >= 0; i--) idx = idx * 3 + co[i];
  return idx;
}
function coFromTwist(idx) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = idx % 3; sum += co[i]; idx = (idx / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipIdx(eo) {
  let idx = 0;
  for (let i = 10; i >= 0; i--) idx = idx * 2 + eo[i];
  return idx;
}
function eoFromFlip(idx) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = idx % 2; sum += eo[i]; idx = (idx / 2) | 0; }
  eo[11] = sum % 2; // parity: the 12 orientations sum to an even number
  return eo;
}
function sliceIdx(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  // Solved (E edges at slots 8..11) must be 0, so invert the binomial rank.
  return 494 - (BINOM[pos[0]][1] + BINOM[pos[1]][2] + BINOM[pos[2]][3] + BINOM[pos[3]][4]);
}
function epFromSlice(idx) {
  // Decode combination: positions of the 4 E edges.
  const pos = new Array(4);
  let rem = 494 - idx;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (BINOM[n + 1][k] <= rem) n++;
    pos[k - 1] = n;
    rem -= BINOM[n][k];
  }
  const ep = new Array(12);
  const eSet = new Set(pos);
  let u = 0;
  for (let i = 0; i < 12; i++) ep[i] = eSet.has(i) ? 8 + (pos.indexOf(i)) : u++;
  return ep;
}
function permIdx(p) {
  // Lehmer code of permutation array p (values 0..n-1).
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}
function permFromIdx(idx, n) {
  const elems = [];
  for (let i = 0; i < n; i++) elems.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    p[i] = elems.splice(q, 1)[0];
  }
  return p;
}
function cpIdx(cp) { return permIdx(cp); }
function epUDIdx(ep) { return permIdx(ep.slice(0, 8)); }
function spIdx(ep) { return permIdx(ep.slice(8, 12).map((v) => v - 8)); }

// ---- Move tables (generated at startup) ----
// Phase-1 moves: all 18. Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
let twistMove, flipMove, sliceMove, cpMove2, epMove2, spMove2;
let twistP, flipP, sliceP, cpP, epP, spP;
let sliceFlip, sliceTwist;
let cpSp, epSp;

function buildMoveTables() {
  twistMove = new Uint16Array(18 * 2187);
  flipMove = new Uint16Array(18 * 2048);
  sliceMove = new Uint16Array(18 * 495);
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0, times = (m % 3) + 1;
    for (let t = 0; t < 2187; t++) {
      let co = coFromTwist(t);
      for (let k = 0; k < times; k++) {
        const mc = BASIC[face];
        const nco = new Array(8);
        for (let to = 0; to < 8; to++) nco[to] = (co[mc.cp[to]] + mc.co[to]) % 3;
        co = nco;
      }
      twistMove[m * 2187 + t] = twistIdx(co);
    }
    for (let fl = 0; fl < 2048; fl++) {
      let eo = eoFromFlip(fl);
      for (let k = 0; k < times; k++) {
        const mc = BASIC[face];
        const neo = new Array(12);
        for (let to = 0; to < 12; to++) neo[to] = (eo[mc.ep[to]] + mc.eo[to]) % 2;
        eo = neo;
      }
      flipMove[m * 2048 + fl] = flipIdx(eo);
    }
    for (let s = 0; s < 495; s++) {
      let ep = epFromSlice(s);
      for (let k = 0; k < times; k++) {
        const mc = BASIC[face];
        const nep = new Array(12);
        for (let to = 0; to < 12; to++) nep[to] = ep[mc.ep[to]];
        ep = nep;
      }
      sliceMove[m * 495 + s] = sliceIdx(ep);
    }
  }
  cpMove2 = new Uint16Array(10 * 40320);
  epMove2 = new Uint16Array(10 * 40320);
  spMove2 = new Uint16Array(10 * 24);
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi];
    const face = (m / 3) | 0, times = (m % 3) + 1;
    for (let c = 0; c < 40320; c++) {
      let cp = permFromIdx(c, 8);
      for (let k = 0; k < times; k++) {
        const mc = BASIC[face];
        const ncp = new Array(8);
        for (let to = 0; to < 8; to++) ncp[to] = cp[mc.cp[to]];
        cp = ncp;
      }
      cpMove2[mi * 40320 + c] = permIdx(cp);
    }
    for (let e = 0; e < 40320; e++) {
      let ep = permFromIdx(e, 8).concat([8, 9, 10, 11]);
      for (let k = 0; k < times; k++) {
        const mc = BASIC[face];
        const nep = new Array(12);
        for (let to = 0; to < 12; to++) nep[to] = ep[mc.ep[to]];
        ep = nep;
      }
      epMove2[mi * 40320 + e] = permIdx(ep.slice(0, 8));
    }
    for (let s = 0; s < 24; s++) {
      let ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromIdx(s, 4).map((v) => v + 8));
      for (let k = 0; k < times; k++) {
        const mc = BASIC[face];
        const nep = new Array(12);
        for (let to = 0; to < 12; to++) nep[to] = ep[mc.ep[to]];
        ep = nep;
      }
      spMove2[mi * 24 + s] = permIdx(ep.slice(8, 12).map((v) => v - 8));
    }
  }
}

// Breadth-first pruning table: depth from the solved coordinate (0).
function buildPruning(moveTable, nStates, nMoves) {
  const depth = new Uint8Array(nStates).fill(255);
  depth[0] = 0;
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const s = queue[head++];
    const d = depth[s];
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[m * nStates + s];
      if (depth[ns] === 255) {
        depth[ns] = d + 1;
        queue.push(ns);
      }
    }
  }
  return depth;
}
function buildPruningTables() {
  twistP = buildPruning(twistMove, 2187, 18);
  flipP = buildPruning(flipMove, 2048, 18);
  sliceP = buildPruning(sliceMove, 495, 18);
  cpP = buildPruning(cpMove2, 40320, 10);
  epP = buildPruning(epMove2, 40320, 10);
  spP = buildPruning(spMove2, 24, 10);
  buildCombinedP1();
  buildCombinedP2();
}

// Combined phase-2 pruning tables: (corner permutation, E-slice permutation)
// and (UD-edge permutation, E-slice permutation). Same idea as phase 1:
// fixing two coordinates at once bounds the search much tighter.
// Index = perm*24 + sp; solved state is 0.
function buildCombinedP2() {
  cpSp = new Uint8Array(40320 * 24).fill(255);
  epSp = new Uint8Array(40320 * 24).fill(255);
  let q = new Int32Array(40320 * 24);
  let qh = 0, qt = 0;
  cpSp[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = cpSp[s];
    const cp = (s / 24) | 0, sp = s % 24;
    for (let mi = 0; mi < 10; mi++) {
      const ns = cpMove2[mi * 40320 + cp] * 24 + spMove2[mi * 24 + sp];
      if (cpSp[ns] === 255) { cpSp[ns] = d + 1; q[qt++] = ns; }
    }
  }
  q = new Int32Array(40320 * 24);
  qh = 0; qt = 0;
  epSp[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = epSp[s];
    const ep = (s / 24) | 0, sp = s % 24;
    for (let mi = 0; mi < 10; mi++) {
      const ns = epMove2[mi * 40320 + ep] * 24 + spMove2[mi * 24 + sp];
      if (epSp[ns] === 255) { epSp[ns] = d + 1; q[qt++] = ns; }
    }
  }
}

// Combined phase-1 pruning tables: (flip, slice) and (twist, slice).
// Fixing two coordinates at once is a much tighter lower bound than the max
// of the single-coordinate tables, which is what makes the phase-1 search
// affordable. Index = coord*495 + slice; solved state is 0.
function buildCombinedP1() {
  sliceFlip = new Uint8Array(2048 * 495).fill(255);
  sliceTwist = new Uint8Array(2187 * 495).fill(255);
  let q = new Int32Array(2048 * 495);
  let qh = 0, qt = 0;
  sliceFlip[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = sliceFlip[s];
    const flip = (s / 495) | 0, slice = s % 495;
    for (let m = 0; m < 18; m++) {
      const ns = flipMove[m * 2048 + flip] * 495 + sliceMove[m * 495 + slice];
      if (sliceFlip[ns] === 255) { sliceFlip[ns] = d + 1; q[qt++] = ns; }
    }
  }
  q = new Int32Array(2187 * 495);
  qh = 0; qt = 0;
  sliceTwist[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = sliceTwist[s];
    const twist = (s / 495) | 0, slice = s % 495;
    for (let m = 0; m < 18; m++) {
      const ns = twistMove[m * 2187 + twist] * 495 + sliceMove[m * 495 + slice];
      if (sliceTwist[ns] === 255) { sliceTwist[ns] = d + 1; q[qt++] = ns; }
    }
  }
}

// ---- Search ----
// Kociemba-style two-phase search. Phase 1 by iterative deepening to G1;
// at each G1 state phase 2 by iterative deepening inside the moves left.
// bestLen bounds both phases and only strictly shorter solutions replace
// the best, so the search keeps improving until the node budget is spent.
// Node budget only (never the clock): two runs are byte-identical.
let nodes = 0;
let nodeCap = 0;
let aborted = false;
let totalNodes = 0;
let foundP2Len = 0;
let best = null;
let bestLen = 23;
let rootCubie = null;
const p1path = new Array(13);
const p2path = new Array(19);
const OPP = [3, 4, 5, 0, 1, 2];
const IN_P2 = new Uint8Array(18);
for (const m of P2MOVES) IN_P2[m] = 1;
// Scratch rows per depth: phase 1 (18 moves), phase 2 (10 moves).
const s1m = new Int16Array(13 * 18), s1h = new Int16Array(13 * 18);
const s1tw = new Int16Array(13 * 18), s1fl = new Int16Array(13 * 18), s1sl = new Int16Array(13 * 18);
const s2mi = new Int16Array(19 * 10), s2h = new Int16Array(19 * 10);
const s2cp = new Int32Array(19 * 10), s2ep = new Int32Array(19 * 10), s2sp = new Int16Array(19 * 10);

function h1(tw, fl, sl) {
  const a = sliceFlip[fl * 495 + sl];
  const b = sliceTwist[tw * 495 + sl];
  return a > b ? a : b;
}
function h2(cp, ep, sp) {
  const a = cpSp[cp * 24 + sp];
  const b = epSp[ep * 24 + sp];
  return a > b ? a : b;
}

// Phase-2 IDA* on (cp, ep, sp). Returns true on first solution found
// (identity checked at every node, so any length <= maxDepth counts).
function searchP2(cp, ep, sp, depth, maxDepth, prevFace) {
  if (aborted) return false;
  if (cp === 0 && ep === 0 && sp === 0) { foundP2Len = depth; return true; }
  if (depth >= maxDepth) return false;
  nodes++;
  if (nodes > nodeCap) { aborted = true; return false; }
  const rem = maxDepth - depth;
  if (h2(cp, ep, sp) > rem) return false;
  const base = depth * 10;
  let n = 0;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === OPP[prevFace] && face < prevFace) continue;
    const ncp = cpMove2[mi * 40320 + cp];
    const nep = epMove2[mi * 40320 + ep];
    const nsp = spMove2[mi * 24 + sp];
    const hh = h2(ncp, nep, nsp);
    if (hh > rem - 1) continue;
    s2mi[base + n] = mi; s2h[base + n] = hh;
    s2cp[base + n] = ncp; s2ep[base + n] = nep; s2sp[base + n] = nsp;
    n++;
  }
  for (let i = 1; i < n; i++) {
    const hm = s2h[base + i], mm = s2mi[base + i];
    const cc = s2cp[base + i], ee = s2ep[base + i], ss = s2sp[base + i];
    let j = i - 1;
    while (j >= 0 && s2h[base + j] > hm) {
      s2h[base + j + 1] = s2h[base + j]; s2mi[base + j + 1] = s2mi[base + j];
      s2cp[base + j + 1] = s2cp[base + j]; s2ep[base + j + 1] = s2ep[base + j];
      s2sp[base + j + 1] = s2sp[base + j];
      j--;
    }
    s2h[base + j + 1] = hm; s2mi[base + j + 1] = mm;
    s2cp[base + j + 1] = cc; s2ep[base + j + 1] = ee; s2sp[base + j + 1] = ss;
  }
  for (let i = 0; i < n; i++) {
    const mi = s2mi[base + i];
    p2path[depth] = P2MOVES[mi];
    if (searchP2(s2cp[base + i], s2ep[base + i], s2sp[base + i], depth + 1, maxDepth, (P2MOVES[mi] / 3) | 0)) return true;
    if (aborted) return false;
  }
  return false;
}

// At a G1 state reached after d1 phase-1 moves, try phase 2 with increasing
// depth while the total stays below bestLen. The first success is the
// shortest suffix for this state, so it can only improve the best.
function startPhase2(d1) {
  let c = rootCubie;
  for (let i = 0; i < d1; i++) c = applyMove(c, p1path[i]);
  const cp = permIdx(c.cp), ep = epUDIdx(c.ep), sp = spIdx(c.ep);
  const lastFace = d1 > 0 ? (p1path[d1 - 1] / 3) | 0 : -1;
  const d2min = h2(cp, ep, sp);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    foundP2Len = 0;
    if (searchP2(cp, ep, sp, 0, d2, lastFace)) {
      best = p1path.slice(0, d1).concat(p2path.slice(0, foundP2Len));
      bestLen = d1 + foundP2Len;
      return;
    }
    if (aborted) return;
  }
}

// Phase-1 IDA* on (twist, flip, slice) to exactly maxDepth; at a G1 state
// it runs phase 2 (unless the last phase-1 move is itself a phase-2 move:
// that G1 state was already tried at a smaller depth).
function searchP1(tw, fl, sl, depth, maxDepth, prevFace) {
  if (aborted) return;
  if (depth === maxDepth) {
    if (tw === 0 && fl === 0 && sl === 0) {
      if (depth === 0 || !IN_P2[p1path[depth - 1]]) startPhase2(depth);
    }
    return;
  }
  nodes++;
  if (nodes > nodeCap) { aborted = true; return; }
  const rem = maxDepth - depth;
  if (h1(tw, fl, sl) > rem) return;
  const base = depth * 18;
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === OPP[prevFace] && face < prevFace) continue;
    const ntw = twistMove[m * 2187 + tw];
    const nfl = flipMove[m * 2048 + fl];
    const nsl = sliceMove[m * 495 + sl];
    const hh = h1(ntw, nfl, nsl);
    if (hh > rem - 1) continue;
    s1m[base + n] = m; s1h[base + n] = hh;
    s1tw[base + n] = ntw; s1fl[base + n] = nfl; s1sl[base + n] = nsl;
    n++;
  }
  for (let i = 1; i < n; i++) {
    const hm = s1h[base + i], mm = s1m[base + i];
    const tt = s1tw[base + i], ff = s1fl[base + i], ss = s1sl[base + i];
    let j = i - 1;
    while (j >= 0 && s1h[base + j] > hm) {
      s1h[base + j + 1] = s1h[base + j]; s1m[base + j + 1] = s1m[base + j];
      s1tw[base + j + 1] = s1tw[base + j]; s1fl[base + j + 1] = s1fl[base + j];
      s1sl[base + j + 1] = s1sl[base + j];
      j--;
    }
    s1h[base + j + 1] = hm; s1m[base + j + 1] = mm;
    s1tw[base + j + 1] = tt; s1fl[base + j + 1] = ff; s1sl[base + j + 1] = ss;
  }
  for (let i = 0; i < n; i++) {
    const m = s1m[base + i];
    p1path[depth] = m;
    searchP1(s1tw[base + i], s1fl[base + i], s1sl[base + i], depth + 1, maxDepth, (m / 3) | 0);
    if (aborted) return;
  }
}

function solveCube(cube) {
  rootCubie = cube;
  best = null;
  bestLen = 23;
  nodes = 0;
  nodeCap = 4000000;
  aborted = false;
  const tw0 = twistIdx(cube.co), fl0 = flipIdx(cube.eo), sl0 = sliceIdx(cube.ep);
  const DBG = !!process.env.RUBIKS_DEBUG;
  if (DBG) console.error(`  root h1=${h1(tw0, fl0, sl0)} (twistP=${twistP[tw0]} flipP=${flipP[fl0]} sliceP=${sliceP[sl0]})`);
  // Phase-1 depth 12 is where the shortest solutions often live (a longer
  // phase-1 prefix can land in a G1 state with a much shorter phase-2), so
  // it gets the bulk of the node budget once depths <= 11 are done.
  for (let d1 = 0; d1 <= 12 && d1 < bestLen && !aborted; d1++) {
    const before = nodes;
    searchP1(tw0, fl0, sl0, 0, d1, -1);
    if (DBG) console.error(`  d1=${d1} nodes+=${nodes - before} total=${nodes} bestLen=${bestLen} aborted=${aborted}`);
  }
  totalNodes = nodes;
  if (best) return best;
  // Fallback (should not happen): accept any solution up to 24 moves.
  bestLen = 25;
  nodes = 0;
  nodeCap = 1500000;
  aborted = false;
  for (let d1 = 0; d1 <= 12 && d1 < bestLen && !aborted; d1++) {
    searchP1(tw0, fl0, sl0, 0, d1, -1);
  }
  totalNodes += nodes;
  return best;
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoveTables();
  buildPruningTables();
  for (const id of readdirSync(I).sort()) {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    totalNodes = 0;
    const moves = solveCube(cube);
    if (moves === null) throw new Error(`${id}: no solution found`);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
    console.error(`${id}: ${moves.length} moves, nodes=${totalNodes}`);
  }
}
main();
