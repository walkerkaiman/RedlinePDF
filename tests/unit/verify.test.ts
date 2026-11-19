import { describe, it, expect } from 'vitest';
import { expectedCounts, checkCounts } from '../../cli/verify.mjs';

const project = {
  pages: [
    { index: 0, markups: [{}, {}] },
    { index: 1, markups: [] },
    { index: 2, markups: [{}] },
  ],
};

describe('expectedCounts', () => {
  it('defaults to every page in order', () => {
    expect(expectedCounts(null, project)).toEqual([
      { page: 0, markups: 2 }, { page: 1, markups: 0 }, { page: 2, markups: 1 },
    ]);
  });
  it('respects an explicit page subset (sorted to match export order)', () => {
    expect(expectedCounts([2, 0], project)).toEqual([
      { page: 0, markups: 2 }, { page: 2, markups: 1 },
    ]);
  });
});

describe('checkCounts', () => {
  it('matching counts → ok', () => {
    expect(checkCounts([{ page: 0, markups: 2 }, { page: 1, markups: 0 }],
      [{ page: 0, markups: 2 }, { page: 1, markups: 0 }])).toEqual({ ok: true });
  });
  it('mismatched count → ok:false with reason', () => {
    const r = checkCounts([{ page: 0, markups: 1 }], [{ page: 0, markups: 2 }]);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('markup count mismatch');
    expect(r.expected).toEqual([{ page: 0, markups: 2 }]);
    expect(r.got).toEqual([{ page: 0, markups: 1 }]);
  });
  it('length mismatch → ok:false', () => {
    expect(checkCounts([{ page: 0, markups: 2 }], [{ page: 0, markups: 2 }, { page: 1, markups: 0 }]).ok).toBe(false);
  });
});
