# Known Gaps & Post-Exam Backlog

## 1. `infocast-stop` leaves InfoCast buffers open
- **Location:** `elisp/infocast.el` (`infocast-stop`, lines 473–482)
- **Current behavior:** Stops the Node process, clears stage overlays (`infocast-stage-clear`), and clears the mode-line HUD, but leaves `*InfoCast*`, `*InfoCast Stage*`, `*InfoCast Visual*`, `*InfoCast Canvas*`, and `*InfoCast Tutor Prompt*` buffers open (and does not check/clean up a stale `control.sock` if the daemon exited abnormally).
- **Expected behavior:** Kill InfoCast-owned buffers (and close/restore windows cleanly) when stopping a session so exiting and starting a fresh session feels clean.

## 2. Other Gaps Observed During Real Usage (2026-12-11 / 2026-12-12)
- **CLI error output on Effect `TaggedError`:** `src/cli.ts` (`err instanceof Error ? err.message : String(err)`) prints an empty line when a `Data.TaggedError` (e.g. `CueResolutionError`, `VerificationError`) fails without a `.message` string. Should format `Cause.pretty` / error fields cleanly.
- **Cold-cache `local-kokoro` timeout:** `src/narration/NarrationProvider.ts` uses a `180_000 ms` `spawnSync` timeout, which times out on first run while `uv` downloads PyTorch + CUDA wheels (~2.5+ GB). Consider streaming progress, raising/removing cold-install timeout, or adding a zero-Python `kokoro-js` (`onnxruntime-node`, ~86 MB quantized ONNX) provider.
- **Direct PDF / Buffer Read-Aloud Mode (Feature Gap):** Support pointing InfoCast directly at any Emacs buffer or `pdf-tools` PDF without pre-authoring a course—streaming sentence-by-sentence TTS ahead of playback with live highlight/auto-scroll, saved reading position per file, speed controls, and one-key manual `org-remark` annotations.
