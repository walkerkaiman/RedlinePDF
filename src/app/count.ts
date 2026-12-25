import { appState } from '../state/appState.ts';
import { generateId, COUNT_SYMBOLS, COUNT_COLORS } from '../model/document';
import type { CountCategory, CountMarkup, CountLegendMarkup } from '../model/document';
import { currentPage, ensurePage, snapshotMarkups } from './history.ts';
import { scheduleAutosave } from './markup.ts';
import { ctx } from './context.ts';

// ── Count helpers ─────────────────────────────────────────────────────────────

export function pushCountSummary(): void {
  const page = currentPage();
  const cats = page?.countCategories ?? [];
  const stamps = page?.markups.filter(m => m.type === 'count') as CountMarkup[] ?? [];
  const summary = cats.map(cat => ({
    id: cat.id,
    name: cat.name,
    symbol: cat.symbol,
    color: cat.color,
    count: stamps.filter(s => s.categoryId === cat.id).length,
  }));
  appState.update({ countSummary: summary, countSymbolSize: page?.countSymbolSize ?? 10 });
  appState.emit('count-summary-change', summary);
}

export function setCountSymbolSize(size: number): void {
  const page = currentPage();
  if (!page) return;
  page.countSymbolSize = size;
  const stamps = page.markups.filter(m => m.type === 'count') as CountMarkup[];
  stamps.forEach(s => {
    s.size = size;
    ctx.stageManager?.updateMarkupNode(s);
  });
  appState.update({ countSymbolSize: size });
  scheduleAutosave();
}

export function ensureLegend(page: import('../model/document.ts').PageData): void {
  const hasLegend = page.markups.some(m => m.type === 'count-legend');
  if (hasLegend || page.countCategories.length === 0) return;
  const pw = ctx.stageManager?.pageWidthPts ?? 612;
  const ph = ctx.stageManager?.pageHeightPts ?? 792;
  const legend: CountLegendMarkup = {
    id: generateId(),
    type: 'count-legend',
    pageIndex: page.index,
    style: {},
    x: pw - 170,
    y: ph - 20,
    title: 'Count Legend',
    rows: [],
  };
  page.markups.push(legend);
  ctx.stageManager?.addMarkupNode(legend);
}

export function refreshLegend(page: import('../model/document.ts').PageData): void {
  const stamps = page.markups.filter(m => m.type === 'count') as CountMarkup[];
  const legend = page.markups.find(m => m.type === 'count-legend') as CountLegendMarkup | undefined;

  if (page.countCategories.length === 0) {
    if (legend) {
      page.markups.splice(page.markups.indexOf(legend), 1);
      ctx.stageManager?.removeMarkupNode(legend.id);
    }
    return;
  }

  if (!legend) {
    ensureLegend(page);
    refreshLegend(page);
    return;
  }

  legend.rows = page.countCategories.map(cat => ({
    label: cat.name,
    symbol: cat.symbol,
    color: cat.color,
    count: stamps.filter(s => s.categoryId === cat.id).length,
  }));

  ctx.stageManager?.updateMarkupNode(legend);
}

export function addCountStamp(markup: CountMarkup): void {
  const page = ensurePage(markup.pageIndex);
  snapshotMarkups();
  page.markups.push(markup);
  ctx.stageManager?.addMarkupNode(markup);
  refreshLegend(page);
  pushCountSummary();
  scheduleAutosave();
}

export function addCountCategory(): void {
  const page = currentPage();
  if (!page) return;
  snapshotMarkups();
  const idx = page.countCategories.length;
  const cat: CountCategory = {
    id: generateId(),
    name: `Count ${idx + 1}`,
    symbol: COUNT_SYMBOLS[idx % COUNT_SYMBOLS.length],
    color: COUNT_COLORS[idx % COUNT_COLORS.length],
  };
  page.countCategories.push(cat);
  ensureLegend(page);
  refreshLegend(page);
  appState.setActiveCountCategory(cat.id);
  pushCountSummary();
  scheduleAutosave();
}

export function renameCountCategory(id: string, name: string): void {
  const page = currentPage();
  const cat = page?.countCategories.find(c => c.id === id);
  if (!cat) return;
  cat.name = name;
  const stamps = page!.markups.filter(m => m.type === 'count' && (m as CountMarkup).categoryId === id) as CountMarkup[];
  stamps.forEach(s => ctx.stageManager?.updateMarkupNode(s));
  refreshLegend(page!);
  pushCountSummary();
  scheduleAutosave();
}

export function setCountCategoryColor(id: string, color: string): void {
  const page = currentPage();
  const cat = page?.countCategories.find(c => c.id === id);
  if (!cat) return;
  cat.color = color;
  const stamps = page!.markups.filter(m => m.type === 'count' && (m as CountMarkup).categoryId === id) as CountMarkup[];
  stamps.forEach(s => { s.color = color; s.style.strokeColor = color; ctx.stageManager?.updateMarkupNode(s); });
  refreshLegend(page!);
  pushCountSummary();
  scheduleAutosave();
}

export function setCountCategorySymbol(id: string, symbol: import('../model/document.ts').CountSymbol): void {
  const page = currentPage();
  const cat = page?.countCategories.find(c => c.id === id);
  if (!cat) return;
  cat.symbol = symbol;
  const stamps = page!.markups.filter(m => m.type === 'count' && (m as CountMarkup).categoryId === id) as CountMarkup[];
  stamps.forEach(s => { s.symbol = symbol; ctx.stageManager?.updateMarkupNode(s); });
  refreshLegend(page!);
  pushCountSummary();
  scheduleAutosave();
}

export function deleteCountCategory(id: string): void {
  const page = currentPage();
  if (!page) return;
  snapshotMarkups();
  page.countCategories = page.countCategories.filter(c => c.id !== id);
  const toRemove = page.markups.filter(m => m.type === 'count' && (m as CountMarkup).categoryId === id);
  toRemove.forEach(m => { page.markups.splice(page.markups.indexOf(m), 1); ctx.stageManager?.removeMarkupNode(m.id); });
  if (appState.state.activeCountCategoryId === id) {
    appState.setActiveCountCategory(page.countCategories[0]?.id ?? null);
  }
  refreshLegend(page);
  pushCountSummary();
  scheduleAutosave();
}
