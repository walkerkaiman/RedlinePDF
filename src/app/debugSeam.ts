import Konva from 'konva';
import { appState } from '../state/appState.ts';
import { drawCounts } from '../canvas/stage.ts';
import type { Markup } from '../model/document.ts';
import type { CountCategory } from '../model/document';
import { currentPage } from './history.ts';
import { reorderPages, rotatePageAt, deletePageAt } from './pages.ts';
import { ctx } from './context.ts';

// ── Tool switching — uses toolRunner singleton (no BaseTool classes) ───────

/** Test seam for Playwright e2e assertions — read-only views over live state that are NOT reachable via the DOM
 * (Konva renders to raw <canvas> pixels; markup objects and active tool live in module scope). Exposed only as
 * window.__REDLINE_DEBUG so specs can assert pipeline effects deterministically without pixel checks. */
(window as unknown as { __REDLINE_DEBUG?: object })['__REDLINE_DEBUG'] ??= {
  get activeTool(): string | null { return appState.state.activeTool; },
  get markups(): number { const p = currentPage(); return p ? p.markups.length : -1; },
  get markupStyles(): number[] { const p = currentPage(); return p ? p.markups.map(m => m.style.strokeWidth ?? 0) : []; },
  get markupTypes(): string[] { const p = currentPage(); return p ? (p.markups.map(m => m.type) as string[]) : []; },
  get pageIndex(): number { return appState.state.activePageIndex; },
  get totalPages(): number { return appState.state.totalPages; },
  get pdfHead(): string { return ctx.pdfBytes ? Array.from(ctx.pdfBytes.slice(0, 32)).map(b => String.fromCharCode(b)).join('') : ''; },
  // All seam getters return fresh copies: map() already does, never return
  // project.pages itself — a caller holding the array would see later splices.
  get pageIds(): string[] { return ctx.project.pages.map(p => p.pageId); },
  get pageSourceFiles(): (string | undefined)[] { return ctx.project.pages.map(p => p.sourceFile); },
  get pageMarkups(): number[] { return ctx.project.pages.map(p => p.markups.length); },
  get pagePanelOpen(): boolean { return ctx.pagePanel?.isOpen() ?? false; },
  get drawCounts() { return { ...drawCounts }; },
  get stagePos() { const s = ctx.stageManager?.stage; return s ? { x: s.x(), y: s.y(), scale: s.scaleX(), w: s.width(), h: s.height() } : null; },
  get navToken(): number { return ctx.navToken; },
  get lastRenderWasCacheHit(): boolean { return ctx.pdfRenderer?.lastRenderWasCacheHit() ?? false; },
  reorderPages(order: number[]): Promise<void> { return reorderPages(order); },
  rotatePage(index: number): Promise<void> { return rotatePageAt(index); },
  deletePage(index: number): Promise<void> { return deletePageAt(index); },
  get activeCountCategoryId(): string | null { return appState.state.activeCountCategoryId; },
  get currentMarkups(): Markup[] { return JSON.parse(JSON.stringify(currentPage()?.markups ?? [])) as Markup[]; },
  get pageSize(): { widthPts: number; heightPts: number } { return { widthPts: ctx.stageManager?.pageWidthPts ?? 0, heightPts: ctx.stageManager?.pageHeightPts ?? 0 }; },
  get allCountCategories(): CountCategory[][] { return ctx.project.pages.map(p => JSON.parse(JSON.stringify(p.countCategories ?? [])) as CountCategory[]); },
  /** List ids of actual Konva markup nodes on the markup layer (excludes transformer). */
  get renderedNodeIds(): string[] {
    const sm = ctx.stageManager;
    if (!sm) return [];
    return sm.markupLayer.getChildren((n: Konva.Node) => {
      const id = n.id();
      return !!id && id !== 'transformer' && id !== 'select-transformer';
    }).map((n: Konva.Node) => n.id());
  },
  get selectedIds(): string[] { return appState.state.selectedMarkupIds; },
  /** Whether the active page's scale is calibrated (mirrored into appState). Regression guard for project-load scale restore. */
  get scaleCalibrated(): boolean { return !!appState.state.scale?.calibrated; },
  /** Count symbol size (driven by the always-visible Size slider in the count tool panel). */
  get countSymbolSize(): number { return appState.state.countSymbolSize; },
  /** First currently-selected markup (for asserting style commits from the properties panel). */
  get selectedMarkup(): import('../model/document.ts').Markup | null {
    const ids = appState.state.selectedMarkupIds;
    if (!ids.length) return null;
    const p = currentPage();
    return p ? (p.markups.find(m => m.id === ids[0]) ?? null) : null;
  },
  /** Debug: what does markupLayer.getIntersection return at the current pointer? */
  hitAtPointer(): unknown {
    const sm = ctx.stageManager;
    if (!sm || !sm.stage) return null;
    const abs = sm.stage.getPointerPosition();
    if (!abs) return { err: 'no-pointer' };
    const hit = sm.markupLayer.getIntersection(abs);
    if (!hit) return { abs, hit: null };
    const walk = (n: Konva.Node): any => ({
      cls: (n as any).className, name: n.name(), id: n.id(),
      parent: n.getParent() ? { cls: (n.getParent() as any).className, name: (n.getParent() as any).name?.(), id: (n.getParent() as any).id?.() } : null,
    });
    return { abs, hit: walk(hit) };
  },
  /** Debug: report the live-drawing preview shapes (interactionLayer) for the active tool. */
  livePreviewStructure(): unknown {
    const sm = ctx.stageManager;
    if (!sm || !sm.interactionLayer) return null;
    const layer = sm.interactionLayer as unknown as Konva.Layer;
    return layer.getChildren().map((n: Konva.Node) => ({
      cls: (n as any).className,
      name: n.name(),
      id: n.id(),
      closed: (n as any).closed?.(),
      pointsLen: (n as any).points?.()?.length,
    }));
  },
  /** Debug: report child shapes (class + name) of the first rendered node of `type`. */
  nodeStructure(type: string): unknown {
    const sm = ctx.stageManager;
    if (!sm) return null;
    const p = currentPage();
    const id = p?.markups.find(m => m.type === type)?.id;
    if (!id) return null;
    const node = sm.findNode(id);
    if (!node) return null;
    const walk = (n: Konva.Node): any => ({
      cls: (n as any).className,
      name: n.name(),
      id: n.id(),
      closed: (n as any).closed?.(),
      pointsLen: (n as any).points?.()?.length,
      children: (n as any).getChildren?.()?.map(walk) ?? undefined,
    });
    return walk(node);
  },
  /**
   * On-screen bounding boxes of all rendered markup nodes, in real stage/screen pixel
   * coordinates (the stage is scaled/offset to fit the page, so the rect must be run through
   * the stage transform). e2e specs use this to click a markup at its actual rendered
   * position. Returns [] if no markup is rendered.
   */
  get markupScreenRects(): { type: string; x: number; y: number; width: number; height: number }[] {
    const sm = ctx.stageManager;
    if (!sm) return [];
    const ids = sm.markupLayer.getChildren((n: Konva.Node) => !!n.id() && n.id() !== 'transformer' && n.id() !== 'select-transformer').map((n: Konva.Node) => n.id());
    const out: { type: string; x: number; y: number; width: number; height: number }[] = [];
    const sx = sm.stage.scaleX(), sy = sm.stage.scaleY(), ox = sm.stage.x(), oy = sm.stage.y();
    const p = currentPage();
    for (const id of ids) {
      const node = sm.findNode(id);
      if (!node) continue;
      const type = p?.markups.find(m => m.id === id)?.type ?? 'unknown';
      const r = node.getClientRect({ relativeTo: sm.stage });
      out.push({ type, x: ox + r.x * sx, y: oy + r.y * sy, width: r.width * sx, height: r.height * sy });
    }
    return out;
  },
  /**
   * Screen-space rects of the select-tool highlight overlays (the blue dashed boxes drawn on
   * interactionLayer). Used by e2e to assert the highlight lands on the markup (Bug B: a
   * highlight offset to the side of the selected element indicates a coordinate-space bug).
   */
  get selectOverlayRects(): { x: number; y: number; width: number; height: number }[] {
    const sm = ctx.stageManager;
    if (!sm) return [];
    const sx = sm.stage.scaleX(), sy = sm.stage.scaleY(), ox = sm.stage.x(), oy = sm.stage.y();
    const out: { x: number; y: number; width: number; height: number }[] = [];
    for (const n of sm.interactionLayer.getChildren()) {
      if (n.name && n.name() === 'select-highlight') {
        const r = n.getClientRect({ relativeTo: sm.stage });
        out.push({ x: ox + r.x * sx, y: oy + r.y * sy, width: r.width * sx, height: r.height * sy });
      }
    }
    return out;
  },
};
