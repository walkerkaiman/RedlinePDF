You are Pi, coder for RedlinePDF. Work ONLY in this repo. Do NOT edit tests/, do NOT commit, do NOT run git stash/checkout/reset. Run A (src/app/context.ts, toast.ts, history.ts, markup.ts, render.ts) is already done and green.

GOAL (run B): Finish extracting the REST of src/main.ts into src/app/ modules, behaviour EXACTLY preserved.
STEP 1: Read remaining src/main.ts fully.
STEP 2: Create modules moving functions VERBATIM (except ctx.x state refs + sibling imports):
- src/app/load.ts: loadPdfFile, loadPdfFromProject, combinePdfFile, combinePdfFileInner, handleOpenPdf, handleOpenProject, handleSaveProject, handleSaveProjectAs, handleSnapshot, hasExtension, handleDroppedFile, fileToPngDataUrl, handleDroppedImage, setupDragDrop, setupFileInputs
- src/app/pages.ts: queueStructural, applyStructuralOp, ensurePagePanel, reorderPages, deletePageAt, rotatePageAt, pagePanelInsertAtFromY, togglePagePanel
- src/app/recent.ts: formatRelativeTime, buildRecentMenu, refreshRecentMenus, setupRecentMenus
- src/app/wiring.ts: setupKeyboardShortcuts, setupStateListeners
- src/app/init.ts: init() only.
STEP 3: src/main.ts becomes ONLY: `import './style.css'; import { init } from './app/init.ts'; init().catch(console.error);` (<=10 lines).
VERIFY: `npx tsc -p tsconfig.json --noEmit` = 0. `npx vitest run` all green. `npm run build` = 0. Report file list + line counts.
