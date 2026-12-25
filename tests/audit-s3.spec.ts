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
async function vp(p: Page) { return (await p.locator('#konva-container').boundingBox())!; }
async function countClick(p: Page, cx: number, y: number) {
  const b = await vp(p);
  await p.click('[data-tool="count"]');
  await p.mouse.click(b.x + cx, b.y + y);
  await p.waitForTimeout(250);
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).showSaveFilePicker; });
  await page.goto('/');
  page.on('pageerror', e => log('pageerror', e.message.slice(0, 160)));
});

test('P9 count stamp uses active category symbol and colour', async ({ page }) => {
  await open(page, 'test.pdf');
  const b = await vp(page); const cx = b.width / 2;
  await countClick(page, cx, 300); // seeds first category (circle / #e63946)
  expect(await D(page, 'd.markupTypes')).toContain('count');
  // Change the category's symbol + colour through the properties panel.
  await page.locator('.count-symbol-select').first().selectOption('square');
  await page.locator('.count-color-swatch').first().fill('#ff9800');
  await page.waitForTimeout(200);
  await countClick(page, cx, 400);
  const stamps = await D(page, 'd.currentMarkups.filter(m=>m.type==="count")');
  log('P9.stamps', stamps);
  expect(stamps.length).toBe(2);
  // Second stamp must carry the category's symbol/colour, not hardcoded circle/#3b82f6.
  expect(stamps[1].symbol).toBe('square');
  expect(stamps[1].color).toBe('#ff9800');
  expect(stamps[1].style.strokeColor).toBe('#ff9800');
});

test('P9 page 2 count stamp gets its own page-local category', async ({ page }) => {
  await open(page, 'test-3page.pdf');
  const b = await vp(page); const cx = b.width / 2;
  await countClick(page, cx, 300); // seeds a category on page 1
  expect((await D(page, 'd.allCountCategories[0]')).length).toBe(1);
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur?.(); });
  await page.keyboard.press('ArrowRight'); // navigate to page 2
  await page.waitForTimeout(900);
  expect(await D(page, 'd.pageIndex')).toBe(1);
  await countClick(page, cx, 300);
  const cats2 = await D(page, 'd.allCountCategories[1]');
  const stamps = await D(page, 'd.currentMarkups.filter(m=>m.type==="count")');
  log('P9.page2', { cats2, stamps });
  expect(cats2.length).toBe(1);
  expect(stamps.length).toBe(1);
  expect(cats2.map((c: any) => c.id)).toContain(stamps[0].categoryId);
  // Stamp colour must be the page-2 category's colour, not the hardcoded #3b82f6.
  expect(stamps[0].color).toBe(cats2[0].color);
  expect(stamps[0].symbol).toBe(cats2[0].symbol);
  // Page 1 category untouched.
  expect((await D(page, 'd.allCountCategories[0]')).length).toBe(1);
});

test('P13 rotate +90 remaps box markup coords', async ({ page }) => {
  await open(page, 'test.pdf');
  const b = await vp(page); const cx = b.width / 2;
  await page.click('[data-tool="box"]');
  await page.mouse.move(b.x + cx - 60, b.y + 200); await page.mouse.down();
  await page.mouse.move(b.x + cx + 20, b.y + 260, { steps: 4 }); await page.mouse.up();
  await page.waitForTimeout(200);
  const before = (await D(page, 'd.currentMarkups'))[0];
  const size = await D(page, 'd.pageSize');
  log('P13.before', { before, size });
  expect(before.type).toBe('box');
  await D(page, 'd.rotatePage(0)');
  await page.waitForTimeout(900);
  const after = (await D(page, 'd.currentMarkups'))[0];
  log('P13.after', after);
  // +90° clockwise in PDF (bottom-left) space: (x,y) -> (y, W - x) for a
  // point; a bottom-left rect (x,y,w,h) -> (y, W - x - w, h, w).
  expect(after.x).toBeCloseTo(before.y, 3);
  expect(after.y).toBeCloseTo(size.widthPts - before.x - before.width, 3);
  expect(after.width).toBeCloseTo(before.height, 3);
  expect(after.height).toBeCloseTo(before.width, 3);
});
