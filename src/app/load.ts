import { appState } from '../state/appState.ts';
import { loadPdf } from '../pdf/renderer.ts';
import { mergePdfBytes } from '../pdf/combine.ts';
import { migrateProjectData } from '../storage/projectStore.ts';
import { showCanvas } from '../ui/toolbar.ts';
import { showWorking, hideWorking, updateWorking } from '../ui/working.ts';
import { cacheRecentFile, buildRedlinePayload } from '../storage/projectStore.ts';
import { addRecentPdf, addRecentProject } from '../storage/recentFiles.ts';
import type { PageData, ProjectData } from '../model/document.ts';
import { DEFAULT_PAGE_SCALE, DEFAULT_UNITS, generateId } from '../model/document';
import { history, redoHistory, currentPage, pushStructuralUndo } from './history.ts';
import { refreshRecentMenus } from './recent.ts';
import { renderPage } from './render.ts';
import { pushCountSummary, refreshLegend } from './count.ts';
import { queueStructural } from './pages.ts';
import { showToast } from './toast.ts';
import { scheduleAutosave } from './markup.ts';
import { ctx } from './context.ts';

// ── PDF loading ───────────────────────────────────────────────────────────────

export async function loadPdfFile(bytes: Uint8Array, fileName: string, filePath: string | null = null): Promise<void> {
  showWorking('Loading PDF…');
  try {
  // Validate first: only destroy the previous document / assign pdfBytes
  // once the new PDF is known good, so a bad PDF leaves the open doc intact.
  const renderer = await loadPdf(bytes);

  // Destroy previous
  if (ctx.pdfRenderer) { ctx.pdfRenderer.destroy(); ctx.pdfRenderer = null; }
  ctx.stageManager?.stage.destroy();
  ctx.stageManager = null;

  // Restore the background image (if one was set before any PDF) so it can be
  // replaced by the PDF background after rendering, but also preserved for
  // re-renders if the user zooms.
  ctx.pdfBytes = bytes;
  ctx.pdfRenderer = renderer;

  const numPages = ctx.pdfRenderer.numPages;
  ctx.project = {
    version: 2,
    pdfFileName: fileName,
    units: { ...DEFAULT_UNITS },
    pages: Array.from({ length: numPages }, (_, i) => ({
      index: i,
      pageId: generateId().replace(/^m_/, 'p_'),
      sourceFile: fileName,
      scale: { ...DEFAULT_PAGE_SCALE },
      markups: [],
      countCategories: [],
    })),
  };

  history.length = 0;
  redoHistory.length = 0;
  ctx.lastSavedProjectPath = null; // new PDF = unsaved project
  appState.update({
    hasPdf: true,
    totalPages: numPages,
    activePageIndex: 0,
    zoom: 1,
    undoAvailable: false,
    redoAvailable: false,
    scale: { ...DEFAULT_PAGE_SCALE }, // fresh document starts uncalibrated
  });
  ctx.pagePanel?.render(ctx.pdfRenderer, ctx.project);

  // No count state is seeded at load: the Count tool self-seeds a default
  // category on first click. Eagerly seeding one painted a "Count Legend"
  // box onto every freshly loaded document.

  // Record in recent files; cache bytes in browser (no OS path available)
  let cacheKey: string | null = null;
  if (!filePath) {
    cacheKey = crypto.randomUUID();
    await cacheRecentFile(cacheKey, bytes);
  }
  addRecentPdf({ name: fileName, path: filePath, openedAt: Date.now(), cacheKey });
  refreshRecentMenus();

  // Show canvas BEFORE renderPage so clientWidth/Height are correct
  showCanvas(true);
  updateWorking('Rendering page…');
  await renderPage(0);
  } finally {
    hideWorking();
  }
}

export async function loadPdfFromProject(p: ProjectData, b: Uint8Array, projectFileName: string | null = null, projectFilePath: string | null = null): Promise<void> {
  showWorking('Opening project…');
  try {
    // Validate first: a bad embedded PDF must not destroy the open document.
    const renderer = await loadPdf(b);

    ctx.project = migrateProjectData(p);
    // Normalize pages from older project files that predate countCategories
    ctx.project.pages.forEach(pg => { pg.countCategories ??= []; });
    if (ctx.pdfRenderer) { ctx.pdfRenderer.destroy(); ctx.pdfRenderer = null; }
    ctx.stageManager?.stage.destroy();
    ctx.stageManager = null;

    ctx.pdfBytes = b;
    ctx.pdfRenderer = renderer;
    history.length = 0;
    redoHistory.length = 0;
    ctx.lastSavedProjectPath = projectFilePath; // if opened from recent, path is already known
    appState.update({
      hasPdf: true,
      totalPages: renderer.numPages,
      activePageIndex: 0,
      zoom: 1,
      units: { ...p.units },
      undoAvailable: false,
      redoAvailable: false,
    });
    ctx.pagePanel?.render(ctx.pdfRenderer, ctx.project);

    // Record in recent files; cache file bytes in browser (no OS path available)
    const displayName = projectFileName ?? p.pdfFileName?.replace(/\.pdf$/i, '.redline') ?? 'project.redline';
    let projCacheKey: string | null = null;
    if (!projectFilePath) {
      projCacheKey = crypto.randomUUID();
      const payload = buildRedlinePayload(p, b);
      await cacheRecentFile(projCacheKey, new TextEncoder().encode(payload));
    }
    addRecentProject({ name: displayName, path: projectFilePath, openedAt: Date.now(), cacheKey: projCacheKey });
    refreshRecentMenus();

    showCanvas(true);
    updateWorking('Rendering page…');
    await renderPage(0);
    pushCountSummary();
    const firstPage = currentPage();
    if (firstPage && firstPage.countCategories.length > 0) refreshLegend(firstPage);
    // Mirror the loaded project's active page scale into appState.state.scale so
    // measure tools (which read getScale() -> appState.state.scale) see the
    // calibrated scale instead of the default uncalibrated one. Fixes "Set scale
    // first" / "no scale set" on measure markups after opening a project.
    if (firstPage) appState.update({ scale: { ...firstPage.scale } });
  } finally {
    hideWorking();
  }
}

// ── Combine (drop a PDF onto an open document) ───────────────────────────────

/**
 * Append (or insert) the pages of a dropped PDF into the open document.
 * The combined PDF bytes are rebuilt so page order always matches
 * project.pages order (pages[i].index === i) — the renderer and exporter
 * need no changes. Existing markups live in the model, never in the bytes,
 * so they are untouched by the rebuild.
 */
export async function combinePdfFile(bytes: Uint8Array, fileName: string, insertAt: number | null = null): Promise<void> {
  if (!ctx.pdfBytes || !ctx.pdfRenderer) {
    await loadPdfFile(bytes, fileName, null);
    return;
  }
  await queueStructural(() => combinePdfFileInner(bytes, fileName, insertAt));
}

export async function combinePdfFileInner(bytes: Uint8Array, fileName: string, insertAt: number | null): Promise<void> {
  if (!ctx.pdfBytes || !ctx.pdfRenderer) return; // document closed while the op was queued
  const baseBytes = ctx.pdfBytes;
  const baseRenderer = ctx.pdfRenderer;
  showWorking('Combining PDFs…');
  try {
    let merged;
    try {
      merged = await mergePdfBytes(baseBytes, bytes, insertAt);
    } catch (err) {
      console.error('combine failed:', err);
      showToast(`Could not combine ${fileName} — invalid or unreadable PDF.`, 'warn', 5000);
      return;
    }

    pushStructuralUndo();

    const at = insertAt === null ? ctx.project.pages.length : Math.max(0, Math.min(insertAt, ctx.project.pages.length));
    const added: PageData[] = Array.from({ length: merged.addedPages }, (_, i) => ({
      index: at + i,
      pageId: generateId().replace(/^m_/, 'p_'),
      sourceFile: fileName,
      scale: { ...DEFAULT_PAGE_SCALE },
      markups: [],
      countCategories: [],
    }));
    ctx.project.pages.splice(at, 0, ...added);
    ctx.project.pages.forEach((p, i) => {
      p.index = i;
      for (const m of p.markups) m.pageIndex = i;
    });

    // Swap the renderer to the combined bytes, keeping the current page/zoom.
    baseRenderer.destroy();
    ctx.pdfRenderer = await loadPdf(merged.bytes);
    ctx.pdfBytes = merged.bytes;

    const active = Math.min(appState.state.activePageIndex, ctx.pdfRenderer.numPages - 1);
    ctx.suppressPageChangeUndoClear = true;
    appState.update({ totalPages: ctx.pdfRenderer.numPages, activePageIndex: active });
    try {
      await renderPage(active);
    } finally {
      ctx.suppressPageChangeUndoClear = false;
    }
    ctx.pagePanel?.render(ctx.pdfRenderer, ctx.project);

    // New pages get the project's first count category so Count works on them.
    const seed = ctx.project.pages[0]?.countCategories?.[0];
    if (seed) for (const p of added) p.countCategories = [JSON.parse(JSON.stringify(seed))];

    pushCountSummary();
    scheduleAutosave();
    showToast(`Added ${merged.addedPages} page${merged.addedPages === 1 ? '' : 's'} from ${fileName} — Ctrl+Z to undo`, 'info', 6000);
  } finally {
    hideWorking();
  }
}
