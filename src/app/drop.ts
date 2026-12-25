import { appState } from '../state/appState.ts';
import { createStage } from '../canvas/stage.ts';
import { showCanvas } from '../ui/toolbar.ts';
import { showWorking, hideWorking } from '../ui/working.ts';
import { importProjectFile } from '../storage/projectStore.ts';
import { readFile, readTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '../tauri/integration.ts';
import { isImageFile, hasImageExtension, imageMimeFor } from '../util/fileTypes.ts';
import { konvaToPdf } from '../geometry/transform.ts';
import { generateId } from '../model/document';
import type { ImageMarkup } from '../model/document';
import { SelectTool } from '../tools/selectTool.ts';
import { combinePdfFile, loadPdfFile, loadPdfFromProject } from './load.ts';
import { setupStageEvents } from './render.ts';
import { showToast } from './toast.ts';
import { currentPage, snapshotMarkups } from './history.ts';
import { scheduleAutosave } from './markup.ts';
import { pagePanelInsertAtFromY } from './pages.ts';
import { ctx } from './context.ts';

// ── Drag and drop ─────────────────────────────────────────────────────────────

/** Case-insensitive extension check (e.g. UPPER.PDF, Project.REDLINE). */
export function hasExtension(name: string, ext: '.pdf' | '.redline'): boolean {
  return name.toLowerCase().endsWith(ext);
}

/** Shared handler for a dropped file path or File object */
export async function handleDroppedFile(file: File): Promise<void> {
  showWorking('Loading…');
  try {
    if (hasExtension(file.name, '.pdf')) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      // A document is already open → dropping a PDF COMBINES it (appends).
      // With nothing open it simply opens, as before.
      if (appState.state.hasPdf) {
        await combinePdfFile(bytes, file.name, null);
      } else {
        await loadPdfFile(bytes, file.name, null);
      }
    } else if (hasExtension(file.name, '.redline')) {
      const { project: p, pdfBytes: b } = await importProjectFile(file);
      await loadPdfFromProject(p, b, file.name, null);
    } else if (isImageFile(file)) {
      await handleDroppedImage(file);
    }
  } finally {
    hideWorking();
  }
}

/** Supported image extensions + name/File checks + MIME mapping live in
 *  src/util/fileTypes.ts (unit-tested; the Tauri drop path is not reachable
 *  from the browser e2e harness). */

/** Convert a browser File to a base64 PNG data URL */
export function fileToPngDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/** Place an image on the canvas:
 * - If no PDF loaded → set it as the background layer (replaces PDF bg)
 * - If PDF loaded → add as a markup node (moveable/resizable like other markups)
 */
export async function handleDroppedImage(file: File): Promise<void> {
  const dataUrl = await fileToPngDataUrl(file);

  // Create an Image element to get natural dimensions and prepare the element
  const imgEl = new window.Image();
  imgEl.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    imgEl.onload = () => resolve();
    imgEl.onerror = reject;
  });

  // Convert natural pixel dimensions to PDF points (assume 72 DPI as baseline)
  const natW = imgEl.naturalWidth;
  const natH = imgEl.naturalHeight;
  const ptsW = (natW / 72) * 72;
  const ptsH = (natH / 72) * 72;

  if (!ctx.stageManager) {
    // No stage created yet — user dragged image before opening a PDF.
    try {
      // Reuse the already-loaded imgEl from above to set as background.
      ctx.stageManager = createStage('konva-container', 900, 700, natH);
      ctx.stageManager.setBackgroundImage(imgEl, natW, natH);
      ctx.pendingBgImage = { img: imgEl, natW, natH };
      showCanvas(true);
      const snapBtn = document.getElementById('btn-snapshot') as HTMLButtonElement;
      if (snapBtn) snapBtn.disabled = false;
      setupStageEvents();
    } catch (err) {
      console.error('Error setting image as background:', err);
      showToast('Failed to load image.', 'warn', 4000);
      return;
    }
    showToast('Image set as background — draw on it or load a PDF.', 'info', 5000);
    return;
  }

  const page = currentPage();
  if (!page) return;

  // Get stage viewport dimensions to center the image
  const containerW = ctx.stageManager.stage.width();
  const containerH = ctx.stageManager.stage.height();
  const zoom = appState.state.zoom;
  const pageW = ctx.stageManager.pageWidthPts * zoom;
  const pageH = ctx.stageManager.pageHeightPts * zoom;
  const offsetX = (containerW - pageW) / 2 + ctx.stageManager.stage.x();
  const offsetY = (containerH - pageH) / 2 + ctx.stageManager.stage.y();

  // Center image on the PDF page in Konva layer space
  const posX = offsetX + (pageW - ptsW) / 2;
  const posY = offsetY + (pageH - ptsH) / 2;

  // Convert back to PDF-space bottom-left origin
  const posPdf = konvaToPdf(posX, posY, ctx.stageManager.pageHeightPts);

  const markup: ImageMarkup = {
    id: generateId(),
    type: 'image',
    pageIndex: page.index,
    style: {},
    x: posPdf.x - ptsW / 2,
    y: posPdf.y - ptsH / 2,
    width: ptsW,
    height: ptsH,
    dataUrl,
    opacity: 1,
  };

  snapshotMarkups();
  page.markups.push(markup);
  ctx.stageManager.addMarkupNode(markup);

  // Auto-switch to select and highlight the new image
  appState.setTool('select');
  appState.setSelection(markup.id);
  if (ctx.activeTool instanceof SelectTool) {
    (ctx.activeTool as SelectTool).refreshTransformerForNode(markup.id);
  }

  showToast(`Image added: ${file.name}`, 'info');
  scheduleAutosave();
}

export function setupDragDrop(): void {
  const viewport = document.getElementById('canvas-viewport')!;

  // HTML5 drag-and-drop (browser and WebView2 when not intercepted by Tauri)
  viewport.addEventListener('dragover', (e) => { e.preventDefault(); viewport.classList.add('drag-over'); });
  viewport.addEventListener('dragleave', () => viewport.classList.remove('drag-over'));
  viewport.addEventListener('drop', async (e) => {
    e.preventDefault();
    viewport.classList.remove('drag-over');
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    await handleDroppedFile(file);
  });

  // Tauri-native file drop: Tauri v2 has dragDropEnabled=true by default, so the
  // webview (WebView2 on Windows, WebKitGTK on Linux) intercepts OS drag-drop
  // before the HTML5 dataTransfer fires with files — dataTransfer.files is empty
  // in the webview. We listen to the Tauri event and read the path via plugin-fs.
  if (isTauri()) {
    import('@tauri-apps/api/event').then(({ listen }) => {
      listen<{ paths: string[]; position: { x: number; y: number } }>('tauri://drag-drop', async (event) => {
        const path = event.payload.paths[0];
        if (!path) return;
        viewport.classList.remove('drag-over');
        const name = path.split(/[\\/]/).pop() ?? '';
        // OS-drop onto the open page panel → insert at that position.
        let insertAt: number | null = null;
        if (ctx.pagePanel && ctx.pagePanel.isOpen()) {
          const panelEl = document.getElementById('page-panel');
          const r = panelEl?.getBoundingClientRect();
          if (r && event.payload.position.x >= r.left && event.payload.position.x <= r.right) {
            insertAt = pagePanelInsertAtFromY(event.payload.position.y);
          }
        }
        showWorking('Loading…');
        try {
          if (hasExtension(name, '.pdf')) {
            const bytes = await readFile(path);
            if (appState.state.hasPdf) {
              await combinePdfFile(new Uint8Array(bytes), name, insertAt);
            } else {
              await loadPdfFile(new Uint8Array(bytes), name, path);
            }
          } else if (hasExtension(name, '.redline')) {
            const text = await readTextFile(path);
            const blob = new Blob([text], { type: 'application/json' });
            const file = new File([blob], name, { type: 'application/json' });
            const { project: p, pdfBytes: byt } = await importProjectFile(file);
            await loadPdfFromProject(p, byt, name, path);
          } else if (hasImageExtension(name)) {
            const bytes = await readFile(path);
            const imgFile = new File([bytes], name, { type: imageMimeFor(name) });
            await handleDroppedImage(imgFile);
          } else {
            showToast(`Unsupported file type: ${name}`, 'warn', 4000);
          }
        } catch (err) {
          // Surface failures (e.g. fs scope rejects the dropped path) instead of
          // swallowing them — a silent no-op reads as "drag-drop is broken".
          console.error('Error handling dropped file:', err);
          showToast(`Could not open: ${name}`, 'warn', 5000);
        } finally {
          hideWorking();
        }
      }).catch(console.error);

      // Show drag-over highlight on Tauri drag-enter
      listen('tauri://drag-enter', () => viewport.classList.add('drag-over')).catch(console.error);
      listen('tauri://drag-leave', () => viewport.classList.remove('drag-over')).catch(console.error);
    }).catch(console.error);
  }
}
