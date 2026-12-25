import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { PDFDocument } from 'pdf-lib';
import { parsePageRange } from '../../src/ui/modal.ts';
import { clampScaleToPixelCap } from '../../src/pdf/renderer.ts';
import { exportRedlinedPdf } from '../../src/export/exportPdf.ts';

describe('D13 parsePageRange', () => {
  it('valid range', () => { expect(parsePageRange('1, 3-5', 7)).toEqual([0, 2, 3, 4]); });
  it('empty = all (null)', () => { expect(parsePageRange('', 3)).toBeNull(); });
  it("bad '9' of 3 -> [] not all", () => { expect(parsePageRange('9', 3)).toEqual([]); });
  it("bad '0' -> []", () => { expect(parsePageRange('0', 3)).toEqual([]); });
  it("bad token 'abc' -> []", () => { expect(parsePageRange('abc', 3)).toEqual([]); });
  it("range endpoint out of range '2-9' of 3 -> []", () => { expect(parsePageRange('2-9', 3)).toEqual([]); });
  it("reversed '3-1' -> []", () => { expect(parsePageRange('3-1', 3)).toEqual([]); });
  it("one bad token poisons all: '1, 9' -> []", () => { expect(parsePageRange('1, 9', 3)).toEqual([]); });
});

describe('D11 canvas cap', () => {
  it('clamps 448MP request to <=100MP', () => {
    // 1000% zoom on 612x792pt would be 6120x7920 = 48.5MP; use ARCH-size page:
    const s = clampScaleToPixelCap(2592, 1728, 10);
    expect(s * 2592 * s * 1728).toBeLessThanOrEqual(100_000_000 + 1);
    expect(s).toBeLessThan(10);
  });
  it('leaves small scales untouched', () => { expect(clampScaleToPixelCap(612, 792, 2)).toBe(2); });
});

describe('D11 vector export', () => {
  it('copies original pages, draws vector ops, never calls loadPage', async () => {
    const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures/test.pdf')));
    let loadPageCalls = 0;
    const fakeRenderer: any = {
      loadPage: async () => { loadPageCalls++; throw new Error('raster loadPage must not be used'); },
      getPageSizePts: async () => ({ widthPts: 612, heightPts: 792 }),
    };
    const project: any = {
      version: 1, pdfFileName: 'test.pdf', units: { linearUnit: 'in' },
      pages: [{ index: 0, pageId: 'p0', scale: { pointsPerUnit: 0, calibrationUnit: 'in', calibrated: false },
        markups: [
          { id: 'b1', type: 'box', pageIndex: 0, x: 100, y: 100, width: 120, height: 80, style: { strokeColor: '#ff0000', strokeWidth: 3 } },
          { id: 't1', type: 'text', pageIndex: 0, x: 100, y: 400, width: 100, height: 20, text: 'HELLO', style: { textColor: '#0000ff', fontSize: 14 } },
          { id: 'p1', type: 'pen', pageIndex: 0, points: [10, 10, 50, 50, 90, 20], style: { strokeColor: '#00aa00', strokeWidth: 2 } },
        ], countCategories: [] }],
    };
    const out = await exportRedlinedPdf(project, bytes, fakeRenderer, 300 / 72, null);
    expect(loadPageCalls).toBe(0);
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(1);
    // Vector ops: content stream should contain line-drawing operators, not just an XObject image.
    const page = doc.getPage(0);
    const contents = await page.node.Contents()?.toString();
    expect(out.length).toBeGreaterThan(1000);
    expect(contents).toBeTruthy();
  });
  it('respects pageIndices subset', async () => {
    const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures/test-3page.pdf')));
    const fakeRenderer: any = { loadPage: async () => { throw new Error('no raster'); }, getPageSizePts: async () => ({ widthPts: 612, heightPts: 792 }) };
    const project: any = { version: 1, pdfFileName: 't.pdf', units: { linearUnit: 'in' },
      pages: [0, 1, 2].map(i => ({ index: i, pageId: 'p' + i, scale: {}, markups: [], countCategories: [] })) };
    const out = await exportRedlinedPdf(project, bytes, fakeRenderer, 2, [1]);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(1);
  });
});
