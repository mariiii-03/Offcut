# Offcut

Offcut turns a photo of real paper scraps into editable collage artwork, made only from the pieces it extracts. You can then rebuild the artwork with the actual paper by following a numbered assembly guide.

![OFFCUT studio (synthetic test image, fixture mode)](demo/screenshots/00-studio-1600x900.png)

*This screenshot shows a synthetic generated test image. Real-photo and live-AI verification are pending; see `demo/EVIDENCE.md`.*

Each piece keeps its original shape, texture, colour and relative size. Pieces can only be moved, rotated in 15° steps, layered and locked. They are never resized, recoloured, flipped or duplicated.

## Setup

Requires Node 22 or later.

```
npm install
npm run dev          # http://localhost:5173
```

Other commands:

```
npm test             # unit tests (vitest)
npm run typecheck
npm run build        # type check + production build into dist/
npm run preview      # serve dist/ with the /api/compose endpoint
```

## AI configuration

AI composition is optional. Without it, every manual editing and export feature still works, and the app labels itself as non-AI.

1. Copy `.env.example` to `.env`. The `.env` file is gitignored.
2. Set `OFFCUT_AI_PROVIDER` to `anthropic` or `openai`.
3. Set `OFFCUT_AI_MODEL` to a vision-capable model ID.
4. Set `OFFCUT_AI_API_KEY` to a key you are authorized to use.
5. Restart `npm run dev`.

How the key is handled:
- Only the server-side Vite plugin (`server/ai/`) reads the key. It never reaches the browser bundle, the status endpoint or error messages.
- Upstream error text is truncated, and any occurrence of the key is replaced with `[redacted]`.

Setting `OFFCUT_AI_PROVIDER=fixture` turns on a deterministic offline arrangement for testing. The UI labels its output "FIXTURE … NOT AI".

Timeouts: the server timeout defaults to 60 s (`OFFCUT_AI_TIMEOUT_MS`, maximum 300 s). The browser gives up after 90 s.

## Workflow

1. **Import.** Upload a JPEG, PNG or WebP photo. You see the piece count, a preview of the detected pieces, and warnings for merged pieces or low contrast.
2. **Edit.**
   - Drag a piece with the pointer.
   - Rotate ±15° with the buttons, or R and Shift+R.
   - Change layer order with the buttons, or `[` and `]`.
   - Lock with L, nudge with the arrow keys, remove with Delete, undo with Ctrl+Z.
   - Use the inventory to put removed pieces back on the artboard.
3. **Compose.**
   - Enter a goal, such as "a bird in flight", and press Compose. That sends one request, with no automatic retries.
   - Your current artwork stays as it is while the request runs. You can cancel it.
   - The validated proposal appears as a preview, which you accept or discard. Accepting adds an undo step.
   - Locked pieces keep their exact position, angle and layer. Any failure leaves your artwork unchanged.
4. **Export.**
   - The clean artwork PNG is rendered at the photo's native resolution, with no labels or UI.
   - The assembly guide PNG shows numbered steps from the bottom layer up, with the original thumbnails, clockwise rotation, centre position and relative size.

## Photo requirements and limitations

- Take the photo straight from overhead.
- Lay the paper flat on a plain matte background that contrasts with every scrap.
- Even lighting, no shadows.
- Pieces must not touch each other or the photo edge.
- Use at least 300 px on the short side. The photo is scaled down so its long side is at most 2000 px.
- Pieces that touch merge into one. The app warns when an outline looks merged, but it cannot split them.
- Scraps close to the background colour get inaccurate outlines.
- HEIC usually fails to decode in browsers.
- Sizes are relative, taken from photo coordinates. The guide is a reference, not a calibrated 1:1 template. Perspective distortion is not corrected.
- Nobody, human or AI, can guarantee a composition looks good or fits physically. A person reviews every AI proposal before accepting it.

## Architecture

| Module | Responsibility |
| --- | --- |
| `src/core/segment.ts` | Finds the background colour from the photo border, thresholds by RGB distance, cleans the mask, finds connected components, assigns stable `P01…` IDs and makes transparent crops. Returns clear errors and warnings. |
| `src/core/layout.ts` | Defines the `Placement` and `Project` contracts, transform math, validation, lock enforcement, edit operations and undo. |
| `src/core/render.ts` | One Canvas 2D renderer for editing, preview and export. Also hit testing against each piece's alpha mask and detection of fully hidden pieces. |
| `src/core/compose.ts` | Builds the AI request and the labelled contact sheet, validates proposals (`parseProposal`), and runs the browser client with timeout and cancel. |
| `src/core/export.ts` | Exports the clean artwork PNG and the numbered assembly guide PNG. |
| `server/ai/` | Server-side provider adapter (anthropic, openai, fixture) and the `/api/compose` route on the Vite server. |
| `src/ui/` | Single workspace: top bar (Undo, Import, Export menu), numbered workflow sidebar with extraction details, central artboard, inspector (Edit and Layers tabs), AI Compose card and a materials tray. Styles are in `styles.css`. Tested at 1600×900 and 1280×720. |
| `tests/e2e/` | Headless-Chrome (DevTools protocol) workflow check (`workflow-check.mjs`) and demo recorder (`record-demo.mjs`). |

Contracts:
- `Piece { id, png, width, height, sourceBounds }`
- `Placement { pieceId, cx, cy, angleDeg, layer }`: centre-based, angle clockwise, unique integer layers.
- `Project { canvasWidth, canvasHeight, sharedScale, pieces, placements, lockedIds }`

AI proposals are checked on both the server and the client.

Proposals are rejected for any of these:
- unknown or duplicate IDs
- invalid JSON
- missing, infinite or non-numeric values
- non-integer or repeated layers
- angles off the 15° grid
- extra transform fields such as scale or flip
- placements outside the artboard
- an empty layout
- a locked piece that changed or is missing

## Verification status

| Area | Status |
| --- | --- |
| Unit tests, type checking, build | Pass (49/49 tests) |
| Browser workflow check | 29/29 pass, on synthetic images with the fixture provider |
| Real photographs | **Pending** |
| Live AI inference | **Unverified.** No authorized provider has been configured. |
| Physical reconstruction | **Pending** |

Full details are in `BUILD_STATUS.md` and `demo/EVIDENCE.md`. Demo and recording steps are in `DEMO.md`.

## AI-assisted development

The code was written with Claude Opus in Kiro, following the team's written briefs. The team committed each phase. No specific human review of an AI-assisted change, or its outcome, has been documented yet; that record is still pending.
