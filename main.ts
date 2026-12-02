// Nonogram solver: exact DP line solving to a fixed point, full probing, and depth-first
// search over single cells. Deterministic: every decision is driven by a work counter
// (line solves), never by the wall clock, so two runs on one set write the same bytes.
//
// Probing is the workhorse: every unknown cell is tried both ways with incremental
// propagation; a value that contradicts is ruled out, and the cells both trials agree
// on are fixed outright. Trials only re-solve the lines their consequences touch, and
// intersections only compare those lines, so a probe pass stays affordable even on a
// 70x70 grid.
//
// Input:  /input/<id>/puzzle.txt  (or $MAKEFUN_INPUT_DIR) — width height, then row clues
//         top to bottom, then column clues left to right; an empty clue is "0".
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR) — '#' filled, '.' empty,
//         one line a row. Unsolved cells are written '.'; the file is always well-formed.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budget (line solves) across the whole set, the minimum reserved per puzzle
// still to come, and the most any one puzzle may take, so one hard puzzle can never
// starve the rest. Puzzles are attempted smallest first, so cheap points land before
// the big ones spend anything. Calibrated on three drawn sets: the slowest observed
// rate is ~26k work a second, so 700k work stays near 30s on one CPU, inside the
// 60s wall with room for a slower grader. Trials and search nodes are charged work
// too, so work tracks wall time rather than line solves alone.
const TOTAL_WORK = 700000;
const MIN_WORK = 30000;
const MAX_PER_PUZZLE = 200000;
// Most cells probed in one probe pass; the pass takes the most constrained lines first.
const PROBE_MAX = 1500;

// ------------------------------------------------------------ scratch buffers ----
// solveLine is never re-entered, so one shared scratch serves every call and no
// allocation happens inside the hot loop.
const SCR = {
  emptyBefore: new Int32Array(256),
  filledBefore: new Int32Array(256),
  fwd: new Uint8Array(64 * 256),
  bwd: new Uint8Array(64 * 258),
  canEmpty: new Uint8Array(256),
  fillMark: new Int32Array(257),
};
function ensureScratch(L, k) {
  if (L + 1 > SCR.emptyBefore.length) {
    const n = L + 64;
    SCR.emptyBefore = new Int32Array(n);
    SCR.filledBefore = new Int32Array(n);
    SCR.canEmpty = new Uint8Array(n);
    SCR.fillMark = new Int32Array(n + 1);
  }
  if ((k + 1) * (L + 2) > SCR.fwd.length) {
    const n = (k + 1) * (L + 2) + 64;
    SCR.fwd = new Uint8Array(n);
    SCR.bwd = new Uint8Array(n);
  }
}

// ---------------------------------------------------------------- line solver ----

/** The clues of one line of cells. */
function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

/**
 * One line solved exactly: every cell every placement of `clue` consistent with `line`
 * agrees on is written into `out`. Answers false when no placement fits.
 * DP over blocks: fwd[j][i] = first j blocks fit in [0, i); bwd[j][i] = blocks j..
 * fit in [i, L). A cell is forced filled when some block must cover it and forced
 * empty when no block can cover it.
 */
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  ensureScratch(L, k);
  const emptyBefore = SCR.emptyBefore;
  const filledBefore = SCR.filledBefore;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const W1 = L + 1;
  const fwd = SCR.fwd;
  for (let i = 0; i <= L; i++) fwd[i] = filledBefore[i] === 0 ? 1 : 0;
  // The scratch is shared across calls, so the row starts the loops never write
  // (j blocks in zero cells) must be set explicitly, never left stale.
  for (let j = 1; j <= k; j++) fwd[j * W1] = 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && emptyBefore[i] - emptyBefore[s] === 0) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  const W2 = L + 2;
  const bwd = SCR.bwd;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = filledBefore[L] - filledBefore[i] === 0 ? 1 : 0;
  // Same shared-scratch rule: the column ends the loops never write must be zeroed.
  for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && emptyBefore[e] - emptyBefore[i] === 0) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  const canEmpty = SCR.canEmpty;
  for (let c = 0; c < L; c++) {
    canEmpty[c] = 0;
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  const fillMark = SCR.fillMark;
  for (let c = 0; c <= L; c++) fillMark[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (emptyBefore[s + len] - emptyBefore[s] !== 0) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// --------------------------------------------------------------- propagation ----

/** Whether a fully known grid satisfies every clue. */
function verify(p, grid) {
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < p.height; y++) {
    if (!same(lineClue(grid.subarray(y * p.width, (y + 1) * p.width)), p.rows[y])) return false;
  }
  for (let x = 0; x < p.width; x++) {
    const col = new Int8Array(p.height);
    for (let y = 0; y < p.height; y++) col[y] = grid[y * p.width + x];
    if (!same(lineClue(col), p.cols[x])) return false;
  }
  return true;
}

/**
 * Line solving to a fixed point on `grid` (changed in place), from the dirty lines
 * given (all of them by default). Answers 'solved', 'stuck' or 'contradiction'; a
 * spent budget answers 'stuck'. When `touched` is given, every line actually
 * re-solved is flagged in it, so a caller can tell which lines a trial moved.
 */
function propagate(p, grid, budget, dirtyRows = null, dirtyCols = null, touched = null) {
  const W = p.width;
  const H = p.height;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++budget.work > budget.limit) return 'stuck';
      if (touched) touched.rows[y] = 1;
      if (!solveLine(rowBuf, p.rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++budget.work > budget.limit) return 'stuck';
      if (touched) touched.cols[x] = 1;
      if (!solveLine(colBuf, p.cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

/** One trial: `cell` set to `value`, propagated from its own row and column only. */
function trial(p, grid, cell, value, budget) {
  // Charge the copy and the scratch a trial allocates: work must track wall time,
  // not just line solves, or a deep tree could outrun the 60s wall on work alone.
  budget.work += 2;
  const g = grid.slice();
  g[cell] = value;
  const W = p.width;
  const dr = new Uint8Array(p.height);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const touched = { rows: new Uint8Array(p.height), cols: new Uint8Array(W) };
  const status = propagate(p, g, budget, dr, dc, touched);
  return { grid: g, status, touched };
}

// ------------------------------------------------------------------- probing ----

/**
 * One probe pass over the grid (assumed at a line-solving fixed point): unknown
 * cells are tried both ways, most constrained lines first; a value that contradicts
 * is ruled out, and the cells both trials agree on are fixed outright, with their
 * consequences propagated at once. Answers {status, changed}.
 */
function probe(p, grid, budget) {
  const W = p.width;
  const H = p.height;
  const rows = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) rows.push([n, y]);
  }
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let changedAny = false;
  let probed = 0;
  for (const [, y] of rows) {
    for (let x = 0; x < W; x++) {
      const cell = y * W + x;
      if (grid[cell] !== UNKNOWN) continue;
      if (probed >= PROBE_MAX) return { status: 'stuck', changed: changedAny };
      probed++;
      const a = trial(p, grid, cell, FILLED, budget);
      if (a.status === 'solved') {
        grid.set(a.grid);
        return { status: 'solved', changed: true };
      }
      if (budget.work > budget.limit) return { status: 'stuck', changed: changedAny };
      const b = trial(p, grid, cell, EMPTY, budget);
      if (budget.work > budget.limit) return { status: 'stuck', changed: changedAny };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', changed: true };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return { status: 'contradiction', changed: changedAny };
      }
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changedAny = true;
        continue;
      }
      if (b.status === 'contradiction') {
        grid.set(a.grid);
        changedAny = true;
        continue;
      }
      // Intersect the two trials over the lines either of them moved; a cell both
      // agree on is forced. Lines neither touched are unchanged in both trials.
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      let changed = false;
      for (let ry = 0; ry < H; ry++) {
        if (!a.touched.rows[ry] && !b.touched.rows[ry]) continue;
        for (let xx = 0; xx < W; xx++) {
          const i = ry * W + xx;
          if (grid[i] !== UNKNOWN || a.grid[i] === UNKNOWN || a.grid[i] !== b.grid[i]) continue;
          grid[i] = a.grid[i];
          dr[ry] = 1;
          dc[xx] = 1;
          changed = true;
        }
      }
      for (let cx = 0; cx < W; cx++) {
        if (!a.touched.cols[cx] && !b.touched.cols[cx]) continue;
        for (let yy = 0; yy < H; yy++) {
          const i = yy * W + cx;
          if (grid[i] !== UNKNOWN || a.grid[i] === UNKNOWN || a.grid[i] !== b.grid[i]) continue;
          grid[i] = a.grid[i];
          dr[yy] = 1;
          dc[cx] = 1;
          changed = true;
        }
      }
      if (changed) {
        changedAny = true;
        const st = propagate(p, grid, budget, dr, dc);
        if (st !== 'stuck') return { status: st, changed: true };
        if (budget.work > budget.limit) return { status: 'stuck', changed: true };
      }
    }
  }
  return { status: 'stuck', changed: changedAny };
}

/** The first unknown cell of the line (row or column) with the fewest unknowns. */
function branchCell(p, grid) {
  const W = p.width;
  const H = p.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/**
 * Depth-first search for a grid satisfying every clue: line solving, then probing,
 * then a guess on one cell of the most constrained line, FILLED first. Answers the
 * solved grid, or null when the tree is exhausted or the work budget runs out.
 */
function solveNode(p, grid, budget) {
  budget.work += 1;
  for (;;) {
    const status = propagate(p, grid, budget);
    if (status === 'solved') return grid;
    if (status === 'contradiction' || budget.work > budget.limit) return null;
    const pr = probe(p, grid, budget);
    if (pr.status === 'solved') return grid;
    if (pr.status === 'contradiction' || budget.work > budget.limit) return null;
    if (pr.changed) continue;
    const cell = branchCell(p, grid);
    if (cell < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const g2 = grid.slice();
      g2[cell] = v;
      const r = solveNode(p, g2, budget);
      if (r) return r;
      if (budget.work > budget.limit) return null;
    }
    return null;
  }
}

// -------------------------------------------------------------------- driver ----

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function gridText(p, grid) {
  const out = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const puzzles = ids.map((id) => ({
  id,
  puzzle: readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')),
}));
puzzles.sort((a, b) => a.puzzle.width * a.puzzle.height - b.puzzle.width * b.puzzle.height || (a.id < b.id ? -1 : 1));
let remaining = TOTAL_WORK;
for (let idx = 0; idx < puzzles.length; idx++) {
  const { id, puzzle } = puzzles[idx];
  const left = puzzles.length - idx;
  let cap = remaining - MIN_WORK * (left - 1);
  if (cap < MIN_WORK) cap = MIN_WORK;
  if (cap > MAX_PER_PUZZLE) cap = MAX_PER_PUZZLE;
  const budget = { work: 0, limit: cap };
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const solved = solveNode(puzzle, grid, budget);
  remaining -= budget.work;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, solved ?? grid));
}
