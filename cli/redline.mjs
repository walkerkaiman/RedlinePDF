#!/usr/bin/env node
// RedlinePDF headless CLI. JSON object on stdout, JSON error on stderr.
// Exit codes: 0 ok | 2 usage | 3 missing input | 4 harness failure | 5 verify mismatch.
import { parseCli, CliUsageError } from './args.mjs';
import { ensurePreview, exportViaUi } from './harness.mjs';
import fs from 'node:fs'; import path from 'node:path';
import os from 'node:os'; import { execFileSync } from 'node:child_process';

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
  const counts = exportLines
    .map(l => { const m = l.match(/Page (\d+): (\d+) markups/); return m && { page: +m[1], markups: +m[2] }; })
    .filter(Boolean);
  // Page count via pdfinfo — a byte scan can't see page dicts (pdf-lib writes
  // the page tree into compressed object streams).
  const pageCount = +(execFileSync('/usr/bin/pdfinfo', [opts.output]).toString().match(/^Pages:\s+(\d+)/m) ?? [])[1] ?? 0;
  const report = { ok: true, out: path.resolve(opts.output), bytes: bytes.length, pageCount, suggestedName, pages: counts };
  if (opts.verify) report.verify = verify(opts, bytes, counts);
  process.stdout.write(JSON.stringify(report) + '\n');
  if (srv) srv.kill();
  if (opts.verify && report.verify.ok === false) process.exit(5);
} catch (e) {
  fail(e.code ?? 4, e.message);
}

function verify(opts, bytes, counts) {
  const proj = JSON.parse(fs.readFileSync(opts.input, 'utf8')).project;
  const want = (opts.pages ?? proj.pages.map(p => p.index))
    .map(i => ({ page: i, markups: proj.pages.find(p => p.index === i).markups.length }));
  if (counts.length !== want.length || counts.some((c, i) => c.page !== want[i].page || c.markups !== want[i].markups))
    return { ok: false, reason: 'markup count mismatch', expected: want, got: counts };
  // Red-pixel presence via pdftoppm PPM (presence, not quality — no PNG lib).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redline-verify-'));
  try {
    execFileSync('/usr/bin/pdftoppm', ['-r', '72', opts.output, path.join(dir, 'v')]); // PPM is the default format; newer poppler rejects -ppm
    const frac = fs.readdirSync(dir).sort().map(f => redFraction(readPpmPixels(fs.readFileSync(path.join(dir, f)))));
    const ok = want.every((w, i) => (w.markups > 0 ? frac[i] > 0.0001 : frac[i] < 0.02));
    return { ok, red_frac: frac };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// P6 PPM: "P6 <w> <h> <max>" header (whitespace/comments) then raw RGB triplets.
function readPpmPixels(b) {
  let pos = 0; const tokens = [];
  const ws = c => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
  while (tokens.length < 4) {
    while (pos < b.length && (ws(b[pos]) || b[pos] === 0x23)) {
      if (b[pos] === 0x23) while (pos < b.length && b[pos] !== 0x0a) pos++;
      else pos++;
    }
    const start = pos;
    while (pos < b.length && !ws(b[pos])) pos++;
    tokens.push(b.subarray(start, pos).toString('ascii'));
  }
  return b.subarray(pos + 1); // one whitespace byte after maxval
}

function redFraction(px) {
  let red = 0, n = 0;
  for (let i = 0; i + 2 < px.length; i += 3) { n++; if (px[i] > 150 && px[i + 1] < 100 && px[i + 2] < 100) red++; }
  return +(red / Math.max(n, 1)).toFixed(4);
}
