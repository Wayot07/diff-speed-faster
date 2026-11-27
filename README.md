# diff-speed-faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Wayot07/diff-speed-faster/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Wayot07/diff-speed-faster/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for [make.fun](https://make.fun/bounty/diff-speed-01-run-20261126)'s
`makefun-diff` 1.0.0: `solve.js` answers every case with the exact same patch
makefun-diff returns, in about half the CPU time.

## How it is faster

The house baseline keeps every search path as a linked list of heap objects
(one object per diagonal per edit distance, plus a component object per run)
and compares lines as strings. This entry instead:

- interns every line once to a small integer id, so the search compares ints;
- runs Myers's greedy search over one flat `Int32Array` (one V-row per edit
  distance, kept for the backtrack) with no allocation inside the search loop;
- backtracks the single winning path instead of carrying every path's history.

Nothing about the answer changes: the same line splitting (cut after every
`\n`, a last line with no `\n` is a line too), the same common prefix then
common suffix, the same greedy search (furthest point per diagonal, deletion
preferred on ties, no edge pruning, every run of equal lines followed as far
as it goes, first path to reach both ends wins), and the same patch format
(header, hunks, 3 lines of context, runs at most 6 kept lines apart sharing a
hunk, deletions before insertions, `%` after a line with no trailing newline).

## Verification

- Practice set: **4/4 cases byte-identical** to the reference answers.
- 3,066 extra edge and fuzz cases (empty texts, identical texts, no trailing
  newline, `\r` in lines, single-line texts, all-insert / all-delete, swapped
  and moved blocks, repeated-line runs, CRLF mixes, random small texts, and a
  3,000-line all-different pair with edit distance 6,000): all byte-identical
  to `makefun-diff` 1.0.0.
- Speed on this machine, practice set, 10 runs each (wall time incl. startup
  and JSON I/O): house baseline median 1,654 ms, this entry median 869 ms
  — about **1.9x faster** end to end (~2.2x on the diff work alone).

## Running it

Node 22. `main.ts` reads every case from `/input/cases.json` (or
`$MAKEFUN_INPUT_DIR`), answers each one alone with `run()` from `solve.js`,
and writes `/output/answers.json` (or `$MAKEFUN_OUTPUT_DIR`):

```sh
node main.ts
```

`main.ts` turns V8's incremental marking off before importing `solve.js`,
the same way the house baseline does. `solve.js` is a dependency-free ES
module; `run(input)` takes `{ old, new }` and returns the patch as one
string. No network, no secrets, nothing read from outside this repository.

## Layout

- `solve.js` — the faster drop-in (`run(input)`)
- `main.ts` — the driver (reads `/input/cases.json`, writes `/output/answers.json`)
- `package.json` — `{"type": "module"}`
- `LICENSE` — MIT

## License

MIT — see [LICENSE](LICENSE).
