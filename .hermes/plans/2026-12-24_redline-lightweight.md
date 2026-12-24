# RedlinePDF lightweight rewrite — plan 2026-12-24

Orchestrator + reviewer: Hermes. Coders: Pi on :8080 and Pi on :8090
(both Muse Glimmer 30B, Q4_K_M, 131072 ctx).

Rule: Hermes writes RED tests first (commit), Pi implements GREEN only,
Hermes verifies (full suite + diff, no test edits by Pi) and commits.
One Pi per server at a time; never both in one worktree.

## Slices

- [ ] S1 Undo + tool lifecycle: D1, D2, D3, D4 — single undo stack,
      snapshot on every mutation, `toolRunner.init` rebinds, deactivate
      kills overlay/transformer. Pi :8080.
- [ ] S2 Load safety: D5, D8, D12 — validate before destroy, restore
      autosave on boot, case-insensitive extension. Pi :8090.
- [ ] S3 Count + rotate: D6, D7 — stamps use category symbol/colour,
      categories per page, rotate remaps markup coords. Pi :8080.
- [ ] S4 Lightweight bundle: dead code, `noUnusedLocals`, split chunks,
      drop prod sourcemaps, `Record<string,any>` → typed registry,
      console.log → debug flag. Pi :8090.
- [ ] S5 Zoom + export perf: D10, D11, D13, D9 — zoom keeps centre,
      vector export (no raster at DPI), cap canvas MP, rubber-band +
      middle-mouse pan, range validation. Pi :8080.
- [ ] S6 Extract `src/main.ts` into `app/` modules (only after S1–S5
      green; behaviour-preserving, byte-identity probe).

## Review gate per slice

- `npx tsc -p tsconfig.json --noEmit` = 0
- `npx vitest run` all green (state exact count)
- `npx playwright test` (desktop config) all green
- `git diff --stat` touches only slice files; no test file edited by Pi
- Hermes commits; Pi commit body claims are re-verified, never trusted
