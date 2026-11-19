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
