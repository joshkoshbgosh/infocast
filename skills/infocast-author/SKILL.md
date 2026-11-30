---
name: infocast-author
description: Author, verify, synthesize, and launch narrated, multi-modal interactive InfoCast courses for Emacs on any topic, repository, PDF paper, YouTube lecture, or music theory score.
---

# InfoCast Course Authoring Skill (`infocast-author`)

Use this skill whenever the user asks you to create a narrated, interactive course, walkthrough, study module, or quiz playable inside Emacs with **InfoCast** (`~/Work/infocast`).

## Core Principles

1. **Choose the right stages for the domain (never force code onto non-code topics!):**
   - **Programming / APIs:** `stage.code` (`stack`, `line`, `slot`, `slot.optional`) + `stage.diagram` + `assignment.coding`.
   - **Codebase walkthroughs:** `stage.repo` (pinned files + symbol/line anchors, read-only) + `stage.diagram` (architecture) + `quiz` (`line-diagnosis`, `single-choice`).
   - **Math / Physics / Economics / ML:** `stage.math` (progressive LaTeX steps with `\color{#7aa2f7}{...}` focus) + `stage.plot` + `stage.prose` + `assignment.feynman`.
   - **Research Papers / Books:** `stage.pdf` (page + bbox/search anchors, `orgRemark: true`) + `stage.math` + `stage.diagram` + `assignment.feynman`.
   - **Music Theory / Ear Training:** `stage.score` (`lilypond` with `-dbackend=svg` + `midi: true`) + `.playClip(...)` + quiz `audioPrompt`.
   - **YouTube Lectures:** Fetch transcript/chapters via `yt-dlp`, distill into structured sections with `stage.video` clips (`startSec`/`endSec`) + `stage.diagram` + `quiz`.
   - **Interactive Simulations:** `stage.canvas` (local HTML5 Canvas/SVG applet rendered via `embr.el`, with clean `fallbackText`).

2. **Write spoken narration for the ear, not a textbook:**
   - Short, conversational sentences (10–20 words each) so `r` (rewind sentence) and `l` (A–B loop) feel crisp.
   - Anchor visual transitions to **unique, meaningful words** using `on("word")` or `onPhrase("two words")` or `on("word", { nth, after })`.
   - Never guess raw millisecond timestamps.

3. **Always verify BEFORE synthesizing paid voice audio:**
   - First iterate with `--provider synthetic --verify` (instant, free, checks schema + unambiguous monotonic word cues + repo/PDF anchors + assignment starter-fails/solution-passes!).
   - Once `--verify` passes cleanly, optionally synthesize voice with `--provider local-kokoro` (offline) or `--provider elevenlabs` (cloud, requires `ELEVENLABS_API_KEY`).

## Authoring Workflow

1. **Propose a brief syllabus** (2–5 sections, concepts, chosen stage types, checkpoint & assignment plan).
2. **Create a course directory** (e.g., `~/Work/infocast/courses/<slug>/` or user-specified folder) with `course.ts` (importing builders from `infocast/dsl/Builders` or relative path) and `exercises/<id>/{starter,solution}/` if coding assignments are included.
3. **Compile & Verify Gate:**
   ```bash
   pnpm --dir ~/Work/infocast cli build <course-dir> --verify --provider synthetic
   ```
   - If `CueResolutionError` reports an ambiguous word match, add `{ nth }` or `{ after }` or switch to `onPhrase(...)`.
   - If `VerificationError` fails on an assignment, ensure `starter/` fails `checkCommand` and `solution/` passes `checkCommand`.
4. **Optional Voice Synthesis:**
   ```bash
   pnpm --dir ~/Work/infocast cli build <course-dir> --verify --provider local-kokoro
   # or: ELEVENLABS_API_KEY=... pnpm --dir ~/Work/infocast cli build <course-dir> --verify --provider elevenlabs
   ```
5. **Launch Instructions for the User:**
   - Give the user the compiled manifest path and the `[[infocast:<course-id>][<title>]]` Org link so they can open it with `M-x infocast-open` or directly from Org/Org-roam!
