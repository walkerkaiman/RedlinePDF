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
