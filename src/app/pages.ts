import { appState } from '../state/appState.ts';
import { loadPdf } from '../pdf/renderer.ts';
import { reorderPdfBytes, deletePdfPage, rotatePdfPage } from '../pdf/combine.ts';
import { initPagePanel, type PagePanel } from '../ui/pagePanel.ts';
import { pushStructuralUndo } from './history.ts';
import { renderPage } from './render.ts';
import { pushCountSummary } from './count.ts';
import { scheduleAutosave } from './markup.ts';
import { showToast } from './toast.ts';
import { combinePdfFile } from './load.ts';
import { ctx } from './context.ts';

export function queueStructural(fn: () => Promise<void>): Promise<void> {
  const next = ctx.structuralChain.then(fn, fn);
  ctx.structuralChain = next.catch(() => {});
  return next;
}

/** Shared rebuild path: new bytes + remapped model + renderer swap + undo. */
export async function applyStructuralOp(newBytes: Uint8Array, remap: () => void, toastMsg: string): Promise<void> {
  if (!ctx.pdfBytes || !ctx.pdfRenderer) return;
  pushStructuralUndo();
  ctx.pdfBytes = newBytes;
  remap();
  ctx.pdfRenderer.destroy();
  ctx.pdfRenderer = await loadPdf(ctx.pdfBytes);
  const active = Math.min(appState.state.activePageIndex, ctx.pdfRenderer.numPages - 1);
  ctx.suppressPageChangeUndoClear = true;
  appState.update({ totalPages: ctx.pdfRenderer.numPages, activePageIndex: active });
  try {
    await renderPage(active);
  } finally {
    ctx.suppressPageChangeUndoClear = false;
  }
  ctx.pagePanel?.render(ctx.pdfRenderer, ctx.project);
  pushCountSummary();
  scheduleAutosave();
  showToast(toastMsg, 'info', 4000);
}

export function ensurePagePanel(): PagePanel {
  if (!ctx.pagePanel) {
    ctx.pagePanel = initPagePanel({
      reorder: order => void reorderPages(order),
      deletePage: index => void deletePageAt(index),
      rotatePage: index => void rotatePageAt(index),
      navigate: index => appState.setPage(index),
      insertPdfFiles: (files, at) => {
        void (async () => {
          for (const f of files) {
            await combinePdfFile(new Uint8Array(await f.arrayBuffer()), f.name, at);
            if (at !== null) at += 1; // successive drops stack after the insertion point
          }
        })();
      },
    });
  }
  return ctx.pagePanel;
}

export async function reorderPages(order: number[]): Promise<void> {
  await queueStructural(async () => {
  if (!ctx.pdfBytes || !ctx.pdfRenderer) return;
  try {
    const bytes = await reorderPdfBytes(ctx.pdfBytes, order);
    await applyStructuralOp(bytes, () => {
      const byId = new Map(ctx.project.pages.map(p => [p.pageId, p]));
      ctx.project.pages = order.map(i => byId.get(ctx.project.pages[i].pageId)!);
      ctx.project.pages.forEach((p, i) => {
        p.index = i;
        for (const m of p.markups) m.pageIndex = i;
      });
    }, 'Pages reordered — Ctrl+Z to undo');
  } catch (err) {
    console.error('reorder failed:', err);
    showToast('Reorder failed — document unchanged.', 'warn', 5000);
  }
  });
}

export async function deletePageAt(index: number): Promise<void> {
  await queueStructural(async () => {
  if (!ctx.pdfBytes || !ctx.pdfRenderer) return;
  if (ctx.project.pages.length <= 1) {
    showToast('Cannot delete the only page.', 'warn', 4000);
    return;
  }
  if (index < 0 || index >= ctx.project.pages.length) {
    showToast('Delete failed — page index out of range.', 'warn', 4000);
    return;
  }
  try {
    const bytes = await deletePdfPage(ctx.pdfBytes, index);
    await applyStructuralOp(bytes, () => {
      ctx.project.pages.splice(index, 1);
      ctx.project.pages.forEach((p, i) => {
        p.index = i;
        for (const m of p.markups) m.pageIndex = i;
      });
    }, `Deleted page ${index + 1} — Ctrl+Z to undo`);
  } catch (err) {
    console.error('delete failed:', err);
    showToast('Delete failed — document unchanged.', 'warn', 5000);
  }
  });
}

export async function rotatePageAt(index: number): Promise<void> {
  await queueStructural(async () => {
  if (!ctx.pdfBytes || !ctx.pdfRenderer) return;
  try {
    const { widthPts: oldW, heightPts: oldH } = await ctx.pdfRenderer.getPageSizePts(index);
    void oldH;
    const bytes = await rotatePdfPage(ctx.pdfBytes, index, 90);
    await applyStructuralOp(bytes, () => {
      const page = ctx.project.pages[index];
      if (!page) return;
      const W = oldW;
      const remapPt = (x: number, y: number): { x: number; y: number } => ({ x: y, y: W - x });
      for (const m of page.markups) {
        switch (m.type) {
          case 'count':
          case 'count-legend': {
            const p = remapPt(m.x, m.y); m.x = p.x; m.y = p.y; break;
          }
          case 'box':
          case 'text':
          case 'image':
          case 'measure-rect': {
            const ox = m.x, oy = m.y, ow = m.width, oh = m.height;
            m.x = oy; m.y = W - ox - ow; m.width = oh; m.height = ow; break;
          }
          case 'pen': {
            for (let i = 0; i + 1 < m.points.length; i += 2) {
              const p = remapPt(m.points[i], m.points[i + 1]);
              m.points[i] = p.x; m.points[i + 1] = p.y;
            }
            break;
          }
          case 'measure-poly':
          case 'polygon-area': {
            m.points = m.points.map(p => remapPt(p.x, p.y)); break;
          }
          case 'line':
          case 'arrow':
          case 'measure-linear': {
            const p1 = remapPt(m.x1, m.y1); const p2 = remapPt(m.x2, m.y2);
            m.x1 = p1.x; m.y1 = p1.y; m.x2 = p2.x; m.y2 = p2.y; break;
          }
          case 'ellipse': {
            const p = remapPt(m.cx, m.cy); m.cx = p.x; m.cy = p.y;
            const orx = m.rx; m.rx = m.ry; m.ry = orx; break;
          }
          default: break;
        }
      }
    }, `Rotated page ${index + 1} — Ctrl+Z to undo`);
  } catch (err) {
    console.error('rotate failed:', err);
    showToast('Rotate failed — document unchanged.', 'warn', 5000);
  }
  });
}

/** Insert position for an OS-level drop at viewport y (Tauri drag-drop path). */
export function pagePanelInsertAtFromY(y: number): number | null {
  const list = document.getElementById('page-panel-list');
  if (!list) return null;
  const cards = [...list.querySelectorAll<HTMLElement>('.page-card')];
  for (let i = 0; i < cards.length; i++) {
    const r = cards[i].getBoundingClientRect();
    if (y < r.top + r.height / 2) return i;
  }
  return cards.length;
}

export function togglePagePanel(): void {
  if (!appState.state.hasPdf) {
    showToast('Open a document first.', 'info', 3000);
    return;
  }
  const panel = ensurePagePanel();
  const next = !panel.isOpen();
  panel.setOpen(next);
  if (next) {
    panel.render(ctx.pdfRenderer!, ctx.project);
    panel.setActive(appState.state.activePageIndex);
  }
}
