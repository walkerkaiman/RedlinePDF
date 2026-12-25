import { appState } from '../state/appState.ts';
import { loadPdf } from '../pdf/renderer.ts';
import type { Markup, PageData, ProjectData } from '../model/document.ts';
import { DEFAULT_PAGE_SCALE, generateId } from '../model/document';
import type { CountCategory } from '../model/document';
import { SelectTool } from '../tools/selectTool.ts';
import { renderPage } from './render.ts';
import { pushCountSummary } from './count.ts';
import { scheduleAutosave, rebuildMarkupLayer } from './markup.ts';
import { ctx } from './context.ts';

// Undo/redo history — ONE ordered stack discriminating markup snapshots
// (per-page) from structural snapshots (whole project + PDF bytes), so
// undo/redo pops the most recent action regardless of kind.
export type HistoryEntry =
  | { kind: 'markup'; snapshot: string }
  | { kind: 'structural'; project: ProjectData; pdfBytes: Uint8Array };

export const history: HistoryEntry[] = [];

export const redoHistory: HistoryEntry[] = [];

export const STRUCTURAL_UNDO_CAP = 100;

// ── History helpers ───────────────────────────────────────────────────────────

/**
 * Structural undo (combine / reorder / delete / rotate). A structural
 * snapshot captures the whole project model plus the combined PDF bytes,
 * so one Ctrl+Z reverses a whole merge. Entries live in the same ordered
 * `history` stack as markup snapshots; byte copies are heavy, so total
 * depth is capped (oldest entry shifted).
 */
export type StructuralSnapshot = Extract<HistoryEntry, { kind: 'structural' }>;

export function pushHistoryEntry(entry: HistoryEntry): void {
  history.push(entry);
  if (history.length > STRUCTURAL_UNDO_CAP) history.shift();
}

export function captureStructural(): StructuralSnapshot {
  return {
    kind: 'structural',
    project: JSON.parse(JSON.stringify(ctx.project)),
    pdfBytes: ctx.pdfBytes ? ctx.pdfBytes.slice(0) : new Uint8Array(0),
  };
}

export function syncUndoAvailability(): void {
  appState.update({ undoAvailable: history.length > 0, redoAvailable: redoHistory.length > 0 });
}

export function pushStructuralUndo(): void {
  pushHistoryEntry(captureStructural());
  redoHistory.length = 0;
}

export async function applyStructural(snap: StructuralSnapshot): Promise<void> {
  if (ctx.pdfRenderer) { ctx.pdfRenderer.destroy(); ctx.pdfRenderer = null; }
  ctx.pdfBytes = snap.pdfBytes;
  ctx.pdfRenderer = await loadPdf(ctx.pdfBytes);
  ctx.project = snap.project;
  const maxIdx = ctx.pdfRenderer.numPages - 1;
  const active = Math.min(appState.state.activePageIndex, maxIdx);
  ctx.suppressPageChangeUndoClear = true;
  appState.update({ totalPages: ctx.pdfRenderer.numPages, activePageIndex: active });
  try {
    await renderPage(active);
  } finally {
    ctx.suppressPageChangeUndoClear = false;
  }
  pushCountSummary();
  scheduleAutosave();
}

export function snapshotMarkups(): void {
  const page = currentPage();
  if (!page) return;
  const snap = JSON.stringify({ markups: page.markups, countCategories: page.countCategories });
  // Dedupe: a no-op drag (or repeated trigger) must not push an identical
  // snapshot on top of the stack, or the first Ctrl+Z restores identical
  // state and the user has to press undo again — reads as a dead step.
  const top = history[history.length - 1];
  if (top?.kind === 'markup' && top.snapshot === snap) return;
  pushHistoryEntry({ kind: 'markup', snapshot: snap });
  redoHistory.length = 0;
  syncUndoAvailability();
  scheduleAutosave();
}

export function restoreSnapshot(snapshot: string, page: import('../model/document.ts').PageData): void {
  const { markups, countCategories } = JSON.parse(snapshot) as {
    markups: Markup[];
    countCategories: CountCategory[];
  };
  page.markups = markups;
  page.countCategories = countCategories ?? [];
}

export function undo(): void {
  // Pop only the TOP entry — markup or structural, whichever was most recent.
  const entry = history.pop();
  if (!entry) return;
  if (entry.kind === 'structural') {
    void (async () => {
      redoHistory.push(captureStructural());
      await applyStructural(entry);
      syncUndoAvailability();
    })();
    return;
  }
  const page = currentPage();
  if (!page) { history.unshift(entry); return; }
  if (ctx.activeTool instanceof SelectTool) (ctx.activeTool as SelectTool).clearSelection();
  else appState.setSelection(null);
  redoHistory.push({ kind: 'markup', snapshot: JSON.stringify({ markups: page.markups, countCategories: page.countCategories }) });
  restoreSnapshot(entry.snapshot, page);
  rebuildMarkupLayer();
  ctx.stageManager?.draw();
  syncUndoAvailability();
  pushCountSummary();
  scheduleAutosave();
}

export function redo(): void {
  const entry = redoHistory.pop();
  if (!entry) return;
  if (entry.kind === 'structural') {
    void (async () => {
      pushHistoryEntry(captureStructural());
      await applyStructural(entry);
      syncUndoAvailability();
    })();
    return;
  }
  const page = currentPage();
  if (!page) { redoHistory.unshift(entry); return; }
  if (ctx.activeTool instanceof SelectTool) (ctx.activeTool as SelectTool).clearSelection();
  else appState.setSelection(null);
  pushHistoryEntry({ kind: 'markup', snapshot: JSON.stringify({ markups: page.markups, countCategories: page.countCategories }) });
  restoreSnapshot(entry.snapshot, page);
  rebuildMarkupLayer();
  ctx.stageManager?.draw();
  syncUndoAvailability();
  pushCountSummary();
  scheduleAutosave();
}

// ── Page helpers ──────────────────────────────────────────────────────────────

export function currentPage(): PageData | null {
  return ctx.project.pages[appState.state.activePageIndex] ?? null;
}

export function ensurePage(index: number): PageData {
  while (ctx.project.pages.length <= index) {
    ctx.project.pages.push({ index: ctx.project.pages.length, pageId: generateId().replace(/^m_/, 'p_'), scale: { ...DEFAULT_PAGE_SCALE }, markups: [], countCategories: [] });
  }
  const page = ctx.project.pages[index];
  page.countCategories ??= [];
  return page;
}
