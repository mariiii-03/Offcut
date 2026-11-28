# Offcut demo script

Only show the live AI step if `OFFCUT_AI_PROVIDER` is set to `anthropic` or `openai` with an authorized key. Never present fixture output as AI.

## Real-photo demo

1. Lay 5–8 separated, contrasting paper scraps flat on a plain matte background and photograph them from directly overhead. Keep personal details out of the frame.
2. Run `npm run dev` and open http://localhost:5173.
3. Choose the photo. Show the piece count, open the extraction preview, and point out the inventory IDs.
4. Drag a piece, rotate it, bring it forward, then lock it.
5. Enter a goal such as "a bird in flight" and press Compose. Show the preview, then accept it.
6. Press Compose again. Show that the locked piece's centre, angle and layer are unchanged.
7. Export the artwork PNG and the assembly guide.
8. Rebuild the collage with the real paper by following the guide, and photograph it next to the guide.
9. Repeat with a second real photo.

## Offline demo (synthetic image, fixture provider, not AI)

```
node tests/fixtures/make-synthetic-photo.mjs     # regenerates tests/fixtures/synthetic-scraps.png
env OFFCUT_AI_PROVIDER=fixture npm run dev
# open http://localhost:5173/?fixture=/tests/fixtures/synthetic-scraps.png
```

The app shows banners saying "SYNTHETIC FIXTURE" and "FIXTURE … NOT AI". The `?fixture=` parameter works only in the dev server.

Automated browser check (headless Chrome through the DevTools protocol):

```
env OFFCUT_AI_PROVIDER=fixture npx vite --port 5179 --strictPort
google-chrome --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/offcut-chrome about:blank
node tests/e2e/workflow-check.mjs 5179 /tmp/offcut-shot.png
```

Evidence captured from the synthetic image and fixture provider is in `docs/`.
