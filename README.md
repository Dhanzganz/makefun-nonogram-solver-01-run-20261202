[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Dhanzganz/makefun-nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Dhanzganz/makefun-nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver

A deterministic nonogram (paint-by-numbers) solver for make.fun's
`nonogram-solver-01-run-20261202`: one program, `main.ts`, answers all 10
instances of a set in a single 60-second run on Node 22.

## How it works

- **Exact line solving.** Every row and column is solved exactly with a
  block-placement DP over the clue (forward/backward tables), writing only the
  cells every consistent placement agrees on, iterated to a fixed point.
- **Full probing.** Each unknown cell is tried both ways with incremental
  propagation (only the lines a trial touches are re-solved); a value that
  contradicts is ruled out, and the cells both trials agree on are fixed
  outright.
- **Depth-first search.** When probing stalls, the solver guesses one cell of
  the most constrained line, FILLED first, and backtracks chronologically.
- **Deterministic.** Every cut-off is driven by a work counter (line solves),
  never by the wall clock, so two runs on one set write identical bytes.

## Local results (practice set, kit scorer)

| solver | score (of 1,000,000) | solved |
| --- | --- | --- |
| this solver | 600,000 | 6 / 10 |
| house baseline `line-guess 1.0.0` | 200,000 | 2 / 10 |

Run locally with:

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

## License

MIT. See [LICENSE](LICENSE).
