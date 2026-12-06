# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/joeangks/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/joeangks/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver in a single Node.js file (`main.ts`, no dependencies).
It reads one scrambled 3x3x3 cube per instance and writes a short solution
for each.

## How it works

Kociemba's two-phase algorithm, implemented from scratch in this file:

- **Phase 1** reaches the G1 subgroup (oriented cube, E-slice edges in the
  slice) with an IDA* search over twist, flip and slice coordinates.
- **Phase 2** solves inside G1 with an IDA* search over corner permutation,
  UD-edge permutation and E-slice permutation, using only the ten phase-2
  moves.
- **Pruning tables** are generated at startup (no shipped lookup tables):
  single-coordinate tables plus combined tables that fix two coordinates at
  once — `(flip, slice)` and `(twist, slice)` for phase 1, `(corner perm,
  E-slice perm)` and `(UD-edge perm, E-slice perm)` for phase 2. The combined
  tables are what make the search affordable.
- **Deterministic:** the search is budgeted by node count only (4,000,000
  nodes per cube), never by the wall clock; it reads no clock, no files
  outside the input/output directories and no environment variable as a
  source of variation. Two runs on the same input produce byte-identical
  output.

## Run it

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

Each instance is a directory `<input-dir>/<id>/cube.txt` holding a 54-letter
facelet string; the solver writes `<output-dir>/<id>/solution.txt` with one
space-separated move list (for example `R U R' U'`).

## Local results (practice set, 10 instances)

- Score **663,744** (mean 663.7 per instance), average solution length
  **19.8 moves**, all 10 instances solved.
- House baseline (make.fun's own two-phase solver) on the same set: 585,405,
  average 21.7 moves.
- Whole practice run: about 13 seconds, well inside the 60-second wall.

## Limits (honest note)

The search enumerates phase-1 prefixes up to depth 12 and, for each G1
state it reaches, the shortest phase-2 suffix — so every solution it returns
is the best two-phase solution with a phase-1 prefix of at most 12 moves.
A cube's true optimal solution can enter G1 later than depth 12 (a
16-move scramble's inverse, for example, may first reach G1 at depth 15),
so the solver can sit a few moves above optimal on some cubes. Depth 13
was tried and dropped: its tree costs far more nodes than the points it
buys, and it pushed the practice run toward the 60-second wall.
