#!/usr/bin/env node
/**
 * `infocast` CLI:
 * - `infocast build <course-dir> [--verify] [--provider synthetic|elevenlabs|local-kokoro|local-piper]`
 * - `infocast list`
 * - `infocast ctl <toggle|play|pause|seek|speed|rewind|cue|loop|mode|bookmark|link|open-link|status> [arg]`
 *
 * @since 0.1.0
 */
import * as fs from "node:fs"
import * as net from "node:net"
import * as path from "node:path"
import { pathToFileURL } from "node:url"
import * as Effect from "effect/Effect"
import * as CS from "./schema/CourseSchema.ts"
import * as MasteryStore from "./assessment/MasteryStore.ts"
import { compileCourse } from "./compiler/CourseCompiler.ts"
import { resolveNarrationProvider } from "./narration/NarrationProvider.ts"

const loadCourseSpecFromDir = async (courseDir: string): Promise<CS.CourseSpec> => {
  const tsPath = path.join(courseDir, "course.ts")
  const jsonPath = path.join(courseDir, "course.json")
  if (fs.existsSync(tsPath)) {
    const mod = (await import(pathToFileURL(path.resolve(tsPath)).href)) as {
      default?: CS.CourseSpec
      course?: CS.CourseSpec
    }
    const spec = mod.default ?? mod.course
    if (!spec) throw new Error(`${tsPath} must export default CourseSpec`)
    return spec
  }
  if (fs.existsSync(jsonPath)) {
    return JSON.parse(fs.readFileSync(jsonPath, "utf8")) as CS.CourseSpec
  }
  throw new Error(`No course.ts or course.json found in ${courseDir}`)
}

const sendControl = (socketPath: string, payload: Record<string, unknown>): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const sock = net.createConnection(socketPath, () => {
      sock.write(`${JSON.stringify(payload)}\n`)
    })
    sock.setEncoding("utf8")
    let buf = ""
    sock.on("data", (chunk: string) => {
      buf += chunk
      const nl = buf.indexOf("\n")
      if (nl >= 0) {
        const line = buf.slice(0, nl)
        sock.end()
        try {
          resolve(JSON.parse(line))
        } catch (err) {
          reject(err)
        }
      }
    })
    sock.on("error", reject)
  })

const main = async (): Promise<void> => {
  const args = process.argv.slice(2)
  const sub = args[0]

  if (sub === "build") {
    const courseDir = path.resolve(args[1] ?? ".")
    const verify = args.includes("--verify")
    const provIdx = args.indexOf("--provider")
    const providerKind = (provIdx >= 0 ? args[provIdx + 1] : "synthetic") as CS.NarrationProviderKind

    const spec = await loadCourseSpecFromDir(courseDir)
    const provider = resolveNarrationProvider(providerKind)
    const compiled = await Effect.runPromise(
      compileCourse(spec, {
        courseDir,
        verify,
        narrationProvider: provider
      })
    )

    const store = MasteryStore.makeFileMasteryStore()
    const manifestPath = path.join(courseDir, ".built", "manifest.json")
    await Effect.runPromise(
      store.registerCourse({
        courseId: compiled.spec.id,
        title: compiled.spec.title,
        courseDir: compiled.courseDir,
        manifestPath,
        tags: [...(compiled.spec.tags ?? [])]
      })
    )
    console.log(
      `Built "${compiled.spec.title}" (${compiled.sections.length} section(s), provider=${providerKind}, verify=${verify}) -> ${manifestPath}`
    )
    return
  }

  if (sub === "list") {
    const store = MasteryStore.makeFileMasteryStore()
    const lib = await Effect.runPromise(store.getLibrary())
    const entries = Object.values(lib.courses)
    if (entries.length === 0) {
      console.log("No courses registered yet. Run `infocast build <course-dir> --verify`.")
      return
    }
    for (const e of entries) {
      console.log(`${e.courseId}\t${e.title}\t${e.manifestPath}`)
    }
    return
  }

  if (sub === "ctl") {
    const action = args[1] ?? "status"
    const value = args[2]
    const sockPath = path.join(MasteryStore.defaultStateDir(), "control.sock")
    let payload: Record<string, unknown>
    switch (action) {
      case "toggle":
        payload = { cmd: "togglePlay" }
        break
      case "play":
      case "pause":
      case "status":
        payload = { cmd: action }
        break
      case "seek":
        payload = { cmd: "seekDelta", deltaMs: Math.round(Number(value ?? "0") * 1000) }
        break
      case "speed":
        payload =
          value && (value.startsWith("+") || value.startsWith("-"))
            ? { cmd: "adjustSpeed", delta: Number(value) }
            : { cmd: "setSpeed", speed: Number(value ?? "1.0") }
        break
      case "rewind":
        payload = { cmd: "rewindSentence" }
        break
      case "cue":
        payload = { cmd: "stepCue", delta: Number(value ?? "1") }
        break
      case "loop":
        payload = { cmd: "toggleLoop" }
        break
      case "mode":
        payload = { cmd: "toggleListeningMode" }
        break
      case "bookmark":
        payload = { cmd: "dropBookmark", note: value }
        break
      case "link":
        payload = { cmd: "copyOrgLink" }
        break
      case "open-link":
        payload = { cmd: "openLink", uri: value }
        break
      default:
        throw new Error(`Unknown ctl action: ${action}`)
    }
    const res = await sendControl(sockPath, payload)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  console.log(
    "Usage:\n  infocast build <course-dir> [--verify] [--provider synthetic|elevenlabs|local-kokoro|local-piper]\n  infocast list\n  infocast ctl <toggle|play|pause|seek|speed|rewind|cue|loop|mode|bookmark|link|open-link|status> [arg]"
  )
}

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/cli.ts") || process.argv[1].endsWith("/cli.js"))

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
