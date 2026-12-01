// Rubik's Cube solver — from-scratch Kociemba two-phase, written for
// make.fun "Build the best Rubik's Cube solver, 29 November 2026".
// Node 22, TypeScript erasable syntax only. No imports beyond node:fs/path.
// Deterministic: fixed move order, no clock, no randomness. Work is budgeted
// by node counts, never by wall time, so two runs produce identical bytes.
//
// Cube model (standard Kociemba cubie model):
//   Corners 0..7 = URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB
//   Edges   0..11 = UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR
//   Move m: face = m/3 (0=U,1=R,2=F,3=D,4=L,5=B), power = m%3 (0=quarter,1=half,2=counter)
//   Phase-2 moves (preserve subgroup H): U,U',U2,D,D',D2,R2,L2,F2,B2
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + s);
// Phase-2 move numbers (H moves): U=0,U'=2,U2=1,D=9,D'=11,D2=10,R2=4,L2=13,F2=7,B2=16
const H_MOVES = [0, 2, 1, 9, 11, 10, 4, 13, 7, 16];

// ---- Basic quarter turns (cubie permutations + orientation deltas) ----
// cp/co for corners, ep/eo for edges. Standard cube mechanics.
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Compose move A then move B (both as {cp,co,ep,eo}).
function composeMove(A: { cp: number[]; co: number[]; ep: number[]; eo: number[] }, B: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
  const cp = new Array<number>(8), co = new Array<number>(8), ep = new Array<number>(12), eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) { cp[to] = A.cp[B.cp[to]]; co[to] = (A.co[B.cp[to]] + B.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = A.ep[B.ep[to]]; eo[to] = (A.eo[B.ep[to]] + B.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
// The 18 moves (face*3+power), each as {cp,co,ep,eo}.
const MOVES: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [];
for (let f = 0; f < 6; f++) {
  let acc = { cp: BASIC_CP[f], co: BASIC_CO[f], ep: BASIC_EP[f], eo: BASIC_EO[f] };
  MOVES.push(acc);
  acc = composeMove(acc, { cp: BASIC_CP[f], co: BASIC_CO[f], ep: BASIC_EP[f], eo: BASIC_EO[f] });
  MOVES.push(acc);
  acc = composeMove(acc, { cp: BASIC_CP[f], co: BASIC_CO[f], ep: BASIC_EP[f], eo: BASIC_EO[f] });
  MOVES.push(acc);
}
// Inverse of a move number.
const INV: number[] = new Array<number>(18);
for (let m = 0; m < 18; m++) { const f = (m / 3) | 0, p = m % 3; INV[m] = f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1); }

// ---- Cubie state ----
// Stored in flat typed arrays for speed: cp[8], co[8], ep[12], eo[12].
// A state is a single object holding these four arrays (mutated in place by apply/undo).
type State = { cp: Uint8Array; co: Uint8Array; ep: Uint8Array; eo: Uint8Array };
function newSolvedState(): State {
  return {
    cp: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}
export function cloneState(s: State): State {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}
// Apply move m to state s in place.
export function applyMove(s: State, m: number): void {
  const M = MOVES[m];
  const cp = s.cp, co = s.co, ep = s.ep, eo = s.eo;
  const ncp = new Uint8Array(8), nco = new Uint8Array(8), nep = new Uint8Array(12), neo = new Uint8Array(12);
  for (let to = 0; to < 8; to++) { ncp[to] = cp[M.cp[to]]; nco[to] = (co[M.cp[to]] + M.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { nep[to] = ep[M.ep[to]]; neo[to] = (eo[M.ep[to]] + M.eo[to]) % 2; }
  s.cp.set(ncp); s.co.set(nco); s.ep.set(nep); s.eo.set(neo);
}
// Undo move m (apply its inverse).
function undoMove(s: State, m: number): void { applyMove(s, INV[m]); }
export function isSolved(s: State): boolean {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// ---- Facelet string <-> cubie state ----
// Facelet order: U(0-8), R(9-17), F(18-26), D(27-35), L(36-44), B(45-53).
const fidx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
export function stateFromFacelets(s: string): State | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const st = newSolvedState();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    st.cp[i] = j; st.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    st.ep[i] = j; st.eo[i] = o;
  }
  return st;
}
function stateToFacelets(s: State): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
  return out.join('');
}

// ---- Coordinates ----
// twist: corner orientations of positions 0..6, base 3. Range 0..2186. Solved 0.
export function twistOf(s: State): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + s.co[i];
  return t;
}
// flip: edge orientations of positions 0..10, base 2. Range 0..2047. Solved 0.
export function flipOf(s: State): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = (f << 1) | s.eo[i];
  return f;
}
// Binomial C[n][k] for n<=12, k<=4.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 4; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (k > n) CNK[n][k] = 0;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}
// slice: combination index of the 4 slots holding middle edges (edges 8..11).
// Range 0..494. Solved (slots 8,9,10,11) = 494.
export function sliceOf(s: State): number {
  const pos: number[] = [];
  for (let p = 0; p < 12; p++) if (s.ep[p] >= 8) pos.push(p);
  // pos has 4 entries, sorted ascending.
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}
const SLICE_SOLVED = 494;
// Factorials.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Lehmer code of a permutation array (values 0..n-1) -> factorial number.
function permToIndex(p: ArrayLike<number>): number {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
// Factorial number -> permutation array (values 0..n-1).
function indexToPerm(idx: number, n: number, out: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    out[i] = avail.splice(c, 1)[0];
  }
}
// cornPerm: permutation of the 8 corners. Range 0..40319. Solved 0.
function cornPermOf(s: State): number { return permToIndex(s.cp); }
// edgePerm: permutation of the 8 UD edges (0..7) among slots 0..7. Range 0..40319. Solved 0.
// (Only meaningful in H, where UD edges are in slots 0..7.)
function edgePermOf(s: State): number {
  const p = new Array<number>(8);
  for (let i = 0; i < 8; i++) p[i] = s.ep[i];
  return permToIndex(p);
}
// midPerm: permutation of the 4 middle edges (8..11) among slots 8..11. Range 0..23. Solved 0.
function midPermOf(s: State): number {
  const p = new Array<number>(4);
  for (let i = 0; i < 4; i++) p[i] = s.ep[8 + i] - 8;
  return permToIndex(p);
}
// In subgroup H iff twist=0, flip=0, slice=solved.
export function inH(s: State): boolean {
  return twistOf(s) === 0 && flipOf(s) === 0 && sliceOf(s) === SLICE_SOLVED;
}

// ---- Representative states (for building move/pruning tables) ----
// A representative cube exhibiting a given coordinate value (other features solved/identity).
function repTwist(t: number): State {
  const s = newSolvedState();
  let rem = t;
  const o = new Array<number>(8).fill(0);
  for (let i = 6; i >= 0; i--) { o[i] = rem % 3; rem = (rem / 3) | 0; }
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += o[i];
  o[7] = (3 - (sum % 3)) % 3;
  for (let i = 0; i < 8; i++) s.co[i] = o[i];
  return s;
}
function repFlip(f: number): State {
  const s = newSolvedState();
  let sum = 0;
  for (let i = 0; i < 11; i++) { const b = (f >> (10 - i)) & 1; s.eo[i] = b; sum += b; }
  s.eo[11] = sum % 2;
  return s;
}
function repSlice(idx: number): State {
  const s = newSolvedState();
  // Decode combination: find p4>p3>p2>p1.
  let rem = idx;
  const pos = new Array<number>(4);
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CNK[p + 1][k] <= rem) p++;
    pos[k - 1] = p;
    rem -= CNK[p][k];
  }
  // Place middle edges (8,9,10,11) at pos[0..3]; other edges fill remaining slots in order.
  const others = [0, 1, 2, 3, 4, 5, 6, 7];
  const ep = new Array<number>(12).fill(-1);
  for (let i = 0; i < 4; i++) ep[pos[i]] = 8 + i;
  let oi = 0;
  for (let p = 0; p < 12; p++) if (ep[p] === -1) ep[p] = others[oi++];
  for (let p = 0; p < 12; p++) s.ep[p] = ep[p];
  return s;
}
function repCornPerm(idx: number): State {
  const s = newSolvedState();
  const p = new Array<number>(8);
  indexToPerm(idx, 8, p);
  for (let i = 0; i < 8; i++) s.cp[i] = p[i];
  return s;
}
function repEdgePerm(idx: number): State {
  const s = newSolvedState();
  const p = new Array<number>(8);
  indexToPerm(idx, 8, p);
  for (let i = 0; i < 8; i++) s.ep[i] = p[i];
  return s;
}
function repMidPerm(idx: number): State {
  const s = newSolvedState();
  const p = new Array<number>(4);
  indexToPerm(idx, 4, p);
  for (let i = 0; i < 4; i++) s.ep[8 + i] = 8 + p[i];
  return s;
}

// ---- Move tables (coordinate transitions), generated at startup ----
// Each move table maps (coordinate, move index) -> new coordinate.
// Phase-1 tables use all 18 moves (index = move number 0..17).
// Phase-2 tables use the 10 H moves (index = position 0..9 in H_MOVES).
const ALL_MOVES: number[] = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
function buildMoveTable(
  size: number,
  moves: number[],
  rep: (v: number) => State,
  coordOf: (s: State) => number,
): Uint16Array {
  const table = new Uint16Array(size * moves.length);
  const st = newSolvedState();
  for (let v = 0; v < size; v++) {
    const rep0 = rep(v);
    for (let mi = 0; mi < moves.length; mi++) {
      st.cp.set(rep0.cp); st.co.set(rep0.co); st.ep.set(rep0.ep); st.eo.set(rep0.eo);
      applyMove(st, moves[mi]);
      table[v * moves.length + mi] = coordOf(st);
    }
  }
  return table;
}
export let TWIST_MOVE: Uint16Array;
export let FLIP_MOVE: Uint16Array;
export let SLICE_MOVE: Uint16Array;
export let CORN_MOVE: Uint16Array;
export let EDGE_MOVE: Uint16Array;
export let MID_MOVE: Uint16Array;

// ---- Pruning tables (BFS distances over move tables) ----
function buildPrunFromMoves(size: number, solved: number, moveTable: Uint16Array, numMoves: number): Uint8Array {
  const dist = new Uint8Array(size).fill(255);
  dist[solved] = 0;
  let frontier: number[] = [solved];
  let d = 0;
  while (frontier.length > 0) {
    d++;
    const next: number[] = [];
    for (const v of frontier) {
      const base = v * numMoves;
      for (let mi = 0; mi < numMoves; mi++) {
        const nv = moveTable[base + mi];
        if (dist[nv] === 255) { dist[nv] = d; next.push(nv); }
      }
    }
    frontier = next;
    if (d > 30) break;
  }
  return dist;
}
// Combined two-coordinate pruning table: BFS over (a, b) pairs.
// solved = combined index of the solved pair (aSolved * bSize + bSolved).
function buildPrun2(
  aSize: number, bSize: number, solved: number,
  aMove: Uint16Array, bMove: Uint16Array, numMoves: number,
): Uint8Array {
  const size = aSize * bSize;
  const dist = new Uint8Array(size).fill(255);
  dist[solved] = 0;
  let frontier: number[] = [solved];
  let d = 0;
  while (frontier.length > 0) {
    d++;
    const next: number[] = [];
    for (const v of frontier) {
      const a = (v / bSize) | 0;
      const b = v % bSize;
      const ab = a * numMoves;
      const bb = b * numMoves;
      for (let mi = 0; mi < numMoves; mi++) {
        const nv = aMove[ab + mi] * bSize + bMove[bb + mi];
        if (dist[nv] === 255) { dist[nv] = d; next.push(nv); }
      }
    }
    frontier = next;
    if (d > 30) break;
  }
  return dist;
}
export let TWIST_PRUN: Uint8Array;
export let FLIP_PRUN: Uint8Array;
export let SLICE_PRUN: Uint8Array;
export let CORN_PRUN: Uint8Array;
export let EDGE_PRUN: Uint8Array;
export let MID_PRUN: Uint8Array;
export let FLIP_SLICE_PRUN: Uint8Array;
export let CORN_MID_PRUN: Uint8Array;
export let EDGE_MID_PRUN: Uint8Array;
export function initTables(): void {
  TWIST_MOVE = buildMoveTable(2187, ALL_MOVES, repTwist, twistOf);
  FLIP_MOVE = buildMoveTable(2048, ALL_MOVES, repFlip, flipOf);
  SLICE_MOVE = buildMoveTable(495, ALL_MOVES, repSlice, sliceOf);
  CORN_MOVE = buildMoveTable(40320, H_MOVES, repCornPerm, cornPermOf);
  EDGE_MOVE = buildMoveTable(40320, H_MOVES, repEdgePerm, edgePermOf);
  MID_MOVE = buildMoveTable(24, H_MOVES, repMidPerm, midPermOf);
  TWIST_PRUN = buildPrunFromMoves(2187, 0, TWIST_MOVE, 18);
  FLIP_PRUN = buildPrunFromMoves(2048, 0, FLIP_MOVE, 18);
  SLICE_PRUN = buildPrunFromMoves(495, SLICE_SOLVED, SLICE_MOVE, 18);
  CORN_PRUN = buildPrunFromMoves(40320, 0, CORN_MOVE, 10);
  EDGE_PRUN = buildPrunFromMoves(40320, 0, EDGE_MOVE, 10);
  MID_PRUN = buildPrunFromMoves(24, 0, MID_MOVE, 10);
  // Combined tables (much stronger heuristics): flip+slice solved = (0, 494) -> index 494.
  FLIP_SLICE_PRUN = buildPrun2(2048, 495, 494, FLIP_MOVE, SLICE_MOVE, 18);
  CORN_MID_PRUN = buildPrun2(40320, 24, 0, CORN_MOVE, MID_MOVE, 10);
  EDGE_MID_PRUN = buildPrun2(40320, 24, 0, EDGE_MOVE, MID_MOVE, 10);
}

// ---- Search ----
// Node budget (work-based, never wall-clock) for determinism.
export let NODES = 0;
export let NODE_LIMIT = 0;
export function setNodeLimit(n: number): void { NODE_LIMIT = n; NODES = 0; }
export function getNodes(): number { return NODES; }
function nodeBudgetLeft(): boolean { return NODES < NODE_LIMIT; }

// Phase-1 heuristic from coordinates: min moves to reach H.
function h1c(twist: number, flip: number, slice: number): number {
  const a = TWIST_PRUN[twist];
  const b = FLIP_SLICE_PRUN[flip * 495 + slice];
  return a > b ? a : b;
}
// Phase-2 heuristic from coordinates: min moves to solve from H.
function h2c(corn: number, edge: number, mid: number): number {
  const a = CORN_MID_PRUN[corn * 24 + mid];
  const b = EDGE_MID_PRUN[edge * 24 + mid];
  return a > b ? a : b;
}
// Cubie-based wrappers (for diagnostics / verification).
export function h1(s: State): number {
  return h1c(twistOf(s), flipOf(s), sliceOf(s));
}
export function h2(s: State): number {
  return h2c(cornPermOf(s), edgePermOf(s), midPermOf(s));
}
function sameFace(a: number, b: number): boolean { return ((a / 3) | 0) === ((b / 3) | 0); }

// Phase-2 IDA* on coordinates (corn, edge, mid). Returns the move-number list, or null.
export function solvePhase2c(corn: number, edge: number, mid: number, maxDepth: number): number[] | null {
  const lb = h2c(corn, edge, mid);
  for (let depth = lb; depth <= maxDepth; depth++) {
    const path: number[] = [];
    if (dfsPhase2c(corn, edge, mid, depth, -1, path)) return path;
    if (!nodeBudgetLeft()) return null;
  }
  return null;
}
function dfsPhase2c(corn: number, edge: number, mid: number, depthLeft: number, prevHi: number, path: number[]): boolean {
  if (!nodeBudgetLeft()) return false;
  NODES++;
  if (corn === 0 && edge === 0 && mid === 0) return true;
  if (depthLeft === 0) return false;
  if (h2c(corn, edge, mid) > depthLeft) return false;
  for (let hi = 0; hi < 10; hi++) {
    const m = H_MOVES[hi];
    if (prevHi >= 0 && sameFace(m, H_MOVES[prevHi])) continue;
    path.push(m);
    const nc = CORN_MOVE[corn * 10 + hi];
    const ne = EDGE_MOVE[edge * 10 + hi];
    const nm = MID_MOVE[mid * 10 + hi];
    if (dfsPhase2c(nc, ne, nm, depthLeft - 1, hi, path)) return true;
    path.pop();
    if (!nodeBudgetLeft()) return false;
  }
  return false;
}

// Phase-1 enumeration: DFS finding sequences that reach H.
// Maintains the cubie state (for the H transition) plus (twist, flip, slice)
// coordinates incrementally via move tables. onSol receives the phase-1 move
// sequence and the phase-2 coordinates (corn, edge, mid) of the H state.
export function enumPhase1(
  start: State,
  maxP1: number,
  onSol: (seq: number[], corn: number, edge: number, mid: number) => boolean,
): void {
  for (let depth = 0; depth <= maxP1; depth++) {
    const path: number[] = [];
    const s0 = cloneState(start);
    const tw = twistOf(s0), fl = flipOf(s0), sl = sliceOf(s0);
    if (!dfsPhase1(s0, tw, fl, sl, depth, -1, path, onSol)) return;
    if (!nodeBudgetLeft()) return;
  }
}
function dfsPhase1(
  s: State, twist: number, flip: number, slice: number,
  depthLeft: number, prevMove: number, path: number[],
  onSol: (seq: number[], corn: number, edge: number, mid: number) => boolean,
): boolean {
  if (!nodeBudgetLeft()) return false;
  NODES++;
  if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) {
    // Reached H. Report only when this is exactly the target depth
    // (depthLeft==0); shorter solutions were already reported at their own
    // depth levels, and re-reporting them wastes the solution cap.
    if (depthLeft === 0) {
      return onSol(path.slice(), cornPermOf(s), edgePermOf(s), midPermOf(s));
    }
    return true; // already reported shallower; do not extend this path
  }
  if (depthLeft === 0) return true;
  if (h1c(twist, flip, slice) > depthLeft) return true;
  for (let m = 0; m < 18; m++) {
    if (prevMove >= 0 && sameFace(m, prevMove)) continue;
    applyMove(s, m);
    path.push(m);
    const nt = TWIST_MOVE[twist * 18 + m];
    const nf = FLIP_MOVE[flip * 18 + m];
    const ns = SLICE_MOVE[slice * 18 + m];
    const cont = dfsPhase1(s, nt, nf, ns, depthLeft - 1, m, path, onSol);
    path.pop();
    undoMove(s, m);
    if (!cont) return false;
    if (!nodeBudgetLeft()) return false;
  }
  return true;
}

// Solve one cube: find the shortest solution within the node budget.
// Strategy: (A) secure a guaranteed initial solution first (shortest
// phase-1 + phase-2 with a dedicated budget), so we never return empty;
// (B) then try to improve it by collecting phase-1 solutions, sorting by
// lower bound, and running phase-2 on the most promising ones with a
// per-call node cap.
export function solveCube(start: State, nodeBudget: number): number[] | null {
  NODE_LIMIT = nodeBudget;
  NODES = 0;
  const fullLimit = NODE_LIMIT;
  const MAX_P1 = 14;
  let best: number[] | null = null;
  let bestLen = 99;
  // (A) Guaranteed initial solution: shortest phase-1, then phase-2.
  {
    let first: { seq: number[]; corn: number; edge: number; mid: number } | null = null;
    const savedLimit = NODE_LIMIT;
    NODE_LIMIT = Math.min(fullLimit, 1000000); // cap the initial phase-1 search
    enumPhase1(start, MAX_P1, (seq, corn, edge, mid) => {
      if (first === null) first = { seq: seq.slice(), corn, edge, mid };
      return first === null;
    });
    NODE_LIMIT = savedLimit;
    if (first !== null) {
      const seq2 = solvePhase2c(first.corn, first.edge, first.mid, 30);
      if (seq2 !== null) {
        bestLen = first.seq.length + seq2.length;
        best = first.seq.concat(seq2);
      }
    }
  }
  // (B) Improve: collect phase-1 solutions, best lower bound first.
  const sols: { seq: number[]; corn: number; edge: number; mid: number; lb: number }[] = [];
  {
    const p1Budget = NODES + Math.floor((fullLimit - NODES) * 0.4);
    NODE_LIMIT = Math.min(fullLimit, p1Budget);
    enumPhase1(start, MAX_P1, (seq, corn, edge, mid) => {
      const lb2 = h2c(corn, edge, mid);
      sols.push({ seq: seq.slice(), corn, edge, mid, lb: seq.length + lb2 });
      return sols.length < 1000;
    });
    NODE_LIMIT = fullLimit;
  }
  sols.sort((a, b) => a.lb - b.lb);
  for (const s of sols) {
    if (s.lb >= bestLen) break; // sorted: nothing later can beat best
    if (!nodeBudgetLeft()) break;
    const p1 = s.seq.length;
    const lb2 = s.lb - p1;
    const maxP2 = bestLen - 1 - p1;
    if (maxP2 < lb2) continue;
    const remaining = NODE_LIMIT - NODES;
    const callCap = Math.min(1000000, Math.max(200000, Math.floor(remaining / 4)));
    const callStart = NODES;
    NODE_LIMIT = Math.min(fullLimit, callStart + callCap);
    const seq2 = solvePhase2c(s.corn, s.edge, s.mid, maxP2);
    NODE_LIMIT = fullLimit;
    if (seq2 !== null) {
      const total = p1 + seq2.length;
      if (total < bestLen) {
        bestLen = total;
        best = s.seq.concat(seq2);
      }
    }
  }
  return best;
}

// ---- Main: read /input, solve each cube, write /output ----
// Time is budgeted by nodes, not the clock. Per-cube node budget is set so the
// whole set stays comfortably inside the 60s wall budget on 1 CPU.
const NODE_BUDGET_PER_CUBE = 10000000;
function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initTables();
  const ids = readdirSync(I).sort();
  for (const id of ids) {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const st = stateFromFacelets(facelets);
    if (st === null) throw new Error(id + '/cube.txt names no cube');
    const sol = solveCube(st, NODE_BUDGET_PER_CUBE);
    const moves = sol ?? [];
    // Verify the solution actually solves the cube (safety; never ship a wrong answer).
    const check = cloneState(st);
    for (const m of moves) applyMove(check, m);
    const finalMoves = isSolved(check) ? moves : [];
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), finalMoves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}
main();
