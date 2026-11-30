# InfoCast (`infocast`) — Architecture & Specification

> **Status:** Finalized Design Specification (ready for implementation)  
> **Name:** **`infocast`** — a play on Emacs's classic GNU `Info` manual (`C-h i`) brought to life as a voice-narrated, interactive learning cast (right alongside `info:` and `man:` as an Org-mode link protocol: `[[infocast:...]]`).  
> **Inspiration:** [`kitlangton/effect-institute`](https://github.com/kitlangton/effect-institute) — generalized from code-only web lessons into an **Emacs-native, ambient + active, multi-modal learning studio** for *any* domain (code, math, papers, architecture, history, finance, languages, video lectures).

---

## 1. Vision & Core Thesis

`effect-institute`'s deepest idea is actually **domain-agnostic**:
> A **word-anchored cue timeline (`on("word")`)** drives declarative state transitions on any synchronized visual or interactive stage — keeping voice narration, transcript, and visual mental models locked together.

Bringing this into Emacs as **InfoCast** adds four capabilities a web player cannot match:
1. **Focused & Ambient Learning Modes:** Study deeply in a split-pane studio, OR keep narration playing while doing other work in a different Emacs workspace (`space-tree` / LifeOS) with **global speed, scrubbing, rewind, and quick-bookmark controls from any buffer**, plus non-disruptive ambient checkpoint handling.
2. **Universal Multi-Modal Stages (Not Just Code):** One pluggable `StagePlugin` architecture drives native Emacs buffers (morphing code, real repo files, Org/Markdown prose with `org-remark`, structured tables), live vector graphics (SVG layer/ID focus, `dot`/Graphviz, D2, Mermaid, PlantUML, Excalidraw), progressive LaTeX/MathJax/Typst equations, Vega-Lite/Gnuplot plots, `pdf-tools` papers/textbooks, `embr.el` interactive HTML5 Canvas applets, and `mpv`/`yt-dlp` YouTube/video clips.
3. **Active Recall & Real Practice (Code & Non-Code):** Mid-lesson checkpoints, graded quizzes, real Emacs coding assignments (build-verified against starter/solution tests), **Feynman teach-back explanations**, concept-graph mastery tracking, and spaced review.
4. **First-Class Org-mode / Org-roam / `org-remark` & `agent-shell` Integration:** Native `infocast:` Org links at the exact spoken word, `org-remark` marginalia tied to narration timestamps, read-only Org-roam backlinks, and an `agent-shell` Tutor that knows the exact word, visual stage, and exercise state.

---

## 2. System Architecture

```mermaid
flowchart LR
  subgraph Authoring["1. Agent / Human Authoring"]
    Skill["infocast-author Skill"] --> DSL["Course DSL (TS / JSON)"]
    DSL --> Compiler["Compiler & Verifier"]
    Compiler -->|"Compile visuals & verify"| StageBuild["Stage Compilers\n(SVG / MathJax / Vega / dot / D2 / Tests)"]
    Compiler -->|"Synthesize + align"| TTS["NarrationProvider\n(ElevenLabs | Kokoro | Piper | Synthetic)"]
    StageBuild --> Bundle["Course Bundle\n(manifest.json + media + audio + timings)"]
    TTS --> Bundle
  end

  subgraph Runtime["2. Persistent Effect v4 Daemon (infocast)"]
    Bundle --> Engine["Playback, Cue & Mode Engine\n(Focused | Ambient)"]
    Engine <-->|"JSON IPC (~30Hz)"| MPV["mpv Engine\n(Audio + Video Clips)"]
    Engine <--> Store["Mastery & Progress Store\n($XDG_STATE_HOME/infocast)"]
    Engine --> Grader["Quiz, Code & Rubric Grader"]
    Engine --> UI["@effect/ui-emacs App\n(*InfoCast*)"]
  end

  subgraph Emacs["3. Native Emacs Host"]
    UI <-->|"NDJSON DOM / Events"| LeftPane["*InfoCast* Buffer\n(Transcript, Quizzes, Controls)"]
    Engine <-->|"Global Transport RPCs"| Global["infocast-global-mode\n(C-c I repeat-map + Mode-line HUD)"]
    Engine -->|"Stage Plugin RPCs"| Stage["Multi-Modal Stage\n(Buffers | SVG | pdf-tools | embr | mpv)"]
    Engine -->|"Context Packet RPC"| Tutor["agent-shell Tutor"]
    LeftPane <-->|"infocast: / Roam / org-remark"| Org["Org-mode / Org-roam / org-remark"]
  end
```

### Architectural Boundaries & Invariants
1. **Persistent Shared Daemon:** Playback lives in the `infocast` Unix-socket daemon, independent of whether `*InfoCast*` is visible. Switching workspaces (`C-c v`, `C-c z`, `C-c x`) never interrupts playback.
2. **No generic `eval` RPCs:** Emacs exposes only narrow, capability-scoped RPCs registered via `effect-ui-commands-register` (already implemented in `effect-ui-emacs`).
3. **Never steal focus in Ambient Mode:** When you are working in another workspace, playback controls, checkpoints, and cues never yank window focus or mutate your layout unless you explicitly pull `*InfoCast*` forward.
4. **Read-only repo & PDF walkthroughs:** Walkthrough stages never mutate source files or PDFs; dimming/callouts live in overlays (and user annotations go through explicit `org-remark` / Org-roam flows).
5. **Never write to the Org vault unprompted:** Org-roam backlink queries are strictly read-only; notes/highlights are created only on explicit user action.
6. **Verified before spoken:** `infocast build --verify` validates cues, visual builds, anchors, and assignment starter/solution tests *before* invoking TTS synthesis.
7. **Separation from ACP permissions:** Tutor integration uses audited public `agent-shell` APIs wrapped in `with-current-buffer` and never touches `agent-shell-permission-responder-function`.
8. **Zero-audio graceful degradation:** Every course plays identically in **Synthetic Text-Clock** mode with zero audio hardware, network, or API keys.

---

## 3. Global Ambient Playback & Scrubbing (From Anywhere in Emacs)

Designed specifically for your keymap conventions (`keys/global.el` — plain `global-map` on `C-c`, no Evil, `M-h`/`M-j`/`M-k`/`M-l` reserved for `windmove-*`, `C-c I` currently free):

### 3.1 `infocast-global-mode` + Repeatable Transport (`repeat-mode`)
When `infocast-global-mode` is enabled, **`C-c I`** (configurable `infocast-global-prefix`) opens a lightweight global transport map (with `repeat-mode` support so after `C-c I` you can tap keys repeatedly without re-pressing the prefix, plus an optional `transient` menu on `C-c I ?`):

| Key after `C-c I` | Repeat? | Action (Works in Any Buffer / Workspace / Terminal) |
|---|---|---|
| `SPC` | yes | Play / Pause audio or synthetic clock |
| `,` / `.` (or `b` / `f`) | yes | Scrub `-5s` / `+5s` |
| `<` / `>` (or `B` / `F`) | yes | Scrub `-30s` / `+30s` |
| `r` | yes | **Instant Rewind** — jump back to start of current sentence (or `-10s`) |
| `[` / `]` | yes | Previous / Next cue (or section at boundaries) |
| `-` / `+` / `0` | yes | Playback speed `-0.1x` / `+0.1x` / reset `1.0x` (clamped `0.5x`–`3.0x`) |
| `s` | no | Pick exact speed preset (`0.75x`, `1.0x`, `1.25x`, `1.5x`, `1.75x`, `2.0x`, `2.5x`) via `completing-read` |
| `l` | no | Toggle **A–B Loop** on current sentence/cue (great for dense explanations or language shadowing) |
| `m` | no | Toggle **Focused / Ambient** checkpoint policy |
| `k` | no | **Drop Ambient Bookmark** (saves exact `infocast:` moment + optional 1-line note without leaving your current buffer!) |
| `y` | no | Copy `[[infocast:...]]` Org link for current spoken word to kill-ring |
| `t` | no | **Ask Tutor** from anywhere (prompts in minibuffer → sends context packet to `agent-shell`) |
| `o` | no | Pop / jump to `*InfoCast*` studio workspace |

### 3.2 Ambient Mode-Line HUD (`infocast-mode-line-mode`)
Adds an unobtrusive, clickable indicator to `global-mode-string` only while a session is active:
- Playing: `[▶ 1.5x 01:14/03:20 · Retry Schedules]`
- Paused: `[⏸ 1.5x 01:14/03:20 · Retry Schedules]`
- Pending ambient checkpoints: `[▶ 1.5x · 2 checkpoints queued]`

### 3.3 Focused vs. Ambient Checkpoint Policy
Because you'll often absorb lessons passively while working elsewhere, `.pauseFor(checkpoint)` adapts to whether `*InfoCast*` is currently visible in the selected frame (or explicitly overridden):
- **`focused` mode (`*InfoCast*` visible):** Pauses playback and opens the checkpoint card / exercise right away.
- **`ambient` mode (`*InfoCast*` hidden or in another workspace):** Configurable `infocast-ambient-checkpoint-policy`:
  - **`queue-and-continue` (default):** Plays a subtle cue tick (optional), bookmarks the checkpoint in a *"Pending Checkpoints"* queue, and keeps narration flowing uninterrupted so you can knock out the checkpoints & quiz when you switch back!
  - **`pause-quietly`:** Pauses playback cleanly with a mode-line/echo notification, never stealing window focus.
- **Optional OS Media Keys (MPRIS):** Because playback runs in `mpv`, optional `mpv-mpris` integration lets Waybar / Hyprland hardware media keys control play/pause/seek even when Emacs isn't focused.

---

## 4. Universal Multi-Modal Stage Architecture (`StagePlugin`)

Instead of hardcoding a code renderer, every visual or interactive surface implements a clean **`StagePlugin`** interface:
- **Authoring DSL builder** (`stage.<kind>(id, config)`)
- **Build-time compiler / validator** (optional: compiles source diagrams/math/plots into cached `.svg` inside `.built/media/`, or validates file/PDF/video anchors)
- **Declarative cue state** (what `.state(...)` / `.focus(...)` / `.callout(...)` updates when `on("word")` triggers)
- **Emacs host renderer** (mapped to a small family of native Emacs RPCs)

### 4.1 Complete Stage Taxonomy

| Family | Stage Kind | Visual / Learning Superpower | Tooling & Local Readiness |
|---|---|---|---|
| **Text & Code** | **`code`** | `stack`/`line`/`slot` morphing code, `.focus()` dimming, inline `.callout()` overlays | 100% native Emacs (tree-sitter, LSP) |
| **Text & Code** | **`repo`** | Real codebase walkthroughs (pinned commit, symbol/line anchors, read-only overlays) | 100% native Emacs |
| **Text & Docs** | **`prose`** | Progressive-reveal Org/Markdown essays, proofs, primary sources, timelines, language dialogues with `slot` reveals, `.focus()` dimming, callouts, and **`org-remark` highlighting** | 100% native Emacs (`org-mode` + `org-remark`) |
| **Text & Docs** | **`table`** | Progressive matrix / truth-table / comparison / financial-statement reveals with row/col/cell focus | 100% native Emacs (`org-table` / `@effect/ui-emacs`) |
| **Vector & Diagrams** | **`svg`** | Raw or templated SVG with **per-cue layer toggles, element ID highlighting, dimming of non-focused nodes**, pan/zoom | 100% native Emacs (`image-mode` + librsvg, `rsvg-convert` installed) |
| **Vector & Diagrams** | **`diagram`** | Unified diagram DSL compiling to cached `.svg` with per-step variants or SVG-ID focus: **`graphviz` (`dot`)**, **`d2`** (native D2 layers/steps!), **`mermaid` (`mmdc`)**, **`plantuml`**, **`excalidraw`** (progressive group reveal) | `dot` already installed; `d2`/`mmdc`/`plantuml`/`excalidraw` auto-detected with clean fallback |
| **Math & Data** | **`math`** | Progressive LaTeX/Typst equation derivations (*3Blue1Brown*-style term highlighting & step morphing!) | **Zero-TeXLive default:** `mathjax-full` (Node → crisp SVG); optional `typst` / `pdflatex`+`dvisvgm` / `texpresso-view` |
| **Math & Data** | **`plot`** | Function curves, distributions, parameter sweeps, economics/stats charts rendered to SVG | **Zero-binary default:** `vega-lite` (Node → SVG); optional `gnuplot` / Python `matplotlib` |
| **Documents** | **`pdf`** | Research papers, textbooks, RFCs, sheet music: word cues jump to `page` + highlight normalized `bbox` regions or search anchors, paired with **`org-remark`** annotations | **`pdf-tools` (`pdf-view-mode`) already installed** in your dotfiles! |
| **Interactive Web** | **`canvas`** | Custom HTML5 Canvas / SVG / D3 / Pixi / physics / interactive sliders (*Explorable Explanations*) synced to cue timeline via local WebSocket | **`embr.el` (Chromium inside Emacs 32 native canvas) already installed** in your dotfiles! |
| **Video & Audio** | **`video`** | Timestamped YouTube or local video clips embedded into lessons (`url`, `startSec`, `endSec`) — pauses narration, plays clip in `mpv`, resumes seamlessly | **`mpv` + `yt-dlp` already installed** on your system! |
| **Music & Audio** | **`score`** | Sheet music & ear training (**LilyPond** / `org-lilypond` or ABC notation): compiles to crisp `.svg` staves (with per-cue colored note/measure highlights!) **plus** rendered MIDI→audio clips played inline via `mpv` (e.g., *"hear the tritone resolve"*) | Pluggable `lilypond` (`-dbackend=svg`) + `fluidsynth`/`timidity` → `.opus` (cached in `.built/media/`) |
| **Meta / Review** | **`concept-graph`** | Auto-generated visual concept dependency map colored live by your mastery state (mastered / learning / due for review) | Compiled via `dot` → SVG |

> **Zero-bloat rule:** You never have to install everything up front. Out of the box (Phase 1–3), `code`, `repo`, `prose`, `table`, `svg`, `graphviz` (`dot`), `math` (`mathjax-full`), `plot` (`vega-lite`), `pdf` (`pdf-tools`), `video` (`mpv`+`yt-dlp`), and `canvas` (`embr.el`) work immediately with tools already on your machine + pure JS packages. External compilers (`d2`, `mmdc`, `plantuml`, `gnuplot`, `typst`, `excalidraw`) plug straight into the same `DiagramCompiler` port whenever installed.

---

## 5. Course Bundle & Unified Lesson DSL (`infocast/1`)

```text
<course-dir>/
├── course.ts                  # Source DSL (or course.json)
├── chapters/
│   ├── 01-intro.ts
│   └── 02-deep-dive.ts
├── assets/                    # Optional PDFs, SVGs, Excalidraw files, Canvas applets
├── exercises/
│   └── 01-practice/
│       ├── starter/
│       └── solution/
└── .built/                    # Deterministic compiled bundle
    ├── manifest.json          # Compiled course IR (infocast/1)
    ├── media/<hash>.svg       # Pre-compiled diagrams, math equations, plots
    ├── audio/<section>.opus   # Normalized narration audio (ffmpeg)
    └── timings/<section>.json # Word-level timestamps (ms)
```

### 5.1 Multi-Modal Flow Example
Notice how the **exact same `on("word")` timeline** seamlessly coordinates *any* combination of stages inside one section:

```ts
const section1 = section("01-backoff-intuition", {
  title: "Why Exponential Backoff Prevents Thundering Herds",
  concepts: ["distributed.thundering-herd", "effect.retry", "schedule.exponential"],
  stages: [
    stage.diagram("herd-diagram", {
      engine: "graphviz", // or "d2" | "mermaid" | "plantuml" | "excalidraw"
      variants: {
        synchronized: `digraph { Clients -> API [color=red, label="all at t=1s"] }`,
        jittered:     `digraph { C1 -> API [label="1.1s"]; C2 -> API [label="1.7s"]; C3 -> API [label="2.4s"] }`,
      },
    }),
    stage.math("backoff-formula", {
      engine: "mathjax",
      steps: {
        base:   String.raw`d_n = d_0 \cdot 2^n`,
        jitter: String.raw`d_n = \color{#7aa2f7}{\text{rand}(0,\, d_0 \cdot 2^n)}`,
      },
    }),
    stage.code("retry-code", {
      lang: "typescript",
      lines: stack(
        line("import", 'import { Effect, Schedule } from "effect"'),
        line("policy", [
          "const policy = Schedule.exponential(\"100 millis\")",
          slot.optional("jitter", ".pipe(Schedule.jittered)"),
        ]),
      ),
    }),
  ],
  script: `
    When an upstream service blips, naive retries hammer it all at once—a thundering herd.
    Mathematically, exponential backoff doubles the wait on each attempt,
    and adding full jitter spreads clients across the interval.
    In Effect v4, that entire strategy is a single composable Schedule value.
  `,
  flow: [
    atStart().stage("herd-diagram").variant("synchronized"),
    on("Mathematically").stage("backoff-formula").variant("base"),
    on("jitter").stage("backoff-formula").variant("jitter"),
    on("spreads").stage("herd-diagram").variant("jittered"),
    on("Effect").stage("retry-code").slots({ jitter: "hidden" }).focus("policy"),
    on("composable").slots({ jitter: "shown" }).callout("policy", "Prevents synchronized retry spikes", { style: "info" }),
  ],
})
```

### 5.2 Strict Compile-Time Word Resolution
- **`on(word, opts?)`** matches case-insensitively against punctuation-stripped script tokens (`nth`, `after`, `before`, or multi-word `phrase`).
- **Ambiguity is a compile error:** Unqualified matches appearing multiple times fail loudly with surrounding-context diagnostics so agents self-correct immediately.
- **Monotonicity check:** Cues must resolve in non-decreasing `wordIndex` order.

---

## 6. Assessments: Checkpoints, Quizzes & Assignments (Code & Non-Code)

All assessments tag `concepts: string[]` so performance feeds directly into per-concept mastery & spaced review.

### 6.1 Mid-Lesson Checkpoints (`.pauseFor(id)`)
Respects Focused vs. Ambient listening policy (`queue-and-continue` when ambient!):
- **`single-choice` / `predict-output`**: Quick conceptual check with per-option misconception feedback.
- **`pick-target`**: Pick a line in a `code`/`prose` stage (or node/region) to diagnose a flaw or identify a key concept.
- **`micro-exercise`**: Quick edit in a scratch buffer with fast deterministic check.

### 6.2 Quizzes (Dedicated Quiz Tab + Cross-Course Weak-Spot Review)
- `single-choice`, `multi-select`, `output-prediction` / `exact-answer` (numeric, formula, translation, or output match), `line-diagnosis`, and `short-answer` (rubric self-check or optional `agent-shell` rubric grader, clearly marked `rubric-graded` vs `deterministic`).
- **Audio Prompts (`audioPrompt`):** Any quiz question or checkpoint can attach a playable audio clip (rendered LilyPond chord/interval for **ear training**, spoken phrase for **language listening**, or lecture excerpt) with one-key replay (`r`) and slow-down (`-`).
- **Inline Cue Audio Clips (`.playClip(id)`):** Any `on("word")` cue can pause narration, play a short musical example or audio sample via `mpv`, and automatically resume narration afterward.
- **Flashcard / Spaced-Review Queue:** Missed items and concept summaries feed an SM-2 review queue (`Due for Review` tab), optionally exportable to Org/Org-roam.

### 6.3 Assignments (Two First-Class Modes)
1. **Coding / Executable Assignments:**
   - Materializes `exercises/<id>/starter/` into `$XDG_STATE_HOME/infocast/workspaces/<course>/<id>/` and opens in `infocast-exercise-mode` (`C-c C-c` check, `C-c C-h` progressive hint, `C-c C-r` reset, `C-c C-t` Ask Tutor).
   - **Build-Time Proof of Solvability:** `infocast build --verify` proves `starter/` fails and `solution/` passes tests before shipping.
2. **Non-Code Assignments (Feynman Teach-Back, Proof, Essay, Diagram, Case Analysis):**
   - Opens a structured Org/Markdown response buffer (or diagram/math buffer) with prompt + rubric criteria.
   - `C-c C-c` submits for self-assessment checklist OR sends the learner's explanation + rubric to the `agent-shell` Tutor for structured feedback on accuracy, clarity, and blind spots!

---

## 7. Org-mode, Org-roam & `org-remark` Integration (Day One)

Fits seamlessly with your existing `org/org.el` (`org-directory`, `org-id-link-to-org-use-id t`) and `org/org-roam.el` (`roam/`, `org-roam-db-autosync-mode 1`):

1. **Custom `infocast:` Org Link Protocol (`infocast-org.el`):**
   - `[[infocast:<course-id>]]` — open / resume course
   - `[[infocast:<course-id>#<section-id>]]` — jump to section
   - `[[infocast:<course-id>#<section-id>@w<idx>]]` or `@<cue-id>` or `@<mm:ss>` — seek directly to exact spoken word + synced stage
   - `[[infocast:<course-id>#<section-id>?tab=quiz]]` / `?tab=assignment` — jump straight to assessment
2. **`org-store-link` Everywhere:** Pressing `org-store-link` inside `*InfoCast*` (or `C-c I y` from *any* buffer!) captures an exact deep link with quote & timestamp.
3. **Org-roam Bidirectional Flow:**
   - `n` in `*InfoCast*` invokes `org-roam-node-find` seeded with the active section/concept and pushes the `infocast:` link onto the Org link stack (strictly user-initiated).
   - Read-only `infocast.listOrgBacklinks` queries `org-roam-db-query` to show a collapsible **"Linked Org-roam Notes"** strip inside `*InfoCast*`.
4. **`org-remark` Annotation Sync (Optional when `org-remark` is installed):**
   - On `prose`, `code`, and `pdf` stages, InfoCast hooks `org-remark` (if present) so highlights you make while studying automatically record the current `[[infocast:<course>#<section>@w<idx>]]` backlink in the marginalia note — letting you jump from any future highlight straight back to the narration explaining it!

---

## 8. Narration & Word-Level Timing Pipeline

### 8.1 Unified `NarrationProvider` Port + Content-Addressed Cache
- **`elevenlabs`** — Cloud studio quality via `/with-timestamps` + DP word aligner → `.opus` (`ffmpeg`).
- **`local-kokoro`** — Default local offline provider via isolated `uv` Kokoro-82M runner (Apache-2.0, natural voices, CPU/GPU) + forced alignment → DP word aligner → `.opus`.
- **`local-piper`** — Lightweight CPU-only local fallback when `piper` is on `PATH`.
- **`synthetic`** — Zero-dependency built-in text clock (syllable + punctuation pacing at configurable WPM) — always available for instant draft iteration, silent study, and CI tests.
- **Content-Addressed Cache (`$XDG_CACHE_HOME/infocast/narration/<sha256>.{opus,timings.json}`):** Tweaking visual stages, diagrams, cues, or quizzes never re-synthesizes unchanged audio.

### 8.2 Playback Clock (`mpv` JSON IPC)
- Runs `/usr/bin/mpv --idle=yes --no-video --no-terminal --really-quiet --input-ipc-server=...` as an Effect `Scope` resource.
- Supports smooth speed changes (`set_property speed` with pitch preservation), millisecond seeking, A–B looping, and video clip handoff (dedicated visible `mpv` window when a `video` stage cue plays a YouTube/local clip, pausing narration until clip completion).
- Diff-only Emacs updates: `@effect/ui-emacs` patches only when `activeWordIndex` changes (~3×/sec); stage RPCs fire only when `activeCueIndex` changes.

---

## 9. Emacs RPC Contract & Keybindings

### 9.1 Capability-Scoped RPCs (`effect-ui-commands-register`)
| RPC Method | Purpose |
|---|---|
| `infocast.renderTextStage` | Update managed right-pane buffer for `code` / `prose` / `table` stages (major mode, slot pulse, `.focus` dimming overlays, `.callout` overlays) |
| `infocast.showRepoAnchor` | Open real repo file read-only, jump to symbol/line anchor, apply overlays |
| `infocast.renderVisualStage` | Display compiled `.svg` / image in managed visual stage buffer (with zoom/fit & live SVG highlight variant swap) |
| `infocast.showPdfAnchor` | Open PDF in `pdf-view-mode`, jump to `page`, highlight `bbox` / search region |
| `infocast.renderCanvasStage` | Open/sync local interactive HTML5 Canvas applet inside `embr.el` (with clean fallback if unavailable) |
| `infocast.openExercise` | Open materialized exercise or Feynman teach-back buffer in `infocast-exercise-mode` |
| `infocast.pickStageLine` | One-shot line picker for `line-diagnosis` checkpoints/quizzes |
| `infocast.askTutor` | Deliver structured lesson context packet to `agent-shell` (`with-current-buffer`) |
| `infocast.listOrgBacklinks` / `infocast.openOrgNode` | Read-only Org-roam backlinks + user-initiated Roam node jump |
| `infocast.updateAmbientHud` | Push compact playback state (`playing/paused`, `speed`, `time`, `pendingCheckpoints`) to Emacs `global-mode-string` |
| `infocast.clearStage` | Clean up stage overlays/buffers |

### 9.2 Local `*InfoCast*` Keybindings (Plain `special-mode`, No `M-h`/`M-l` Collisions)
- `SPC` — Play / Pause
- `RET` — Jump playback to word at point (or activate button/choice/Roam note)
- `,` / `.` — Scrub `-5s` / `+5s` (`<` / `>` for `-30s` / `+30s`)
- `r` — Rewind to current sentence start
- `[` / `]` — Previous / Next cue
- `-` / `+` / `0` / `s` — Speed down / up / reset / pick preset
- `l` — Toggle A–B loop on current sentence/cue
- `m` — Toggle Focused vs Ambient checkpoint mode
- `g` — Jump to Chapter / Section via `completing-read`
- `1` / `2` / `3` — Switch tabs: Lesson / Quiz / Assignment
- `o` — Focus right-pane Stage / Exercise buffer
- `t` — Ask Tutor (`agent-shell`)
- `n` / `y` — Open Org-roam note / Copy `infocast:` Org link (`C-c l` also invokes `org-store-link`)

---

## 10. Agent Authoring Workflow (`infocast-author` Skill)

Any coding/research agent can create a course from **any source material**:
- **Topic request:** *"Teach me Effect v4 typed errors & schedules"*, *"Teach me Bayesian inference with plots & derivations"*, *"Teach me options Greeks with visual payoff curves"*
- **Repository:** *"Walk me through `~/Work/review-workbench` and quiz me on its concurrency invariants"*
- **PDF paper / book chapter:** *"Turn `attention-is-all-you-need.pdf` into a narrated walkthrough synced to the PDF pages + MathJax equations + Feynman check"*
- **YouTube lecture:** *"Pull the transcript from `<url>` with `yt-dlp`, distill it into a 4-part interactive course with key video clips, diagrams, and a quiz"*

Pipeline: **Syllabus brief → DSL generation → `infocast build --verify` (schema, cues, diagrams/math/plots, anchors, starter/solution tests) → TTS synthesis (cached) → `M-x infocast-open`.**

---

## 11. Repository Layout & Phased Delivery Milestones

**Standalone repo:** `~/Work/infocast` (consuming `@effect/ui-emacs` via `file:../effect-ui-emacs/packages/ui-emacs`, wired into `~/Work/dotfiles/config/emacs/`).

```text
infocast/
├── docs/
│   └── spec.md
├── src/
│   ├── schema/          # Course IR (infocast/1), multi-modal stage schemas, Assessment & Mastery
│   ├── dsl/             # Ergonomic TS builders (stack, line, slot, on, stage.*, course)
│   ├── compiler/        # Word tokenizer, cue resolver, stage compilers (SVG/MathJax/Vega/dot/D2/Mermaid), verifiers
│   ├── narration/       # NarrationProvider, WordAligner, ElevenLabs, LocalKokoro, LocalPiper, Synthetic, Cache
│   ├── playback/        # MpvEngine (audio + video clips), SyntheticClock, PlaybackEngine (focused/ambient, A-B loop)
│   ├── assessment/      # Quiz engine, Code & Feynman assignment manager, MasteryStore (SM-2)
│   ├── ui/              # @effect/ui-emacs InfoCastApp (Narrator, Quiz, Assignment, Review, Library)
│   ├── cli.ts           # `infocast build | verify | list | synth`
│   └── Daemon.ts        # Persistent Unix-socket + `--stdio` daemon
├── elisp/
│   ├── infocast.el              # Core client, *InfoCast* UI, global-mode, C-c I repeat-map, mode-line HUD
│   ├── infocast-stage.el        # Native text/code/repo/prose/table + SVG image + pdf-tools + embr canvas renderers
│   ├── infocast-exercise.el     # Coding & Feynman assignment buffer minor mode
│   ├── infocast-org.el          # Day-1 `infocast:` link type, org-store-link, Org-roam backlinks, org-remark bridge
│   ├── infocast-tutor.el        # `agent-shell` Tutor context packet integration
│   └── test/
├── skills/
│   └── infocast-author/SKILL.md
└── examples/
    └── effect-v4-resilience/    # Golden Effect v4 course showcasing multi-modal stages + quiz + assignment
```

### Delivery Milestones
- **M1 — Universal DSL, Schema & Compiler:** `infocast/1` Effect Schema IR, `stage.{code,repo,prose,table,svg,diagram,math,plot,pdf,canvas,video,score}`, `on("word")` strict cue resolver with ambiguity diagnostics, Graphviz (`dot`) / MathJax / Vega-Lite / pluggable diagram & LilyPond (`-dbackend=svg` + MIDI→audio) compilers, codebase & assignment solvability verifiers, unit tests.
- **M2 — Playback, Ambient Control & Narration Pipeline:** `WordAligner`, `SyntheticClock`, `mpv` JSON IPC engine (speed, scrubbing, A–B loop, video clip handoff), Focused vs. Ambient checkpoint state machine, content-addressed cache, `ElevenLabs` + `LocalKokoro` (`uv`) + `LocalPiper` providers, unit tests.
- **M3 — Native Emacs Multi-Modal Stage, Global HUD & Org/Roam/Remark:** `*InfoCast*` `@effect/ui-emacs` app, `infocast-global-mode` (`C-c I` repeatable global transport + `global-mode-string` ambient HUD), `infocast-stage.el` (native text/code/prose/repo + SVG image + `pdf-tools` + `embr.el` canvas bridge), `infocast-org.el` (`infocast:` link protocol, `org-store-link`, read-only Org-roam backlinks, `org-remark` bridge), ERT & headless E2E tests.
- **M4 — Checkpoints, Quizzes, Assignments (Code + Feynman) & Mastery:** Mid-lesson `.pauseFor()` (with ambient queue), Quiz tab (all question types + SM-2 weak-spot review), `infocast-exercise.el` (materialized coding workspaces + Feynman teach-back buffers), durable `MasteryStore`.
- **M5 — `agent-shell` Tutor, `infocast-author` Skill & Golden Effect v4 Course:** `infocast-tutor.el`, `skills/infocast-author/SKILL.md` (covering topic, repo, PDF, and YouTube ingestion), CLI `infocast build --verify`, built-in `examples/effect-v4-resilience/` (combining morphing Effect v4 code, a `dot` state/retry diagram, a MathJax backoff formula, a checkpoint, a quiz, and a verified Effect 4.1.7 assignment), and dotfiles Emacs wiring.
