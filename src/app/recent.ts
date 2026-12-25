import { importProjectFile, getCachedRecentFile } from '../storage/projectStore.ts';
import { isTauri, openRecentPdfNative, openRecentProjectNative } from '../tauri/integration.ts';
import { getRecentPdfs, getRecentProjects, removeRecentPdf, removeRecentProject } from '../storage/recentFiles.ts';
import { loadPdfFile, loadPdfFromProject } from './load.ts';
import { showToast } from './toast.ts';
import { handleOpenPdf, handleOpenProject } from './files.ts';

// ── Bootstrap ─────────────────────────────────────────────────────────────────

// ── Recent files menus ────────────────────────────────────────────────────────

export function formatRelativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const min  = Math.floor(diff / 60_000);
  const hr   = Math.floor(diff / 3_600_000);
  const day  = Math.floor(diff / 86_400_000);
  if (min < 1)   return 'just now';
  if (min < 60)  return `${min}m ago`;
  if (hr  < 24)  return `${hr}h ago`;
  if (day < 7)   return `${day}d ago`;
  return new Date(ms).toLocaleDateString();
}

export function buildRecentMenu(
  menuEl: HTMLElement,
  entries: import('../storage/recentFiles.ts').RecentEntry[],
  onOpen: (entry: import('../storage/recentFiles.ts').RecentEntry) => void,
  emptyLabel: string,
): void {
  menuEl.innerHTML = '';
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tb-recent-empty';
    empty.textContent = emptyLabel;
    menuEl.appendChild(empty);
    return;
  }
  const header = document.createElement('div');
  header.className = 'tb-recent-header';
  header.textContent = 'Recent';
  menuEl.appendChild(header);
  entries.forEach(entry => {
    const item = document.createElement('div');
    item.className = 'tb-recent-item';
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '0');
    const name = document.createElement('div');
    name.className = 'tb-recent-item-name';
    name.textContent = entry.name;
    name.title = entry.path ?? entry.name;
    const meta = document.createElement('div');
    meta.className = 'tb-recent-item-meta';
    meta.textContent = entry.path
      ? entry.path + '  ·  ' + formatRelativeTime(entry.openedAt)
      : formatRelativeTime(entry.openedAt);
    item.appendChild(name);
    item.appendChild(meta);
    item.addEventListener('click', () => onOpen(entry));
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') onOpen(entry); });
    menuEl.appendChild(item);
  });
}

export function refreshRecentMenus(): void {
  const pdfMenu = document.getElementById('recent-pdf-menu');
  const projMenu = document.getElementById('recent-project-menu');
  if (pdfMenu) {
    buildRecentMenu(pdfMenu, getRecentPdfs(), async (entry) => {
      if (isTauri() && entry.path) {
        // Tauri: read from OS path
        const result = await openRecentPdfNative(entry.path);
        if (result) {
          await loadPdfFile(result.bytes, result.name, entry.path);
        } else {
          removeRecentPdf(entry.path, entry.name);
          refreshRecentMenus();
          showToast(`File not found: ${entry.name}`, 'warn', 4000);
        }
      } else if (entry.cacheKey) {
        // Browser: load from IndexedDB cache
        const bytes = await getCachedRecentFile(entry.cacheKey);
        if (bytes) {
          await loadPdfFile(bytes, entry.name, null);
        } else {
          removeRecentPdf(null, entry.name);
          refreshRecentMenus();
          showToast(`Cached file expired: ${entry.name}`, 'warn', 4000);
        }
      } else {
        handleOpenPdf();
      }
    }, 'No recent PDFs');
  }
  if (projMenu) {
    buildRecentMenu(projMenu, getRecentProjects(), async (entry) => {
      if (isTauri() && entry.path) {
        // Tauri: read from OS path
        const file = await openRecentProjectNative(entry.path);
        if (file) {
          const { project: p, pdfBytes: b } = await importProjectFile(file);
          await loadPdfFromProject(p, b, entry.name, entry.path);
        } else {
          removeRecentProject(entry.path, entry.name);
          refreshRecentMenus();
          showToast(`File not found: ${entry.name}`, 'warn', 4000);
        }
      } else if (entry.cacheKey) {
        // Browser: load from IndexedDB cache
        const bytes = await getCachedRecentFile(entry.cacheKey);
        if (bytes) {
          const text = new TextDecoder().decode(bytes);
          const blob = new Blob([text], { type: 'application/json' });
          const file = new File([blob], entry.name, { type: 'application/json' });
          const { project: p, pdfBytes: b } = await importProjectFile(file);
          await loadPdfFromProject(p, b, entry.name, null);
        } else {
          removeRecentProject(null, entry.name);
          refreshRecentMenus();
          showToast(`Cached file expired: ${entry.name}`, 'warn', 4000);
        }
      } else {
        handleOpenProject();
      }
    }, 'No recent projects');
  }
}

export function setupRecentMenus(): void {
  refreshRecentMenus();

  // JS-driven hover: use a hide-delay so the cursor can travel from the button
  // to the fixed-position menu without the menu disappearing in between.
  (['wrap-open-pdf', 'wrap-open-project'] as const).forEach(wrapperId => {
    const menuId = wrapperId === 'wrap-open-pdf' ? 'recent-pdf-menu' : 'recent-project-menu';
    const wrap = document.getElementById(wrapperId);
    const menu = document.getElementById(menuId);
    if (!wrap || !menu) return;

    let hideTimer: ReturnType<typeof setTimeout> | null = null;

    const showMenu = () => {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
      // Only show if there are items (menu is non-empty)
      if (!menu.firstChild) return;
      const rect = wrap.getBoundingClientRect();
      menu.style.top  = `${rect.bottom + 2}px`;
      menu.style.left = `${rect.left}px`;
      menu.classList.add('tb-recent-visible');
    };

    const scheduleHide = () => {
      hideTimer = setTimeout(() => {
        menu.classList.remove('tb-recent-visible');
        hideTimer = null;
      }, 120);
    };

    wrap.addEventListener('mouseenter', showMenu);
    wrap.addEventListener('mouseleave', scheduleHide);
    menu.addEventListener('mouseenter', () => {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    });
    menu.addEventListener('mouseleave', scheduleHide);
  });
}
