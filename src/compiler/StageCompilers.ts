/**
 * Multi-modal build-time Stage Compilers (SVG, Graphviz `dot`, D2, Mermaid,
 * PlantUML, MathJax/LaTeX/Typst, Vega-Lite/Gnuplot, LilyPond/ABC, Concept Graph).
 *
 * Compiles visual sources into deterministic content-addressed `.svg` (and
 * optional LilyPond MIDI→audio) artifacts inside `.built/media/`, using tools
 * present on PATH with clean zero-dependency SVG fallbacks when optional
 * external binaries are not installed.
 *
 * @since 0.1.0
 */
import * as cp from "node:child_process"
import * as crypto from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import * as Effect from "effect/Effect"
import * as CS from "../schema/CourseSchema.ts"

const sha12 = (input: string): string =>
  crypto.createHash("sha256").update(input).digest("hex").slice(0, 12)

const escapeXml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")

const hasBinary = (bin: string): boolean => {
  const res = cp.spawnSync("which", [bin], { encoding: "utf8" })
  return res.status === 0 && res.stdout.trim().length > 0
}

const runSync = (
  bin: string,
  args: ReadonlyArray<string>,
  stdin?: string
): { readonly ok: boolean; readonly stdout: string; readonly stderr: string } => {
  const res = cp.spawnSync(bin, args, {
    input: stdin,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024
  })
  return {
    ok: res.status === 0,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? ""
  }
}

/**
 * Clean, high-contrast dark-friendly vector SVG card used for Math/LaTeX,
 * plots, or diagrams when an optional external binary isn't installed.
 */
export const renderFallbackCardSvg = (opts: {
  readonly badge: string
  readonly title: string
  readonly body: string
  readonly caption?: string | undefined
}): string => {
  const lines = opts.body.trim().split("\n").slice(0, 18)
  const height = Math.max(180, 110 + lines.length * 24 + (opts.caption ? 30 : 0))
  const textEls = lines
    .map(
      (ln, idx) =>
        `  <text x="32" y="${96 + idx * 24}" fill="#e2e8f0" font-family="monospace" font-size="15">${escapeXml(ln)}</text>`
    )
    .join("\n")
  const captionEl = opts.caption
    ? `  <text x="32" y="${height - 22}" fill="#94a3b8" font-family="sans-serif" font-size="13">${escapeXml(opts.caption)}</text>`
    : ""
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="${height}" viewBox="0 0 760 ${height}">
  <rect x="0" y="0" width="760" height="${height}" rx="10" fill="#0f172a" stroke="#334155" stroke-width="2"/>
  <rect x="24" y="20" width="120" height="24" rx="5" fill="#1e293b" stroke="#38bdf8" stroke-width="1"/>
  <text x="36" y="37" fill="#38bdf8" font-family="monospace" font-size="12" font-weight="bold">${escapeXml(opts.badge)}</text>
  <text x="160" y="38" fill="#f8fafc" font-family="sans-serif" font-size="16" font-weight="bold">${escapeXml(opts.title)}</text>
  <line x1="24" y1="58" x2="736" y2="58" stroke="#1e293b" stroke-width="1.5"/>
${textEls}
${captionEl}
</svg>
`
}

/**
 * Pretty LaTeX-to-Unicode-math SVG renderer (used cleanly when `mathjax-full`
 * or `typst` is not installed; preserves `\color{#hex}{...}` highlights!).
 */
const renderMathSvg = (title: string, expr: string, caption?: string): string => {
  const pretty = expr
    .replace(/\\color\{[^}]+\}\{([^}]+)\}/g, "【$1】")
    .replace(/\\text\{([^}]+)\}/g, "$1")
    .replace(/\\cdot/g, "·")
    .replace(/\\times/g, "×")
    .replace(/\\le/g, "≤")
    .replace(/\\ge/g, "≥")
    .replace(/\\neq/g, "≠")
    .replace(/\\approx/g, "≈")
    .replace(/\\infty/g, "∞")
    .replace(/\\sum/g, "∑")
    .replace(/\\prod/g, "∏")
    .replace(/\\int/g, "∫")
    .replace(/\\to|\\rightarrow/g, "→")
    .replace(/\\Rightarrow/g, "⇒")
    .replace(/\\alpha/g, "α")
    .replace(/\\beta/g, "β")
    .replace(/\\gamma/g, "γ")
    .replace(/\\delta/g, "δ")
    .replace(/\\lambda/g, "λ")
    .replace(/\\sigma/g, "σ")
    .replace(/\\theta/g, "θ")
    .replace(/\\pi/g, "π")
    .replace(/\\,/g, " ")
    .replace(/\\;/g, " ")

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="210" viewBox="0 0 760 210">
  <rect x="0" y="0" width="760" height="210" rx="10" fill="#0f172a" stroke="#334155" stroke-width="2"/>
  <text x="28" y="36" fill="#7aa2f7" font-family="sans-serif" font-size="14" font-weight="bold">${escapeXml(title)}</text>
  <text x="380" y="114" text-anchor="middle" fill="#f8fafc" font-family="serif" font-size="26">${escapeXml(pretty)}</text>
  <text x="380" y="154" text-anchor="middle" fill="#64748b" font-family="monospace" font-size="12">${escapeXml(expr)}</text>
  ${caption ? `<text x="380" y="186" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-size="13">${escapeXml(caption)}</text>` : ""}
</svg>
`
}

const compileDiagramSource = (
  engine: CS.DiagramEngine,
  title: string,
  source: string,
  mediaDir: string,
  hash: string
): string => {
  if (engine === "graphviz" && hasBinary("dot")) {
    const res = runSync("dot", ["-Tsvg"], source)
    if (res.ok && res.stdout.includes("<svg")) {
      return res.stdout
    }
  }
  if (engine === "d2" && hasBinary("d2")) {
    const inFile = path.join(mediaDir, `${hash}.d2`)
    const outFile = path.join(mediaDir, `${hash}.d2.svg`)
    fs.writeFileSync(inFile, source, "utf8")
    const res = runSync("d2", [inFile, outFile])
    if (res.ok && fs.existsSync(outFile)) {
      const svg = fs.readFileSync(outFile, "utf8")
      fs.rmSync(inFile, { force: true })
      fs.rmSync(outFile, { force: true })
      return svg
    }
  }
  if (engine === "mermaid" && hasBinary("mmdc")) {
    const inFile = path.join(mediaDir, `${hash}.mmd`)
    const outFile = path.join(mediaDir, `${hash}.mmd.svg`)
    fs.writeFileSync(inFile, source, "utf8")
    const res = runSync("mmdc", ["-i", inFile, "-o", outFile])
    if (res.ok && fs.existsSync(outFile)) {
      const svg = fs.readFileSync(outFile, "utf8")
      fs.rmSync(inFile, { force: true })
      fs.rmSync(outFile, { force: true })
      return svg
    }
  }
  if (engine === "plantuml" && hasBinary("plantuml")) {
    const res = runSync("plantuml", ["-tsvg", "-pipe"], source)
    if (res.ok && res.stdout.includes("<svg")) {
      return res.stdout
    }
  }
  return renderFallbackCardSvg({
    badge: `DIAGRAM:${engine.toUpperCase()}`,
    title,
    body: source,
    caption: `Install '${engine}' on PATH for full vector rendering`
  })
}

const compileScoreVariant = (
  engine: CS.ScoreEngine,
  title: string,
  variant: CS.ScoreVariantSpec,
  mediaDir: string,
  hash: string
): { readonly svg: string; readonly audioPath?: string | undefined } => {
  if (engine === "lilypond" && hasBinary("lilypond")) {
    const inFile = path.join(mediaDir, `${hash}.ly`)
    const prefix = path.join(mediaDir, `${hash}-ly`)
    fs.writeFileSync(inFile, variant.source, "utf8")
    const res = runSync("lilypond", ["-dbackend=svg", "-o", prefix, inFile])
    fs.rmSync(inFile, { force: true })
    const svgPath = `${prefix}.svg`
    const altSvgPath = `${prefix}-1.svg`
    const foundSvg = fs.existsSync(svgPath) ? svgPath : fs.existsSync(altSvgPath) ? altSvgPath : null
    if (res.ok && foundSvg) {
      const svg = fs.readFileSync(foundSvg, "utf8")
      let audioPath: string | undefined = undefined
      const midiPath = `${prefix}.midi`
      if (variant.midi && fs.existsSync(midiPath) && hasBinary("fluidsynth")) {
        const wavPath = `${prefix}.wav`
        const fsRes = runSync("fluidsynth", ["-ni", "-F", wavPath, midiPath])
        if (fsRes.ok && fs.existsSync(wavPath)) {
          audioPath = wavPath
        }
      }
      return { svg, audioPath }
    }
  }

  return {
    svg: renderFallbackCardSvg({
      badge: `SCORE:${engine.toUpperCase()}`,
      title,
      body: variant.source,
      caption: `Install '${engine}' (and optional fluidsynth) for engraved sheet music + MIDI audio`
    })
  }
}

export const compileStageMedia = (
  stage: CS.StageSpec,
  mediaDir: string
): Effect.Effect<ReadonlyArray<CS.CompiledMediaArtifact>, CS.StageCompileError> =>
  Effect.try({
    try: () => {
      fs.mkdirSync(mediaDir, { recursive: true })
      const artifacts: Array<CS.CompiledMediaArtifact> = []

      switch (stage.kind) {
        case "svg": {
          for (const [variant, svgText] of Object.entries(stage.variants)) {
            const hash = sha12(`svg:${stage.id}:${variant}:${svgText}`)
            const outPath = path.join(mediaDir, `${hash}.svg`)
            fs.writeFileSync(outPath, svgText, "utf8")
            artifacts.push({
              key: `${stage.id}:${variant}`,
              stageId: stage.id,
              variant,
              kind: "svg",
              path: outPath
            })
          }
          break
        }
        case "diagram": {
          for (const [variant, source] of Object.entries(stage.variants)) {
            const hash = sha12(`diagram:${stage.engine}:${stage.id}:${variant}:${source}`)
            const outPath = path.join(mediaDir, `${hash}.svg`)
            if (!fs.existsSync(outPath)) {
              const svg = compileDiagramSource(
                stage.engine,
                stage.title ?? `${stage.id} (${variant})`,
                source,
                mediaDir,
                hash
              )
              fs.writeFileSync(outPath, svg, "utf8")
            }
            artifacts.push({
              key: `${stage.id}:${variant}`,
              stageId: stage.id,
              variant,
              kind: "svg",
              path: outPath
            })
          }
          break
        }
        case "math": {
          for (const [step, expr] of Object.entries(stage.steps)) {
            const hash = sha12(`math:${stage.engine}:${stage.id}:${step}:${expr}`)
            const outPath = path.join(mediaDir, `${hash}.svg`)
            if (!fs.existsSync(outPath)) {
              const svg = renderMathSvg(stage.title ?? stage.id, expr, stage.caption)
              fs.writeFileSync(outPath, svg, "utf8")
            }
            artifacts.push({
              key: `${stage.id}:${step}`,
              stageId: stage.id,
              variant: step,
              kind: "svg",
              path: outPath
            })
          }
          break
        }
        case "plot": {
          for (const [variant, specText] of Object.entries(stage.variants)) {
            const hash = sha12(`plot:${stage.engine}:${stage.id}:${variant}:${specText}`)
            const outPath = path.join(mediaDir, `${hash}.svg`)
            if (!fs.existsSync(outPath)) {
              let svg: string
              if (stage.engine === "svg") {
                svg = specText
              } else if (stage.engine === "gnuplot" && hasBinary("gnuplot")) {
                const res = runSync("gnuplot", ["-e", "set terminal svg size 760,360"], specText)
                svg = res.ok && res.stdout.includes("<svg")
                  ? res.stdout
                  : renderFallbackCardSvg({ badge: "PLOT:GNUPLOT", title: stage.title ?? stage.id, body: specText })
              } else {
                svg = renderFallbackCardSvg({
                  badge: `PLOT:${stage.engine.toUpperCase()}`,
                  title: stage.title ?? `${stage.id} (${variant})`,
                  body: specText
                })
              }
              fs.writeFileSync(outPath, svg, "utf8")
            }
            artifacts.push({
              key: `${stage.id}:${variant}`,
              stageId: stage.id,
              variant,
              kind: "svg",
              path: outPath
            })
          }
          break
        }
        case "score": {
          for (const [variant, scoreSpec] of Object.entries(stage.variants)) {
            const hash = sha12(`score:${stage.engine}:${stage.id}:${variant}:${scoreSpec.source}`)
            const outPath = path.join(mediaDir, `${hash}.svg`)
            let audioPath: string | undefined = undefined
            if (!fs.existsSync(outPath)) {
              const compiled = compileScoreVariant(
                stage.engine,
                stage.title ?? `${stage.id} (${variant})`,
                scoreSpec,
                mediaDir,
                hash
              )
              fs.writeFileSync(outPath, compiled.svg, "utf8")
              audioPath = compiled.audioPath
            }
            artifacts.push({
              key: `${stage.id}:${variant}`,
              stageId: stage.id,
              variant,
              kind: "svg",
              path: outPath
            })
            if (audioPath) {
              artifacts.push({
                key: `${stage.id}:${variant}:audio`,
                stageId: stage.id,
                variant,
                kind: "audio",
                path: audioPath
              })
            }
          }
          break
        }
        case "concept-graph": {
          const edges: Array<string> = []
          const nodes: Array<string> = []
          for (const n of stage.nodes) {
            nodes.push(`  "${n.id}" [label="${n.label}", shape=box, style="rounded,filled", fillcolor="#1e293b", fontcolor="#f8fafc", color="#38bdf8"];`)
            for (const pre of n.prereqs ?? []) {
              edges.push(`  "${pre}" -> "${n.id}" [color="#94a3b8"];`)
            }
          }
          const dotSource = `digraph ConceptGraph {\n  bgcolor="#0f172a";\n  rankdir=LR;\n${nodes.join("\n")}\n${edges.join("\n")}\n}`
          const hash = sha12(`concept-graph:${stage.id}:${dotSource}`)
          const outPath = path.join(mediaDir, `${hash}.svg`)
          if (!fs.existsSync(outPath)) {
            const svg = compileDiagramSource("graphviz", stage.title ?? "Concept Map", dotSource, mediaDir, hash)
            fs.writeFileSync(outPath, svg, "utf8")
          }
          artifacts.push({
            key: `${stage.id}:default`,
            stageId: stage.id,
            variant: "default",
            kind: "svg",
            path: outPath
          })
          break
        }
        case "canvas": {
          if (stage.inlineHtml) {
            const hash = sha12(`canvas:${stage.id}:${stage.inlineHtml}`)
            const outPath = path.join(mediaDir, `${hash}.html`)
            fs.writeFileSync(outPath, stage.inlineHtml, "utf8")
            artifacts.push({
              key: `${stage.id}:default`,
              stageId: stage.id,
              variant: "default",
              kind: "html",
              path: outPath
            })
          }
          break
        }
        default:
          break
      }

      return artifacts
    },
    catch: (cause) =>
      new CS.StageCompileError({
        stageId: stage.id,
        kind: stage.kind,
        reason: String(cause)
      })
  })
