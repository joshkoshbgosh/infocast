import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import { afterEach, describe, expect, it } from "vitest"
import {
  compileCourse,
  formatInfocastLink,
  parseInfocastLink
} from "infocast/compiler/CourseCompiler"
import { resolveSectionCues } from "infocast/compiler/CueResolver"
import { compileStageMedia } from "infocast/compiler/StageCompilers"
import { getSentenceRange, tokenizeScript } from "infocast/compiler/WordTokenizer"
import { atStart, chapter, course, line, on, onPhrase, section, slot, stack, stage } from "infocast/dsl/Builders"
import { makeSyntheticNarrationProvider } from "infocast/narration/NarrationProvider"
import goldenCourse from "../examples/effect-v4-resilience/course.ts"

const tmpDirs: Array<string> = []
const makeTmp = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe("M1: Universal DSL, Word Cue Resolution & Multi-Modal Compiler", () => {
  it("tokenizes sentences cleanly and rejects ambiguous or non-monotonic word cues", async () => {
    const script = "Effect makes errors explicit. Effect schedules compose cleanly."
    const tokens = tokenizeScript(script)
    expect(tokens.length).toBe(8)
    expect(getSentenceRange(tokens, 5)).toEqual({ startWord: 4, endWord: 7, sentenceIndex: 1 })

    const codeStage = stage.code("s", {
      lang: "typescript",
      lines: stack(line("l1", ["const x = ", slot("v", { a: "1", b: "2" })]))
    })

    // Ambiguous "Effect" (appears twice) must fail loudly
    const ambigSection = section("ambig", {
      title: "Ambiguous",
      concepts: ["test"],
      stages: [codeStage],
      script,
      flow: [atStart().stage("s"), on("Effect").slots({ v: "b" })]
    })
    const ambigExit = await Effect.runPromiseExit(
      resolveSectionCues(ambigSection, tokens, new Map(), new Map())
    )
    expect(ambigExit._tag).toBe("Failure")
    if (ambigExit._tag === "Failure") {
      const err = Cause.squash(ambigExit.cause) as { readonly _tag?: string; readonly reason?: string; readonly matches?: ReadonlyArray<unknown> }
      expect(err._tag).toBe("CueResolutionError")
      expect(err.reason).toContain("Ambiguous")
      expect(err.matches?.length).toBe(2)
    }

    // Disambiguated with nth + non-monotonic check
    const disambigSection = section("ok", {
      title: "Disambiguated",
      concepts: ["test"],
      stages: [codeStage],
      script,
      flow: [
        atStart().stage("s").slots({ v: "a" }),
        on("Effect", { nth: 2 }).slots({ v: "b" }),
        onPhrase("compose cleanly").focus("l1")
      ]
    })
    const resolved = await Effect.runPromise(
      resolveSectionCues(disambigSection, tokens, new Map(), new Map())
    )
    expect(resolved.length).toBe(3)
    expect(resolved[1]!.wordIndex).toBe(4)
    expect(resolved[1]!.snapshot.renderedLines?.[0]?.text).toBe("const x = 2")
    expect(resolved[1]!.snapshot.renderedLines?.[0]?.changed).toBe(true)
    expect(resolved[2]!.wordIndex).toBe(6)
  })

  it("compiles multi-modal stages (Graphviz dot SVG, Math SVG, LilyPond score, Concept Graph)", async () => {
    const mediaDir = makeTmp("infocast-media-")
    const dotStage = stage.diagram("d1", {
      engine: "graphviz",
      variants: { v1: "digraph { A -> B; }" }
    })
    const mathStage = stage.math("m1", {
      steps: { s1: String.raw`d_n = \color{#7aa2f7}{d_0 \cdot 2^n}` }
    })
    const scoreStage = stage.score("sc1", {
      engine: "lilypond",
      variants: { v1: { source: "\\relative c' { c4 e g b }", midi: true } }
    })
    const graphStage = stage.conceptGraph("cg1", {
      nodes: [
        { id: "a", label: "A" },
        { id: "b", label: "B", prereqs: ["a"] }
      ]
    })

    for (const st of [dotStage, mathStage, scoreStage, graphStage]) {
      const arts = await Effect.runPromise(compileStageMedia(st, mediaDir))
      expect(arts.length).toBeGreaterThanOrEqual(1)
      const svgText = fs.readFileSync(arts[0]!.path, "utf8")
      expect(svgText).toContain("<svg")
    }
  })

  it("parses and formats infocast: Org-mode deep links", () => {
    const parsed = parseInfocastLink("infocast:effect-v4-resilience#02-schedules@w42?tab=quiz")
    expect(parsed).toEqual({
      courseId: "effect-v4-resilience",
      sectionId: "02-schedules",
      wordIndex: 42,
      tab: "quiz"
    })
    expect(formatInfocastLink(parsed!)).toBe("infocast:effect-v4-resilience#02-schedules@w42?tab=quiz")

    const timeParsed = parseInfocastLink("infocast:music-101#harmony@01:15")
    expect(timeParsed?.timeMs).toBe(75_000)
  })

  it("compiles and fully verifies the golden Effect v4 sample course (code, dot, math, repo, starter/solution tests)", async () => {
    const courseDir = path.resolve(process.cwd(), "examples/effect-v4-resilience")
    const compiled = await Effect.runPromise(
      compileCourse(goldenCourse, {
        courseDir,
        verify: true,
        narrationProvider: makeSyntheticNarrationProvider()
      })
    )
    expect(compiled.spec.id).toBe("effect-v4-resilience")
    expect(compiled.sections.length).toBe(3)
    expect(fs.existsSync(path.join(courseDir, ".built", "manifest.json"))).toBe(true)

    // Ensure negative course validation catches broken repo anchor
    const badCourse = course("bad-repo", {
      title: "Bad",
      description: "Bad",
      chapters: [
        chapter("c1", {
          title: "C1",
          sections: [
            section("s1", {
              title: "S1",
              concepts: ["x"],
              stages: [
                stage.repo("r", {
                  repoRoot: ".",
                  files: { f: { path: "does-not-exist.ts", anchors: {} } }
                })
              ],
              script: "Hello world.",
              flow: [atStart().stage("r")]
            })
          ]
        })
      ]
    })
    const tmpDir = makeTmp("infocast-bad-")
    const badExit = await Effect.runPromiseExit(
      compileCourse(badCourse, {
        courseDir: tmpDir,
        verify: true,
        narrationProvider: makeSyntheticNarrationProvider()
      })
    )
    expect(badExit._tag).toBe("Failure")
  })
})
