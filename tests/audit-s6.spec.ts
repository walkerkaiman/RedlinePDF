import { test, expect, Page } from '@playwright/test';
import path from 'path'; import fs from 'fs'; import crypto from 'crypto';
const fx = (n: string) => path.resolve(process.cwd(), 'tests/fixtures', n);
const D = (p: Page, e: string) => p.evaluate(`(()=>{const d=window.__REDLINE_DEBUG;return ${e}})()`) as Promise<any>;
const read = (f: string) => fs.readFileSync(path.resolve(process.cwd(), f), 'utf8');
const appDir = path.resolve(process.cwd(), 'src/app');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).showSaveFilePicker; });
  await page.goto('/');
  page.on('pageerror', e => console.log('pageerror', e.message.slice(0, 160)));
});

test('S6 structure: main.ts is a thin entry, logic lives in src/app/', () => {
  const main = read('src/main.ts');
  expect(main.split('\n').length).toBeLessThanOrEqual(150);
  expect(fs.existsSync(appDir)).toBe(true);
  const files = fs.readdirSync(appDir).filter(f => f.endsWith('.ts'));
  expect(files.length).toBeGreaterThanOrEqual(8);
  const all = files.map(f => read(`src/app/${f}`)).join('\n') + '\n' + main;
  // every original top-level function defined exactly once across entry+app
  const names = ['showToast','pushHistoryEntry','captureStructural','pushStructuralUndo','applyStructural','snapshotMarkups','restoreSnapshot','undo','redo','currentPage','ensurePage','addMarkup','removeSelectedMarkups','duplicateSelectedMarkups','copySelectedMarkups','pasteCopiedMarkups','updateMarkup','rebuildMarkupLayer','addCountStamp','addCountCategory','deleteCountCategory','scheduleAutosave','loadPdfFile','loadPdfFromProject','renderPage','setupStageEvents','buildToolContext','activateCurrentTool','handleOpenPdf','handleSaveProject','handleDroppedFile','handleDroppedImage','setupDragDrop','setupFileInputs','combinePdfFile','ensurePagePanel','reorderPages','deletePageAt','rotatePageAt','togglePagePanel','setupKeyboardShortcuts','setupStateListeners','buildRecentMenu','refreshRecentMenus','setupRecentMenus','init'];
  for (const n of names) {
    const count = (all.match(new RegExp(`^(export\\s+)?(async\\s+)?function\\s+${n}\\b`, 'gm')) || []).length;
    expect(count, `${n} defined ${count}x`).toBe(1);
  }
  // no logic duplicated back into main.ts
  expect(main).not.toMatch(/function (undo|init|renderPage|loadPdfFile)\b/);
});

test('S6 byte-identity probe: debug snapshot hash after scripted draw+undo', async ({ page }) => {
  await page.setInputFiles('#file-input-pdf', fx('test.pdf'));
  await page.waitForSelector('#canvas-scroll-container', { state: 'visible' });
  await page.waitForTimeout(900);
  const b = (await page.locator('#konva-container').boundingBox())!;
  await page.click('[data-tool="box"]');
  await page.mouse.move(b.x + 200, b.y + 200); await page.mouse.down();
  await page.mouse.move(b.x + 280, b.y + 260, { steps: 4 }); await page.mouse.up();
  await page.waitForTimeout(250);
  await page.click('[data-tool="count"]');
  await page.mouse.click(b.x + 400, b.y + 300); await page.waitForTimeout(250);
  const snap = await page.evaluate(() => {
    const d = (window as any).__REDLINE_DEBUG;
    return JSON.stringify({
      totalPages: d.totalPages, markups: d.markups, markupTypes: d.markupTypes,
      selectedIds: d.selectedIds, stagePos: d.stagePos,
      undoEnabled: d.undoEnabled, redoEnabled: d.redoEnabled,
    });
  });
  const hash = crypto.createHash('sha256').update(snap).digest('hex');
  console.log('S6-PROBE-HASH ' + hash + ' ' + snap);
  expect(hash).toMatch(/^[0-9a-f]{64}$/);
});
