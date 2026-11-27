// diff-speed: a faster drop-in for makefun-diff 1.0.0.
//
// Same answer, byte for byte, on every input: the same line splitting (cut
// after every "\n", a last line with no "\n" is a line too), the same common
// prefix then common suffix, the same Myers greedy search (furthest point per
// diagonal, deletion preferred on ties, no edge pruning, every run of equal
// lines followed as far as it goes, first path to reach both ends wins), and
// the same patch (header, hunks, 3 lines of context, runs at most 6 kept lines
// apart sharing a hunk, deletions before insertions, "%" after a line with no
// trailing newline).
//
// How it is faster than the house baseline: the baseline keeps every search
// path as a linked list of heap objects (one object per diagonal per edit
// distance, plus a component object per run) and compares lines as strings.
// This module interns every line once to a small integer id, runs the search
// over Int32Arrays (one V-array per edit distance, kept for the backtrack),
// and backtracks the single winning path instead of carrying every path's
// history. No allocation happens inside the search loop.
//
// Written from the rule stated in the kit (RULES.txt / the house baseline's
// index.js header), not copied from makefun-diff's code.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const CONTEXT = 3;
const UNDEF = -2;

/** Cut a text into lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + (parts[last] !== '' ? 1 : 0));
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  return lines;
}

/**
 * The edit script of the middle slices a[0..n) into b[0..m) as runs
 * [{kind, count}] in order, by the rule above. a and b hold interned line ids.
 *
 * The search keeps one V-array per edit distance, all in one flat Int32Array
 * (row d starts at d*d, since rows 0..d-1 hold d*d entries). A stored value
 * is the furthest old position plus 2, so 0 (the array's zero fill) means no
 * path of that many edits reaches the diagonal and no per-row fill is needed.
 * The loop carries the deletion candidate over from the previous diagonal,
 * so each diagonal costs one array read. Two facts keep the loop tight: a
 * candidate's validity is visible in its value alone (a deletion is valid
 * exactly when its x-after lies in [0, n), an insertion exactly when its
 * x lies in [0, m + k)), so the loop takes the further of the two and
 * validates only the winner, falling back to the other; and a path reaches
 * both ends only on diagonal n - m, so the loop never tests for the end and
 * the row is checked once, after it.
 */
function editRuns(a, b, n, m) {
  const CAP0 = 4096;
  let V = new Int32Array(CAP0 * CAP0);
  let cap = CAP0;
  const grow = (d) => {
    if (d < cap) return;
    let next = cap;
    while (d >= next) next *= 2;
    const bigger = new Int32Array(next * next);
    bigger.set(V);
    V = bigger;
    cap = next;
  };
  // d = 0: start before both first lines and follow equal lines as far as they go.
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && a[x + 1] === b[y + 1]) {
    x++;
    y++;
  }
  V[0] = x + 2;
  let D = 0;
  let K = 0;
  let X = x;
  const kF = n - m; // the only diagonal that can reach both ends
  const absKF = kF < 0 ? -kF : kF;
  if (!(x + 1 >= n && y + 1 >= m)) {
    let found = false;
    for (let d = 1; d <= n + m && !found; d++) {
      grow(d);
      const prevBase = (d - 1) * (d - 1);
      const curBase = d * d;
      let pi = prevBase; // index of the insertion candidate (diagonal k+1) in prev
      let delS = 0; // the deletion candidate (diagonal k-1), carried from the previous k
      let ci = curBase; // index of diagonal k in cur
      for (let k = -d; k <= d - 2; k += 2) {
        const insS = V[pi];
        pi += 2;
        // The further of the two candidates (deletion wins ties), validated
        // only where it is taken; an invalid winner falls back to the other.
        const byDel = delS - 1;
        const byIns = insS - 2;
        let xx;
        if (byDel >= byIns) {
          if (byDel >= 0 && byDel < n) xx = byDel;
          else if (byIns !== -2 && byIns < m + k) xx = byIns;
          else {
            delS = insS;
            ci += 2;
            continue;
          }
        } else {
          if (byIns !== -2 && byIns < m + k) xx = byIns;
          else if (byDel >= 0 && byDel < n) xx = byDel;
          else {
            delS = insS;
            ci += 2;
            continue;
          }
        }
        let yy = xx - k;
        while (xx + 1 < n && yy + 1 < m && a[xx + 1] === b[yy + 1]) {
          xx++;
          yy++;
        }
        V[ci] = xx + 2;
        delS = insS;
        ci += 2;
      }
      // k = d has no insertion candidate: deletion only.
      const byDel = delS - 1;
      if (byDel >= 0 && byDel < n) {
        let xx = byDel;
        let yy = xx - d;
        while (xx + 1 < n && yy + 1 < m && a[xx + 1] === b[yy + 1]) {
          xx++;
          yy++;
        }
        V[ci] = xx + 2;
      }
      // Only diagonal kF can have reached both ends, at x = n - 1.
      if (d >= absKF && ((d - kF) & 1) === 0 && V[curBase + kF + d] === n + 1) {
        D = d;
        K = kF;
        X = n - 1;
        found = true;
      }
    }
    if (!found) throw new Error('diff-speed: the search ended without reaching both ends');
  }

  // Backtrack the winning path. At (d, k, x) the edit that got here is the
  // same choice the forward pass made from V[d-1]; the snake it then followed
  // is x minus the point just after that edit. Stored values hold x + 2.
  const ops = []; // reversed: { kind, count } runs, merged below after reversing
  let d = D;
  let k = K;
  x = X;
  while (d > 0) {
    const prevBase = (d - 1) * (d - 1);
    // Stored values hold x + 2; 0 means no path of d-1 edits reaches the diagonal.
    const delS = k === -d ? 0 : V[prevBase + k + d - 2];
    const canDel = delS !== 0 && delS - 1 < n;
    const byDel = canDel ? delS - 1 : -2;
    const insS = k === d ? 0 : V[prevBase + k + d];
    const canIns = insS !== 0 && insS - 2 - k < m;
    const byIns = canIns ? insS - 2 : -2;
    let xPost;
    let prevK;
    let kind;
    if (byDel >= byIns) {
      kind = DELETE;
      xPost = byDel;
      prevK = k - 1;
      x = delS - 2;
    } else {
      kind = INSERT;
      xPost = byIns;
      prevK = k + 1;
      x = insS - 2;
    }
    const snake = X - xPost;
    if (snake > 0) ops.push(snake, KEEP);
    ops.push(1, kind);
    X = x;
    k = prevK;
    d--;
  }
  if (X + 1 > 0) ops.push(X + 1, KEEP);
  // ops holds (count, kind) pairs in reverse; reverse and merge same-kind runs.
  const runs = [];
  for (let i = ops.length - 2; i >= 0; i -= 2) {
    const count = ops[i];
    const kind = ops[i + 1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }
  const aLines = tokenize(input.old);
  const bLines = tokenize(input.new);
  const n = aLines.length;
  const m = bLines.length;

  // Intern every line once: equal lines share one id, so the search compares ints.
  const ids = new Map();
  const a = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let id = ids.get(aLines[i]);
    if (id === undefined) {
      id = ids.size;
      ids.set(aLines[i], id);
    }
    a[i] = id;
  }
  const b = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    let id = ids.get(bLines[i]);
    if (id === undefined) {
      id = ids.size;
      ids.set(bLines[i], id);
    }
    b[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const midA = a.subarray(prefix, n - suffix);
  const midB = b.subarray(prefix, m - suffix);

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(midA, midB, midA.length, midB.length));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}
