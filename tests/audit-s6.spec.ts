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

// Recorded on the pre-extraction build (main.ts at 6fd1488, WebKit + Chromium agree).
// Clock and RNG are pinned so ids are stable. If an INTENDED behaviour change moves
// this, re-record from the printed snapshot and say why in the commit.
const S6_BASELINE_HASH = '3f23bfaf3142f02b54fe65bf75ccab33a9b34cac06f487dab7e25cc748c56e10';

test('S6 byte-identity probe: scripted draw+count+undo+redo matches pre-extraction snapshot', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-02T03:04:05Z'));
  await page.addInitScript(() => {
    let s = 12345;
    Math.random = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  });
  await page.goto('/');
  await page.setInputFiles('#file-input-pdf', fx('test.pdf'));
  await page.waitForSelector('#canvas-scroll-container', { state: 'visible' });
  await page.waitForTimeout(900);
  const b = (await page.locator('#konva-container').boundingBox())!;
  await page.click('[data-tool="box"]');
  await page.mouse.move(b.x + 400, b.y + 200); await page.mouse.down();
  await page.mouse.move(b.x + 480, b.y + 260, { steps: 4 }); await page.mouse.up();
  await expect.poll(() => D(page, 'd.markupTypes')).toEqual(['box']);
  await page.click('[data-tool="count"]');
  await page.mouse.click(b.x + 500, b.y + 300);
  await expect.poll(() => D(page, 'd.markupTypes')).toEqual(['box', 'count-legend', 'count']);
  const state = () => D(page, `JSON.stringify({ totalPages: d.totalPages, markups: d.currentMarkups, categories: d.allCountCategories,
    selectedIds: d.selectedIds, rendered: d.renderedNodeIds, stagePos: d.stagePos,
    undo: !document.getElementById('btn-undo').disabled, redo: !document.getElementById('btn-redo').disabled })`);
  const snaps = [await state()];
  await page.click('#btn-undo'); await page.waitForTimeout(200); snaps.push(await state());
  await page.click('#btn-undo'); await page.waitForTimeout(200); snaps.push(await state());
  await page.click('#btn-redo'); await page.waitForTimeout(200); snaps.push(await state());
  const hash = crypto.createHash('sha256').update(snaps.join('\n')).digest('hex');
  expect(hash, snaps.join('\n')).toBe(S6_BASELINE_HASH);
});
