import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import zlib from 'zlib';

const ROOT = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p: string) => fs.existsSync(path.join(ROOT, p));
function walkSrc(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkSrc(p));
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}
const srcFiles = () => walkSrc(path.join(ROOT, 'src')).map(f => path.relative(ROOT, f));

test('S4 tsconfig noUnusedLocals/Parameters on and tsc clean', () => {
  const ts = JSON.parse(read('tsconfig.json'));
  expect(ts.compilerOptions.noUnusedLocals).toBe(true);
  expect(ts.compilerOptions.noUnusedParameters).toBe(true);
  execSync('npx tsc -p tsconfig.json --noEmit', { cwd: ROOT, stdio: 'pipe' });
});

test('S4 dead code removed', () => {
  expect(exists('src/state/undoTracking.ts')).toBe(false);
  expect(exists('src/state/canvasSync.ts')).toBe(false);
  const all = srcFiles().map(read).join('\n');
  for (const name of ['formatScaleLabel', 'isScaleReasonable', 'ptsToInches', 'getPointsPerInch', 'exportProjectFile']) {
    expect(all, name).not.toContain(name);
  }
  const pkg = JSON.parse(read('package.json'));
  expect(pkg.dependencies['@pdf-lib/fontkit']).toBeUndefined();
  expect(all).not.toContain('fontkit');
});

test('S4 console.log only behind debug flag', () => {
  expect(exists('src/util/debug.ts')).toBe(true);
  const debug = read('src/util/debug.ts');
  expect(debug).toContain('export');
  expect(debug).toContain('localStorage');
  for (const f of srcFiles()) {
    if (f === 'src/util/debug.ts') continue;
    expect(read(f), `${f} bare console.log`).not.toMatch(/console\.log\(/);
  }
});

test('S4 typed tool registry, no Record<string, any>', () => {
  for (const f of srcFiles()) expect(read(f), f).not.toContain('Record<string, any>');
  // S6 moved the registry out of the entry file.
  expect(read('src/app/toolRegistry.ts')).toMatch(/Record<ToolType,\s*ToolProtocol>/);
});

test('S4 build: no INEFFECTIVE_DYNAMIC_IMPORT, no prod sourcemaps, main chunk <350KB gzip', () => {
  test.setTimeout(120_000);
  const out = execSync('npx vite build', { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });
  expect(out).not.toContain('INEFFECTIVE_DYNAMIC_IMPORT');
  const assets = fs.readdirSync(path.join(ROOT, 'dist/assets'));
  expect(assets.filter(a => a.endsWith('.map'))).toEqual([]);
  const js = assets.filter(a => a.endsWith('.js') && !a.includes('pdf.worker'));
  expect(js.length).toBeGreaterThan(0);
  const sizes = js.map(a => ({ a, gz: zlib.gzipSync(fs.readFileSync(path.join(ROOT, 'dist/assets', a))).length }));
  const largest = sizes.sort((x, y) => y.gz - x.gz)[0];
  console.log('S4 largest chunk', largest);
  expect(largest.gz).toBeLessThan(350 * 1024);
});
