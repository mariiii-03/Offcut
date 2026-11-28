# Offcut demo

## Delivered (this recording)

- **Video:** `demo/OFFCUT_Demo.mp4`. Silent, 3:24, 1600×900. It uses synthetic inputs and the FIXTURE composition mode, which is not AI.
- **Narration script:** `demo/VOICEOVER_SCRIPT.md`, timed to the video.
- **Evidence:** `demo/EVIDENCE.md`.
- **Screenshots:** `demo/screenshots/`.
- **Exported files:** `demo/exports/`.

## Re-record (for example with real photos or live AI)

```
# Terminal 1. Use "env OFFCUT_AI_PROVIDER=fixture" for the offline mode, or configure .env for live AI.
env OFFCUT_AI_PROVIDER=fixture npx vite --port 5179 --strictPort
# Terminal 2
google-chrome --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/offcut-chrome --hide-scrollbars about:blank
# Terminal 3: video, photo, then a photo that should be rejected
node tests/e2e/record-demo.mjs demo/OFFCUT_Demo.mp4 tests/fixtures/private/sample1.jpg tests/fixtures/synthetic-scraps-edge.png
```

How the recorder works:
- It drives the real UI with pointer and keyboard input only.
- It adds only presentation overlays: a cursor dot, captions, and a viewer for the exported files.
- It saves screenshots to `demo/screenshots/`.
- `PACE=1.75` (the default) stretches pauses so there's room for narration.
- If the photo file name doesn't contain "synthetic", the intro caption says it's a real photo.
- If the server is live, the captions don't mention fixture mode.

Regression check (prints 29 pass/fail lines): `node tests/e2e/workflow-check.mjs 5179 /tmp/results.json`.

## Add the voiceover (Fedora)

1. Record narration while the video plays, following `demo/VOICEOVER_SCRIPT.md`. GNOME Sound Recorder, Audacity, or OBS with the mic only all work.
2. Export the narration as `voiceover.wav`, already timed to the video.
3. Merge it:

```bash
ffmpeg -i demo/OFFCUT_Demo.mp4 -i voiceover.wav -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 160k \
  -af apad -shortest -movflags +faststart demo/OFFCUT_Final.mp4
ffprobe -v error -show_entries format=duration:stream=codec_name,width,height -of default=noprint_wrappers=1 demo/OFFCUT_Final.mp4
```

Manual fallback (OBS):
1. Run `npm run dev` and open `http://localhost:5173` at 1600×900.
2. Follow the same sequence: import, extraction, drag/rotate/layer, compose, accept, lock and recompose, both exports, a locked-edit attempt, a rejected photo, then the exported files.

Never present fixture output as AI.
