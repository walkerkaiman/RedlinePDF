# Plan: RedlinePDF CLI + JSON output + batch/stale tooling (PDFCraft lessons)

## Goal

Give RedlinePDF a first-class headless CLI (`cli/redline.mjs`) with `export` and `batch` subcommands, JSON stdout, loud errors, and a `--verify` self-check — so an agent (or script) can re-export `.redline` projects without driving the GUI, the way `pdfcraft-cli` made the fill-slip PDF job automatable.

## Current context / assumptions

- Repo: `~/Documents/Software-Repos/RedlinePDF`. Tauri v2 app; frontend = vanilla TS + Konva + pdfjs-dist + pdf-lib; Tauri backend is a thin shim (`src-tauri/src/lib.rs` ~400 B). All app logic is browser TS.
- Export logic: `src/export/exportPdf.ts` → `exportRedlinedPdf(project, originalPdfBytes, pdfRenderer, exportScale = desiredDPI/72, pageIndices)`. Strategy (read 2026-11-18): **every** page is raster-composited (pdfjs render + Konva overlay → image page in a fresh `PDFDocument`). It logs per page: `[EXPORT] Page {index}: {count} markups` (line 38).
- GUI-only export path today: user clicks `#btn-export-pdf` (index.html:40), picks DPI in a dynamic modal (`#modal-body`, confirm = `#modal-ok`, index.html:272), and Chromium saves via `showSaveFilePicker` or falls back to `triggerDownload` (src/main.ts:1505). Suggested filename: `<pdfFileName minus .pdf>_redline.pdf` (src/main.ts:1467).
- `.redline` format: JSON `{version:1, project:{pdfFileName, pages:[{index,pageId,sourceFile,scale,markups,countCategories}]}, pdfBase64}`. Self-contained when `pdfBase64` present. Fixture: `tests/fixtures/scaled-project.redline` (test-3page.pdf, 3 pages, **0 markups**, pdfBase64 len 2064).
- Test harnesses (do not mix): `npx vitest run` → jsdom unit tests, include `src/**/*.test.ts` + `tests/unit/**/*.test.ts` (vitest.config.ts). `npx playwright test -c playwright.desktop.config.ts` → `tests/*.spec.ts`, real Chromium, webServer `npm run preview -- --port 4173 --strictPort`, `reuseExistingServer: true`.
- Deps available: `playwright` (devDep), `pdftoppm` at `/usr/bin/pdftoppm`. Node stdlib only in the CLI (no new deps — YAGNI).
- Verified: `scripts/reexport-redline.mjs` **was never committed** (`git log -S reexport` empty) — the Hermes skill referencing it is stale. We build the successor from scratch; skill fix is S4.
- Markup schema (src/model/document.ts): `BaseMarkup {id, type, pageIndex, style: Partial<StrokeStyle&FillStyle&TextStyle>}`; `PenMarkup {type:'pen', points:number[]}` flat coords in PDF pts, bottom-left origin.
- Baseline before touching anything: `npm run build && npx tsc && npx vitest run && npx playwright test -c playwright.desktop.config.ts` → build clean, tsc clean, 4 vitest files green, ~44 e2e specs green.

## Architecture

The CLI never re-implements export math. `cli/redline.mjs` (Node ESM, stdlib + `playwright`) boots the already-built web app (`vite preview` on :4173), loads the `.redline` via the real UI input `#file-input-project`, kills `showSaveFilePicker` via `addInitScript` so the app's own `triggerDownload` fallback fires, captures the PDF as a Playwright download, and prints one JSON object to stdout. Verification is three-layer: markup counts from `[EXPORT]` console lines vs the project file, page count from pdfinfo-style byte parse, and per-page red-pixel fraction via `pdftoppm` + PNG byte scan. Errors are JSON on stderr with exit codes (2 usage, 3 missing file, 4 harness, 5 verify mismatch) — the PDFCraft sandbox lesson: never a silent no-op.

```
cli/redline.mjs     — argv parse, dispatch, exit codes, JSON out
cli/args.mjs        — pure parse (unit-testable, no imports of playwright)
cli/stale.mjs       — pure stale-scan (unit-testable)
cli/harness.mjs     — playwright browser session (exportPage())
tests/unit/cli-args.test.ts, tests/unit/stale.test.ts   — vitest
tests/cli-export.spec.ts                                 — playwright, runs the CLI as a child process
```

## Slice 1 — args parser + CLI skeleton

### T1.1 RED: unit-test the parser
Create `tests/unit/cli-args.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { parseCli } from '../../cli/args.mjs';

describe('parseCli', () => {
  it('parses export positional + flags', () => {
    const r = parseCli(['export', 'a.redline', 'out.pdf', '--dpi', '150', '--pages', '1,3', '--verify']);
    expect(r).toEqual({ cmd: 'export', input: 'a.redline', output: 'out.pdf', dpi: 150, pages: [0, 2], verify: true });
  });
  it('--pages all → null', () => {
    expect(parseCli(['export', 'a.redline', 'o.pdf', '--pages', 'all']).pages).toBeNull();
  });
  it('rejects bad dpi with CliUsageError', () => {
    expect(() => parseCli(['export', 'a.redline', 'o.pdf', '--dpi', '0'])).toThrow(/dpi must be 36-600/);
  });
  it('rejects unknown command', () => {
    expect(() => parseCli(['frobnicate'])).toThrow(/unknown command/);
  });
});
```

Run: `npx vitest run tests/unit/cli-args.test.ts` → expect **fail** `Cannot find module '../../cli/args.mjs'`.

### T1.2 GREEN: implement the parser
Create `cli/args.mjs`:

```js
import { parseArgs } from 'node:util';

export class CliUsageError extends Error { constructor(m) { super(m); this.code = 2; } }

export function parseCli(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'export') {
    const { values, positionals } = parseArgs({
      args: rest, allowPositionals: true,
      options: { dpi: { type: 'string' }, pages: { type: 'string' }, verify: { type: 'boolean', default: false } },
    });
    if (positionals.length !== 2) throw new CliUsageError('usage: redline export <in.redline> <out.pdf> [--dpi N] [--pages all|1,3] [--verify]');
    const dpi = values.dpi === undefined ? 150 : Number(values.dpi);
    if (!(dpi >= 36 && dpi <= 600)) throw new CliUsageError('dpi must be 36-600');
    let pages = null;
    if (values.pages && values.pages !== 'all') {
      pages = values.pages.split(',').map(s => {
        const n = Number(s);
        if (!Number.isInteger(n) || n < 1) throw new CliUsageError(`bad --pages entry: ${s} (1-based)`);
        return n - 1; // UI/export use 0-based indices
      });
    }
    return { cmd, input: positionals[0], output: positionals[1], dpi, pages, verify: !!values.verify };
  }
  if (cmd === 'batch') {
    const { values } = parseArgs({ args: rest, options: { root: { type: 'string', default: '.' }, fix: { type: 'boolean', default: false } } });
    return { cmd, root: values.root, fix: !!values.fix };
  }
  throw new CliUsageError(`unknown command: ${cmd ?? '(none)'} — expected export|batch`);
}
```

Run same command → expect **4 passed**. Commit: `git add cli/args.mjs tests/unit/cli-args.test.ts && git commit -m "cli: arg parser with usage errors (exit-code contract)"`.

### T1.3 Fixture with real markups
`tests/fixtures/scaled-project.redline` has 0 markups, so `--verify` red-pixel checks need one with a stroke. Create it deterministically:

```bash
node -e "
const fs=require('fs');
const o=JSON.parse(fs.readFileSync('tests/fixtures/scaled-project.redline','utf8'));
o.project.pages[0].markups.push({
  id:'fixture_pen1', type:'pen', pageIndex:0,
  style:{stroke:'#ff0000', strokeWidth:4},
  points:[72,72,72,200,200,200,200,72,72,72]   // ~2-inch red box, PDF pts bottom-left
});
fs.writeFileSync('tests/fixtures/marked-project.redline', JSON.stringify(o));
"
```

Verify: `node -e "console.log(JSON.parse(require('fs').readFileSync('tests/fixtures/marked-project.redline','utf8')).project.pages[0].markups.length)"` → `1`. Commit.

### T1.4 Harness module
Create `cli/harness.mjs` (adapted from the proven re-export recipe in the `redlinepdf-app` skill; that script lives nowhere — this is its replacement):

```js
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const URL_ = 'http://localhost:4173/';

export async function ensurePreview() {
  try { await fetch(URL_, { method: 'HEAD' }); return null; } catch {}
  const p = spawn('npm', ['run', 'preview', '--', '--port', '4173', '--strictPort'], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { await fetch(URL_, { method: 'HEAD' }); return p; } catch { await new Promise(r => setTimeout(r, 500)); } }
  p.kill(); throw new Error('preview server never came up on :4173 (run: npm run build)');
}

export async function exportViaUi(redlinePath, { dpi, pages }) {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ acceptDownloads: true });
    await ctx.addInitScript(() => { delete window.showSaveFilePicker; });
    const page = await ctx.newPage();
    const exportLines = [];
    page.on('console', m => { const t = m.text(); if (t.startsWith('[EXPORT]')) exportLines.push(t); });
    await page.goto(URL_, { waitUntil: 'load' });
    await page.setInputFiles('#file-input-project', redlinePath);
    await page.waitForSelector('.konvajs-content canvas');          // project loaded
    await page.click('#btn-export-pdf');
    await page.waitForSelector('#modal-ok');
    const dpiInput = await page.$('#modal-body input[type=number]');
    if (dpiInput) await dpiInput.fill(String(dpi));                 // modal default is 150
    if (pages) {                                                   // page picker: fill UI ids discovered in T1.5 step A
      await page.fill('#export-pages', pages.map(p => p + 1).join(','));
    }
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#modal-ok')]);
    const bytes = await dl.screenshot === undefined ? (await dl.createReadStream() && null) : null;
    const stream = await dl.createReadStream();
    const chunks = []; for await (const c of stream) chunks.push(c);
    return { bytes: Buffer.concat(chunks), suggestedName: dl.suggestedFilename(), exportLines };
  } finally { await browser.close(); }
}
```

(If `#export-pages` does not exist after T1.5 step A, delete that block and note page-selection is modal-unsupported; `--pages` then returns `CliUsageError('page selection unsupported by current export modal')` — loud, not silent.)

### T1.5 Discover the modal's DPI + page inputs before wiring
Run: `grep -n "modal-body" -A0 src/main.ts | head` and read `openExportDialog` (search `btn-export-pdf` listener in `src/main.ts`). Record in a comment at top of `cli/harness.mjs` the exact input ids/selectors for DPI and page range with their default values. Expected: DPI numeric input and (maybe) a page-range input. Adjust `exportViaUi` selectors to the discovered ids. Verify by running the CLI (T1.6) and checking `suggestedName` ends `_redline.pdf`.

### T1.6 CLI entrypoint
Create `cli/redline.mjs`:

```js
#!/usr/bin/env node
import { parseCli, CliUsageError } from './args.mjs';
import { ensurePreview, exportViaUi } from './harness.mjs';
import fs from 'node:fs'; import path from 'node:path';

const fail = (code, msg, extra) => { process.stderr.write(JSON.stringify({ ok: false, error: msg, ...extra }) + '\n'); process.exit(code); };

try {
  const opts = parseCli(process.argv.slice(2));
  if (opts.cmd !== 'export') fail(2, 'batch not wired yet (Slice 3)');
  if (!fs.existsSync(opts.input)) fail(3, `input not found: ${opts.input}`, { path: path.resolve(opts.input) });
  if (!fs.existsSync('dist/index.html')) fail(4, 'app not built — run: npm run build');
  const srv = await ensurePreview();
  const { bytes, suggestedName, exportLines } = await exportViaUi(opts.input, opts);
  fs.mkdirSync(path.dirname(path.resolve(opts.output)), { recursive: true });
  fs.writeFileSync(opts.output, bytes);
  const counts = exportLines.map(l => { const m = l.match(/Page (\d+): (\d+) markups/); return { page: +m[1], markups: +m[2] }; });
  const report = { ok: true, out: path.resolve(opts.output), bytes: bytes.length, suggestedName, pages: counts };
  if (opts.verify) report.verify = await verify(opts, bytes, counts);
  process.stdout.write(JSON.stringify(report) + '\n');
  if (opts.verify && report.verify !== true && report.verify.ok === false) process.exit(5);
} catch (e) {
  fail(e.code ?? 4, e.message);
} finally { /* preview child left running on purpose; reuseExistingServer=true */ }

async function verify(opts, bytes, counts) {
  const proj = JSON.parse(fs.readFileSync(opts.input, 'utf8'));
  const want = (opts.pages ?? proj.pages.map(p => p.index))
    .map(i => ({ page: i, markups: proj.pages.find(p => p.index === i).markups.length }));
  if (counts.length !== want.length || counts.some((c, i) => c.page !== want[i].page || c.markups !== want[i].markups))
    return { ok: false, reason: 'markup count mismatch', expected: want, got: counts };
  // red-pixel presence via pdftoppm (no PNG lib: presence-only, PNG bytes contain IDAT; use ppm)
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redline-verify-'));
  execFileSync('/usr/bin/pdftoppm', ['-r', '72', '-ppm', opts.output, path.join(dir, 'v')]);
  const frac = fs.readdirSync(dir).map(f => {
    const b = fs.readFileSync(path.join(dir, f)); let red = 0, n = 0;
    const px = b.indexOf(b.subarray(0, b.indexOf(new Buffer('\n', 'ascii') /*p6*/)) >= 0 ? 'P6' : 'P6'.length === 2 && b.slice(0, 2).toString()); // P6 ppm only
    for (let i = 0; i + 2 < b.length; i += 3) { n++; if (b[i] > 150 && b[i + 1] < 100 && b[i + 2] < 100) red++; }
    return +(red / Math.max(n, 1)).toFixed(4);
  });
  const ok = want.every((w, i) => (w.markups > 0 ? frac[i] > 0.0001 : frac[i] < 0.02));
  return { ok, red_frac: frac };
}
```

The ppm red-fraction loop above is deliberately crude (presence, not quality) — if the ppm header parse looks wrong in review, keep `pdftoppm -r 72 -ppm` output, skip the ASCII header (first 3 tokens) with `b.subarray(idxAfterHeader)`. Do not add a PNG library.

### T1.7 e2e: run the CLI as a child process
Create `tests/cli-export.spec.ts`:

```ts
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

test('cli export + verify produces PDF with red on page 1, clean pages 2-3', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-')), 'out.pdf');
  const j = JSON.parse(execFileSync('node', ['cli/redline.mjs', 'export',
    'tests/fixtures/marked-project.redline', out, '--verify']).toString());
  expect(j.ok).toBe(true);
  expect(j.pages).toHaveLength(3);
  expect(j.pages[0].markups).toBe(1);
  expect(j.verify.ok).toBe(true);
  expect(fs.statSync(out).size).toBeGreaterThan(1000);
});

test('cli errors loudly on missing input (exit 3, JSON on stderr)', () => {
  try { execFileSync('node', ['cli/redline.mjs', 'export', 'nope.redline', 'x.pdf']); throw new Error('should have failed'); }
  catch (e: any) { expect(e.status).toBe(3); expect(JSON.parse(e.stderr.toString()).error).toMatch(/input not found/); }
});
```

Run: `npx playwright test tests/cli-export.spec.ts -c playwright.desktop.config.ts` → expect 2 passed (webServer auto-starts preview of current `dist/` — run `npm run build` first if the server serves stale dist; expected log `serving dist/ at 4173`). Commit Slice 1.

## Slice 2 — `--verify` unit coverage for the pure parts

### T2.1 RED: split `expectedCounts(opts, project)` and `checkCounts(got, want)` out of harness code into `cli/verify.mjs`; unit-test in `tests/unit/verify.test.ts`: mismatched count → `{ok:false, reason:'markup count mismatch'}`; match → `{ok:true}`. Run vitest → RED (module missing).
### T2.2 GREEN: implement (~20 lines). Run → passed. Commit.

## Slice 3 — `batch` stale scan + optional `--fix`

### T3.1 RED: `tests/unit/stale.test.ts`
Given a tmp tree (`fs.mkdtempSync`) containing `a.redline` + older `a_redline.pdf` and `b.redline` + newer `b_redline.pdf`, and one `.redline` with no export: `findStale(root)` returns the older-export project and the never-exported project, both `{project, expectedExport, stale: true}`, skips nested `archives/` dirs, and `expectedExport` = `<stem>_redline.pdf` next to the project (matches src/main.ts:1467 naming). Run → RED.
### T3.2 GREEN: implement `cli/stale.mjs` (`fs.readdirSync` walk, mtime compare, skip `archives/`). Run → passed. Commit.
### T3.3 Wire `batch` in `cli/redline.mjs`: print JSON array (one object per project, `stale` bool, and with `--fix`: re-export via `exportViaUi` writing `expectedExport`). e2e in `tests/cli-export.spec.ts`: copy fixture into tmp dir, run `batch --root <tmp>` → expect 1 object `stale:true, export:null`; run with `--fix` → expect file created and `stale:false` on re-run. Run: `npx playwright test tests/cli-export.spec.ts -c playwright.desktop.config.ts` → 4 passed. Commit.

## Slice 4 — docs & skill hygiene (no repo logic)

### T4.1 Add a `## CLI` section to `README.md`: the two commands, the JSON shape, exit codes table (2/3/4/5), requirement `npm run build` first. Verify: `grep -n "redline.mjs" README.md` → ≥2 hits.
### T4.2 (Hermes, not a repo file) Update skill `redlinepdf-app`: replace the `scripts/reexport-redline.mjs` recipe with `node cli/redline.mjs export …` and note the script was never committed.

## Slice 5 — lossless pass-through (investigation only — YAGNI gate)

`exportPdf.ts` rasterizes **every** page (docstring lines 1-15: fresh `PDFDocument`, embed composited images). PDFCraft lesson #5 says untouched pages should keep original bytes (vector text preserved, smaller files). Do NOT implement this plan. Task: append to this plan's file a measured note: `node -e` byte size of export for 3-page fixture with 1 marked page vs sum of original page objects, plus one paragraph on what a `copyPages` pass-through branch would touch (`src/export/exportPdf.ts` loop, rotation caveat — pdfjs orientation vs raw page objects). Decision goes back to the owner.

## Final validation (all slices)

```bash
npm run build && npx tsc
npx vitest run            # expect: 4 + 2 new unit files green, no .spec.ts collected
npx playwright test -c playwright.desktop.config.ts   # expect: 44 + 2 new green
node cli/redline.mjs export tests/fixtures/marked-project.redline "$TMPDIR/r.pdf" --dpi 150 --verify
# expect: {"ok":true,…,"verify":{"ok":true,"red_frac":[<0.0001-scale on page1? NO — page1 > 0.0001, pages 2-3 < 0.02]}}
pdftotext "$TMPDIR/r.pdf" - | head -3   # sanity: valid PDF parses
```

## Risks, trade-offs, open questions

- **Playwright-in-CLI is heavy** (~1-2 s/export boot). Chosen because the export path is browser-bound (Konva/canvas/pdfjs); a pure-Node port would mean porting `renderMarkupCanvas` + a canvas polyfill — rejected (YAGNI, risk). If boot cost hurts later, keep one browser per CLI invocation and accept it.
- **`addInitScript` delete of `showSaveFilePicker`** is load-bearing; if the app's fallback ever breaks, download capture fails with exit 4 — loud.
- **Tauri native dialog path untested by CLI** — CLI always drives browser mode (`dist/` via preview). Matches existing e2e posture; native path stays covered by manual checks + `native-e2e/`.
- **ppm header parsing in verify** is the crudest part; if flaky, first mitigation is `-r 36` to speed up and re-check header offsets, not a new dep.
- **Open (T1.5)**: exact modal selectors for DPI and page-range; plan tolerates absence of page-range (loud error).
- Fixture `marked-project.redline` assumes pen `style` keys `stroke`/`strokeWidth` (Konva MarkupStyle); if the renderer applies defaults differently, red frac just needs to stay > 0.0001 — thickness 4 at 72 dpi ≈ 4 px wide, safe.

---

## Slice 5 — measured note (2026-11-19, CLI now exists — measured with it)

Fixture `tests/fixtures/marked-project.redline` (3 pages, page 1 marked with one pen box):

- Original embedded PDF (`pdfBase64`): **1,547 bytes** — vector text pages.
- Full raster export @150 DPI via `cli/redline.mjs export --verify`: **90,077 bytes** (≈58× the original).
- Page-subset export (pages 1,3 only): **68,554 bytes** — cost scales ~per-page-raster, not per-markup.
- Every page becomes a 1275×1650 DeviceRGB Flate image (`pdfinfo`/object scan of the output), including the two untouched pages.

A `copyPages` pass-through branch would touch: the loop in `src/export/exportPdf.ts` (pages with zero markups → `pdfDoc.copyPages(original, [i])` + `addPage` instead of raster-composite; pages with markups keep the raster path), plus page-selection bookkeeping since `pageIndices` selects project indices, not output indices. Rotation caveat: the raster path gets rotation for free from pdfjs (`getPageSizePts` is rotation-aware); raw `copyPages` carries the original `/Rotate` flag through untouched, which viewers honor — but any code downstream that assumes every page's media box equals the rendered orientation (e.g. markup alignment on mixed-orientation docs) must not apply to copied pages, since copied pages have no markup by definition. The fixture can't prove text preservation (its text is only 3 lines), but the size delta is unambiguous: pass-through would cut a typical untouched-page plan export by ~2/3. Decision left to owner; not implemented.
