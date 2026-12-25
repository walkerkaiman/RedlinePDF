# S6-D — AST codemod: split src/main.ts into src/app/* (Pi :8090)

Repo: current directory. Write ONE script: /home/kaiman/.hermes/cache/scratch/s6/codemod.mjs (Node ESM), run it, make the three gates green.
FORBIDDEN: editing tests/ or any src file by hand (all output comes from the script); git commit/stash/checkout/reset; adding dependencies.
CONTEXT BUDGET: do NOT read src/main.ts in full (2413 lines, two earlier runs died of context overflow). Everything you need is below; use `sed -n 'A,Bp'` for small peeks only. Pipe tsc output through `head -30`.

Input is ALWAYS /home/kaiman/.hermes/cache/scratch/s6/main.orig.ts (pristine copy; never write to it). Script args: none. It is re-runnable and overwrites src/app/*.ts and src/main.ts.
Load TypeScript with:
  import { createRequire } from 'module';
  const ts = createRequire('/home/kaiman/Documents/Software-Repos/RedlinePDF/package.json')('typescript');
Parse with ts.createSourceFile('main.ts', text, ts.ScriptTarget.Latest, /*setParentNodes*/ true). Work on AST nodes with text edits by offset, NEVER regex over code, never ts.printer (formatting must survive).

## Module map (every top-level non-import statement goes to exactly one module; throw if one is unmapped)
- toolRegistry: toolProtocols
- context: all 15 top-level `let` variables (see State)
- toast: showToast
- history: HistoryEntry, StructuralSnapshot (types), history, redoHistory, STRUCTURAL_UNDO_CAP, pushHistoryEntry, captureStructural, syncUndoAvailability, pushStructuralUndo, applyStructural, snapshotMarkups, restoreSnapshot, undo, redo, currentPage, ensurePage
- markup: addMarkup, removeSelectedMarkups, duplicateSelectedMarkups, copySelectedMarkups, pasteCopiedMarkups, styleKeyAppliesTo, updateMarkup, rebuildMarkupLayer, scheduleAutosave, and the top-level statement `appState.registerMutationHandler('ADD_MARKUP', ...)`
- count: pushCountSummary, setCountSymbolSize, ensureLegend, refreshLegend, addCountStamp, addCountCategory, renameCountCategory, setCountCategoryColor, setCountCategorySymbol, deleteCountCategory
- render: renderPage, setupStageEvents, buildToolContext, activateCurrentTool, recalculateMeasureLabels
- load: loadPdfFile, loadPdfFromProject, combinePdfFile, combinePdfFileInner
- files: handleOpenPdf, handleOpenProject, handleSaveProject, handleSaveProjectAs, handleSnapshot, setupFileInputs
- drop: hasExtension, handleDroppedFile, fileToPngDataUrl, handleDroppedImage, setupDragDrop
- pages: queueStructural, applyStructuralOp, ensurePagePanel, reorderPages, deletePageAt, rotatePageAt, pagePanelInsertAtFromY, togglePagePanel
- recent: formatRelativeTime, buildRecentMenu, refreshRecentMenus, setupRecentMenus
- wiring: MEASURE_TOOLS, setupKeyboardShortcuts, setupStateListeners
- debugSeam: the top-level expression statement assigning `__REDLINE_DEBUG`
- init: init
Keep original relative order inside each module.

## State (`let` -> ctx)
The 15 lets: pdfRenderer pdfBytes stageManager activeTool project lastSavedProjectPath pendingMeasureTool suppressPageChangeUndoClear clipboardBuffer autosaveTimer navToken wheelDebounce pendingBgImage pagePanel structuralChain (derive the list from the AST: NodeFlags.Let; do not hardcode).
context.ts output shape: `export interface AppContext { <original leading comments>\n  name: <original type text>; ... }` then `export const ctx: AppContext = { name: <original initializer text>, ... };` If a let has no type annotation, use `boolean`/`number` from its literal initializer. `let` without initializer: throw.
In all moved code every VALUE reference to one of these lets becomes `ctx.<name>`; shorthand `{ project }` becomes `{ project: ctx.project }`. An identifier is NOT a reference when it is: a property name after `.`/`?.`, a property-assignment key, a member name of a type literal/interface, a getter/method name, a binding-element propertyName, or when it resolves to a local declaration/parameter that shadows it. Resolve shadowing properly: build a ts.createProgram over src with a host that serves main.orig.ts text as src/main.ts, and compare checker symbols (use checker.getShorthandAssignmentValueSymbol for shorthands). Do NOT touch comments or strings.

## Moving a statement
Take text from stmt.getFullStart() to stmt.end (so leading comments/banners travel with it), apply the edits, and insert `export ` before the declaration keyword (`async function`, `function`, `const`, `type`) — not before expression statements. Function bodies otherwise byte-identical. Only additional edit: string literals in `import('./x')` TYPE nodes (ts.isImportTypeNode) become `'../x'`.

## Imports per module
Collect identifiers used by the moved statements whose checker symbol is an import specifier/default import of main.ts, or a top-level declaration living in another module. Emit: original import declarations filtered to used names (keep `type` modifiers, keep original order, `./x` -> `../x`, packages unchanged), then sibling imports `import { a, b } from './mod.ts';` (types via `import type`), `ctx` from './context.ts'. No unused imports (noUnusedLocals is on). Circular imports between app modules are fine.

## src/main.ts output (exactly)
import './style.css';
import './app/debugSeam.ts';
import { init } from './app/init.ts';

init().catch(console.error);

## Gates — run all, paste the final line of each
1. npx tsc -p tsconfig.json --noEmit   (0 errors)
2. npx vitest run
3. npm run build
If an error can only be fixed by changing a function body, STOP and report it instead.
