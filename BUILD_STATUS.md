# OFFCUT build status

## Phase 1: Foundation and functional editor. Status: implemented; real-photo verification pending

### Completed
- Scaffold: React 19, TypeScript 7, Vite 8, Vitest 5. No other dependencies.
- `src/core/segment.ts`: extraction.
  - Background: per-channel median of a border band; RGB-distance threshold.
  - Cleanup: opening plus geodesic restore, hole fill.
  - Components: 8-connected, with a noise filter.
  - IDs: reading-order `P01…`.
  - Crops: transparent PNG crops.
  - Normalization: the photo is scaled once to ≤ 2000px on the long side.
  - Errors and warnings: listed under Contracts.
- `src/core/layout.ts`: canonical model.
  - Transform math: rotated extents, inverse transform, clamping.
  - Validation: `validateProject`, `validatePlacement`, `validateLocksPreserved`, `commitChange`.
  - Pure edits: move, rotate (15° steps), layer swap, place, remove, lock/unlock.
  - Undo history: limit 100.
- `src/core/render.ts`: one renderer (`renderProject`, with `overlay: false` for clean output) and alpha-mask hit testing via the inverse transform.
- `src/ui/App.tsx`, `ImportPanel.tsx`, `Editor.tsx`:
  - Import flow: upload, extraction preview, errors and warnings.
  - Artboard: 1200px wide, at the photo's aspect ratio; pieces start at their photo positions at one shared scale.
  - Editing: pointer select/drag (clamped to the artboard), toolbar, keyboard shortcuts (R, Shift+R, [ ], L, arrows, Delete, Ctrl+Z).
  - Inventory: thumbnails, IDs, placed/locked status, add back to artboard.
- Dev-only `?fixture=/tests/fixtures/<file>` auto-import, shown with a "SYNTHETIC FIXTURE" banner. It is stripped from production builds.
- `tests/fixtures/make-synthetic-photo.mjs` generates `synthetic-scraps.png` (generated image, not a photo).

### Contracts
- `Piece { id, png, width, height, sourceBounds }`: units are normalized photo pixels.
- `Placement { pieceId, cx, cy, angleDeg, layer }`: artboard px, centre-based, clockwise degrees in [0, 360), multiples of 15, unique integer layers (higher is on top).
- `Project { canvasWidth, canvasHeight, sharedScale, pieces, placements, lockedIds }`: drawn size = piece size × `sharedScale`. There is no per-piece scale, reflection, recolouring or duplication.
- Rejection rules: unknown or duplicate IDs, duplicate layers, non-finite values, non-integer layers, off-step angles, out-of-artboard bounds, and any change to a locked piece's centre, angle or layer, or dropping its lock or placement.
- Errors (`SegmentError.code`): UNSUPPORTED_FORMAT, IMAGE_TOO_SMALL, BACKGROUND_NOT_UNIFORM, NO_PIECES, FOREGROUND_TOO_LARGE, PIECE_TOUCHES_EDGE, TOO_MANY_PIECES. Warnings: POSSIBLY_MERGED, LOW_CONTRAST.

### Tests
- `npm test`: 28/28 pass. `segment.test.ts` has 12 tests (unchanged); `layout.test.ts` has 16, covering geometry, relative dimensions, edits, validation, locks, undo and alpha/rotated hit testing. All fixtures are synthetic.
- `npm run typecheck` and `npm run build`: pass.
- Browser check: headless Chrome via CDP against `npm run dev`, using the synthetic fixture only.
  - 6 pieces extracted. Bounds match the generator geometry (for example, P03 is 282×206 against an expected 282.6×206.9).
  - Pointer selection worked. A drag of (+150, +100) moved the piece by exactly (+150.0, +100.0).
  - Rotation: 3 × +15° gave 45°, then −15° gave 30°. Bring forward raised the layer from 2 to 3.
  - A click on empty space selected nothing.
  - Locking blocked drag and rotate. Unlock worked, and undo restored the locked state.
  - No console errors.
- Screenshot: `docs/phase1-editor-synthetic.png` (running app, synthetic fixture).

### Blockers (verification only)
1. Real photo: not yet supplied. Real-photo extraction quality, edge halo and relative dimensions are unverified.
2. AI access: no provider or credentials confirmed. Planned approach: a server-side adapter with the key in a gitignored `.env`; nothing exposed to the client.

### Next
Run a real photo through `npm run dev`, inspect the cutouts, and record the result here. Then Phase 2 (AI composition).

### Commands
`npm install` · `npm run dev` · `npm test` · `npm run typecheck` · `npm run build` · `node tests/fixtures/make-synthetic-photo.mjs`
Synthetic demo: `npm run dev`, then open `http://localhost:5173/?fixture=/tests/fixtures/synthetic-scraps.png`
