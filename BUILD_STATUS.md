# OFFCUT build status

## Phase 1: Foundation and functional editor. Status: BLOCKED at feasibility gate

### Completed
- Scaffold: React 19, TypeScript 7, Vite 8, Vitest 5. No other dependencies.
- `src/core/segment.ts`: extraction pipeline.
  - Background colour: per-channel median of a border band (2% of the short side); border noise is the 95th-percentile distance.
  - Threshold: RGB Euclidean distance, auto = clamp(1.6 × noise + 12, 30, 140).
  - Cleanup: 3×3 opening, 2 geodesic restore steps, enclosed-hole fill.
  - Components: 8-connected; noise filter < 0.08% of image area.
  - IDs: `P01…` in reading order (centroid rows, then left to right). Deterministic.
  - Crops: transparent RGBA crops, 1px alpha erosion against halo; PNG data URL via native canvas.
  - Photo is normalized once to ≤ 2000px on the long side (`normalizedSize`). EXIF orientation is applied.
- Errors (`SegmentError.code`): `UNSUPPORTED_FORMAT`, `IMAGE_TOO_SMALL`, `BACKGROUND_NOT_UNIFORM`, `NO_PIECES`, `FOREGROUND_TOO_LARGE`, `PIECE_TOUCHES_EDGE`, `TOO_MANY_PIECES`.
- Warnings: `POSSIBLY_MERGED` (convex-hull solidity < 0.6), `LOW_CONTRAST`.
- `src/ui/ImportPanel.tsx`: upload, source photo with ID/bounds overlay, piece count, transparent thumbnails, errors and warnings.

### Contracts
- `Piece = { id, png, width, height, sourceBounds }`: implemented. Units are normalized photo pixels.
- `Placement` and `Project`: not implemented yet (they belong in `layout.ts`, after the gate).

### Tests (synthetic fixtures only)
- `tests/segment.test.ts`: 12/12 pass. Covered: exact bounds, relative dimensions, repeat-run and noise-seed stability, alpha outline, hole fill, merged warning, edge, no-contrast, non-uniform background and too-small rejections, hull area, reading order.
- `npm run typecheck`: pass. `npm run build`: pass.

### Blockers
1. **No real photo.** The repo contains none, and no scrap photo was found on disk. Real-photo verification is required and cannot be substituted.
2. **AI access not confirmed.** No provider key is present in the environment. The plan is a server-side adapter (`server/ai/`) that reads the key from a gitignored `.env`; no `VITE_`-prefixed secret, so the key never reaches the client bundle. The user must confirm the provider and authorized access.

### Not started (held until the gate passes)
`layout.ts`, `render.ts`, artboard, drag, rotate, layers, lock, undo, hit testing, screenshot.

### Next
Run the gate on the user's photo. If it passes, finish Phase 1 editor work. Then Phase 2 (AI integration).

### Commands
`npm install` · `npm run dev` · `npm test` · `npm run typecheck` · `npm run build`
