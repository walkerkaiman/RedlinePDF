// Stale-export scan: a .redline whose _redline.pdf sibling is missing or older
// than the project is STALE (matches src/main.ts suggested-name convention).
import fs from 'node:fs'; import path from 'node:path';

export function scanProjects(root) {
  const out = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (ent.name !== 'archives') walk(p); }
      else if (ent.name.endsWith('.redline')) out.push(p);
    }
  };
  walk(root);
  return out.map(project => {
    const expectedExport = path.join(path.dirname(project), path.basename(project, '.redline') + '_redline.pdf');
    let existingExport = null;
    try {
      const st = fs.statSync(expectedExport);
      const projMtime = fs.statSync(project).mtimeMs;
      if (st.mtimeMs >= projMtime) existingExport = expectedExport; // fresh
    } catch {}
    return { project, expectedExport, export: existingExport, stale: existingExport === null };
  });
}

export function findStale(root) {
  return scanProjects(root).filter(x => x.stale);
}
