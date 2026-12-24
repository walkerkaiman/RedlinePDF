# S2 GREEN — Pi :8090 (Coder)

Repo: /home/kaiman/Documents/Software-Repos/RedlinePDF (branch: main, HEAD = RED S2 commit)
Coder: Pi on :8090. Do NOT edit tests/. Do NOT commit.

## Goal
Make `tests/audit-s2.spec.ts` pass (P7 bad PDF preserves, P14 autosave restored on reload, P8 uppercase .PDF) without breaking existing suites.

## Defects (src/main.ts unless noted)

### D5 — validate before destroy (loadPdfFile, ~line 660)
Currently destroys `pdfRenderer`/`stageManager`, sets `pdfBytes = bytes`, THEN `await loadPdf(bytes)` — a bad PDF leaves stage dead and `pdfBytes` bad, so next Ctrl+S saves "this is not a pdf".
Fix: `const renderer = await loadPdf(bytes)` FIRST; only on success destroy old renderer/stage and assign `pdfBytes`/`pdfRenderer`. On throw, old state untouched. Preserve all other logic (project build, history clear, recent cache, renderPage). Also apply same validate-first ordering to `loadPdfFromProject` (load renderer before mutating `project`/`pdfBytes`/destroying stage) — its caller already imported the project, but a bad embedded PDF should not destroy the open doc.

### D8 — restore autosave on boot
`loadAutosave()` (src/storage/projectStore.ts) exists but is never called; `init()` only clears autosave on `beforeunload`.
Fix: in `init()`, after setup, `await` (best-effort, try/catch) `loadAutosave()`; if non-null, restore it via `loadPdfFromProject`-equivalent (reuse `loadPdfFromProject(saved.project, saved.pdfBytes, saved.project.pdfFileName, null)` — note: do not re-add to recents wrongly; acceptable if it does). CRITICAL: remove the `beforeunload` `clearAutosave()` — a reload is a clean exit and would delete the slot before boot can restore it. Do NOT clear autosave on explicit save either (keep scope minimal).

### D12 — case-insensitive extension
All 4 sites: `src/main.ts` ~1224 (`handleDroppedFile`), ~1386 (Tauri drop), ~1434 (`setupFileInputs` pdf input), plus `.redline` checks at ~1233/1393 for consistency. Use `name.toLowerCase().endsWith('.pdf')` / `'.redline'` (or a small helper). Also check `openPdfFileNative` / native accept patterns in src/tauri if they filter `.pdf` case-sensitively — fix only if found.

### Debug seam (needed by P7/P8)
Add to `window.__REDLINE_DEBUG`:
```ts
get pdfHead(): string { return pdfBytes ? Array.from(pdfBytes.slice(0, 32)).map(b => String.fromCharCode(b)).join('') : ''; },
```
First 32 bytes latin-1 decoded — `%PDF-...` for good, `this is not a pdf` for bad.

## Acceptance
```
npm run build            # tsc 0
npx vitest run           # all green, state count
npx playwright test tests/audit-s2.spec.ts --config=playwright.desktop.config.ts  # 3/3
npx playwright test --config=playwright.desktop.config.ts                         # all green (dev config too if used)
git diff --stat          # only src/main.ts (+ src/tauri/* if needed), NO tests/
```
Report: diff stat, test counts, any suite you could not run.
