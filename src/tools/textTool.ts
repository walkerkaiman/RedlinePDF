import type { ToolProtocol } from './toolProtocol';
import { toolRunner } from './toolRunner';
import { generateId } from '../model/document.ts';
import type { TextMarkup } from '../model/document.ts';
import { konvaToPdf, pdfToKonva } from '../geometry/transform.ts';

/**
 * Text tool — CLICK-ONLY by design.
 * Intentionally has NO `draw` phase: a click opens an HTML textarea overlay; the markup
 * is committed when the user finishes (Shift+Enter / Esc / blur). A `draw` phase here would
 * swallow the click and make the tool appear dead. The editor overlay is a DOM <textarea>
 * (not a Konva node) positioned over the canvas; `finish()` converts its screen rect to PDF
 * space before committing. The `done` flag + detaching the blur listener before removing the
 * node prevents a re-entrant NotFoundError during teardown.
 */
let editor: HTMLTextAreaElement | null = null;
let mirrorSpan: HTMLSpanElement | null = null;

function hexToRgb(hex: string): {r: number, g: number, b: number} {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? {
    r: parseInt(result[1], 16),
    g: parseInt(result[2], 16),
    b: parseInt(result[3], 16)
  } : {r: 0, g: 0, b: 0};
}

// When set, the open editor RE-EDITS this existing markup instead of creating
// a new one (dblclick a text box with the select tool).
let editingId: string | null = null;

function openNewEditor(kx: number, ky: number, existing?: TextMarkup): void {
  const stageManager = toolRunner.getStageManager();
  if (!stageManager?.stage) return;
  
  const style = existing?.style ?? toolRunner.getActiveStyle();
  const scale = stageManager.stage.scaleX();
  const pos = stageManager.stage.position();
  const box = stageManager.stage.container().getBoundingClientRect();
  
  editor = createEditor({
    screenX: box.left + kx * scale + pos.x,
    screenY: box.top + ky * scale + pos.y,
    scale,
    initialValue: existing?.text ?? '',
    fontFamily: style?.fontFamily || 'Arial',
    fontSize: style?.fontSize || 12,
    bold: style?.bold || false,
    italic: style?.italic || false,
    textColor: style?.textColor || '#000000',
    bgColor: style?.bgColor ? `rgba(${hexToRgb(style.bgColor).r},${hexToRgb(style.bgColor).g},${hexToRgb(style.bgColor).b},0.8)` : 'white',
    borderColor: style?.strokeColor || '#666',
  });
  editingId = existing?.id ?? null;

  let done = false;
  const finish = (_e?: Event) => {
    if (done || !editor) return;
    done = true;
    // Detach the blur listener FIRST so removing the node never re-enters finish.
    editor.removeEventListener('blur', finish);

    const text = editor.value.trim();
    const screenW = editor.offsetWidth;
    const screenH = editor.offsetHeight;

    destroyEditor();

    const editId = editingId;
    editingId = null;

    if (editId) {
      // Re-edit commit: update (or, when emptied, delete) the existing markup.
      // main.ts handles snapshot + model write + node rebuild.
      toolRunner.getAppState().emit('markup-text-edit', {
        id: editId,
        text,
        width: screenW / scale,
        height: screenH / scale,
      });
      return;
    }

    if (!text || !stageManager) return;

    // The model stores markup in PDF space (bottom-left origin, y-up), but kx/ky are
    // Konva layer coords — convert before committing or the text renders at a flipped Y.
    const pdfPos = konvaToPdf(kx, ky, stageManager.pageHeightPts);

    toolRunner.getAppState().mutate('ADD_MARKUP', {
      markup: {
        id: generateId(),
        type: 'text',
        pageIndex: toolRunner.getPageIndex(),
        style,
        x: pdfPos.x,
        y: pdfPos.y,
        width: screenW / scale,
        height: screenH / scale,
        text,
      }
    });
  };

  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
    if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); finish(); }
  });

  editor.addEventListener('blur', finish);
}

function createEditor(opts: any): HTMLTextAreaElement {
  // Create mirror span for width calculation
  const mirror = document.createElement('span');
  mirror.style.cssText = 'position:fixed;top:-9999px;left:-9999px;visibility:hidden;' +
    `font:${opts.fontSize * opts.scale}px ${opts.fontFamily};white-space:pre;padding:4px;`;
  document.body.appendChild(mirror);
  mirrorSpan = mirror;

  const ta = document.createElement('textarea');
  ta.value = opts.initialValue || '';
  ta.placeholder = 'Type here...';
  ta.style.cssText = `position:fixed;left:${opts.screenX}px;top:${opts.screenY}px;min-width:80px;width:80px;height:auto;font:${opts.fontSize * opts.scale}px ${opts.fontFamily};color:${opts.textColor};background:${opts.bgColor};border:2px dashed ${opts.borderColor};padding:4px;resize:none;outline:none;z-index:9999;`;
  
  document.body.appendChild(ta);

  const autoSize = () => {
    mirror.textContent = ta.value + 'W';
    ta.style.width = `${Math.max(mirror.offsetWidth, 80)}px`;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
  };
  
  ta.addEventListener('input', autoSize);
  requestAnimationFrame(() => { autoSize(); ta.focus(); });

  return ta;
}

function destroyEditor() {
  // Idempotent: only remove nodes that are still attached to the DOM, so a
  // blur-triggered re-entry can't call remove() on an already-detached node.
  if (editor && editor.isConnected) {
    editor.remove();
  }
  editor = null;
  if (mirrorSpan && mirrorSpan.isConnected) {
    mirrorSpan.remove();
  }
  mirrorSpan = null;
}

export const textTool: ToolProtocol = {
  id: 'text',
  name: 'Text',
  key: 't',
  onClick: (e: { x: number; y: number }) => {
    const stageManager = toolRunner.getStageManager();
    if (!stageManager?.stage || editor) return;
    openNewEditor(e.x, e.y);
  },
  deactivate() {
    destroyEditor();
    editingId = null;
    const stageManager = toolRunner.getStageManager();
    if (stageManager?.stage) stageManager.stage.container().style.cursor = 'default';
  },
};

/**
 * Open the editor PRE-FILLED with an existing text markup's content at its
 * current position. Committing updates the markup in place (empty text deletes
 * it) via the `markup-text-edit` event handled in main.ts.
 */
export function openEditorForMarkup(existing: TextMarkup): void {
  if (editor) return;
  const stageManager = toolRunner.getStageManager();
  if (!stageManager?.stage) return;
  const pos = pdfToKonva(existing.x, existing.y, stageManager.pageHeightPts);
  openNewEditor(pos.x, pos.y, existing);
}