import { test, expect, Page } from '@playwright/test';
import path from 'path';
const fx = (n: string) => path.resolve(process.cwd(), 'tests/fixtures', n);
const D = (p: Page, e: string) => p.evaluate(`(()=>{const d=window.__REDLINE_DEBUG;return ${e}})()`) as Promise<any>;
async function open(p: Page, f = 'test.pdf') {
  await p.setInputFiles('#file-input-pdf', fx(f));
  await p.waitForSelector('#canvas-scroll-container', { state: 'visible' });
  await p.waitForTimeout(900);
}
async function vp(p: Page) { return (await p.locator('#konva-container').boundingBox())!; }
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).showSaveFilePicker; });
  await page.goto('/');
  page.on('pageerror', e => console.log('pageerror', e.message.slice(0, 160)));
});

test('D10 zoom keeps container centre on same page point', async ({ page }) => {
  await open(page);
  const before = await D(page, 'd.stagePos');
  console.log('zoom before', before);
  expect(before).toBeTruthy();
  await page.keyboard.press('+');
  await page.waitForTimeout(600);
  const after = await D(page, 'd.stagePos');
  console.log('zoom after', after);
  expect(after.scale).toBeCloseTo(before.scale * 1.25, 4);
  const centreBefore = { x: (before.w / 2 - before.x) / before.scale, y: (before.h / 2 - before.y) / before.scale };
  const centreAfter = { x: (after.w / 2 - after.x) / after.scale, y: (after.h / 2 - after.y) / after.scale };
  expect(centreAfter.x).toBeCloseTo(centreBefore.x, 1);
  expect(centreAfter.y).toBeCloseTo(centreBefore.y, 1);
});

test('D9 rubber-band selects markup inside dragged rect only', async ({ page }) => {
  await open(page);
  const b = await vp(page); const cx = b.x + b.width / 2;
  // Draw two boxes: one at y 180-240, one at y 420-480 (screen coords)
  for (const y of [180, 420]) {
    await page.click('[data-tool="box"]');
    await page.mouse.move(cx - 60, b.y + y); await page.mouse.down();
    await page.mouse.move(cx + 20, b.y + y + 60, { steps: 4 }); await page.mouse.up();
    await page.waitForTimeout(200);
  }
  expect((await D(page, 'd.markups'))).toBe(2);
  await page.click('[data-tool="select"]');
  // Drag empty area covering only the first box
  await page.mouse.move(cx - 100, b.y + 150); await page.mouse.down();
  await page.mouse.move(cx + 60, b.y + 270, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(300);
  const ids = await D(page, 'd.selectedIds');
  console.log('rubber-band selected', ids);
  expect(ids.length).toBe(1);
});

test('D9 middle-mouse drag pans stage', async ({ page }) => {
  await open(page);
  const b = await vp(page);
  const before = await D(page, 'd.stagePos');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2 + 40, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  await page.waitForTimeout(200);
  const after = await D(page, 'd.stagePos');
  console.log('pan', before, after);
  expect(after.x - before.x).toBeCloseTo(80, 0);
  expect(after.y - before.y).toBeCloseTo(40, 0);
});
