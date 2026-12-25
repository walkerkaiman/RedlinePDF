import Konva from 'konva';
import { appState } from '../state/appState.ts';
import { fitPageScale, type PageInfo } from '../pdf/renderer.ts';
import { createStage } from '../canvas/stage.ts';
import { updateCursorStatus } from '../ui/toolbar.ts';
import { showModal } from '../ui/modal.ts';
import { dlog } from '../util/debug.ts';
import { formatLinear, formatArea } from '../measure/units.ts';
import { konvaToPdf, distance, polygonArea, polygonPerimeter } from '../geometry/transform.ts';
import type { Markup } from '../model/document.ts';
import { DEFAULT_PAGE_SCALE } from '../model/document';
import type { ToolContext } from '../tools/baseTool';
import { SelectTool } from '../tools/selectTool.ts';
import { toolRunner } from '../tools/toolRunner';
import { currentPage, snapshotMarkups } from './history.ts';
import { scheduleAutosave, addMarkup, updateMarkup, rebuildMarkupLayer } from './markup.ts';
import { addCountStamp } from './count.ts';
import { toolProtocols } from './toolRegistry.ts';
import { ctx } from './context.ts';

export async function renderPage(pageIndex: number): Promise<void> {
  if (!ctx.pdfRenderer) return;
  const token = ++ctx.navToken;

  const scrollContainer = document.getElementById('canvas-scroll-container')!;
  const containerW = scrollContainer.clientWidth || 900;
  const containerH = scrollContainer.clientHeight || 700;
  const { widthPts, heightPts } = await ctx.pdfRenderer.getPageSizePts(pageIndex);
  if (token !== ctx.navToken || ctx.pdfRenderer.isDestroyed()) return;

  let zoom = appState.state.zoom;
  // First load: fit page to viewport
  if (!ctx.stageManager) {
    zoom = fitPageScale(widthPts, heightPts, containerW, containerH);
    appState.update({ zoom });
  }

  // Two-stage render: show a placeholder raster at min(zoom, 1) immediately,
  // then swap the hi-res canvas in via updatePdfCanvas (Konva stretches
  // whatever canvas is on bgImage, so the placeholder looks right, just softer).
  const placeholderScale = Math.min(zoom, 1);
  let placeholder: PageInfo;
  try {
    placeholder = await ctx.pdfRenderer.loadPage(pageIndex, placeholderScale, true);
  } catch (e) {
    if (String((e as Error)?.message) === 'renderer destroyed') return; // structural op mid-render
    throw e;
  }
  if (token !== ctx.navToken || ctx.pdfRenderer.isDestroyed()) return;

  if (!ctx.stageManager) {
    // Create stage sized to container viewport (not page)
    ctx.stageManager = createStage('konva-container', containerW, containerH, heightPts);
    ctx.stageManager.pageWidthPts = widthPts;
    setupStageEvents();
  } else {
    ctx.stageManager.pageHeightPts = heightPts;
    ctx.stageManager.pageWidthPts = widthPts;
    ctx.stageManager.resize(containerW, containerH);
  }

  ctx.stageManager.setPdfImage(placeholder.canvas, widthPts, heightPts);

  // Restore the image-as-background that was set before any PDF was loaded.
  // We overlay it on top of the PDF by re-adding to bgLayer, then move it
  // to bottom so the PDF canvas renders above it (markups are on markupLayer
  // which sits on top of bgLayer, so everything is in correct order).
  if (ctx.pendingBgImage) {
    const natW = ctx.pendingBgImage.natW;
    const natH = ctx.pendingBgImage.natH;
    // Compute dimensions that fit the viewport while preserving aspect ratio
    const vw = ctx.stageManager!.stage.width();
    const vh = ctx.stageManager!.stage.height();
    const scale = Math.min(vw / natW, vh / natH);
    const fitW = natW * scale;
    const fitH = natH * scale;
    // Center the background image
    const offsetX = (vw - fitW) / 2;
    const offsetY = (vh - fitH) / 2;

    const bgImgNode = new Konva.Image({
      image: ctx.pendingBgImage.img,
      x: offsetX, y: offsetY,
      width: fitW, height: fitH,
    });
    ctx.stageManager.bgLayer.add(bgImgNode);
    bgImgNode.moveToBottom(); // PDF canvas above background, markups on top of bgLayer
    ctx.stageManager.bgLayer.draw();
  }

  ctx.stageManager.setZoom(zoom);
  ctx.stageManager.clearMarkups();

  const page = currentPage();
  if (page) ctx.stageManager.addMarkupNodes(page.markups);

  activateCurrentTool(); // page is interactive at placeholder res from here on

  // Hi-res pass: skipped when the placeholder is already at (or above) zoom.
  // Callers (applyStructuralOp, page-change) await renderPage before re-render
  // dependent state — keep awaiting the swap so undo/structural flows never
  // race it.
  if (placeholderScale < zoom) {
    try {
      const hiRes = await ctx.pdfRenderer.loadPage(pageIndex, zoom, true);
      if (token !== ctx.navToken || ctx.pdfRenderer.isDestroyed()) return;
      ctx.stageManager.updatePdfCanvas(hiRes.canvas);
    } catch (e) {
      if (String((e as Error)?.message) === 'renderer destroyed') return;
      throw e;
    }
  }

  // Neighbor prefetch: warm pdf.js page structure for i±1 during idle time.
  // The 1.8s cold cost is mostly the first getPage parse; warming structure
  // (not rasters, in v1) makes first visits behave like warm ones. Never
  // touches the stage — no token guard needed beyond the destroyed check.
  const doc = ctx.pdfRenderer.doc;
  const warm = () => {
    if (ctx.pdfRenderer?.isDestroyed()) return;
    for (const off of [-1, 1]) { // neighbours i-1 / i+1 (0-indexed)
      const pageArg = pageIndex + off + 1;   // getPage is 1-indexed
      if (pageArg >= 1 && pageArg <= doc.numPages) doc.getPage(pageArg).catch(() => {});
    }
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 2000 });
  else setTimeout(warm, 200);
}

export function setupStageEvents(): void {
  if (!ctx.stageManager) return;
  const { stage } = ctx.stageManager;

  // Mouse wheel: immediate visual zoom + debounced hi-res re-render
  stage.container().addEventListener('wheel', (e: WheelEvent) => {
    e.preventDefault();
    const scaleFactor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    const oldScale = stage.scaleX();
    const newScale = Math.max(0.1, Math.min(10, oldScale * scaleFactor));

    // Immediate visual zoom (smooth)
    const mousePointTo = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale,
    };
    stage.scale({ x: newScale, y: newScale });
    stage.position({
      x: pointer.x - mousePointTo.x * newScale,
      y: pointer.y - mousePointTo.y * newScale,
    });
    stage.draw();

    // Debounced: update state + re-render PDF at new resolution
    if (ctx.wheelDebounce) clearTimeout(ctx.wheelDebounce);
    ctx.wheelDebounce = setTimeout(async () => {
      appState.update({ zoom: newScale });
      if (!ctx.pdfRenderer || !ctx.stageManager) return;
      const pageInfo = await ctx.pdfRenderer.loadPage(appState.state.activePageIndex, newScale);
      ctx.stageManager.updatePdfCanvas(pageInfo.canvas);
    }, 300);
  }, { passive: false });

  // Cursor coordinates in status bar
  stage.on('mousemove', () => {
    const pos = ctx.stageManager?.getLayerPointer();
    if (!pos) return;
    const h = ctx.stageManager!.pageHeightPts;
    const pdfPos = konvaToPdf(pos.x, pos.y, h);
    updateCursorStatus(pdfPos.x, pdfPos.y);
  });

  // Snapshot the markup state just before a drag/resize starts so undo restores it.
  appState.on('markup-transform-start', () => {
    snapshotMarkups();
  });

  // Markup transform sync (from select tool's transformend / dragend)
  appState.on('markup-transform', (data) => {
    const { id } = data as { id: string };
    const page = currentPage();
    const markup = page?.markups.find(m => m.id === id);
    if (!markup || !ctx.stageManager) return;
    // Bake the Konva node's accumulated scale/translation back into the markup's
    // PDF-space coordinates and reset the node to identity scale.  This keeps
    // the model as the source of truth so exports and re-renders are correct.
    ctx.stageManager.bakeTransform(markup);
    // Re-attach the transformer so it recalculates its bounding box after the
    // bake resets the node's position/scale (without this, the transformer
    // handles stay in the stale pre-bake position and subsequent drags fail).
    if (ctx.activeTool instanceof SelectTool) {
      (ctx.activeTool as SelectTool).refreshTransformerForNode(id);
    }
    scheduleAutosave();
  });
}

// ── Tool context ──────────────────────────────────────────────────────────────

export function buildToolContext(): ToolContext {
  return {
    stageManager: ctx.stageManager!,
    onMarkupAdd: (markup) => addMarkup(markup),
    onMarkupUpdate: (id, partial) => updateMarkup(id, partial as Partial<Markup>),
    onCountAdd: (markup) => addCountStamp(markup),
    getActiveCountCategory: () => {
      const page = currentPage();
      const id = appState.state.activeCountCategoryId;
      return page?.countCategories.find(c => c.id === id) ?? null;
    },
    getCountSymbolSize: () => currentPage()?.countSymbolSize ?? 10,
    getStyle: () => appState.state.activeStyle,
    getPageHeightPts: () => ctx.stageManager?.pageHeightPts ?? 792,
    getPageIndex: () => appState.state.activePageIndex,
    getScale: () => currentPage()?.scale ?? DEFAULT_PAGE_SCALE,
    getUnits: () => appState.state.units,
    showModal,
  };
}

export function activateCurrentTool(): void {
  if (!ctx.stageManager) return;

  toolRunner.setToolContext(buildToolContext());
  // Wire the runner to this stage exactly once. Must happen before the first
  // setActiveTool call, otherwise _stageManager is null and no listener binds —
  // pan/draw/text/count all die on click with "no reaction".
  toolRunner.init(ctx.stageManager);

  const type = appState.state.activeTool;
  dlog(`[main] Switching to tool: ${type}`);

  // ToolRunner handles event binding internally. Set protocol from appState.
  toolRunner.setActiveTool(toolProtocols[type]);
}

// ── Scale helpers ─────────────────────────────────────────────────────────


/**
 * Recompute measurement labels on the current page using current scale + units.
 * Call this whenever scale or units change so labels stay accurate.
 */
export function recalculateMeasureLabels(): void {
  const page = currentPage();
  if (!page || !page.scale.calibrated) return;
  const ppi = page.scale.pointsPerUnit;
  const unit = appState.state.units.linearUnit;
  let changed = false;

  for (const m of page.markups) {
    if (m.type === 'measure-linear') {
      const dist = distance({ x: m.x1, y: m.y1 }, { x: m.x2, y: m.y2 });
      const newLabel = formatLinear(dist, ppi, unit);
      if (newLabel !== m.label) { m.label = newLabel; changed = true; }
    } else if (m.type === 'measure-rect') {
      const widthLabel = formatLinear(m.width, ppi, unit);
      const heightLabel = formatLinear(m.height, ppi, unit);
      const areaLabel = formatArea(m.width * m.height, ppi, unit);
      const newLabel = `W: ${widthLabel}\nH: ${heightLabel}\n${areaLabel}`;
      if (newLabel !== m.label) { m.label = newLabel; changed = true; }
    } else if (m.type === 'measure-poly') {
      const area = polygonArea(m.points);
      const perim = polygonPerimeter(m.points);
      const newLabel = `Area: ${formatArea(area, ppi, unit)}\n\nPerim: ${formatLinear(perim, ppi, unit)}`;
      if (newLabel !== m.label) { m.label = newLabel; changed = true; }
    }
  }

  if (changed) {
    rebuildMarkupLayer();
    scheduleAutosave();
  }
}
