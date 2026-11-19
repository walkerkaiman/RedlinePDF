import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

test('cli export + verify produces PDF with red on page 1, clean pages 2-3', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-')), 'out.pdf');
  const j = JSON.parse(execFileSync('node', ['cli/redline.mjs', 'export',
    'tests/fixtures/marked-project.redline', out, '--verify']).toString());
  expect(j.ok).toBe(true);
  expect(j.pageCount).toBe(3);
  expect(j.suggestedName).toBe('test-3page_redline.pdf');
  expect(j.pages).toHaveLength(3);
  expect(j.pages[0].markups).toBe(1);
  expect(j.verify.ok).toBe(true);
  expect(j.verify.red_frac[0]).toBeGreaterThan(0.0001);
  expect(j.verify.red_frac[1]).toBe(0);
  expect(j.verify.red_frac[2]).toBe(0);
  expect(fs.statSync(out).size).toBeGreaterThan(1000);
});

test('cli errors loudly on missing input (exit 3, JSON on stderr)', () => {
  try { execFileSync('node', ['cli/redline.mjs', 'export', 'nope.redline', 'x.pdf']); throw new Error('should have failed'); }
  catch (e: any) { expect(e.status).toBe(3); expect(JSON.parse(e.stderr.toString()).error).toMatch(/input not found/); }
});

test('cli batch flags a never-exported project, --fix creates the export', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-'));
  fs.copyFileSync('tests/fixtures/marked-project.redline', path.join(dir, 'plan.redline'));
  const scan = JSON.parse(execFileSync('node', ['cli/redline.mjs', 'batch', '--root', dir]).toString());
  expect(scan).toHaveLength(1);
  expect(scan[0].stale).toBe(true);
  expect(scan[0].export).toBeNull();
  const fixed = JSON.parse(execFileSync('node', ['cli/redline.mjs', 'batch', '--root', dir, '--fix']).toString());
  expect(fixed[0].stale).toBe(false);
  expect(fs.statSync(path.join(dir, 'plan_redline.pdf')).size).toBeGreaterThan(1000);
  const rerun = JSON.parse(execFileSync('node', ['cli/redline.mjs', 'batch', '--root', dir]).toString());
  expect(rerun[0].stale).toBe(false);
  fs.rmSync(dir, { recursive: true, force: true });
});
