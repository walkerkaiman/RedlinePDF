You are Pi, coder for RedlinePDF (Tauri+Konva+pdfjs). Work ONLY in this repo. Do NOT edit tests/, do NOT commit, do NOT run git stash/checkout/reset.

GOAL (run A only): Extract the FIRST half of src/main.ts into src/app/ modules, preserving behaviour EXACTLY. Keep src/main.ts working at the end of run A (it may still contain the second half).

STEP 1: Read src/main.ts fully. Note all module-scope `let` state and every function.
STEP 2: Create src/app/context.ts exporting a single mutable `ctx` object holding ALL module-scope mutable state currently in main.ts (pdfRenderer, pdfBytes, stageManager, activeTool, project, lastSavedProjectPath, history, redoHistory, pendingMeasureTool, navToken, wheelDebounce, autosaveTimer, clipboardBuffer, pendingBgImage, pagePanel, structuralChain, suppressPageChangeUndoClear) plus `toolProtocols` and `MEASURE_TOOLS` and `STRUCTURAL_UNDO_CAP`. Use the same types as main.ts. Also export `HistoryEntry` / `StructuralSnapshot` types there.
STEP 3: Create these modules, each moving the named functions VERBATIM (body unchanged except `x` -> `ctx.x` for state, and imports of sibling modules):
- src/app/toast.ts: showToast
- src/app/history.ts: pushHistoryEntry, captureStructural, syncUndoAvailability, pushStructuralUndo, applyStructural, snapshotMarkups, restoreSnapshot, undo, redo, currentPage, ensurePage
- src/app/markup.ts: addMarkup, removeSelectedMarkups, duplicateSelectedMarkups, copySelectedMarkups, pasteCopiedMarkups, styleKeyAppliesTo, updateMarkup, rebuildMarkupLayer, pushCountSummary, setCountSymbolSize, ensureLegend, refreshLegend, addCountStamp, addCountCategory, renameCountCategory, setCountCategoryColor, setCountCategorySymbol, deleteCountCategory, scheduleAutosave
- src/app/render.ts: renderPage, setupStageEvents, buildToolContext, activateCurrentTool, recalculateMeasureLabels
Modules import each other freely (ESM circular imports OK: functions are only CALLED after init, never at module top level). Keep `export` on moved functions.
STEP 4: Rewrite src/main.ts: import ctx + the moved modules, delete moved code, replace state references with ctx.x. main.ts must still contain everything else (load/render handlers etc.) and still compile + run.
VERIFY: `npx tsc -p tsconfig.json --noEmit` = 0. `npx vitest run` all green. `npm run build` = 0. Do NOT touch tests/. Report file list + line counts.
