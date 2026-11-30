import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as EmacsBridge from "@effect/ui-emacs/EmacsBridge"
import * as EmacsHost from "@effect/ui-emacs/EmacsHost"
import { MemoryBridge } from "@effect/ui-emacs/testing"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { afterEach, describe, expect, it } from "vitest"
import { makeFileMasteryStore } from "infocast/assessment/MasteryStore"
import { compileCourse } from "infocast/compiler/CourseCompiler"
import { makeFakeInfoCastHost } from "infocast/EmacsHostBridge"
import * as Runtime from "infocast/InfoCastRuntime"
import { makeSyntheticNarrationProvider } from "infocast/narration/NarrationProvider"
import { makeSyntheticAudioBackend } from "infocast/playback/MpvPlayer"
import * as InfoCastApp from "infocast/ui/InfoCastApp"
import goldenCourse from "../examples/effect-v4-resilience/course.ts"

const tmpDirs: Array<string> = []

const extractRenderedText = (messages: ReadonlyArray<any>): string => {
  const chunks: Array<string> = []
  for (const m of messages) {
    if (m.op === "commit" && Array.isArray(m.ops)) {
      for (const op of m.ops) {
        if (
          Array.isArray(op) &&
          (op[0] === "createText" || op[0] === "setText") &&
          typeof op[2] === "string"
        ) {
          chunks.push(op[2])
        }
      }
    }
  }
  return chunks.join(" ")
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  }
})

describe("M3: InfoCastApp (@effect/ui-emacs surface)", () => {
  it("mounts *InfoCast*, renders word-by-word transcript & transport bar, and switches cleanly to Quiz tab", async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "infocast-ui-"))
    tmpDirs.push(stateDir)

    const courseDir = path.resolve(process.cwd(), "examples/effect-v4-resilience")
    await Effect.runPromise(
      compileCourse(goldenCourse, {
        courseDir,
        verify: false,
        narrationProvider: makeSyntheticNarrationProvider()
      })
    )
    const manifestPath = path.join(courseDir, ".built", "manifest.json")

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const mem = yield* MemoryBridge.make()
          mem.peer.sendFromEmacs({
            op: "hello",
            protocol: "0.1",
            emacsVersion: "30.1",
            caps: MemoryBridge.defaultCapabilities
          })
          const fakeHost = makeFakeInfoCastHost()
          const store = makeFileMasteryStore(stateDir)
          const rt = yield* Runtime.makeInfoCastRuntime({
            backend: makeSyntheticAudioBackend(),
            host: fakeHost.host,
            store
          })
          yield* rt.loadManifest(manifestPath)

          const rtLayer = Layer.succeed(Runtime.InfoCastRuntime, rt)
          const commandsLayer = InfoCastApp.InfoCastCommandsLayer.pipe(Layer.provide(rtLayer))
          const fullLayer = Layer.mergeAll(
            Layer.succeed(EmacsBridge.EmacsBridge, mem.bridge),
            rtLayer,
            commandsLayer
          )

          yield* EmacsHost.mountEffect(InfoCastApp.InfoCastApp, {}, {
            mountId: "infocast",
            surface: { kind: "buffer", name: "*InfoCast*", display: "switch" }
          }).pipe(Effect.provide(fullLayer))

          // Trigger a snapshot push so initial view reflects loaded course
          yield* rt.selectSection(1)
          yield* Effect.sleep("40 millis")

          const renderedLesson = extractRenderedText(mem.peer.received)
          expect(renderedLesson).toContain("Preventing Thundering Herds")
          expect(renderedLesson).toContain("Play (SPC)")
          expect(renderedLesson).toContain("Ask Tutor (t)")

          // Press '2' shortcut from Emacs to switch to Quiz tab and verify question renders
          mem.peer.sendFromEmacs({
            op: "globalEvent",
            mountId: "infocast",
            event: "key",
            payload: { key: "2", point: 1, prefixArg: null }
          })
          yield* Effect.sleep("40 millis")
          const renderedQuiz = extractRenderedText(mem.peer.received)
          expect(renderedQuiz).toContain("Schedule.jittered")
        })
      )
    )
  })
})
