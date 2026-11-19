// Pure verify pieces: expected per-page markup counts vs what the export logged.
// Unit-tested in tests/unit/verify.test.ts (no playwright, no fs).

export function expectedCounts(pages, project) {
  const indices = (pages ?? project.pages.map(p => p.index)).slice().sort((a, b) => a - b); // export emits project order
  return indices.map(i => ({ page: i, markups: project.pages.find(p => p.index === i).markups.length }));
}

export function checkCounts(got, want) {
  if (got.length !== want.length || got.some((c, i) => c.page !== want[i].page || c.markups !== want[i].markups))
    return { ok: false, reason: 'markup count mismatch', expected: want, got };
  return { ok: true };
}
