import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { findStale } from '../../cli/stale.mjs';

describe('findStale', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-'));
    const touch = (p: string, content: string, mtimeSec: number) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content);
      const t = new Date(mtimeSec * 1000);
      fs.utimesSync(p, t, t);
    };
    const now = Math.floor(Date.now() / 1000);
    // a: stale export (older than project)
    touch(path.join(root, 'a.redline'), '{}', now - 10);
    touch(path.join(root, 'a_redline.pdf'), 'PDF', now - 100);
    // b: fresh export (newer than project)
    touch(path.join(root, 'b.redline'), '{}', now - 100);
    touch(path.join(root, 'b_redline.pdf'), 'PDF', now - 10);
    // c: never exported
    touch(path.join(root, 'c.redline'), '{}', now - 50);
    // nested under archives/ — must be skipped
    touch(path.join(root, 'archives/old.redline'), '{}', now - 10);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('returns stale-export and never-exported projects, skips archives/ and fresh exports', () => {
    const r = findStale(root);
    const byName = r.map(x => path.basename(x.project)).sort();
    expect(byName).toEqual(['a.redline', 'c.redline']);
    for (const x of r) {
      expect(x.stale).toBe(true);
      expect(x.expectedExport).toBe(path.join(path.dirname(x.project), path.basename(x.project, '.redline') + '_redline.pdf'));
    }
  });
  it('skips non-.redline files', () => {
    fs.writeFileSync(path.join(root, 'notes.txt'), 'x');
    expect(findStale(root).every(x => x.project.endsWith('.redline'))).toBe(true);
  });
});
