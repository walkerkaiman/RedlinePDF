import { appState } from '../state/appState.ts';
import { initToolbar } from '../ui/toolbar.ts';
import { initPropertiesPanel } from '../ui/properties.ts';
import { loadAutosave } from '../storage/projectStore.ts';
import { setupDragDrop } from './drop.ts';
import { setupFileInputs } from './files.ts';
import { setupKeyboardShortcuts, setupStateListeners } from './wiring.ts';
import { setupRecentMenus } from './recent.ts';
import { loadPdfFromProject } from './load.ts';

// ── Bootstrap ─────────────────────────────────────────────────────────────────

export async function init(): Promise<void> {
  initToolbar();
  initPropertiesPanel();
  setupDragDrop();
  setupFileInputs();
  setupKeyboardShortcuts();
  setupStateListeners();
  setupRecentMenus();

  // Select tool is default
  appState.setTool('select');

  // Restore autosave on boot (best-effort). Deliberately no beforeunload
  // clear: a reload is a clean exit and would delete the slot before boot
  // can restore it.
  try {
    const saved = await loadAutosave();
    if (saved) {
      await loadPdfFromProject(saved.project, saved.pdfBytes, saved.project.pdfFileName, null);
    }
  } catch (err) {
    console.error('Autosave restore failed:', err);
  }
}
