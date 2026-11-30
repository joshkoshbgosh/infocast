import * as Effect from "effect/Effect"
import * as SubscriptionRef from "effect/SubscriptionRef"
import { describe, expect, it } from "vitest"
import { resolveSectionCues } from "infocast/compiler/CueResolver"
import { tokenizeScript } from "infocast/compiler/WordTokenizer"
import { atStart, chapter, course, line, on, section, stack, stage } from "infocast/dsl/Builders"
import {
  aggregateCharacterTimings,
  alignTimedWords,
  estimateSyntheticTimings
} from "infocast/narration/WordAligner"
import { makeSyntheticAudioBackend } from "infocast/playback/MpvPlayer"
import { makePlaybackEngine } from "infocast/playback/PlaybackEngine"
import type * as CS from "infocast/schema/CourseSchema"

const buildSampleCompiledCourse = async (): Promise<CS.CompiledCourse> => {
  const script =
    "First sentence introduces retries cleanly. Second sentence adds exponential jitter. Pause here to check understanding."
  const tokens = tokenizeScript(script)
  const st = stage.code("c1", {
    lang: "typescript",
    lines: stack(line("l1", "const a = 1"), line("l2", "const b = 2"))
  })
  const secSpec = section("sec-1", {
    title: "Retries",
    concepts: ["effect.retry"],
    stages: [st],
    script,
    flow: [
      atStart().id("start").stage("c1").focus("l1"),
      on("exponential").id("exp").focus("l2"),
      on("understanding").id("cp-cue").pauseFor("cp-1")
    ],
    checkpoints: [
      {
        kind: "single-choice",
        id: "cp-1",
        prompt: "Ready?",
        concepts: ["effect.retry"],
        options: [{ id: "a", label: "Yes" }],
        correctOptionId: "a",
        explanation: "Great!"
      }
    ]
  })
  const cues = await Effect.runPromise(resolveSectionCues(secSpec, tokens, new Map(), new Map()))
  const est = estimateSyntheticTimings(tokens, 160)
  return {
    format: "infocast/1",
    compiledAt: new Date().toISOString(),
    courseDir: "/tmp/sample",
    spec: course("sample", {
      title: "Sample",
      description: "Sample",
      chapters: [chapter("ch-1", { title: "Ch 1", sections: [secSpec] })]
    }),
    sections: [
      {
        chapterId: "ch-1",
        chapterTitle: "Ch 1",
        spec: secSpec,
        tokens: [...tokens],
        cues: [...cues],
        media: [],
        timings: {
          provider: "synthetic",
          audioPath: null,
          durationMs: est.durationMs,
          words: [...est.words]
        }
      }
    ]
  }
}

describe("M2: Word Aligner & Playback Engine (Speed, Scrub, Rewind, Loop, Ambient Mode)", () => {
  it("aligns ElevenLabs character timings and TTS-expanded words monotonically", () => {
    const tokens = tokenizeScript("Retry after 100ms with Effect.retry.")
    const charWords = aggregateCharacterTimings({
      characters: [..."Retry after one hundred milliseconds"],
      character_start_times_seconds: Array.from({ length: 36 }, (_, i) => i * 0.05),
      character_end_times_seconds: Array.from({ length: 36 }, (_, i) => (i + 1) * 0.05)
    })
    expect(charWords.length).toBe(5)

    const aligned = alignTimedWords(tokens, [
      { word: "Retry", startMs: 0, endMs: 300 },
      { word: "after", startMs: 310, endMs: 550 },
      { word: "one", startMs: 560, endMs: 700 },
      { word: "hundred", startMs: 710, endMs: 920 },
      { word: "milliseconds", startMs: 930, endMs: 1300 },
      { word: "with", startMs: 1310, endMs: 1500 },
      { word: "effect", startMs: 1510, endMs: 1850 }
    ])
    expect(aligned.length).toBe(tokens.length)
    for (let i = 1; i < aligned.length; i++) {
      expect(aligned[i]!.startMs).toBeGreaterThanOrEqual(aligned[i - 1]!.startMs)
    }
  })

  it("supports speed adjustment, scrubbing, sentence rewind, A-B loop, and Focused vs Ambient checkpoints", async () => {
    let fakeNow = 10_000
    const backend = makeSyntheticAudioBackend(() => fakeNow)
    const activatedCues: Array<string> = []
    const engine = await Effect.runPromise(
      makePlaybackEngine(backend, {
        onCueActivated: (_sec, cue) =>
          Effect.sync(() => {
            activatedCues.push(cue.id)
          })
      })
    )

    const compiled = await buildSampleCompiledCourse()
    await Effect.runPromise(engine.loadCourse(compiled, 0))
    expect(activatedCues).toEqual(["start"])

    // Speed & scrubbing
    let st = await Effect.runPromise(engine.adjustSpeed(0.5))
    expect(st.speed).toBe(1.5)
    await Effect.runPromise(engine.play())
    fakeNow += 1500 // at 1.5x -> 2250ms forward
    st = await Effect.runPromise(engine.tick())
    expect(st.timeMs).toBe(2250)

    // Rewind sentence
    st = await Effect.runPromise(engine.jumpToWord(7)) // inside sentence 1
    expect(st.activeWordIndex).toBe(7)
    st = await Effect.runPromise(engine.rewindSentence())
    expect(st.activeWordIndex).toBe(5) // start of sentence 1 ("Second")

    // A-B sentence loop wraps back cleanly
    st = await Effect.runPromise(engine.toggleLoopSentence())
    expect(st.loopRange).not.toBeNull()
    await Effect.runPromise(engine.play())
    fakeNow += 10_000
    st = await Effect.runPromise(engine.tick())
    expect(st.timeMs).toBe(st.loopRange!.startMs)
    await Effect.runPromise(engine.toggleLoopSentence()) // turn off loop

    // Ambient mode (queue-and-continue) does NOT pause on checkpoint!
    await Effect.runPromise(engine.setListeningMode("ambient"))
    await Effect.runPromise(engine.stepCue(1)) // cue 0 -> cue 1 ("exp")
    st = await Effect.runPromise(engine.stepCue(1)) // cue 1 -> cue 2 ("cp-cue")
    expect(st.playing).toBe(true)
    expect(st.activeCheckpointId).toBeNull()
    expect(st.pendingAmbientCheckpoints.length).toBe(1)

    // Focused mode DOES pause on checkpoint
    await Effect.runPromise(engine.selectSection(0))
    await Effect.runPromise(engine.setListeningMode("focused"))
    await Effect.runPromise(engine.play())
    st = await Effect.runPromise(engine.openLink({ courseId: "sample", sectionId: "sec-1", cueId: "cp-cue" }))
    expect(st.playing).toBe(false)
    expect(st.activeCheckpointId).toBe("cp-1")

    const refState = await Effect.runPromise(SubscriptionRef.get(engine.state))
    expect(refState.activeCheckpointId).toBe("cp-1")
  })
})
