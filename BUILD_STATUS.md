# OFFCUT build status

Scope followed: Phase 1, then the "final continuous implementation order" (`~/Downloads/message.txt`) after the user said "Continue". That order covers the editor, AI composition, export, verification and docs. Final UI/UX styling is not started; it waits for the user's Mobbin references.

## Status by feature

| Feature | Implemented | Synthetic or fixture verification | Real-photo verification | Live inference verification |
| --- | --- | --- | --- | --- |
| Extraction (`segment.ts`) | yes | yes | **pending** | n/a |
| Editor: select, drag, rotate, layers, add/remove, lock, undo, alpha hit test | yes | yes | **pending** | n/a |
| AI adapter (anthropic, openai, fixture), validation, preview/accept/discard, cancel, timeout | yes | yes (mocked providers and fixture provider) | **pending** | **pending: no authorized credentials** |
| Clean PNG export and numbered assembly guide | yes | yes | **pending** | n/a |
| Physical reconstruction from the guide | n/a | no | **pending** | n/a |

## Contracts

`Piece { id, png, width, height, sourceBounds }`
- Units are normalized photo pixels.
- IDs are `P01…` in reading order.

`Placement { pieceId, cx, cy, angleDeg, layer }`
- Units are artboard pixels; `cx, cy` is the piece centre.
- `angleDeg` is clockwise, in [0, 360), and a multiple of 15.
- `layer` is a unique integer; higher draws on top.

`Project { canvasWidth, canvasHeight, sharedScale, pieces, placements, lockedIds }`
- Drawn size = piece size × `sharedScale`.

AI endpoint `/api/compose`:
- `GET` returns `{ configured, source | error }`, with no secrets.
- `POST` takes a `ComposeRequest` and returns `{ source: 'live' | 'fixture', model, placements }`.
- Error responses are `{ code, error }`, with HTTP status 400, 413, 422, 502, 503 or 504.

Rejected proposals:
- unknown or duplicate IDs
- invalid JSON
- missing or non-finite values
- non-integer or repeated layers
- angles off the 15° grid
- extra transform fields
- placements outside the artboard
- an empty layout
- a locked piece that changed or is missing

Rules:
- Each Compose press makes exactly one request, with no automatic retries.
- A failed request never changes the accepted project.
- Accepting a proposal re-validates it against the current project.

## Test results (actual)

- `npm test`: 49/49 pass in 3 files.
  - `segment.test.ts`: 12.
  - `layout.test.ts`: 16.
  - `compose.test.ts`: 21, covering malformed responses, locks, timeout, cancel, key redaction, the HTTP handler, the guide and hidden-piece detection.
- `npm run typecheck`: pass. `npm run build`: pass. The production bundle contains no `OFFCUT_AI` names and no `?fixture=` loader.
- `tests/e2e/editor-check.mjs` (synthetic image): all pass.
  - Drag moved the piece by exactly (+150, +100).
  - Rotation steps landed on 45° and then 30°.
  - Raising the layer, the lock, unlock and undo all worked.
  - A click on a transparent area selected nothing.
- `tests/e2e/workflow-check.mjs` (synthetic image, fixture provider): 13/13 pass.
  - **Labels:** the fixture banner and "NOT AI" label are shown.
  - **Compose:** an empty goal is rejected. The preview leaves the artwork unchanged, discard works, and accept adds an undo step.
  - **Locks:** the locked piece is identical after two recompositions.
  - **Undo:** works.
  - **Export:** the artwork PNG is 1600×1200 (native resolution) and the guide PNG is 1240×1850. An empty artboard disables export.
  - **No AI configured:** the app shows a non-AI label and Compose is disabled.
  - **Console:** no errors.
- Evidence (all from the synthetic image or fixture provider): `docs/phase1-editor-synthetic.png`, `docs/workflow-synthetic-fixture.png`, `docs/export-artwork-synthetic-fixture.png`, `docs/export-guide-synthetic-fixture.png`.

## Remaining verification blockers

1. No real photograph yet. Edge quality, colour fidelity and relative sizes on real paper are unverified. A second real photo is also needed.
2. No authorized AI credentials. Live structured output from Anthropic or OpenAI is untested; only mocked request and response shapes are tested.
3. Physical reconstruction from the guide has not been done or photographed.

## Known limitations

- Touching pieces merge into one; the app warns but cannot split them. Perspective is not corrected.
- Locked pieces must be copied exactly by the model, or the proposal is rejected.
- The browser times out after 90 s; the server timeout is configurable up to 300 s.
- Vite prints a warning that config imports lack file extensions (a future default). It does not affect behaviour.

## Next

1. Verify with a real photo and live AI, then record the results here.
2. Phase 5: visual design from the user's references.

## Commands

`npm install` · `npm run dev` · `npm test` · `npm run typecheck` · `npm run build` · `npm run preview`
