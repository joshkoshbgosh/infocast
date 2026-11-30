# InfoCast (`infocast`)

An **Emacs-native, voice-narrated, multi-modal interactive learning studio** built on Effect v4 and [`@effect/ui-emacs`](../effect-ui-emacs), inspired by [`kitlangton/effect-institute`](https://github.com/kitlangton/effect-institute).

- **Word-anchored cue timeline (`on("word")`, `onPhrase(...)`, `nth`, `after`)** — visual updates bind to spoken words, never brittle timestamps, with compile-time ambiguity & monotonicity checks.
- **Global ambient playback from ANY Emacs workspace (`C-c I`)** — persistent Unix-socket daemon + repeatable transport map (`SPC` play/pause, `,`/`.` ±5s, `r` rewind sentence, `-`/`+`/`s` speed, `l` A–B loop, `k` ambient bookmark, `y` copy Org link, `t` Ask Tutor) + live `global-mode-string` HUD + non-disruptive `queue-and-continue` ambient checkpoint mode.
- **Universal Multi-Modal Stages:** `code`, `repo`, `prose` (`org-mode` + `org-remark`), `table`, `svg`, `diagram` (`dot`/Graphviz, D2, Mermaid, PlantUML, Excalidraw), `math` (LaTeX/MathJax/Typst), `plot` (Vega-Lite/Gnuplot), `pdf` (`pdf-tools` + `org-remark`), `canvas` (`embr.el` interactive HTML5 Canvas), `video` (`mpv` + `yt-dlp`), `score` (LilyPond / `org-lilypond` sheet music + MIDI audio), and `concept-graph`.
- **Day-1 Org-mode & Org-roam integration:** Custom `[[infocast:course#section@w42][...]]` link protocol, `org-store-link`, user-triggered Org-roam note jump (`n`), and passive read-only Org-roam backlink discovery.
- **Active recall & real practice:** Mid-lesson checkpoints, graded quizzes, SM-2 concept mastery & spaced review, build-verified coding assignments (`starter` fails, `solution` passes), Feynman teach-back buffers, and contextual `agent-shell` Tutor Q&A.
- **Pluggable TTS with content-addressed cache:** `synthetic` (zero-dependency text-clock), `local-kokoro` (offline Kokoro-82M via `uv`), `local-piper`, and `elevenlabs` (`/with-timestamps`).

## Quick Start

```bash
# 1. Build & verify the golden Effect v4 sample course (synthetic text-clock)
pnpm cli build examples/effect-v4-resilience --verify --provider synthetic

# 2. Optional: synthesize offline voice with Kokoro-82M (requires `uv` & `ffmpeg`)
pnpm cli build examples/effect-v4-resilience --verify --provider local-kokoro

# 3. Optional: synthesize studio voice with ElevenLabs
ELEVENLABS_API_KEY=... pnpm cli build examples/effect-v4-resilience --verify --provider elevenlabs

# 4. Run persistent daemon (survives workspace switches)
pnpm start -- --course examples/effect-v4-resilience/.built/manifest.json
```

## Emacs Usage

Load `elisp/` (wired automatically in `dotfiles/config/emacs/.config/emacs/agents/infocast.el`):

- `M-x infocast-open` — open a course directory or `.built/manifest.json`
- `M-x infocast-connect-daemon` — attach to a running persistent daemon
- `M-x infocast-global-mode` — enable global ambient transport under **`C-c I`** + mode-line HUD

### Global Ambient Controls (`C-c I` — works in any buffer/workspace, `repeat-mode` enabled)

| Key | Action |
|---|---|
| `SPC` | Play / Pause |
| `,` / `.` (or `b` / `f`) | Scrub `-5s` / `+5s` |
| `<` / `>` | Scrub `-30s` / `+30s` |
| `r` | Rewind to start of current sentence |
| `[` / `]` | Previous / Next cue |
| `-` / `+` / `0` / `s` | Speed `-0.1x` / `+0.1x` / `1.0x` / pick preset |
| `l` | Toggle A–B sentence loop |
| `m` | Toggle Focused vs. Ambient checkpoint mode |
| `k` | Drop ambient bookmark without leaving current buffer |
| `y` | Copy `[[infocast:...]]` Org link for current spoken word |
| `t` | Ask `agent-shell` Tutor with current lesson context |
| `o` | Jump to `*InfoCast*` studio buffer |

## Development & Tests

```bash
pnpm check
pnpm build
pnpm test
EMACS=/home/joshkosh/Work/emacs-nix/result/bin/emacs pnpm test:elisp
```
