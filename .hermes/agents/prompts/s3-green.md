# S3 GREEN — Pi :8080

Repo: /home/kaiman/Documents/Software-Repos/RedlinePDF (workdir). Serve health:
`curl -s http://127.0.0.1:8080/health` must be ok before starting.

## Goal
Make `tests/audit-s3.spec.ts` pass (3 tests). Do NOT modify any test file.
Do NOT run `git stash`. Commit only the explicit paths listed at the end.

## Defects (from docs/AUDIT-2026-12-24.md D6/D7)
- D6: count stamps ignore category symbol/colour; categories lost on page 2.
- D7: rotating a page moves markups (coords not remapped).

## Contract

### Debug seams (src/main.ts, `__REDLINE_DEBUG` object)
Add exactly these getters (read-only views over live state):
- `get currentMarkups()` — deep-ish copy (JSON parse/stringify) of `currentPage()?.markups ?? []`.
- `get pageSize()` — `{ widthPts: stageManager?.pageWidthPts ?? 0, heightPts: stageManager?.pageHeightPts ?? 0 }`.
- `get allCountCategories()` — `project.pages.map(p => JSON.parse(JSON.stringify(p.countCategories ?? [])))`.

### D6 — stamps use the page-local category
`src/tools/countTool.ts` currently hardcodes `symbol: 'circle'`, `color: '#3b82f6'`, `size: 10`.
Fix:
- Resolve the active category FOR THE CURRENT PAGE only: use a new
  `toolRunner.getActiveCountCategory()` accessor (add to `ToolRunner` in
  `src/tools/toolRunner.ts`, backed by a `setToolContext(ctx)` setter storing
  the `ToolContext` from `src/tools/baseTool.ts`; the existing
  `buildToolContext()` in main.ts already implements `getActiveCountCategory`
  by looking up `activeCountCategoryId` in `currentPage().countCategories`).
  Wire it in `activateCurrentTool()` (main.ts): `toolRunner.setToolContext(buildToolContext())`
  before `toolRunner.init(stageManager)`.
- In `countOnClick`: if the resolved category is null (no active id, OR the
  active id is not present on the current page — the page-2 case), emit
  `cmd-count-add-category` (which seeds a category on the CURRENT page via
  `addCountCategory()`) and re-resolve. If still null, return.
- Stamp fields come from the resolved category: `symbol: cat.symbol`,
  `color: cat.color`, `style.strokeColor: cat.color`, and `size` from
  `toolRunner.getCountSymbolSize()` if you add a similar accessor, else keep
  `size: 10` (the spec only pins symbol/colour; size 10 is acceptable, but
  prefer the accessor if trivial). Keep `konvaToPdf` conversion, `categoryId`,
  `pageIndex` as-is.

### D7 — rotate remaps markup coords (+90° clockwise)
In `rotatePageAt()` (main.ts): capture old page size BEFORE rotating via
`await pdfRenderer.getPageSizePts(index)` (old W, old H). In the
`applyStructuralOp` remap callback, remap `project.pages[index].markups`
for +90° clockwise in PDF bottom-left space: a point (x, y) -> (y, W - x).
Apply to EVERY coordinate field, by markup type:
- point-like (count, count-legend, text, image, box): `x, y` -> `(y, W - x)` —
  BUT for bottom-left rects (box, text, image) the stored x/y is the
  bottom-left corner, so use `x' = y, y' = W - x - width` (the rect's
  bottom-left corner after rotation), and swap `width`/`height`.
  (count / count-legend are points: `x' = y, y' = W - x`, no swap.)
- pen / measure-poly / polygon-area: remap each `points` entry (flat
  `[x0,y0,...]` for pen; `Point[]` `{x,y}` for measure-poly/polygon-area).
- line / arrow / measure-linear: remap `x1,y1` and `x2,y2` as points.
- ellipse: `cx, cy` as a point, then swap `rx` and `ry`.
- measure-rect: same as box (bottom-left rect, swap width/height).
- Leave other fields (style, ids, pageIndex, rows, legendScale) untouched.
Other pages' markups untouched. Only handle +90 (rotatePdfPage is always
called with 90).

## Verify (report each line)
- `npx tsc --noEmit` — 0 errors
- `npx vitest run` — all pass (baseline 74/74)
- `npx playwright test tests/audit-s3.spec.ts --reporter=list` — 3/3
- `npx playwright test tests/audit-s1.spec.ts tests/audit-s2.spec.ts --reporter=list` — 6/6
- Full desktop suite: `npm run build && npx playwright test --config=playwright.desktop.config.ts --reporter=list` — report total (expect >= 64/64)

## Finish
`git add src/main.ts src/tools/countTool.ts src/tools/toolRunner.ts`
then `git commit` (message: `feat(S3): count stamps use page-local category; rotate remaps markup coords (Pi GREEN :8080)`).
If a test looks wrong, stop and explain in the reply — do not edit tests.
