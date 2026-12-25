import { appState } from '../state/appState.ts';
import { autosaveProject } from '../storage/projectStore.ts';
import type { Markup } from '../model/document.ts';
import { generateId } from '../model/document';
import type { CountCategory, CountMarkup } from '../model/document';
import { SelectTool } from '../tools/selectTool.ts';
import { ensurePage, snapshotMarkups, currentPage } from './history.ts';
import { refreshLegend, pushCountSummary, addCountStamp } from './count.ts';
import { showToast } from './toast.ts';
import { ctx } from './context.ts';

// ── Markup operations ─────────────────────────────────────────────────────────

export function addMarkup(markup: Markup): void {
  const page = ensurePage(markup.pageIndex);
  snapshotMarkups();
  page.markups.push(markup);
  ctx.stageManager?.addMarkupNode(markup);

  // Auto-switch to select and highlight the new markup so the user can
  // immediately edit its properties without a separate click.
  // setTool must come first so SelectTool.activate() runs (and calls
  // draggable(true) on the new node) before we attach the Transformer.
  appState.setTool('select');
  appState.setSelection(markup.id);
  if (ctx.activeTool instanceof SelectTool) {
    (ctx.activeTool as SelectTool).refreshTransformerForNode(markup.id);
  }

  // When a textarea blur triggers addMarkup, the same mousedown event that
  // caused the blur continues to fire on the Konva stage, potentially clearing
  // the transformer via rubber-band selection. Re-apply the selection one frame
  // later so the markup is always left in an interactive state.
  const addedId = markup.id;
  requestAnimationFrame(() => {
    if (ctx.activeTool instanceof SelectTool) {
      appState.setSelection(addedId);
      (ctx.activeTool as SelectTool).refreshTransformerForNode(addedId);
    }
  });

  scheduleAutosave();
}

export function removeSelectedMarkups(): void {
  const ids = appState.state.selectedMarkupIds;
  if (ids.length === 0) return;
  const page = currentPage();
  if (!page) return;
  snapshotMarkups();
  let needsLegendRefresh = false;
  for (const id of ids) {
    const idx = page.markups.findIndex(m => m.id === id);
    if (idx !== -1) {
      if (page.markups[idx].type === 'count') needsLegendRefresh = true;
      page.markups.splice(idx, 1);
    }
    ctx.stageManager?.removeMarkupNode(id);
  }
  appState.setSelection(null);
  if (needsLegendRefresh) {
    refreshLegend(page);
    pushCountSummary();
  }
}

/** Duplicate selected markups (deep-clone with position offset) */
export function duplicateSelectedMarkups(): void {
  const ids = appState.state.selectedMarkupIds;
  if (ids.length === 0) return;
  const page = currentPage();
  if (!page) return;

  snapshotMarkups();

  // Deep clone selected markups with new IDs
  const clones = ids.map(id => {
    const m = page.markups.find(m => m.id === id);
    return JSON.parse(JSON.stringify(m)) as Markup | null;
  }).filter(Boolean) as Markup[];

  // Offset position, generate fresh IDs, push to model + canvas
  const newIds: string[] = [];
  for (const clone of clones) {
    clone.id = generateId();
    switch (clone.type) {
      case 'line': case 'arrow':
        (clone as any).x1 += 20; (clone as any).y1 -= 20;
        (clone as any).x2 += 20; (clone as any).y2 -= 20; break;
      case 'ellipse':
        (clone as any).cx += 20; (clone as any).cy -= 20; break;
      case 'box': case 'image': case 'text':
        clone.x += 20; clone.y -= 20; break;
      default: {
        if ('points' in clone && Array.isArray(clone.points)) {
          (clone.points as Array<{x:number;y:number}>).forEach(p => { p.x += 20; p.y -= 20; });
        } else if ('cx' in clone) {
          (clone as any).cx += 20; (clone as any).cy -= 20;
        } else if ('x1' in clone) {
          (clone as any).x1 += 20; (clone as any).y1 -= 20;
          (clone as any).x2 += 20; (clone as any).y2 -= 20;
        } else if ('x' in clone) {
          (clone as any).x += 20; (clone as any).y -= 20;
        }
      }
    }
    page.markups.push(clone);
    ctx.stageManager?.addMarkupNode(clone);
    newIds.push(clone.id);
  }

  appState.setSelection(null);
  if (newIds.length === 1) appState.setSelection(newIds[0]);
  else appState.setMultiSelection(newIds);
  if (ctx.activeTool instanceof SelectTool) {
    (ctx.activeTool as SelectTool).refreshTransformerForNodes(newIds);
  }

  showToast(`Duplicated ${clones.length} element${clones.length > 1 ? 's' : ''}`, 'info');
  scheduleAutosave();
}

export function copySelectedMarkups(): void {
  const ids = appState.state.selectedMarkupIds;
  if (ids.length === 0) return;
  const page = currentPage();
  if (!page) return;

  const selected = ids
    .map((id) => page.markups.find((m) => m.id === id))
    .filter((m): m is Markup => !!m)
    .map((m) => JSON.parse(JSON.stringify(m)) as Markup);
  if (selected.length === 0) return;

  const catIds = new Set(
    selected.filter((m) => m.type === 'count').map((m) => (m as CountMarkup).categoryId),
  );
  const categories = page.countCategories
    .filter((c) => catIds.has(c.id))
    .map((c) => JSON.parse(JSON.stringify(c)) as CountCategory);

  ctx.clipboardBuffer = { markups: selected, categories };
  appState.update({ clipboardCount: selected.length });
  showToast(`Copied ${selected.length} element${selected.length > 1 ? 's' : ''}`, 'info');
}

export function pasteCopiedMarkups(): void {
  if (!ctx.clipboardBuffer || ctx.clipboardBuffer.markups.length === 0) return;
  const page = currentPage();
  if (!page) return;

  snapshotMarkups();

  // Carry the count categories the stamps reference (same ids) to this page.
  for (const cat of ctx.clipboardBuffer.categories) {
    if (!page.countCategories.some((c) => c.id === cat.id)) {
      page.countCategories.push(JSON.parse(JSON.stringify(cat)) as CountCategory);
    }
  }

  const newIds: string[] = [];
  let hasCount = false;
  for (const template of ctx.clipboardBuffer.markups) {
    const clone = JSON.parse(JSON.stringify(template)) as Markup;
    clone.id = generateId();
    // Match position: PDF-space coordinates are kept verbatim; only the page
    // changes. (Unlike duplicate, NO offset.)
    clone.pageIndex = page.index;
    if (clone.type === 'count') hasCount = true;
    page.markups.push(clone);
    ctx.stageManager?.addMarkupNode(clone);
    newIds.push(clone.id);
  }

  appState.setSelection(null);
  if (newIds.length === 1) appState.setSelection(newIds[0]);
  else appState.setMultiSelection(newIds);
  if (hasCount) {
    refreshLegend(page);
    pushCountSummary();
  }

  showToast(`Pasted ${newIds.length} element${newIds.length > 1 ? 's' : ''} onto page ${page.index + 1} (same position)`, 'info');
  scheduleAutosave();
}

/**
 * Returns true if a style property key is applicable to a given markup type.
 * Used when propagating a style change to multiple selected markups so we only
 * update markups that actually use the property.
 */
export function styleKeyAppliesTo(key: string, type: import('../model/document.ts').MarkupType): boolean {
  const strokeKeys = ['strokeColor', 'strokeWidth', 'strokeOpacity'];
  const fillKeys = ['fillColor', 'fillOpacity'];
  const textKeys = ['textColor', 'bgColor', 'bgOpacity', 'fontFamily', 'fontSize', 'bold', 'italic'];
  const strokeTypes: import('../model/document.ts').MarkupType[] = ['pen', 'line', 'arrow', 'ellipse', 'box', 'measure-linear', 'measure-rect', 'measure-poly', 'polygon-area'];
  const fillTypes: import('../model/document.ts').MarkupType[] = ['box', 'ellipse', 'polygon-area'];
  const textTypes: import('../model/document.ts').MarkupType[] = ['text'];

  if (strokeKeys.includes(key)) return strokeTypes.includes(type);
  if (fillKeys.includes(key)) return fillTypes.includes(type);
  if (textKeys.includes(key)) return textTypes.includes(type);
  return true; // unknown key — let it through
}

export function updateMarkup(id: string, partial: Partial<Markup>): void {
  const page = currentPage();
  if (!page) return;
  const markup = page.markups.find(m => m.id === id);
  if (!markup) return;
  Object.assign(markup, partial);
  ctx.stageManager?.updateMarkupNode(markup);
  scheduleAutosave();
}

export function rebuildMarkupLayer(): void {
  if (!ctx.stageManager) return;
  ctx.stageManager.clearMarkups();
  const page = currentPage();
  if (!page) return;
  ctx.stageManager.addMarkupNodes(page.markups);
  if (ctx.activeTool instanceof SelectTool) {
    (ctx.activeTool as SelectTool).refreshDraggable();
  }
}

export function scheduleAutosave(): void {
  if (ctx.autosaveTimer) clearTimeout(ctx.autosaveTimer);
  ctx.autosaveTimer = setTimeout(() => {
    if (ctx.pdfBytes) autosaveProject(ctx.project, ctx.pdfBytes).catch(console.error);
  }, 2000);
}

// ADD_MARKUP is dispatched from toolRunner._dispatchAdd() for every committed stroke, and also directly by countTool/textTool on click/commit. Without a registered handler appState.mutate('ADD_MARKUP', …) throws "No handler registered", which toolRunner's try/catch swallows — the visible bug: tools accept input but nothing renders. Registered here (not in appState._init()) because addMarkup()/addCountStamp() are module-scope functions in this file that touch stageManager, undo stacks and count legend/summary side effects; registering from state/appState.ts would be a circular import back into this module.
appState.registerMutationHandler('ADD_MARKUP', ({ markup }: { markup: Markup }) => {
  if (markup.type === 'count') addCountStamp(markup); // narrows via type discriminator to CountMarkup
  else addMarkup(markup);
});
