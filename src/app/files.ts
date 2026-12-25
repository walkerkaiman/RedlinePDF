import { appState } from '../state/appState.ts';
import { showExportOptionsDialog } from '../ui/modal.ts';
import { showWorking, hideWorking, updateWorking } from '../ui/working.ts';
import { importProjectFile, saveWithFilePicker, openSaveFilePicker, writeFileHandle, triggerDownload, buildRedlinePayload } from '../storage/projectStore.ts';
import { writeFile } from '@tauri-apps/plugin-fs';
import { isTauri, openPdfFileNative, saveFileNative, openProjectFileNative, saveSnapshotToDesktop } from '../tauri/integration.ts';
import { exportRedlinedPdf } from '../export/exportPdf.ts';
import { isImageFile } from '../util/fileTypes.ts';
import { loadPdfFile, loadPdfFromProject } from './load.ts';
import { showToast } from './toast.ts';
import { handleDroppedImage, hasExtension } from './drop.ts';
import { togglePagePanel } from './pages.ts';
import { ctx } from './context.ts';

// ── File action handlers (module-level so keyboard shortcuts can call them) ───

export async function handleOpenPdf(): Promise<void> {
  if (isTauri()) {
    const result = await openPdfFileNative();
    if (result) await loadPdfFile(result.bytes, result.name, result.path);
  } else {
    document.getElementById('file-input-pdf')?.click();
  }
}

export async function handleOpenProject(): Promise<void> {
  if (isTauri()) {
    const result = await openProjectFileNative();
    if (result) {
      const { project: p, pdfBytes: b } = await importProjectFile(result.file);
      await loadPdfFromProject(p, b, result.file.name, result.path);
    }
  } else {
    document.getElementById('file-input-project')?.click();
  }
}

export async function handleSaveProject(): Promise<void> {
  if (!ctx.pdfBytes) return;
  const fileName = ctx.project.pdfFileName || 'redline';
  const suggestedName = fileName.replace(/\.pdf$/i, '') + '.redline';
  showWorking('Saving project…');
  try {
    if (isTauri()) {
      const payload = buildRedlinePayload(ctx.project, ctx.pdfBytes);
      const bytes = new TextEncoder().encode(payload);
      if (ctx.lastSavedProjectPath) {
        // Quick-save: overwrite the previously saved file without opening a picker
        await writeFile(ctx.lastSavedProjectPath, bytes);
      } else {
        const savedPath = await saveFileNative(bytes, suggestedName, 'redline', 'RedlinePDF Projects');
        if (savedPath) ctx.lastSavedProjectPath = savedPath;
      }
    } else {
      const json = buildRedlinePayload(ctx.project, ctx.pdfBytes);
      const blob = new Blob([json], { type: 'application/json' });
      await saveWithFilePicker(blob, suggestedName, 'RedlinePDF Project', {
        'application/json': ['.redline'],
      });
    }
  } finally {
    hideWorking();
  }
}

/** Force "Save As" — opens the picker regardless of lastSavedProjectPath */
export async function handleSaveProjectAs(): Promise<void> {
  ctx.lastSavedProjectPath = null;
  await handleSaveProject();
}

export async function handleSnapshot(): Promise<void> {
  if (!ctx.stageManager) return;
  showWorking('Saving snapshot…');
  try {
    // When no PDF is loaded, export the full canvas at background-image resolution.
    // Otherwise capture just the PDF viewport.
    const dataUrl = ctx.pdfBytes
      ? ctx.stageManager.captureViewportPng()
      : ctx.stageManager.captureFullPng();
    // Strip the data URL prefix and decode to bytes
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const base = (ctx.project.pdfFileName || 'snapshot').replace(/\.pdf$/i, '');
    if (isTauri()) {
      const saved = await saveSnapshotToDesktop(base, bytes);
      if (saved) {
        const fileName = saved.split(/[\\/]/).pop() ?? saved;
        showToast(`Snapshot saved: ${fileName}`, 'info', 4000);
      }
    } else {
      triggerDownload(new Blob([bytes], { type: 'image/png' }), `${base}_snapshot.png`);
    }
  } finally {
    hideWorking();
  }
}

// ── File input handlers ───────────────────────────────────────────────────────

export function setupFileInputs(): void {
  const pdfInput = document.getElementById('file-input-pdf') as HTMLInputElement;
  pdfInput.addEventListener('change', async () => {
    const file = pdfInput.files?.[0];
    if (!file) return;
    try {
      if (isImageFile(file)) {
        showWorking('Loading image…');
        await handleDroppedImage(file);
      } else if (hasExtension(file.name, '.pdf')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await loadPdfFile(bytes, file.name);
      } else {
        showToast(`Unsupported file type: ${file.name}`, 'warn', 4000);
      }
    } catch (err) {
      console.error('Error loading file:', err);
      showToast('Failed to load file.', 'warn', 4000);
    } finally {
      hideWorking();
      pdfInput.value = '';
    }
  });

  const projectInput = document.getElementById('file-input-project') as HTMLInputElement;
  projectInput.addEventListener('change', async () => {
    const file = projectInput.files?.[0];
    if (!file) return;
    const { project: p, pdfBytes: b } = await importProjectFile(file);
    await loadPdfFromProject(p, b, file.name, null);
    projectInput.value = '';
  });

  // Re-wire the open buttons to use Tauri-aware open
  document.getElementById('btn-open-pdf')?.addEventListener('click', () => void handleOpenPdf());
  document.getElementById('drop-open-btn')?.addEventListener('click', () => void handleOpenPdf());
  document.getElementById('btn-open-project')?.addEventListener('click', () => void handleOpenProject());
  document.getElementById('drop-open-project-btn')?.addEventListener('click', () => void handleOpenProject());

  // Page panel toggle
  document.getElementById('btn-page-panel')?.addEventListener('click', () => togglePagePanel());
  document.getElementById('btn-page-panel-close')?.addEventListener('click', () => {
    if (ctx.pagePanel?.isOpen()) ctx.pagePanel.setOpen(false);
  });

  document.getElementById('btn-save-project')?.addEventListener('click', () => void handleSaveProject());
  document.getElementById('btn-save-project-as')?.addEventListener('click', () => void handleSaveProjectAs());
  document.getElementById('btn-snapshot')?.addEventListener('click', () => void handleSnapshot());

  document.getElementById('btn-export-pdf')?.addEventListener('click', async () => {
    if (!ctx.pdfBytes) return;

    // Step 1 — Ask user for quality + page range. DOM modal does not consume user activation.
    const totalPages = ctx.project.pages.length;
    const currentPage = appState.state.activePageIndex;
    const exportOptions = await showExportOptionsDialog(totalPages, currentPage);
    if (!exportOptions) return; // user cancelled

    const suggestedName = ctx.project.pdfFileName.replace(/\.pdf$/i, '') + '_redline.pdf';

    // Show the working overlay now — it will stay visible through the file picker
    // (the OS dialog floats above it) and throughout rendering.
    const pageDesc = exportOptions.pageIndices
      ? `${exportOptions.pageIndices.length} page${exportOptions.pageIndices.length > 1 ? 's' : ''}`
      : `all ${totalPages} page${totalPages > 1 ? 's' : ''}`;
    showWorking('Preparing export…');

    // Step 2 — Open the native file-save picker NOW, while the transient user-
    // activation from the quality-dialog "Export" click is still valid.
    // Rendering (Step 3) can take seconds at high DPI; doing it here avoids
    // the activation window expiring before showSaveFilePicker is called.
    let fileHandle: FileSystemFileHandle | null = null;
    if (!isTauri()) {
      fileHandle = await openSaveFilePicker(suggestedName, 'PDF Files', { 'application/pdf': ['.pdf'] });
      // null + API present → user cancelled the picker
      if (fileHandle === null && 'showSaveFilePicker' in window) { hideWorking(); return; }
    }

    // Step 3 — Render.
    const btn = document.getElementById('btn-export-pdf') as HTMLButtonElement;
    btn.disabled = true;
    updateWorking(`Rendering ${pageDesc} at ${exportOptions.dpi} DPI…`);
    try {
      if (!ctx.pdfRenderer) throw new Error('No PDF loaded');
      const outputBytes = await exportRedlinedPdf(
        ctx.project, ctx.pdfBytes, ctx.pdfRenderer, exportOptions.scale, exportOptions.pageIndices,
      );
      updateWorking('Saving file…');
      if (isTauri()) {
        await saveFileNative(outputBytes, suggestedName, 'pdf', 'PDF Files');
      } else if (fileHandle) {
        const blob = new Blob([outputBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
        await writeFileHandle(fileHandle, blob);
      } else {
        // Fallback for browsers without File System Access API.
        const blob = new Blob([outputBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
        triggerDownload(blob, suggestedName);
      }
    } finally {
      btn.disabled = false;
      btn.querySelector('span')!.textContent = 'Export PDF';
      hideWorking();
    }
  });
}
