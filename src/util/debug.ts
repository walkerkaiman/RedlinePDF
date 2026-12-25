export const isDebug = (): boolean => {
  try { return localStorage.getItem('redline-debug') === '1'; } catch { return false; }
};
export function dlog(...args: unknown[]): void { if (isDebug()) console.log(...args); }
