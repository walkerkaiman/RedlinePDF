// Playwright session that drives the real built UI to export a .redline project.
//
// Modal selectors discovered in src/ui/modal.ts (showExportOptionsDialog, 2026-11-18):
//   DPI:     radio group input[name="export-quality"], values 96 | 150 (checked) | 300.
//            No free numeric input — for a dpi that has no radio we overwrite the
//            checked radio's value attribute (the dialog reads it back with parseInt).
//   Pages:   radio group input[name="export-pages"] (all|current|custom) + text
//            input #export-page-range (enabled only when 'custom' is checked),
//            format "1, 3-5" (1-based). A range covering every page means "all".
//   Confirm: #modal-ok.  Cancel: #modal-cancel.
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
    await ctx.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('redline-debug', '1'); });
    const page = await ctx.newPage();
    const exportLines = [];
    page.on('console', m => { const t = m.text(); if (t.startsWith('[EXPORT] Page')) exportLines.push(t); });
    await page.goto(URL_, { waitUntil: 'load' });
    await page.setInputFiles('#file-input-project', redlinePath);
    await page.waitForSelector('.konvajs-content canvas');          // project loaded
    await page.click('#btn-export-pdf');
    await page.waitForSelector('#modal-ok');
    if (pages) {                                                   // page picker exists only for multi-page PDFs
      const custom = await page.$('input[name="export-pages"][value="custom"]');
      if (!custom) throw new Error('page selection unsupported by current export modal');
      await custom.check();
      await page.fill('#export-page-range', pages.map(p => p + 1).join(', '));
    }
    await page.evaluate((dpi) => {                                 // DPI radio (see header note)
      const radios = [...document.querySelectorAll('input[name="export-quality"]')];
      const match = radios.find(r => r.value === String(dpi));
      if (match) match.checked = true;
      else document.querySelector('input[name="export-quality"]:checked').value = String(dpi);
    }, dpi);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#modal-ok')]);
    const stream = await dl.createReadStream();
    const chunks = []; for await (const c of stream) chunks.push(c);
    return { bytes: Buffer.concat(chunks), suggestedName: dl.suggestedFilename(), exportLines };
  } finally { await browser.close(); }
}
