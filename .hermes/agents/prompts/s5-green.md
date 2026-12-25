# S5 GREEN — Pi :8090 (Coder)

Repo: /home/kaiman/Documents/Software-Repos/RedlinePDF (main, HEAD=RED S5 72f8d59)
Coder: Pi :8090. Do NOT edit tests/. Do NOT commit. Never git stash.

Make tests/unit/s5.test.ts (12) + tests/audit-s5.spec.ts (3) pass; keep all other suites green.

## D10 — setZoom keeps centre (src/canvas/stage.ts)
Current setZoom centres page when smaller, clamps x/y>=20 when larger → snaps top-left.
Fix: compute container-centre page point BEFORE changing scale: cx=(stage.width()/2-stage.x())/oldScale, cy likewise. Set new scale, then stage.position({x: stage.width()/2 - cx*zoom, y: stage.height()/2 - cy*zoom}). If oldScale is 0/undefined or stage has no position yet, fall back to centring page as before. Guard: if page fits entirely in container (pageScreenW<=containerW && pageScreenH<=containerH) centre page as before (keeps fit behaviour).
Add DEBUG seam in src/main.ts __REDLINE_DEBUG: `get stagePos() { const s=stageManager?.stage; return s?{x:s.x(),y:s.y(),scale:s.scaleX(),w:s.width(),h:s.height()}:null; }`

## D9a — rubber-band in selectTool (src/tools/selectTool.ts)
Add `draw` phase to selectTool (draw wins over onClick in ToolRunner, so extract click logic into function doClick() used by both onClick and startDraw-when-hit).
- startDraw(e): if hitTest() returns a node → doClick() (existing logic), return null, mark gesture as click (no preview).
- Else: create Konva.Rect preview on interactionLayer (name 'rubber-band', stroke #0077cc, fill rgba(0,119,204,0.08), listening:false), store start pos, return it.
- midDraw(e): resize preview to min/max rect between start and e.
- endDraw(): if preview && dragged >=4px in either axis: select markupLayer children (id() non-empty, not transformer) whose getClientRect({relativeTo: markupLayer}) intersects preview rect (use markupLayer-relative rect; preview is on interactionLayer but both layers share stage space — getClientRect relativeTo markupLayer for nodes, preview x/y are already in that same coordinate space since layers are untransformed children of stage; verify with test). Use appState.setMultiSelection(ids) if >1, setSelection(ids[0]) if 1, else setSelection(null) if 0. Destroy preview, return null. If click-gesture or <4px: destroy preview if any, return null.
- deactivate(): destroy any leftover preview.

## D9b — middle-mouse pan (src/canvas/stage.ts createStage)
DOM listeners on stage.container(): mousedown button===1 → capture start client + stage pos, preventDefault (stop autoscroll); mousemove while captured → stage.position(startPos + (client-startClient)); mouseup/cancel button 1 → release. Do NOT use Konva stage.on for this (Konva may not fire button 1 reliably). Store handlers on container; no leak concern (stage destroyed with container).

## D11a — canvas cap (src/pdf/renderer.ts)
Export `clampScaleToPixelCap(baseW, baseH, scale, cap = 100_000_000)`: if baseW*baseH*scale^2 > cap return scale*sqrt(cap/(baseW*baseH)), else scale. In loadPage: first get scale:1 viewport to get base dims, clamp effective scale, then viewport at effective scale (cache keyed by effective scale? cache get with original scale then put with effective — simplest: compute effective before cache lookup using a base-viewport fetch; if cache hit for effective scale use it). Keep signature.

## D11b — vector export (src/export/exportPdf.ts)
Rewrite exportRedlinedPdf: load source with PDFDocument.load(_originalPdfBytes), copyPages into new doc for pagesToExport (sorted by pageIndices or project.pages order), then draw vector ops per markup directly on copied page. Ignore exportScale/pdfRenderer for raster (keep params for compat; do not call loadPage/getPageSizePts). Use page.getSize() for height.
Ops (PDF coords bottom-left, as stored): box/measure-rect → drawRectangle({x,y,width,height,borderColor,borderWidth,borderOpacity,color? fill only if fillOpacity>0.05 → color with opacity}); ellipse → drawEllipse({x:cx,y:cy,xScale:rx,yScale:ry,...}); line/measure-linear → drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},thickness:strokeWidth,color}); arrow → drawLine + two head lines (angle ±150°, headLen=max(10,strokeWidth*4)); pen → drawPolyline? pdf-lib has drawPolyline? Use drawLine segments between consecutive points; polygon-area/measure-poly → drawPolyline({xScale..})? Use drawLine segments + closing segment, plus drawRectangle-like fill: use page.drawPolygon? Check pdf-lib API in node_modules (drawPolygon exists). text → drawText(text,{x,y,size:fontSize||12,font:Helvetica,color}); count → shape by symbol: circle→drawEllipse radius size/2 (default 16), square→drawRectangle, triangle/diamond→drawPolygon, cross→two drawLines; count-legend → drawRectangle bg + drawText title + rows text; image → decode dataUrl base64: embedPng if PNG signature else embedJpeg, drawImage at (x, y - height? stored y is bottom-left per ImageMarkup comment... in stage code image group y = H - y - height? check createMarkupNode image case) — mirror stage math: if stage uses pdfToKonva for image, stored y is bottom-left so drawImage x,y,width,height directly. Fallback: skip unhandled types.
Hex→RGB: parse #rrggbb, alpha from strokeOpacity/fillOpacity (default 1 / 0.2).
CRITICAL: vector export must produce page with same size as source page and content stream containing operators (test checks Contents non-null). Do not embed raster XObject for markups.

## D13 — parsePageRange (src/ui/modal.ts)
Export parsePageRange. Semantics: empty/whitespace → null (all). Any token invalid (non-numeric, 0, >totalPages, range from>to, range endpoint >total or <1) → return []. Valid tokens only → sorted deduped indices; if set covers all pages return null (preserve existing). Single/range tokens accept `,`/`;` separators and en-dash.

## Acceptance
npx tsc -p tsconfig.json --noEmit = 0
npx vitest run  (all green; state count)
npx playwright test tests/audit-s5.spec.ts --config=playwright.desktop.config.ts (3/3)
npx playwright test --config=playwright.desktop.config.ts (all green serial if possible; report flaky)
git diff --stat — only src/, NO tests/
