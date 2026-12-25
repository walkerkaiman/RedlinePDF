import { appState } from '../state/appState.ts';
import { fitPageScale } from '../pdf/renderer.ts';
import type { Markup } from '../model/document.ts';
import type { ImageMarkup, TextMarkup } from '../model/document';
import { SelectTool } from '../tools/selectTool.ts';
import type { ToolType } from '../state/appState.ts';
import { openEditorForMarkup } from '../tools/textTool.ts';
import { undo, redo, snapshotMarkups, currentPage, history, redoHistory, ensurePage } from './history.ts';
import { handleOpenProject, handleSnapshot, handleSaveProject } from './files.ts';
import { duplicateSelectedMarkups, copySelectedMarkups, pasteCopiedMarkups, removeSelectedMarkups, rebuildMarkupLayer, scheduleAutosave, styleKeyAppliesTo } from './markup.ts';
import { showToast } from './toast.ts';
import { activateCurrentTool, renderPage, recalculateMeasureLabels } from './render.ts';
import { pushCountSummary, refreshLegend, addCountCategory, renameCountCategory, setCountCategoryColor, setCountCategorySymbol, deleteCountCategory, setCountSymbolSize } from './count.ts';
import { ctx } from './context.ts';

export const MEASURE_TOOLS: ToolType[] = ['measure-linear', 'measure-rect', 'measure-poly'];

// ── Keyboard shortcuts ────────────────────────────────────────────────────────

export function setupKeyboardShortcuts(): void {
  window.addEventListener('keydown', (e) => {
    // Don't capture when focus is in an input/textarea
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return;

    const ctrl = e.ctrlKey || e.metaKey;

    if (ctrl && e.key === 'z') { e.preventDefault(); undo(); return; }
    if (ctrl && (e.key === 'y' || (e.shiftKey && e.key === 'Z'))) { e.preventDefault(); redo(); return; }
    if (ctrl && e.key === 'o') { e.preventDefault(); void handleOpenProject(); return; }
    if (ctrl && e.shiftKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); void handleSnapshot(); return; }
    if (ctrl && e.key === 's') { e.preventDefault(); void handleSaveProject(); return; }
    if (ctrl && e.key === 'e') { e.preventDefault(); document.getElementById('btn-export-pdf')?.click(); return; }
    if (ctrl && e.key === 'd' && appState.state.selectedMarkupIds.length > 0) { e.preventDefault(); duplicateSelectedMarkups(); return; }
    if (ctrl && e.key === 'c' && appState.state.selectedMarkupIds.length > 0) { e.preventDefault(); copySelectedMarkups(); return; }
    if (ctrl && (e.key === 'v' || e.key === 'V')) { e.preventDefault(); pasteCopiedMarkups(); return; }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      removeSelectedMarkups();
      return;
    }

    // Arrow keys: nudge selected markups, or navigate pages when nothing is selected
    if (!ctrl && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const { activePageIndex, totalPages, selectedMarkupIds } = appState.state;

      if (selectedMarkupIds.length > 0 && ctx.stageManager) {
        // Nudge: 1px normally, 10px with Shift (in Konva screen-pixels; bakeTransform converts to PDF pts)
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        snapshotMarkups();
        for (const id of selectedMarkupIds) {
          const node = ctx.stageManager.findNode(id);
          if (!node) continue;
          node.x(node.x() + dx);
          node.y(node.y() + dy);
          appState.emit('markup-transform', { id });
        }
        return;
      }

      // No selection → navigate pages
      if (e.key === 'ArrowRight' && activePageIndex < totalPages - 1) {
        e.preventDefault();
        appState.setPage(activePageIndex + 1);
        return;
      }
      if (e.key === 'ArrowLeft' && activePageIndex > 0) {
        e.preventDefault();
        appState.setPage(activePageIndex - 1);
        return;
      }
    }

    // Tool shortcuts
    if (!ctrl) {
      const toolKeys: Record<string, ToolType> = {
        'v': 'select', 'h': 'pan', 'p': 'pen', 'l': 'line', 'a': 'arrow',
        'e': 'ellipse', 'b': 'box', 't': 'text', 'y': 'polygon-area',
        's': 'scale-set', 'm': 'measure-linear', 'c': 'count',
      };
      if (e.shiftKey) {
        if (e.key === 'R') appState.setTool('measure-rect');
        else if (e.key === 'P') appState.setTool('measure-poly');
      } else if (toolKeys[e.key]) {
        appState.setTool(toolKeys[e.key]);
      }
      // Zoom
      if (e.key === '+' || e.key === '=') appState.setZoom(appState.state.zoom * 1.25);
      if (e.key === '-') appState.setZoom(appState.state.zoom / 1.25);
      if (e.key === 'f' || e.key === 'F') appState.emit('cmd-fit-page');
    }
  });
}

// ── State → re-render connections ─────────────────────────────────────────────

export function setupStateListeners(): void {
  appState.on('tool-change', (tool) => {
    const newTool = tool as ToolType;

    // If leaving scale-set tool without completing calibration, clear the pending tool
    if (newTool !== 'scale-set' && !MEASURE_TOOLS.includes(newTool)) {
      ctx.pendingMeasureTool = null;
    }

    // If switching to a measure tool without calibrated scale, redirect to Set Scale first.
    // DO NOT "fix" this by removing the redirect — it is INTENTIONAL. Measure tools read the
    // page scale (toolRunner.getScale()); without calibration they cannot compute real distances.
    // We stash the intended tool and auto-switch back after calibration (see the 'scale-set' handler).
    if (MEASURE_TOOLS.includes(newTool)) {
      const page = currentPage();
      if (!page || !page.scale.calibrated) {
        ctx.pendingMeasureTool = newTool;
        // setTool will re-emit 'tool-change' for 'scale-set'
        appState.setTool('scale-set');
        showToast(
          'Scale not set. Pick two points on a known dimension, enter the distance, then your measure tool will activate.',
          'warn',
          6000
        );
        return;
      }
    }

    activateCurrentTool();
  });

  appState.on('zoom-change', async (zoom) => {
    if (!ctx.stageManager) return;
    const zoomVal = zoom as number;
    if (ctx.pdfRenderer) {
      const pageIndex = appState.state.activePageIndex;
      const pageInfo = await ctx.pdfRenderer.loadPage(pageIndex, zoomVal);
      // Re-render hi-res PDF background and zoom the stage
      ctx.stageManager.updatePdfCanvas(pageInfo.canvas);
    }
    ctx.stageManager.setZoom(zoomVal);
    rebuildMarkupLayer();
    activateCurrentTool();
  });

  appState.on('page-change', async (pageIndex) => {
    if (!ctx.pdfRenderer) return;
    if (!ctx.suppressPageChangeUndoClear) {
      history.length = 0;
      redoHistory.length = 0;
      appState.update({ undoAvailable: false, redoAvailable: false });
    }
    await renderPage(pageIndex as number);
    ctx.pagePanel?.setActive(pageIndex as number);
    pushCountSummary();
    const pg = currentPage();
    if (pg && pg.countCategories.length > 0) refreshLegend(pg);
    // Keep appState.state.scale (the mirror measure tools read via getScale())
    // in sync with the newly-active page's scale. Without this, a calibrated page
    // loaded from a project would still report "Set scale first" because the
    // mirror stayed at the default uncalibrated scale.
    if (pg) appState.update({ scale: { ...pg.scale } });
  });

  appState.on('units-change', () => {
    recalculateMeasureLabels(); // updates model labels, then rebuilds layer
    if (!currentPage()?.scale.calibrated) rebuildMarkupLayer(); // rebuild even if no labels changed
  });

  appState.on('scale-set', (data) => {
    const { pageIndex, scale } = data as { pageIndex: number; scale: import('../model/document.ts').PageScale };
    ensurePage(pageIndex).scale = scale;
    // Mirror the scale into appState.state.scale so measure tools can read it via
    // toolRunner.getScale() without re-deriving it from the page. This is the single source
    // the measure tools consult; keep them in sync.
    appState.update({ scale: { ...scale } }); // mirror so measure tools can read it
    recalculateMeasureLabels();
    if (!ctx.pendingMeasureTool) rebuildMarkupLayer(); // recalculate already rebuilds if changed
    scheduleAutosave();

    // If we redirected from a measure tool, switch to it now
    if (ctx.pendingMeasureTool) {
      const tool = ctx.pendingMeasureTool;
      ctx.pendingMeasureTool = null;
      showToast(`Scale set. ${tool === 'measure-linear' ? 'Linear' : tool === 'measure-rect' ? 'Rectangle Area' : 'Polygon Area'} tool is now active.`, 'info');
      appState.setTool(tool);
    }
  });

  // When a markup (or markups) is selected, resolve types and pre-fill activeStyle.
  appState.on('selection-change', (raw) => {
    const ids = raw as string[];
    if (!ids || ids.length === 0) {
      // Deselect → clear image props too
      appState.update({ selectedImageProps: null });
      return;
    }
    const page = currentPage();
    if (!page) return;
    const markups = ids.map(id => page.markups.find(m => m.id === id)).filter(Boolean) as Markup[];
    if (markups.length === 0) return;
    const types = markups.map(m => m.type);
    appState.setSelectionTypes(types);
    // Pre-fill style from the primary (first) markup so sliders show real values.
    appState.update({ activeStyle: { ...appState.state.activeStyle, ...markups[0].style } });
    // Populate image props if a single image is selected
    if (ids.length === 1 && markups[0].type === 'image') {
      const im = markups[0] as ImageMarkup;
      appState.update({ selectedImageProps: {
        opacity: im.opacity ?? 1,
        strokeColor: im.style.strokeColor ?? '#e63946',
        strokeWidth: im.style.strokeWidth ?? 0,
        strokeOpacity: im.style.strokeOpacity ?? 1,
      }});
    } else {
      appState.update({ selectedImageProps: null });
    }
  });

  // When a style property changes while something is selected, apply it to
  // all selected markups whose type supports that property.
  appState.on('style-change', (raw) => {
    const { key, value } = raw as { key: string; value: unknown };
    const ids = appState.state.selectedMarkupIds;
    if (ids.length === 0) return; // no selection → only the global default was updated
    const page = currentPage();
    if (!page) return;
    // Snapshot BEFORE mutating, only if at least one selected markup will
    // actually be updated — otherwise undo would pop the pre-draw snapshot.
    const willUpdate = ids.some((id) => {
      const m = page.markups.find((x) => x.id === id);
      return !!m && styleKeyAppliesTo(key, m.type);
    });
    if (!willUpdate) return;
    snapshotMarkups();
    let anyUpdated = false;
    for (const id of ids) {
      const markup = page.markups.find(m => m.id === id);
      if (!markup) continue;
      if (!styleKeyAppliesTo(key, markup.type)) continue;
      (markup.style as Record<string, unknown>)[key] = value;
      ctx.stageManager?.updateMarkupNode(markup);
      anyUpdated = true;
    }
    if (!anyUpdated) return;
    ctx.stageManager?.draw();
    // Re-attach the Transformer to the rebuilt Konva nodes.
    if (ctx.activeTool instanceof SelectTool) {
      (ctx.activeTool as SelectTool).refreshTransformerForNodes(ids);
    }
    scheduleAutosave();
  });

  // Image property changes — applied directly to the selected image markup.
  appState.on('image-prop-change', (raw) => {
    const { prop, value } = raw as { prop: string; value: unknown };
    const ids = appState.state.selectedMarkupIds;
    if (ids.length !== 1) return;
    const page = currentPage();
    if (!page) return;
    const markup = page.markups.find(m => m.id === ids[0]);
    if (!markup || markup.type !== 'image') return;
    if (!['opacity', 'strokeColor', 'strokeWidth', 'strokeOpacity'].includes(prop)) return;
    snapshotMarkups();
    const im = markup as ImageMarkup;
    if (prop === 'opacity') {
      im.opacity = value as number;
    } else if (['strokeColor', 'strokeWidth', 'strokeOpacity'].includes(prop)) {
      (im.style as Record<string, unknown>)[prop] = value;
    }
    ctx.stageManager?.updateMarkupNode(markup);
    // Refresh properties panel with updated values
    appState.update({ selectedImageProps: {
      opacity: im.opacity ?? 1,
      strokeColor: im.style.strokeColor ?? '#e63946',
      strokeWidth: im.style.strokeWidth ?? 0,
      strokeOpacity: im.style.strokeOpacity ?? 1,
    }});
    scheduleAutosave();
  });

  appState.on('cmd-undo', () => undo());
  appState.on('cmd-redo', () => redo());
  appState.on('cmd-delete', () => {
    removeSelectedMarkups();
  });

  appState.on('cmd-duplicate', () => duplicateSelectedMarkups());
  appState.on('cmd-copy', () => copySelectedMarkups());
  appState.on('cmd-paste', () => pasteCopiedMarkups());

  // Re-edit an existing text box: select tool double-click -> pre-filled editor.
  appState.on('text-markup-dblclick', (data) => {
    const { id } = data as { id: string };
    const markup = currentPage()?.markups.find((m) => m.id === id);
    if (!markup || markup.type !== 'text') return;
    appState.setSelection(id);
    openEditorForMarkup(markup as TextMarkup);
  });

  // Commit from a re-edit: update the markup in place; empty text deletes it.
  appState.on('markup-text-edit', (raw) => {
    const { id, text, width, height } = raw as { id: string; text: string; width: number; height: number };
    const page = currentPage();
    const markup = page?.markups.find((m) => m.id === id);
    if (!page || !markup || markup.type !== 'text') return;
    snapshotMarkups();
    if (!text) {
      page.markups.splice(page.markups.indexOf(markup), 1);
      ctx.stageManager?.removeMarkupNode(id);
      appState.setSelection(null);
    } else {
      (markup as TextMarkup).text = text;
      markup.width = width;
      markup.height = height;
      ctx.stageManager?.updateMarkupNode(markup);
      // Node was destroyed+rebuilt; force a selection-change so the
      // transformer/highlight re-attach to the fresh node (a same-id
      // setSelection would be a no-diff update and skip the refresh).
      appState.setSelection(null);
      appState.setSelection(id);
    }
    scheduleAutosave();
  });

  appState.on('cmd-count-add-category', () => addCountCategory());
  appState.on('cmd-count-rename', (data) => {
    const { id, name } = data as { id: string; name: string };
    renameCountCategory(id, name);
  });
  appState.on('cmd-count-set-color', (data) => {
    const { id, color } = data as { id: string; color: string };
    setCountCategoryColor(id, color);
  });
  appState.on('cmd-count-set-symbol', (data) => {
    const { id, symbol } = data as { id: string; symbol: import('../model/document.ts').CountSymbol };
    setCountCategorySymbol(id, symbol);
  });
  appState.on('cmd-count-delete', (data) => {
    const { id } = data as { id: string };
    deleteCountCategory(id);
  });
  appState.on('cmd-count-set-active', (data) => {
    const { id } = data as { id: string };
    appState.setActiveCountCategory(id);
  });
  appState.on('cmd-count-set-size', (data) => {
    const { size } = data as { size: number };
    setCountSymbolSize(size);
  });
  appState.on('cmd-text-edit', (data) => {
    const { id } = data as { id: string };
    const page = currentPage();
    const markup = page?.markups.find(m => m.id === id);
    if (!markup || markup.type !== 'text') return;
    if (appState.state.activeTool !== 'text') appState.setTool('text');
    // Text tool handles editing via its click handler; nothing else to invoke.
  });
  appState.on('cmd-fit-page', async () => {
    if (!ctx.stageManager) return;
    const container = document.getElementById('canvas-scroll-container')!;
    let widthPts: number, heightPts: number;
    if (ctx.pdfRenderer) {
      ({ widthPts, heightPts } = await ctx.pdfRenderer.getPageSizePts(appState.state.activePageIndex));
    } else {
      // Image-only mode — use the dimensions stored on stageManager.
      widthPts = ctx.stageManager.pageWidthPts;
      heightPts = ctx.stageManager.pageHeightPts;
    }
    const newZoom = fitPageScale(widthPts, heightPts, container.clientWidth, container.clientHeight);
    appState.setZoom(newZoom);
  });

  // Handle container resize via ResizeObserver (catches window resize AND
  // layout-driven changes like the properties panel appearing/disappearing)
  let resizeDebounce: ReturnType<typeof setTimeout> | null = null;

  const resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const { width, height } = entry.contentRect;
      if (width === 0 || height === 0) continue;

      if (resizeDebounce) clearTimeout(resizeDebounce);
      resizeDebounce = setTimeout(() => {
        if (!ctx.stageManager) return;
        ctx.stageManager.resize(Math.floor(width), Math.floor(height));
        ctx.stageManager.setZoom(appState.state.zoom);
      }, 60); // 60 ms debounce — smooth during drag resize
    }
  });

  const scrollContainer = document.getElementById('canvas-scroll-container')!;
  resizeObserver.observe(scrollContainer);
}
