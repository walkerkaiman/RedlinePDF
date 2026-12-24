import { test, expect, Page } from '@playwright/test';
import path from 'path';
const fx = (n: string) => path.resolve(process.cwd(), 'tests/fixtures', n);
const D = (p: Page, e: string) => p.evaluate(`(()=>{const d=window.__REDLINE_DEBUG;return ${e}})()`) as Promise<any>;
const log = (k: string, v: any) => console.log('PROBE ' + k + ' :: ' + JSON.stringify(v));
async function open(p: Page, f: string) {
  await p.setInputFiles('#file-input-pdf', fx(f));
  await p.waitForSelector('#canvas-scroll-container', { state: 'visible' });
  await p.waitForTimeout(900);
}
async function drag(p: Page, x1: number, y1: number, x2: number, y2: number) {
  await p.mouse.move(x1, y1); await p.mouse.down();
  await p.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 });
  await p.mouse.move(x2, y2, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(150);
}
async function vp(p: Page) { return (await p.locator('#konva-container').boundingBox())!; }
async function box(p: Page, cx: number, b: { x: number; y: number }) {
  await p.click('[data-tool="box"]');
  await drag(p, b.x + cx - 60, b.y + 200, b.x + cx + 20, b.y + 260);
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).showSaveFilePicker; });
  await page.goto('/');
  page.on('pageerror', e => log('pageerror', e.message.slice(0, 160)));
});

test('P7 bad PDF preserves good document', async ({ page }) => {
  await open(page, 'test.pdf');
  const b = await vp(page); const cx = b.width / 2;
  await box(page, cx, b);
  expect(await D(page, 'd.markups')).toBe(1);
  const headBefore = await D(page, 'd.pdfHead');
  log('P7.before', { headBefore });
  await page.setInputFiles('#file-input-pdf', fx('bad.pdf'));
  await page.waitForTimeout(1200);
  log('P7.after', { head: await D(page, 'd.pdfHead'), markups: await D(page, 'd.markups'), totalPages: await D(page, 'd.totalPages') });
  expect(await D(page, 'd.pdfHead')).toBe(headBefore);
  expect(await D(page, 'd.markups')).toBe(1);
  expect(await D(page, 'd.totalPages')).toBe(1);
});

test('P14 autosave restored on reload', async ({ page }) => {
  await open(page, 'test.pdf');
  const b = await vp(page); const cx = b.width / 2;
  await box(page, cx, b);
  expect(await D(page, 'd.markups')).toBe(1);
  // scheduleAutosave debounce is 2000ms — wait for the IndexedDB write.
  await page.waitForTimeout(2600);
  await page.reload();
  await page.waitForSelector('#canvas-scroll-container', { state: 'visible' });
  await page.waitForTimeout(1200);
  log('P14.restored', { markups: await D(page, 'd.markups'), totalPages: await D(page, 'd.totalPages'), head: await D(page, 'd.pdfHead') });
  expect(await D(page, 'd.totalPages')).toBe(1);
  expect(await D(page, 'd.markups')).toBe(1);
});

test('P8 uppercase .PDF accepted', async ({ page }) => {
  await open(page, 'UPPER.PDF');
  log('P8', { totalPages: await D(page, 'd.totalPages'), head: await D(page, 'd.pdfHead') });
  expect(await D(page, 'd.totalPages')).toBe(1);
  expect(await D(page, 'd.pdfHead')).toContain('%PDF');
});
