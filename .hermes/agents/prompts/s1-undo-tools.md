Make `tests/audit-s1.spec.ts` pass (4 tests: P1, P3, P5, P6) and keep the rest of the suite green.

Do NOT modify any file under `tests/`. Do NOT commit. Implement minimally in `src/` only.

Acceptance:
- `npm run build` then `npx playwright test --config=playwright.desktop.config.ts tests/audit-s1.spec.ts` = 4 passed.
- `npx tsc -p tsconfig.json --noEmit` exit 0.
- `npx vitest run` all green.
- `npx playwright test --config=playwright.desktop.config.ts` all green.

Defects:
- P1: second document load leaves tools bound to the destroyed stage. Fix `toolRunner.init` early-return so tools rebind on new stage.
- P3: switching to Pan must deactivate SelectTool overlay + transformer (no `selectOverlayRects` after switching).
- P5: style changes (properties panel) must snapshot undo state, so one Ctrl+Z restores the previous style and keeps the markup.
- P6: undo after a structural op (rotate) must only undo the last markup draw, not wipe later markups. Use a single undo stack with snapshots on every mutation.
