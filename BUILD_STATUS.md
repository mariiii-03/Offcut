# OFFCUT build status

Latest run: `FINAL_OPUS_PROMPT.md`. It covered the approved UI, verification, demo recording and docs. Nothing was committed or pushed in this run.

## Status by feature

| Feature | Implemented | Synthetic or fixture verification | Real-photo verification | Live inference |
| --- | --- | --- | --- | --- |
| Extraction (`segment.ts`) | yes | yes: photos A and B, repeat import, touching scraps, edge rejection | **pending** (no photos supplied) | n/a |
| Editor: select, drag, rotate, layers, add/remove, lock, undo, alpha hit test | yes | yes | **pending** | n/a |
| AI adapter, validation, preview/accept/discard, cancel, timeout | yes | yes: mocked providers and the fixture provider | **pending** | **unverified** (no `.env` or provider) |
| Artwork PNG and numbered assembly guide | yes | yes | **pending** | n/a |
| Approved dark UI (1600×900 and 1280×720) | yes | screenshots in `demo/screenshots/` | **pending** | n/a |
| Silent demo video | yes | `demo/OFFCUT_Demo.mp4` (synthetic inputs, FIXTURE mode) | **pending** | **pending** |
| Physical reconstruction | n/a | no | **pending** | n/a |

## UI (this run)

- **Layout:**
  - Dark charcoal and lavender theme (`src/ui/styles.css`).
  - Top bar: Undo, Import photo, and an Export menu.
  - Numbered workflow sidebar showing the source photo, extraction stats and errors.
  - Large central artboard, sized to fit the stage without distortion (ResizeObserver; pointer mapping uses the canvas rect).
  - Status pill and toasts on the artboard.
  - Inspector with Edit and Layers tabs, plus the AI Compose card.
  - Horizontal tray of the extracted cutouts.
- **Accessibility and test hooks:**
  - ARIA labels on icon buttons; the lock is a `role=switch`.
  - Test hooks kept: `selection-status`, `ai-status`, `proposal`, `export-status`, `extraction-summary`.
  - The goal field is a textarea and is excluded from editor shortcuts.
- **Proposal preview:** shown on the main artboard (dashed outline, "FIXTURE … NOT AI" bar). Editing is frozen until you accept or discard.
- **Left out on purpose (unsupported):** zoom, redo, autosave, resize handles, a "Recompose" button and a "preserve locks" checkbox. Locks are always enforced.
- **Visual changes:** the renderer draws a lavender selection outline and a drawn padlock badge on locked pieces. The artboard background `#f3eee4` is shared by the editor and the artwork export.
- **Unchanged:** contracts, API, validation, export logic.

## Test results (actual, this run)

- `npm test`: 49/49 pass. `npm run typecheck`: pass. `npm run build`: pass. The bundle has no `OFFCUT_AI` names and no fixture loader.
- `tests/e2e/workflow-check.mjs` at 1600×900 with the fixture server: **29/29 pass** and no console errors. That is the earlier 13-check baseline plus editor, extraction, failure and repeatability checks.
- The same script against an unconfigured server: 2/2 pass (non-AI label, Compose disabled).
- Details are in `demo/EVIDENCE.md`. Raw results are in `demo/e2e-results-*.json`.

## Blockers (verification only)

1. No real photographs in `tests/fixtures/private/`, which didn't exist.
2. No authorized AI provider configured (`.env` absent).
3. No physical reconstruction.
4. A team member still needs to document a human review of an AI-assisted change.

## Contracts

The contracts are unchanged; see `README.md`.

## Commands

`npm install` · `npm run dev` · `npm test` · `npm run typecheck` · `npm run build`

Fixture demo: `env OFFCUT_AI_PROVIDER=fixture npm run dev`, then open `http://localhost:5173/?fixture=/tests/fixtures/synthetic-scraps.png`.

Recording and checks: see `DEMO.md`.
