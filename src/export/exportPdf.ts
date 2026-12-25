import {
  PDFDocument,
  StandardFonts,
  rgb,
  moveTo,
  lineTo,
  closePath,
  fill,
  setFillingColor,
  setStrokingColor,
  setLineWidth,
  stroke,
  type PDFPage,
} from 'pdf-lib';
import type {
  Markup, ProjectData, PageData, BoxMarkup, EllipseMarkup, LineMarkup, ArrowMarkup,
  PenMarkup, PolygonAreaMarkup, MeasurePolyMarkup, TextMarkup, CountMarkup,
  CountLegendMarkup, ImageMarkup, MeasureLinearMarkup, MeasureRectMarkup,
} from '../model/document.ts';
import type { PdfRenderer } from '../pdf/renderer.ts';
import { dlog } from '../util/debug.ts';

export async function exportRedlinedPdf(
  project: ProjectData,
  _originalPdfBytes: Uint8Array,
  pdfRenderer: PdfRenderer,
  exportScale = 2,
  pageIndices: number[] | null = null,
): Promise<Uint8Array> {
  // Kept for compat; vector export ignores exportScale / pdfRenderer.
  void pdfRenderer; void exportScale;
  const source = await PDFDocument.load(_originalPdfBytes);
  const newDoc = await PDFDocument.create();

  let pagesToExport: PageData[];
  let indices: number[];
  if (pageIndices) {
    const sorted = [...pageIndices].sort((a, b) => a - b);
    pagesToExport = sorted
      .map((idx) => project.pages.find((p) => p.index === idx))
      .filter((p): p is PageData => !!p);
    indices = pagesToExport.map((p) => p.index);
  } else {
    pagesToExport = project.pages;
    indices = pagesToExport.map((p) => p.index);
  }

  const copied = await newDoc.copyPages(source, indices);
  const font = await newDoc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < copied.length; i++) {
    const page = copied[i];
    newDoc.addPage(page);
    const pageData = pagesToExport[i];
    if (!pageData) continue;
    void page.getSize();
    dlog(`[EXPORT] Page ${pageData.index}: ${pageData.markups.length} markups (vector)`);
    for (const markup of pageData.markups) {
      try {
        await drawMarkup(page, markup, newDoc, font);
      } catch (err) {
        console.warn(`[EXPORT] failed markup ${markup.id}:`, err);
      }
    }
  }
  return newDoc.save();
}

type RGBColor = ReturnType<typeof rgb>;

function hexToRgb(hex: string | undefined, fallback = '#e63946'): RGBColor {
  const h = (hex || fallback).replace(/^#/, '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  if (Number.isNaN(n) || full.length !== 6) return rgb(0.9, 0.22, 0.27);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function strokeStyle(m: Markup) {
  const s = m.style || {};
  return {
    color: hexToRgb(s.strokeColor ?? s.textColor),
    width: s.strokeWidth ?? 2,
    opacity: s.strokeOpacity ?? 1,
    fillColor: hexToRgb(s.fillColor ?? s.strokeColor ?? s.textColor),
    fillOpacity: s.fillOpacity ?? 0.2,
  };
}

type Vert = { x: number; y: number };

/** Use PDFPage.drawPolygon when available (not in pdf-lib 1.17.1), else fill+stroke via operators. */
function drawPolygonShape(
  page: PDFPage,
  verts: Vert[],
  opts: { color: RGBColor; borderColor?: RGBColor; borderWidth?: number },
): void {
  const anyPage = page as unknown as {
    drawPolygon?: (o: {
      points: Vert[]; color: RGBColor; borderColor?: RGBColor; borderWidth?: number;
    }) => void;
  };
  if (typeof anyPage.drawPolygon === 'function' && verts.length >= 3) {
    anyPage.drawPolygon({ points: verts, color: opts.color, borderColor: opts.borderColor, borderWidth: opts.borderWidth });
    return;
  }
  if (verts.length < 3) return;
  const path = [
    moveTo(verts[0].x, verts[0].y),
    ...verts.slice(1).map((v) => lineTo(v.x, v.y)),
    closePath(),
  ];
  if (opts.borderColor && opts.borderWidth !== undefined) {
    page.pushOperators(
      setFillingColor(opts.color), setStrokingColor(opts.borderColor), setLineWidth(opts.borderWidth),
      ...path, fill(), stroke(),
    );
  } else {
    page.pushOperators(setFillingColor(opts.color), ...path, fill());
  }
}

async function drawMarkup(
  page: PDFPage,
  m: Markup,
  doc: PDFDocument,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
): Promise<void> {
  const st = strokeStyle(m);
  switch (m.type) {
    case 'box':
    case 'measure-rect': {
      const r = m as BoxMarkup | MeasureRectMarkup;
      page.drawRectangle({
        x: r.x, y: r.y, width: r.width, height: r.height,
        borderColor: st.color, borderWidth: st.width, borderOpacity: st.opacity,
        ...(st.fillOpacity > 0.05 ? { color: st.fillColor, opacity: st.fillOpacity } : {}),
      });
      if (m.type === 'measure-rect' && (m as MeasureRectMarkup).label) {
        page.drawText((m as MeasureRectMarkup).label, { x: r.x + 4, y: r.y + r.height - 14, size: 11, font, color: st.color });
      }
      break;
    }
    case 'ellipse': {
      const e = m as EllipseMarkup;
      page.drawEllipse({
        x: e.cx, y: e.cy, xScale: e.rx, yScale: e.ry,
        borderColor: st.color, borderWidth: st.width, borderOpacity: st.opacity,
        ...(st.fillOpacity > 0.05 ? { color: st.fillColor, opacity: st.fillOpacity } : {}),
      });
      break;
    }
    case 'line':
    case 'measure-linear': {
      const l = m as LineMarkup | MeasureLinearMarkup;
      page.drawLine({ start: { x: l.x1, y: l.y1 }, end: { x: l.x2, y: l.y2 }, thickness: st.width, color: st.color, opacity: st.opacity });
      if (m.type === 'measure-linear' && (m as MeasureLinearMarkup).label) {
        page.drawText((m as MeasureLinearMarkup).label, { x: l.x1 + 4, y: l.y1 + 4, size: 11, font, color: st.color });
      }
      break;
    }
    case 'arrow': {
      const a = m as ArrowMarkup;
      page.drawLine({ start: { x: a.x1, y: a.y1 }, end: { x: a.x2, y: a.y2 }, thickness: st.width, color: st.color, opacity: st.opacity });
      const angle = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
      const headLen = Math.max(10, st.width * 4);
      for (const off of [150, -150]) {
        const rad = angle + (off * Math.PI) / 180;
        page.drawLine({
          start: { x: a.x2, y: a.y2 },
          end: { x: a.x2 + headLen * Math.cos(rad), y: a.y2 + headLen * Math.sin(rad) },
          thickness: st.width, color: st.color, opacity: st.opacity,
        });
      }
      break;
    }
    case 'pen': {
      const p = m as PenMarkup;
      for (let i = 0; i + 3 < p.points.length; i += 2) {
        page.drawLine({ start: { x: p.points[i], y: p.points[i + 1] }, end: { x: p.points[i + 2], y: p.points[i + 3] }, thickness: st.width, color: st.color, opacity: st.opacity });
      }
      break;
    }
    case 'polygon-area':
    case 'measure-poly': {
      const poly = m as PolygonAreaMarkup | MeasurePolyMarkup;
      const pts = poly.points;
      if (pts.length >= 2) {
        if (pts.length >= 3 && st.fillOpacity > 0.05) {
          drawPolygonShape(page, pts, { color: st.fillColor });
        }
        const segCount = pts.length >= 3 ? pts.length : pts.length - 1;
        for (let i = 0; i < segCount; i++) {
          const a = pts[i]; const b = pts[(i + 1) % pts.length];
          page.drawLine({ start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y }, thickness: st.width, color: st.color, opacity: st.opacity });
        }
        if (m.type === 'measure-poly' && (m as MeasurePolyMarkup).label) {
          page.drawText((m as MeasurePolyMarkup).label, { x: pts[0].x + 4, y: pts[0].y + 4, size: 11, font, color: st.color });
        }
      }
      break;
    }
    case 'text': {
      const t = m as TextMarkup;
      page.drawText(t.text, {
        x: t.x, y: t.y,
        size: m.style?.fontSize || 12,
        font,
        color: hexToRgb(m.style?.textColor),
      });
      break;
    }
    case 'count': {
      const c = m as CountMarkup;
      const size = c.size ?? 16;
      const r = size / 2;
      const color = hexToRgb(c.color);
      const cx = c.x; const cy = c.y;
      if (c.symbol === 'circle') {
        page.drawEllipse({ x: cx, y: cy, xScale: r, yScale: r, color, opacity: 1, borderColor: rgb(1, 1, 1), borderWidth: 1.5 });
      } else if (c.symbol === 'square') {
        page.drawRectangle({ x: cx - r, y: cy - r, width: size, height: size, color, borderColor: rgb(1, 1, 1), borderWidth: 1.5 });
      } else if (c.symbol === 'triangle' || c.symbol === 'diamond') {
        const verts: Vert[] = c.symbol === 'triangle'
          ? [{ x: cx, y: cy + r }, { x: cx - r, y: cy - r }, { x: cx + r, y: cy - r }]
          : [{ x: cx, y: cy + r }, { x: cx + r, y: cy }, { x: cx, y: cy - r }, { x: cx - r, y: cy }];
        drawPolygonShape(page, verts, { color, borderColor: rgb(1, 1, 1), borderWidth: 1.5 });
      } else { // cross
        const t = Math.max(1.5, size * 0.2);
        page.drawLine({ start: { x: cx - r, y: cy }, end: { x: cx + r, y: cy }, thickness: t, color });
        page.drawLine({ start: { x: cx, y: cy - r }, end: { x: cx, y: cy + r }, thickness: t, color });
      }
      break;
    }
    case 'count-legend': {
      const leg = m as CountLegendMarkup;
      const scale = leg.legendScale ?? 1;
      const PADDING = 8 * scale; const ROW_H = 18 * scale; const TITLE_H = 20 * scale;
      const LEGEND_W = 158 * scale;
      const totalH = PADDING + TITLE_H + leg.rows.length * ROW_H + PADDING;
      // Stored y is the top edge in PDF space, so the rectangle's bottom is y - totalH.
      const bottomY = leg.y - totalH;
      page.drawRectangle({ x: leg.x, y: bottomY, width: LEGEND_W, height: totalH, color: rgb(1, 1, 1), opacity: 0.93, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 1 });
      page.drawText(leg.title || 'Count Legend', { x: leg.x + PADDING, y: leg.y - PADDING - 11 * scale, size: 11 * scale, font, color: rgb(0.13, 0.13, 0.13) });
      leg.rows.forEach((row, i) => {
        const rowTop = leg.y - PADDING - TITLE_H - i * ROW_H;
        const cy = rowTop - ROW_H / 2;
        const symSize = 10 * scale; const sr = symSize / 2;
        const sx = leg.x + PADDING + sr; const sy = cy;
        const col = hexToRgb(row.color);
        if (row.symbol === 'circle') page.drawEllipse({ x: sx, y: sy, xScale: sr, yScale: sr, color: col, borderColor: rgb(1, 1, 1), borderWidth: 1.5 });
        else if (row.symbol === 'square') page.drawRectangle({ x: sx - sr, y: sy - sr, width: symSize, height: symSize, color: col, borderColor: rgb(1, 1, 1), borderWidth: 1.5 });
        else if (row.symbol === 'cross') {
          page.drawLine({ start: { x: sx - sr, y: sy }, end: { x: sx + sr, y: sy }, thickness: Math.max(1, symSize * 0.2), color: col });
          page.drawLine({ start: { x: sx, y: sy - sr }, end: { x: sx, y: sy + sr }, thickness: Math.max(1, symSize * 0.2), color: col });
        } else {
          const verts: Vert[] = row.symbol === 'triangle'
            ? [{ x: sx, y: sy + sr }, { x: sx - sr, y: sy - sr }, { x: sx + sr, y: sy - sr }]
            : [{ x: sx, y: sy + sr }, { x: sx + sr, y: sy }, { x: sx, y: sy - sr }, { x: sx - sr, y: sy }];
          drawPolygonShape(page, verts, { color: col, borderColor: rgb(1, 1, 1), borderWidth: 1.5 });
        }
        page.drawText(row.label, { x: leg.x + PADDING + symSize + 6 * scale, y: cy - 3.5 * scale, size: 10 * scale, font, color: rgb(0.13, 0.13, 0.13) });
        page.drawText(String(row.count), { x: leg.x + LEGEND_W - PADDING - 22 * scale, y: cy - 3.5 * scale, size: 10 * scale, font, color: rgb(0.27, 0.27, 0.27) });
      });
      break;
    }
    case 'image': {
      const im = m as ImageMarkup;
      if (!im.dataUrl?.startsWith('data:')) break;
      const comma = im.dataUrl.indexOf(',');
      if (comma < 0) break;
      const bin = atob(im.dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const isPng = bytes.length >= 8
        && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
        && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
      const embedded = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      page.drawImage(embedded, { x: im.x, y: im.y, width: im.width, height: im.height, opacity: im.opacity ?? 1 });
      break;
    }
    default:
      break;
  }
}
