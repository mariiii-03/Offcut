# OFFCUT evidence (recorded 29 Nov 2026, between 01:15 and 02:25 PKT)

## Inputs and AI status

| Item | Status |
| --- | --- |
| Real photographs | **Pending.** `tests/fixtures/private/` did not exist and no photos were supplied. |
| Inputs actually used | Synthetic generated images from `tests/fixtures/make-synthetic-photo.mjs`: `synthetic-scraps.png` (A), `-second.png` (B), `-touching.png` (challenging input), `-edge.png` (failure input). |
| Live AI | **Unverified.** There is no `.env` and no provider configured. The Anthropic and OpenAI adapters are tested only against mocked responses. |
| Composition shown in the video | FIXTURE provider (`OFFCUT_AI_PROVIDER=fixture`): a deterministic offline arrangement, labelled "NOT AI" in the UI and in the captions. |
| Physical reconstruction | **Not performed.** |
| Human review of an AI-assisted change | **Pending.** A team member needs to document one real reviewed change and its outcome. |

## Automated results

- `npm test`: 49/49 pass in 3 files.
- `npm run typecheck`: pass.
- `npm run build`: pass.
- The production bundle contains no `OFFCUT_AI` names and no `?fixture=` loader.
- `tests/e2e/workflow-check.mjs` in headless Chrome at 1600×900, with the fixture server: **29/29 pass** and no console errors. Results are in `demo/e2e-results-fixture.json`.
- The same script against an unconfigured server: 2/2 pass. The app shows a non-AI label and Compose is disabled. Results are in `demo/e2e-results-unconfigured.json`.

## Required checks (all inputs synthetic)

| Check | Result |
| --- | --- |
| Ordinary photo A | 6 pieces; bounds match the generator's geometry. |
| Ordinary photo B | 7 pieces. |
| Repeatability | Re-importing photo A gives identical IDs, sizes and extraction statistics. |
| Challenging input (touching scraps) | Imported as 4 pieces. The merged pair is flagged as `POSSIBLY_MERGED` (solidity 0.46). |
| Failure 1: scrap crosses the photo edge | Rejected with `PIECE_TOUCHES_EDGE`. The current artwork is unchanged. |
| Failure 2: compose request refused (simulated network failure in DevTools) | `NETWORK` error. The artwork and undo history are unchanged. |
| Locked-piece preservation | P02 stayed at `centre (833.8, 315.0) · 30° · layer 8` through two recompositions (in the video). In the check script it stayed at `(796.1, 308.5) · 30° · layer 3`. |
| Locked-piece edits | Drag, rotate and arrow-key moves are refused with "P02 is locked". |
| Manual editing | A drag moved the piece by exactly (+150.0, +100.0) artboard px. Rotation in 15° steps, layer swaps and undo all passed. |
| Export consistency | The artwork PNG is 1600×1200 (the photo's native resolution) and uses the same renderer and background as the editor. The guide PNG is 1240×1850 with 6 numbered steps. An empty artboard disables export. |

## Files

- **Video:** `demo/OFFCUT_Demo.mp4`. Silent, 3:24, 1600×900, H.264, 30 fps, about 4.1 MB. Decoded end to end with ffmpeg without errors. Recorded from the live app using Chrome screencast frames and FFmpeg (`tests/e2e/record-demo.mjs`).
  - Waiting periods: none needed compressing, because the fixture mode responds instantly.
  - Recorder overlays: a cursor dot, captions, and a final viewer that shows the actual exported files.
- **Screenshots** in `demo/screenshots/`:
  - Studio view at both sizes: `00-studio-1600x900.png`, `00-studio-1280x720.png`.
  - `00-empty-state-1600x900.png`.
  - Workflow steps: `01` to `07`.
- **Exported files:** `demo/exports/offcut-artwork.png` and `offcut-assembly-guide.png`.

## Limitations

- Results on real paper (edge halo, colour fidelity, shadows) are unknown.
- Touching scraps merge into one piece. Perspective is not corrected.
- The model must copy locked placements exactly, or its proposal is rejected.
- The UI follows the approved screenshot in layout and palette. Controls the app doesn't support were left out: zoom, redo, autosave, resize handles, a separate "Recompose" button, and an optional "preserve locks" checkbox (locks are always enforced).
