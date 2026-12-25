/**
 * Count tool — CLICK-ONLY by design (NO `draw` phase; a draw phase would swallow the click).
 * On click it seeds a default category if none is active (so the tool doesn't silently no-op),
 * then stamps a count markup at the Konva-space point converted to PDF space before dispatch.
 */
import type { ToolProtocol } from './toolProtocol';
import { toolRunner } from './toolRunner';
import { konvaToPdf } from '../geometry/transform';
import { generateId } from '../model/document';
import type { CountSymbol } from '../model/document';

/** Commit a count stamp at the Konva-space click point — converted to PDF space before dispatch. */
function countOnClick(e: { x: number, y: number }): void {
    // Resolve the active category FOR THE CURRENT PAGE only. If none (no
    // active id, or the active id is not present on this page — e.g. page 2
    // after seeding on page 1), seed a category on the current page and
    // re-resolve.
    let cat = toolRunner.getActiveCountCategory();
    if (!cat) {
      toolRunner.getAppState().emit('cmd-count-add-category');
      cat = toolRunner.getActiveCountCategory();
    }
    if (!cat) return;

    const activeCatId = cat.id;
    const symbol: CountSymbol = cat.symbol;
    const color = cat.color;
    const size = toolRunner.getCountSymbolSize();

    const currentPageIndex = toolRunner.getPageIndex();

    // Create markup with basic count category info. Model coords are PDF space
    // (bottom-left origin), so convert the Konva-space click position first — every
    // other tool does this in endDraw/onClick before committing via ADD_MARKUP.
    const pdfPos = konvaToPdf(e.x, e.y, toolRunner.getPageHeightPts());

    const markup = {
      id: generateId(),
      type: 'count',
      pageIndex: currentPageIndex,
      style: { strokeColor: color, strokeWidth: 1.5, strokeOpacity: 1 },
      x: pdfPos.x, y: pdfPos.y,
      categoryId: activeCatId,
      symbol,
      color,
      size,
    };

    toolRunner.getAppState().mutate('ADD_MARKUP', { markup, pageIndex: currentPageIndex });
  }

/** Click-only tool — ToolRunner routes mousedown to protocol.onClick only when draw is absent; a no-op draw phase would swallow the click in endDraw() and never commit. */
export const countTool: ToolProtocol = {
  id: 'count',
  name: 'Count Stamp',
  key: 'c',
  onClick: (e) => countOnClick(e),
};
