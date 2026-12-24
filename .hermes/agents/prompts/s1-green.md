S1 GREEN — RedlinePDF. Repo: /home/kaiman/Documents/Software-Repos/RedlinePDF. HEAD is RED commit 4b6e50a. Do NOT modify any test file. Do NOT commit. Do NOT run git checkout/restore/reset/stash.

Goal: make ALL 4 tests in tests/audit-s1.spec.ts pass, and keep the rest green.

Diagnosed root causes (fix these, minimal scope):
1. D1 second-document draw broken. src/tools/toolRunner.ts init() early-returns if _stageManager is set, so after loadPdfFile() destroys the stage and renderPage() creates a new StageManager, activateCurrentTool() re-inits against the DESTROYED stage. Fix init() to rebind: store new StageManager, rebind the active protocol via setActiveTool(current id) (guard against recursion / unknown tool). Also check loadPdfFromProject path uses same renderPage flow.
2. D2 pan drags selected markup. ToolRunner.deactivate() does stage.off(...) but never calls _activeProtocol.deactivate?.() — SelectTool.deactivate() (kills overlay + Transformer + draggable) never runs, so a selected Konva node stays draggable and a pan drag moves it. Fix deactivate() to call protocol deactivate() FIRST, then off(). Preserve existing behaviour otherwise.
3. D3 style-undo deletes markup. In src/main.ts 'style-change' handler, markups are mutated with NO snapshotMarkups() first, so undo pops the pre-draw snapshot. Add snapshotMarkups() before applying style changes (only when selection non-empty and at least one markup will be updated — snapshot BEFORE the loop). Also add snapshotMarkups() in 'image-prop-change' handler before mutation for the same reason.
4. D4 undo after structural op wipes later markups. undo()/redo() in src/main.ts check structuralUndoStack FIRST unconditionally. Replace with ONE ordered history stack: entries discriminated {kind:'markup', snapshot:string} | {kind:'structural', project, pdfBytes}. snapshotMarkups() pushes a markup entry (keep dedupe: skip if top entry is markup with identical snapshot string); pushStructuralUndo() pushes a structural entry and clears redo. undo() pops the TOP entry only: markup → push current page snapshot onto redo as markup entry, restoreSnapshot; structural → push current {project,pdfBytes} onto redo as structural entry, applyStructural(entry). redo() mirrors. Update undoAvailable/redoAvailable from history/redo lengths. Update EVERY clear site (loadPdfFile, loadPdfFromProject, page-change listener) to clear both history and redo stacks. Keep STRUCTURAL_UNDO_CAP semantics: cap total history at 100 entries OR keep cap on structural entries — either is fine, but do not drop markup entries when capping structural ones (only shift oldest structural entry if count of structural entries > cap; simplest: if history.length > 100 shift oldest).

Rules:
- Preserve all existing behaviour: undo-granularity.spec.ts, page-panel, count, etc.
- No new deps. No drive-by refactors.
- Verify before finishing (run, do not just claim):
  npx tsc -p tsconfig.json --noEmit   (must be 0)
  npx playwright test tests/audit-s1.spec.ts --reporter=list   (4 passed)
  npx vitest run   (all green; report exact count)
  npx playwright test --reporter=list   (full suite; report exact passed/failed)
- Leave working tree with only src/ changes. Report exact test counts.
