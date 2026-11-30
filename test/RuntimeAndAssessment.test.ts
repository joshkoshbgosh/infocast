import * as fs from "node:fs"
import * as net from "node:net"
import * as os from "node:os"
import * as path from "node:path"
import * as Effect from "effect/Effect"
import { afterEach, describe, expect, it } from "vitest"
import { makeFileMasteryStore } from "infocast/assessment/MasteryStore"
import { compileCourse } from "infocast/compiler/CourseCompiler"
import { makeFakeInfoCastHost } from "infocast/EmacsHostBridge"
import { makeInfoCastRuntime, startControlSocketServer } from "infocast/InfoCastRuntime"
import { makeSyntheticNarrationProvider } from "infocast/narration/NarrationProvider"
import { makeSyntheticAudioBackend } from "infocast/playback/MpvPlayer"
import goldenCourse from "../examples/effect-v4-resilience/course.ts"

const tmpDirs: Array<string> = []
const makeTmp = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

const sendCtl = (socketPath: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> =>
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
        sock.end()
        resolve(JSON.parse(buf.slice(0, nl)) as Record<string, unknown>)
      }
    })
    sock.on("error", reject)
  })

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe("M4 & M5: Runtime, Quizzes, Assignments, MasteryStore, Tutor & Global Control Socket", () => {
  it("grades quizzes/checkpoints, updates SM-2 mastery, verifies coding & Feynman workspaces, sends Tutor packet, and responds over control.sock", async () => {
    const stateDir = makeTmp("infocast-state-")
    const courseDir = path.resolve(process.cwd(), "examples/effect-v4-resilience")
    await Effect.runPromise(
      compileCourse(goldenCourse, {
        courseDir,
        verify: false,
        narrationProvider: makeSyntheticNarrationProvider()
      })
    )
    const manifestPath = path.join(courseDir, ".built", "manifest.json")

    const fakeHost = makeFakeInfoCastHost()
    const store = makeFileMasteryStore(stateDir)
    const runtime = await Effect.runPromise(
      makeInfoCastRuntime({
        backend: makeSyntheticAudioBackend(),
        host: fakeHost.host,
        store
      })
    )

    await Effect.runPromise(runtime.loadManifest(manifestPath))
    // Switch to Chapter 2 (has quiz + coding & Feynman assignments)
    await Effect.runPromise(runtime.selectSection(1))

    // Quiz grading across deterministic & rubric question types
    const q1 = await Effect.runPromise(runtime.answerQuizQuestion("q-jitter-why", "a"))
    expect(q1.correct).toBe(true)
    const q2 = await Effect.runPromise(runtime.answerQuizQuestion("q-schedule-props", "a,b"))
    expect(q2.correct).toBe(true)
    const q3 = await Effect.runPromise(runtime.answerQuizQuestion("q-recurs-count", "4"))
    expect(q3.correct).toBe(true)
    const q4 = await Effect.runPromise(runtime.answerQuizQuestion("q-feynman-herd", "randomizes delays", true))
    expect(q4.correct).toBe(true)
    expect(q4.gradingKind).toBe("rubric-self")

    // Check durable SM-2 mastery record persisted to disk
    const prog = await Effect.runPromise(store.getProgress("effect-v4-resilience"))
    expect(prog.concepts["schedule.exponential"]?.correct).toBe(2)
    expect(prog.concepts["schedule.exponential"]?.intervalDays).toBeGreaterThanOrEqual(4)

    // Materialize coding assignment: starter fails check, then solving makes it pass!
    const entryFile = await Effect.runPromise(runtime.openAssignment("01-resilient-client"))
    expect(fs.existsSync(entryFile)).toBe(true)
    const failCheck = await Effect.runPromise(runtime.checkAssignment("01-resilient-client"))
    expect(failCheck.passed).toBe(false)

    // Progressive hint
    const hint1 = await Effect.runPromise(runtime.revealNextHint("01-resilient-client"))
    expect(hint1).toContain("Schedule")

    // Copy reference solution into learner workspace and re-check
    const solFile = path.join(courseDir, "exercises/01-resilient-client/solution/retryClient.mjs")
    fs.copyFileSync(solFile, entryFile)
    const passCheck = await Effect.runPromise(runtime.checkAssignment("01-resilient-client"))
    expect(passCheck.passed).toBe(true)

    // Feynman assignment creates Org buffer
    const feynmanFile = await Effect.runPromise(runtime.openAssignment("02-feynman-backoff"))
    expect(feynmanFile.endsWith(".org")).toBe(true)
    expect(fs.readFileSync(feynmanFile, "utf8")).toContain("Feynman Teach-Back")

    // Ask Tutor delivers structured context packet
    await Effect.runPromise(runtime.askTutor("Why full jitter instead of equal jitter?"))
    const tutorCall = fakeHost.calls.find((c) => c.method === "infocast.askTutor")
    expect(tutorCall).toBeDefined()
    expect((tutorCall!.args as { prompt: string }).prompt).toContain("Why full jitter")

    // Global Ambient Control Socket (`control.sock`) works end-to-end
    const sockPath = path.join(stateDir, "control.sock")
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          yield* startControlSocketServer(sockPath, runtime)
          const r1 = yield* Effect.promise(() => sendCtl(sockPath, { cmd: "adjustSpeed", delta: 0.25 }))
          expect(r1.ok).toBe(true)
          expect(r1.speed).toBe(1.25)

          const r2 = yield* Effect.promise(() => sendCtl(sockPath, { cmd: "dropBookmark", note: "review later" }))
          expect(r2.ok).toBe(true)
          expect((r2.bookmark as { note?: string }).note).toBe("review later")

          const r3 = yield* Effect.promise(() =>
            sendCtl(sockPath, { cmd: "openLink", uri: "infocast:effect-v4-resilience#01-typed-errors@w5" })
          )
          expect(r3.ok).toBe(true)
          expect(r3.sectionId).toBe("01-typed-errors")
          expect(r3.activeWordIndex).toBe(5)
        })
      )
    )
  })
})
