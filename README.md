# Rubik's Cube solver — make.fun "Build the best Rubik's Cube solver, 29 November 2026"

A from-scratch Kociemba two-phase solver in TypeScript (Node 22, erasable
syntax only, no dependencies). Written fresh for this competition — no public
solver code was copied.

## How it works

- **Cube model:** standard Kociemba cubie model (corners 0–7, edges 0–11),
  18 quarter/half/counter moves composed from the 6 basic quarter turns.
- **Coordinates:** twist (3^7), flip (2^11), slice (C(12,4)) for phase 1;
  corner permutation (8!), UD-edge permutation (8!), middle-edge permutation
  (4!) for phase 2.
- **Move tables:** every coordinate transition is a precomputed array lookup,
  generated at startup from representative states — the search never
  recomputes a coordinate from cubies.
- **Pruning tables:** BFS distances over the move tables, including combined
  two-coordinate tables (flip+slice, corner+middle, edge+middle) that are
  strictly stronger than the single-coordinate maxima.
- **Search:** phase 1 enumerates sequences into subgroup H (twist = 0,
  flip = 0, middle edges in the middle slice); each H state is scored by its
  phase-2 lower bound, the most promising are tried first, and phase 2 is an
  IDA* over H moves. A guaranteed initial solution (shortest phase 1 +
  phase 2) is secured before any optimisation, so the program never returns
  an empty answer.
- **Determinism:** work is budgeted by node counts, never by the wall clock;
  fixed move order, no randomness. Two runs produce byte-identical output.

## Running

```sh
node main.ts
```

Reads cubes from `$MAKEFUN_INPUT_DIR` (default `/input`, one `cube.txt` per
subdirectory) and writes one `solution.txt` per cube into
`$MAKEFUN_OUTPUT_DIR` (default `/output`). Each solution is verified to
actually solve its cube before it is written; an unverified answer is never
shipped. Whole-set runtime is ~25–35 s on 1 CPU, inside the 60 s budget.

## Practice-set result (kit practice set, 10 cubes, pars 14–16)

| cube | par | moves | points |
|------|-----|-------|--------|
| i001 | 14 | 16 | 812.50 |
| i002 | 15 | 23 | 540.26 |
| i003 | 14 | 24 | 472.22 |
| i004 | 14 | 21 | 555.56 |
| i005 | 16 | 20 | 712.00 |
| i006 | 14 | 20 | 592.00 |
| i007 | 14 | 23 | 496.41 |
| i008 | 15 | 20 | 650.00 |
| i009 | 16 | 22 | 623.14 |
| i010 | 15 | 21 | 608.16 |

Mean 606.23 points per cube, **total score 606,225**.

House baseline two-phase 1.0.0 on the same set: 564,968 (mean 21.8 moves).
This solver beats the baseline by **+41,257** and solves all 10 cubes.

## Limits (honest)

The phase-2 heuristic (max of the two-coordinate tables) still underestimates
the true phase-2 distance by several moves on hard H states (e.g. lower
bound 7 vs true 13), so the search saturates around 20–21 moves average on
this set and does not reach the 16–17-move band a first-place entry would
need. The entry is a solid baseline-beater, not an optimal solver.
