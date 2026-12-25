# S4 GREEN — Pi :8090

Repo: /home/kaiman/Documents/Software-Repos/RedlinePDF. Serve health: `curl -s http://127.0.0.1:8090/health` must be ok before starting. Do NOT modify any test file. Do NOT run `git stash`, `git checkout`, `git restore`, `git reset`. Commit only explicit paths at end.

## Goal
Make `tests/audit-s4.spec.ts` pass (5 tests), keep `npx vitest run` and full desktop Playwright green.

## Contract

1. **tsconfig**: set `noUnusedLocals: true`, `noUnusedParameters: true`. Fix all resulting TS6133/TS6196 errors minimally (delete unused imports/vars, prefix truly-needed unused params with `_`, or use them). Do NOT add `// @ts-ignore` / `// eslint-disable`.

2. **Dead code** (delete, do not keep commented):
   - Delete `src/state/undoTracking.ts` and `src/state/canvasSync.ts` (no imports of them exist).
   - Delete exported `formatScaleLabel` (src/measure/units.ts), `isScaleReasonable`, `ptsToInches`, `getPointsPerInch` (src/measure/scale.ts), `exportProjectFile` (src/storage/projectStore.ts). Keep everything else in those files.
   - Remove `@pdf-lib/fontkit` from package.json dependencies. Do NOT edit package-lock.json if present (npm install not required — vite build does not need it unless imported; ensure no import remains).

3. **Debug flag**: create `src/util/debug.ts`:
   ```ts
   export const isDebug = (): boolean => {
     try { return localStorage.getItem('redline-debug') === '1'; } catch { return false; }
   };
   export function dlog(...args: unknown[]): void { if (isDebug()) console.log(...args); }
   ```
   Replace every bare `console.log(` in src (4 files: exportPdf.ts, toolRunner.ts, canvasSync.ts[deleted], main.ts) with `dlog(` and import `dlog` from the right relative path. Keep `console.warn`/`console.error` untouched. `console.log` must appear ONLY in debug.ts.

4. **Typed tool registry**: in src/main.ts change `const toolProtocols: Record<string, any> = {` to `const toolProtocols: Record<ToolType, ToolProtocol> = {`. Import `type ToolProtocol` from `./tools/toolProtocol.ts` (and keep ToolType import). All 14 keys must be present (they already are). Remove any other `Record<string, any>` in src (there should be none).

5. **Dynamic imports**: in src/main.ts, `buildRedlinePayload` is used only via dynamic `import('./storage/projectStore.ts')` at 3 sites — add it to the existing static import from projectStore.ts (line 13) and replace those 3 dynamic imports with direct calls. `writeFile`/`readFile`/`readTextFile` from `@tauri-apps/plugin-fs` used via dynamic import at 2 sites — add them to a new static top-level import `import { writeFile, readFile, readTextFile } from '@tauri-apps/plugin-fs';` and replace dynamic uses. Keep the `@tauri-apps/api/event` dynamic import (it is not INEFFECTIVE — event is only imported dynamically). After this, `npx vite build` must print ZERO `INEFFECTIVE_DYNAMIC_IMPORT` warnings.

6. **Sourcemaps + chunk size**: vite.config.ts `build.sourcemap` must be `false` (prod). Largest non-pdf.worker JS chunk in dist/assets must gzip < 350KB (currently main 364.5KB gzip). Fix by code-splitting: set `build.rolldownOptions.output.manualChunks` (Vite 8/rolldown) — e.g. `manualChunks: { vendor: ['konva', 'pdfjs-dist', 'pdf-lib'] }` — or `build.rollupOptions` if rolldownOptions is rejected. Verify empirically: run `npx vite build` and check gzip sizes with `gzip -c` or node zlib; if vendor chunk approach leaves main >=350KB, also dynamically import `exportRedlinedPdf` (src/export/exportPdf.ts) from main.ts at its call site(s). Do not shrink by dropping features.

## Verify (report each line, exact counts)
- `npx tsc -p tsconfig.json --noEmit` — 0
- `npx vitest run` — all pass (report count)
- `npx playwright test tests/audit-s4.spec.ts --reporter=list` — 5/5
- `npm run build && npx playwright test --config=playwright.desktop.config.ts --reporter=list` — report total

## Finish
`git add` ONLY: tsconfig.json vite.config.ts package.json src/main.ts src/tools/toolRunner.ts src/export/exportPdf.ts src/measure/units.ts src/measure/scale.ts src/storage/projectStore.ts src/util/debug.ts src/state/undoTracking.ts src/state/canvasSync.ts
then `git commit` (message: `feat(S4): dead code, noUnused*, typed registry, debug flag, <350KB gzip (Pi GREEN :8090)`).
If a test looks wrong, stop and explain — do not edit tests.
