/**
 * End-to-end `infocast/1` course compiler, anchor/assignment verifiers, and
 * `infocast:` Org-mode URI parser/formatter.
 *
 * @since 0.1.0
 */
import * as cp from "node:child_process"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as CS from "../schema/CourseSchema.ts"
import { resolveSectionCues } from "./CueResolver.ts"
import { compileStageMedia } from "./StageCompilers.ts"
import { tokenizeScript } from "./WordTokenizer.ts"
import type * as Narration from "../narration/NarrationProvider.ts"

const expandHome = (p: string): string =>
  p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p

// -----------------------------------------------------------------------------
// Org-mode `infocast:` URI Parser & Formatter
// -----------------------------------------------------------------------------

/**
 * Parses URIs of the form:
 *   `infocast:<courseId>`
 *   `infocast:<courseId>#<sectionId>`
 *   `infocast:<courseId>#<sectionId>@w<wordIndex>`
 *   `infocast:<courseId>#<sectionId>@<cueId>`
 *   `infocast:<courseId>#<sectionId>@<mm:ss>`
 *   `infocast:<courseId>#<sectionId>?tab=quiz`
 */
export const parseInfocastLink = (rawUri: string): CS.InfocastLinkTarget | null => {
  const cleaned = rawUri.trim().replace(/^infocast:/i, "")
  if (cleaned.length === 0) return null

  const [beforeQuery, query] = cleaned.split("?", 2)
  const [coursePart, fragment] = (beforeQuery ?? "").split("#", 2)
  const courseId = coursePart?.trim() ?? ""
  if (!courseId) return null

  let sectionId: string | undefined = undefined
  let wordIndex: number | undefined = undefined
  let cueId: string | undefined = undefined
  let timeMs: number | undefined = undefined
  let tab: "lesson" | "quiz" | "assignment" | "review" | undefined = undefined

  if (fragment && fragment.length > 0) {
    const [secPart, atPart] = fragment.split("@", 2)
    if (secPart && secPart.length > 0) sectionId = secPart
    if (atPart && atPart.length > 0) {
      const wordMatch = /^w(\d+)$/i.exec(atPart)
      const timeMatch = /^(\d+):(\d{1,2})$/.exec(atPart)
      if (wordMatch) {
        wordIndex = Number(wordMatch[1])
      } else if (timeMatch) {
        timeMs = (Number(timeMatch[1]) * 60 + Number(timeMatch[2])) * 1000
      } else {
        cueId = atPart
      }
    }
  }

  if (query) {
    const params = new URLSearchParams(query)
    const t = params.get("tab")
    if (t === "lesson" || t === "quiz" || t === "assignment" || t === "review") {
      tab = t
    }
  }

  return {
    courseId,
    ...(sectionId !== undefined ? { sectionId } : {}),
    ...(wordIndex !== undefined ? { wordIndex } : {}),
    ...(cueId !== undefined ? { cueId } : {}),
    ...(timeMs !== undefined ? { timeMs } : {}),
    ...(tab !== undefined ? { tab } : {})
  }
}

export const formatInfocastLink = (target: CS.InfocastLinkTarget): string => {
  let uri = `infocast:${target.courseId}`
  if (target.sectionId) {
    uri += `#${target.sectionId}`
    if (target.wordIndex !== undefined) {
      uri += `@w${target.wordIndex}`
    } else if (target.cueId !== undefined) {
      uri += `@${target.cueId}`
    } else if (target.timeMs !== undefined) {
      const totalSec = Math.max(0, Math.floor(target.timeMs / 1000))
      const mm = Math.floor(totalSec / 60)
      const ss = String(totalSec % 60).padStart(2, "0")
      uri += `@${mm}:${ss}`
    }
  }
  if (target.tab) {
    uri += `?tab=${target.tab}`
  }
  return uri
}

// -----------------------------------------------------------------------------
// Build-Time Verifiers (Repo Anchors, PDFs, Assignment Starter/Solution Proof)
// -----------------------------------------------------------------------------

export const verifyRepoStage = (
  stage: CS.RepoStageSpec,
  courseDir: string
): Effect.Effect<void, CS.VerificationError> =>
  Effect.try({
    try: () => {
      const root = path.isAbsolute(expandHome(stage.repoRoot))
        ? expandHome(stage.repoRoot)
        : path.resolve(courseDir, stage.repoRoot)
      if (!fs.existsSync(root)) {
        throw new Error(`Repository root does not exist: ${root}`)
      }
      for (const [fileId, fileSpec] of Object.entries(stage.files)) {
        const abs = path.resolve(root, fileSpec.path)
        if (!fs.existsSync(abs)) {
          throw new Error(`Repo file "${fileId}" not found: ${abs}`)
        }
        const content = fs.readFileSync(abs, "utf8")
        const lineCount = content.split("\n").length
        for (const [anchorId, anchor] of Object.entries(fileSpec.anchors)) {
          if (anchor.lines) {
            const [s, e] = anchor.lines
            if (s < 1 || e < s || e > lineCount) {
              throw new Error(
                `Anchor "${fileId}:${anchorId}" lines [${s}, ${e}] out of bounds (file has ${lineCount} lines)`
              )
            }
          }
          if (anchor.symbol && !content.includes(anchor.symbol)) {
            throw new Error(
              `Anchor "${fileId}:${anchorId}" symbol "${anchor.symbol}" not found in ${fileSpec.path}`
            )
          }
        }
      }
    },
    catch: (err) =>
      new CS.VerificationError({
        target: `repo:${stage.id}`,
        reason: err instanceof Error ? err.message : String(err)
      })
  })

export const verifyPdfStage = (
  stage: CS.PdfStageSpec,
  courseDir: string
): Effect.Effect<void, CS.VerificationError> =>
  Effect.try({
    try: () => {
      const abs = path.isAbsolute(expandHome(stage.path))
        ? expandHome(stage.path)
        : path.resolve(courseDir, stage.path)
      if (!fs.existsSync(abs)) {
        throw new Error(`PDF asset not found: ${abs}`)
      }
    },
    catch: (err) =>
      new CS.VerificationError({
        target: `pdf:${stage.id}`,
        reason: err instanceof Error ? err.message : String(err)
      })
  })

const copyDirRecursive = (src: string, dest: string): void => {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDirRecursive(s, d)
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d)
    }
  }
}

const findNearestNodeModules = (startDir: string): string | null => {
  let cur = path.resolve(startDir)
  while (true) {
    const candidate = path.join(cur, "node_modules")
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(cur)
    if (parent === cur) return null
    cur = parent
  }
}

const linkNodeModulesIfAbsent = (courseDir: string, targetDir: string): void => {
  const dest = path.join(targetDir, "node_modules")
  if (fs.existsSync(dest)) return
  const nearest = findNearestNodeModules(courseDir)
  if (nearest) {
    fs.symlinkSync(nearest, dest, "dir")
  }
}

/**
 * Verifies a coding assignment by running `checkCommand` in isolated temporary
 * copies of `starterDir` (MUST fail) and `solutionDir` (MUST pass).
 */
export const verifyCodingAssignment = (
  assignment: Extract<CS.AssignmentSpec, { readonly kind: "coding" }>,
  courseDir: string
): Effect.Effect<void, CS.VerificationError> =>
  Effect.try({
    try: () => {
      const starterAbs = path.resolve(courseDir, assignment.starterDir)
      if (!fs.existsSync(starterAbs)) {
        throw new Error(`Assignment starterDir missing: ${starterAbs}`)
      }
      const timeout = assignment.timeoutMs ?? 20_000
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `infocast-verify-${assignment.id}-`))
      try {
        const starterTmp = path.join(tmpRoot, "starter")
        copyDirRecursive(starterAbs, starterTmp)
        linkNodeModulesIfAbsent(courseDir, starterTmp)
        const starterRes = cp.spawnSync("bash", ["-lc", assignment.checkCommand], {
          cwd: starterTmp,
          encoding: "utf8",
          timeout
        })
        if (starterRes.status === 0) {
          throw new Error(
            `Starter code unexpectedly PASSED checkCommand ("${assignment.checkCommand}"); starter must fail before learner solves it`
          )
        }

        if (assignment.solutionDir) {
          const solAbs = path.resolve(courseDir, assignment.solutionDir)
          if (!fs.existsSync(solAbs)) {
            throw new Error(`Assignment solutionDir missing: ${solAbs}`)
          }
          const solTmp = path.join(tmpRoot, "solution")
          copyDirRecursive(solAbs, solTmp)
          linkNodeModulesIfAbsent(courseDir, solTmp)
          const solRes = cp.spawnSync("bash", ["-lc", assignment.checkCommand], {
            cwd: solTmp,
            encoding: "utf8",
            timeout
          })
          if (solRes.status !== 0) {
            throw new Error(
              `Solution code FAILED checkCommand ("${assignment.checkCommand}"):\n${solRes.stdout}\n${solRes.stderr}`
            )
          }
        }
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true })
      }
    },
    catch: (err) =>
      new CS.VerificationError({
        target: `assignment:${assignment.id}`,
        reason: err instanceof Error ? err.message : String(err)
      })
  })

// -----------------------------------------------------------------------------
// Full Course Compiler
// -----------------------------------------------------------------------------

export interface CompileCourseOptions {
  readonly courseDir: string
  readonly verify?: boolean | undefined
  readonly narrationProvider: Narration.NarrationProviderShape
}

export const compileCourse = (
  spec: CS.CourseSpec,
  options: CompileCourseOptions
): Effect.Effect<
  CS.CompiledCourse,
  CS.CueResolutionError | CS.StageCompileError | CS.VerificationError | CS.NarrationError | CS.PersistenceError
> =>
  Effect.gen(function*() {
    // 1. Validate canonical CourseSpec via Effect Schema
    const validated = yield* Schema.decodeUnknownEffect(CS.CourseSpec)(spec).pipe(
      Effect.mapError((err) =>
        new CS.VerificationError({
          target: `course:${spec.id}`,
          reason: `Schema validation failed: ${String(err)}`
        })
      )
    )

    const builtDir = path.join(options.courseDir, ".built")
    const mediaDir = path.join(builtDir, "media")
    const timingsDir = path.join(builtDir, "timings")
    const audioDir = path.join(builtDir, "audio")
    fs.mkdirSync(mediaDir, { recursive: true })
    fs.mkdirSync(timingsDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })

    const compiledSections: Array<CS.CompiledSection> = []

    for (const chapter of validated.chapters) {
      for (const sec of chapter.sections) {
        const tokens = tokenizeScript(sec.script)
        const mediaArtifacts: Array<CS.CompiledMediaArtifact> = []
        const mediaLookup = new Map<string, string>()
        const audioClipLookup = new Map<string, string>()

        // Register explicit audio clips
        for (const [clipId, clipSpec] of Object.entries(sec.audioClips ?? {})) {
          if (clipSpec.path) {
            audioClipLookup.set(clipId, path.resolve(options.courseDir, clipSpec.path))
          }
        }

        // Compile multi-modal stage artifacts & run verifiers
        for (const st of sec.stages) {
          if (options.verify) {
            if (st.kind === "repo") {
              yield* verifyRepoStage(st, options.courseDir)
            } else if (st.kind === "pdf") {
              yield* verifyPdfStage(st, options.courseDir)
            }
          }
          const artifacts = yield* compileStageMedia(st, mediaDir)
          for (const art of artifacts) {
            mediaArtifacts.push(art)
            if (art.kind === "audio") {
              audioClipLookup.set(`${art.stageId}:${art.variant}`, art.path)
            } else {
              mediaLookup.set(art.key, art.path)
            }
          }
        }

        // Resolve word-anchored cues strictly BEFORE invoking TTS
        const cues = yield* resolveSectionCues(sec, tokens, mediaLookup, audioClipLookup)

        // Verify coding assignments (starter fails, solution passes) BEFORE TTS
        if (options.verify) {
          for (const assign of sec.assignments ?? []) {
            if (assign.kind === "coding") {
              yield* verifyCodingAssignment(assign, options.courseDir)
            }
          }
        }

        // Synthesize narration & word timings (cached)
        const timings = yield* options.narrationProvider.synthesize({
          courseId: validated.id,
          sectionId: sec.id,
          script: sec.script,
          tokens,
          outputAudioDir: audioDir,
          ...(validated.voice !== undefined ? { voice: validated.voice } : {})
        })

        // Persist section timings JSON
        const timingsPath = path.join(timingsDir, `${sec.id}.timings.json`)
        fs.writeFileSync(timingsPath, `${JSON.stringify(timings, null, 2)}\n`, "utf8")

        compiledSections.push({
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          spec: sec,
          tokens: [...tokens],
          cues: [...cues],
          media: mediaArtifacts,
          timings
        })
      }
    }

    const compiled: CS.CompiledCourse = {
      format: "infocast/1",
      compiledAt: new Date().toISOString(),
      courseDir: path.resolve(options.courseDir),
      spec: validated,
      sections: compiledSections
    }

    const manifestPath = path.join(builtDir, "manifest.json")
    const tmpPath = `${manifestPath}.tmp.${process.pid}`
    yield* Effect.try({
      try: () => {
        fs.writeFileSync(tmpPath, `${JSON.stringify(compiled, null, 2)}\n`, "utf8")
        fs.renameSync(tmpPath, manifestPath)
      },
      catch: (err) =>
        new CS.PersistenceError({
          path: manifestPath,
          reason: String(err)
        })
    })

    return compiled
  })

export const loadCompiledCourse = (
  manifestPath: string
): Effect.Effect<CS.CompiledCourse, CS.PersistenceError | CS.CourseNotFoundError> =>
  Effect.gen(function*() {
    const abs = path.resolve(manifestPath)
    if (!fs.existsSync(abs)) {
      return yield* Effect.fail(
        new CS.CourseNotFoundError({
          courseId: abs,
          reason: `Compiled manifest not found: ${abs}`
        })
      )
    }
    const raw = yield* Effect.try({
      try: () => JSON.parse(fs.readFileSync(abs, "utf8")),
      catch: (err) =>
        new CS.PersistenceError({ path: abs, reason: `Invalid JSON: ${String(err)}` })
    })
    return yield* Schema.decodeUnknownEffect(CS.CompiledCourse)(raw).pipe(
      Effect.mapError((err) =>
        new CS.PersistenceError({ path: abs, reason: `Invalid manifest schema: ${String(err)}` })
      )
    )
  })
