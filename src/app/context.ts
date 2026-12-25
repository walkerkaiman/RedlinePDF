import { loadPdf } from '../pdf/renderer.ts';
import { type PagePanel } from '../ui/pagePanel.ts';
import { createStage } from '../canvas/stage.ts';
import type { Markup, ProjectData } from '../model/document.ts';
import { DEFAULT_UNITS } from '../model/document';
import type { CountCategory } from '../model/document';
import type { BaseTool } from '../tools/baseTool';
import type { ToolType } from '../state/appState.ts';

export interface AppContext {
  // ── App state ─────────────────────────────────────────────────────────────────
  pdfRenderer: Awaited<ReturnType<typeof loadPdf>> | null;
  pdfBytes: Uint8Array | null;
  stageManager: ReturnType<typeof createStage> | null;
  activeTool: BaseTool | null;
  project: ProjectData;
  // Last path the project was saved to (Tauri only). Allows Ctrl+S to save in-place
  // without opening the picker again after the first save.
  lastSavedProjectPath: string | null;
  // When a measure tool is requested but scale is not set, store it here and redirect to Set Scale first
  pendingMeasureTool: ToolType | null;
  // Structural ops re-render via a page-change event; that listener normally
  // clears undo history on page navigation, so it must not wipe the structural
  // snapshot we just pushed.
  suppressPageChangeUndoClear: boolean;
  // ── Copy / paste (works across pages) ────────────────────────────────────────
  // Buffer holds deep clones of the copied markups PLUS the count-categories they
  // reference, so a count stamp pasted onto a different page still finds (or
  // gains) its category and legend there.
  clipboardBuffer: { markups: Markup[]; categories: CountCategory[] } | null;
  // ── Autosave ──────────────────────────────────────────────────────────────────
  autosaveTimer: ReturnType<typeof setTimeout> | null;
  // Navigation race guard: every async step in renderPage checks its token
  // before touching the stage, so rapid navigations can never let a stale
  // hi-res swap land on the wrong page.
  navToken: number;
  wheelDebounce: ReturnType<typeof setTimeout> | null;
  /** Temporarily stored image (as HTMLImageElement) when dropped before any PDF is loaded */
  pendingBgImage: { img: HTMLImageElement; natW: number; natH: number } | null;
  // ── Page panel (reorder / rotate / delete / insert-at) ───────────────────────
  pagePanel: PagePanel | null;
  // Structural ops rebuild the whole document; running two concurrently would
  // remap the model against stale bytes (second op's index resolves against the
  // pre-first-op page list). Serialize them through a promise chain.
  structuralChain: Promise<void>;
}

export const ctx: AppContext = {
  pdfRenderer: null,
  pdfBytes: null,
  stageManager: null,
  activeTool: null,
  project: { version: 1, pdfFileName: '', units: { ...DEFAULT_UNITS }, pages: [] },
  lastSavedProjectPath: null,
  pendingMeasureTool: null,
  suppressPageChangeUndoClear: false,
  clipboardBuffer: null,
  autosaveTimer: null,
  navToken: 0,
  wheelDebounce: null,
  pendingBgImage: null,
  pagePanel: null,
  structuralChain: Promise.resolve(),
};
