/**
 * Reactive `PlaybackEngine` state machine driving synchronized word highlights,
 * multi-modal stage cues, global ambient controls, speed, scrubbing, sentence
 * rewind, A-B looping, and Focused vs. Ambient checkpoint policies.
 *
 * @since 0.1.0
 */
import * as Effect from "effect/Effect"
import * as SubscriptionRef from "effect/SubscriptionRef"
import * as CS from "../schema/CourseSchema.ts"
import { getSentenceRange } from "../compiler/WordTokenizer.ts"
import type { AudioBackend } from "./MpvPlayer.ts"

export interface PendingCheckpoint {
  readonly sectionId: string
  readonly checkpointId: string
  readonly wordIndex: number
}

export interface LoopRange {
  readonly startMs: number
  readonly endMs: number
  readonly sentenceIndex: number
}

export interface PlaybackState {
  readonly course: CS.CompiledCourse | null
  readonly sectionIndex: number
  readonly playing: boolean
  readonly speed: number
  readonly timeMs: number
  readonly durationMs: number
  readonly activeWordIndex: number
  readonly activeCueIndex: number
  readonly listeningMode: CS.ListeningMode
  readonly ambientCheckpointPolicy: CS.AmbientCheckpointPolicy
  readonly activeCheckpointId: string | null
  readonly triggeredCheckpoints: ReadonlyArray<string>
  readonly pendingAmbientCheckpoints: ReadonlyArray<PendingCheckpoint>
  readonly loopRange: LoopRange | null
  readonly preferSilentClock: boolean
}

export const INITIAL_PLAYBACK_STATE: PlaybackState = {
  course: null,
  sectionIndex: 0,
  playing: false,
  speed: 1.0,
  timeMs: 0,
  durationMs: 0,
  activeWordIndex: 0,
  activeCueIndex: 0,
  listeningMode: "focused",
  ambientCheckpointPolicy: "queue-and-continue",
  activeCheckpointId: null,
  triggeredCheckpoints: [],
  pendingAmbientCheckpoints: [],
  loopRange: null,
  preferSilentClock: false
}

export interface PlaybackHooks {
  readonly onCueActivated?: (
    section: CS.CompiledSection,
    cue: CS.ResolvedCue,
    state: PlaybackState
  ) => Effect.Effect<void>
  readonly onAmbientHudUpdated?: (state: PlaybackState) => Effect.Effect<void>
}

export const findWordIndexAtTime = (
  words: ReadonlyArray<CS.WordTiming>,
  timeMs: number
): number => {
  if (words.length === 0) return 0
  let lo = 0
  let hi = words.length - 1
  let best = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (words[mid]!.startMs <= timeMs) {
      best = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return best
}

export const findCueIndexAtWord = (
  cues: ReadonlyArray<CS.ResolvedCue>,
  wordIndex: number
): number => {
  if (cues.length === 0) return -1
  let active = 0
  for (let i = 0; i < cues.length; i++) {
    if (cues[i]!.wordIndex <= wordIndex) {
      active = i
    } else {
      break
    }
  }
  return active
}

export interface PlaybackEngineShape {
  readonly state: SubscriptionRef.SubscriptionRef<PlaybackState>
  readonly loadCourse: (
    course: CS.CompiledCourse,
    sectionIndex?: number
  ) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly selectSection: (sectionIndex: number) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly play: () => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly pause: () => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly togglePlay: () => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly seekMs: (timeMs: number) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly scrubDeltaMs: (deltaMs: number) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly jumpToWord: (wordIndex: number) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly stepCue: (delta: number) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly rewindSentence: () => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly setSpeed: (speed: number) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly adjustSpeed: (delta: number) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly toggleLoopSentence: () => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly setListeningMode: (mode: CS.ListeningMode) => Effect.Effect<PlaybackState>
  readonly toggleListeningMode: () => Effect.Effect<PlaybackState>
  readonly setAmbientCheckpointPolicy: (policy: CS.AmbientCheckpointPolicy) => Effect.Effect<PlaybackState>
  readonly dismissCheckpoint: (resumeIfFocused?: boolean) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly openLink: (target: CS.InfocastLinkTarget) => Effect.Effect<PlaybackState, CS.PlaybackError>
  readonly tick: () => Effect.Effect<PlaybackState, CS.PlaybackError>
}

export const makePlaybackEngine = (
  backend: AudioBackend,
  hooks?: PlaybackHooks
): Effect.Effect<PlaybackEngineShape> =>
  Effect.gen(function*() {
    const stateRef = yield* SubscriptionRef.make<PlaybackState>(INITIAL_PLAYBACK_STATE)

    const currentSection = (s: PlaybackState): CS.CompiledSection | null =>
      s.course?.sections[s.sectionIndex] ?? null

    const notifyHud = (s: PlaybackState): Effect.Effect<void> =>
      hooks?.onAmbientHudUpdated ? hooks.onAmbientHudUpdated(s) : Effect.void

    const activateCueIfNeeded = (
      prev: PlaybackState,
      next: PlaybackState,
      forceEmit = false
    ): Effect.Effect<PlaybackState, CS.PlaybackError> =>
      Effect.gen(function*() {
        const sec = currentSection(next)
        if (!sec || next.activeCueIndex < 0) return next
        const cue = sec.cues[next.activeCueIndex]
        if (!cue) return next

        const cueChanged = forceEmit || prev.activeCueIndex !== next.activeCueIndex || prev.sectionIndex !== next.sectionIndex
        let updated = next

        if (cueChanged && hooks?.onCueActivated) {
          yield* hooks.onCueActivated(sec, cue, updated)
        }

        // Inline audio clip (e.g. LilyPond chord or language sample)
        if (cueChanged && cue.snapshot.audioClipPath && updated.playing) {
          yield* backend.playInlineClip(cue.snapshot.audioClipPath)
        }

        // Inline video clip (e.g. YouTube segment)
        if (cueChanged && cue.videoClip && updated.playing) {
          const videoStage = sec.spec.stages.find(
            (st): st is CS.VideoStageSpec => st.kind === "video" && st.id === cue.snapshot.stageId
          )
          const clip = videoStage?.clips[cue.videoClip]
          if (videoStage && clip) {
            yield* backend.pause()
            updated = { ...updated, playing: false }
            yield* backend.playVideoClip({
              url: videoStage.url,
              startSec: clip.startSec,
              ...(clip.endSec !== undefined ? { endSec: clip.endSec } : {})
            })
          }
        }

        // Checkpoint handling — respects Focused vs. Ambient listening mode!
        if (
          cueChanged &&
          cue.pauseFor &&
          !updated.triggeredCheckpoints.includes(cue.pauseFor)
        ) {
          const triggered = [...updated.triggeredCheckpoints, cue.pauseFor]
          if (updated.listeningMode === "focused") {
            yield* backend.pause()
            updated = {
              ...updated,
              playing: false,
              activeCheckpointId: cue.pauseFor,
              triggeredCheckpoints: triggered
            }
          } else if (updated.ambientCheckpointPolicy === "pause-quietly") {
            yield* backend.pause()
            updated = {
              ...updated,
              playing: false,
              triggeredCheckpoints: triggered,
              pendingAmbientCheckpoints: [
                ...updated.pendingAmbientCheckpoints,
                { sectionId: sec.spec.id, checkpointId: cue.pauseFor, wordIndex: cue.wordIndex }
              ]
            }
          } else {
            // queue-and-continue: do NOT interrupt passive listening!
            updated = {
              ...updated,
              triggeredCheckpoints: triggered,
              pendingAmbientCheckpoints: [
                ...updated.pendingAmbientCheckpoints,
                { sectionId: sec.spec.id, checkpointId: cue.pauseFor, wordIndex: cue.wordIndex }
              ]
            }
          }
        }

        return updated
      })

    const selectSection = (sectionIndex: number): Effect.Effect<PlaybackState, CS.PlaybackError> =>
      Effect.gen(function*() {
        const prev = yield* SubscriptionRef.get(stateRef)
        if (!prev.course) return prev
        const clampedIdx = Math.max(0, Math.min(prev.course.sections.length - 1, sectionIndex))
        const sec = prev.course.sections[clampedIdx]
        if (!sec) return prev

        yield* backend.load(
          prev.preferSilentClock ? null : sec.timings.audioPath,
          sec.timings.durationMs
        )
        yield* backend.setSpeed(prev.speed)

        const baseNext: PlaybackState = {
          ...prev,
          sectionIndex: clampedIdx,
          playing: false,
          timeMs: 0,
          durationMs: sec.timings.durationMs,
          activeWordIndex: 0,
          activeCueIndex: sec.cues.length > 0 ? 0 : -1,
          activeCheckpointId: null,
          triggeredCheckpoints: [],
          loopRange: null
        }
        const finalState = yield* activateCueIfNeeded(prev, baseNext, true)
        yield* SubscriptionRef.set(stateRef, finalState)
        yield* notifyHud(finalState)
        return finalState
      })

    const seekMs = (rawMs: number): Effect.Effect<PlaybackState, CS.PlaybackError> =>
      Effect.gen(function*() {
        const prev = yield* SubscriptionRef.get(stateRef)
        const sec = currentSection(prev)
        if (!sec) return prev
        const clamped = Math.max(0, Math.min(sec.timings.durationMs, Math.round(rawMs)))
        yield* backend.seek(clamped)
        const activeWordIndex = findWordIndexAtTime(sec.timings.words, clamped)
        const activeCueIndex = findCueIndexAtWord(sec.cues, activeWordIndex)
        const next: PlaybackState = {
          ...prev,
          timeMs: clamped,
          activeWordIndex,
          activeCueIndex
        }
        const finalState = yield* activateCueIfNeeded(prev, next)
        yield* SubscriptionRef.set(stateRef, finalState)
        yield* notifyHud(finalState)
        return finalState
      })

    const play = (): Effect.Effect<PlaybackState, CS.PlaybackError> =>
      Effect.gen(function*() {
        const prev = yield* SubscriptionRef.get(stateRef)
        if (!currentSection(prev)) return prev
        yield* backend.play()
        const next: PlaybackState = { ...prev, playing: true, activeCheckpointId: null }
        yield* SubscriptionRef.set(stateRef, next)
        yield* notifyHud(next)
        return next
      })

    const pause = (): Effect.Effect<PlaybackState, CS.PlaybackError> =>
      Effect.gen(function*() {
        const prev = yield* SubscriptionRef.get(stateRef)
        yield* backend.pause()
        const next: PlaybackState = { ...prev, playing: false }
        yield* SubscriptionRef.set(stateRef, next)
        yield* notifyHud(next)
        return next
      })

    const jumpToWord = (wordIndex: number): Effect.Effect<PlaybackState, CS.PlaybackError> =>
      Effect.gen(function*() {
        const prev = yield* SubscriptionRef.get(stateRef)
        const sec = currentSection(prev)
        if (!sec || sec.timings.words.length === 0) return prev
        const clamped = Math.max(0, Math.min(sec.timings.words.length - 1, wordIndex))
        const targetMs = sec.timings.words[clamped]!.startMs
        return yield* seekMs(targetMs)
      })

    return {
      state: stateRef,

      loadCourse: (course, sectionIndex = 0) =>
        Effect.gen(function*() {
          yield* SubscriptionRef.update(stateRef, (s) => ({
            ...s,
            course,
            pendingAmbientCheckpoints: []
          }))
          return yield* selectSection(sectionIndex)
        }),

      selectSection,
      play,
      pause,

      togglePlay: () =>
        Effect.gen(function*() {
          const s = yield* SubscriptionRef.get(stateRef)
          return s.playing ? yield* pause() : yield* play()
        }),

      seekMs,

      scrubDeltaMs: (deltaMs) =>
        Effect.gen(function*() {
          const s = yield* SubscriptionRef.get(stateRef)
          return yield* seekMs(s.timeMs + deltaMs)
        }),

      jumpToWord,

      stepCue: (delta) =>
        Effect.gen(function*() {
          const prev = yield* SubscriptionRef.get(stateRef)
          const sec = currentSection(prev)
          if (!sec || sec.cues.length === 0) return prev
          const targetIdx = Math.max(0, Math.min(sec.cues.length - 1, prev.activeCueIndex + delta))
          const targetCue = sec.cues[targetIdx]!
          return yield* jumpToWord(targetCue.wordIndex)
        }),

      rewindSentence: () =>
        Effect.gen(function*() {
          const prev = yield* SubscriptionRef.get(stateRef)
          const sec = currentSection(prev)
          if (!sec) return prev
          const range = getSentenceRange(sec.tokens, prev.activeWordIndex)
          // If already near start of current sentence, step back to previous sentence
          const targetWord =
            prev.activeWordIndex <= range.startWord + 1 && range.startWord > 0
              ? getSentenceRange(sec.tokens, range.startWord - 1).startWord
              : range.startWord
          return yield* jumpToWord(targetWord)
        }),

      setSpeed: (rawSpeed) =>
        Effect.gen(function*() {
          const clamped = Math.round(Math.max(0.5, Math.min(3.0, rawSpeed)) * 100) / 100
          yield* backend.setSpeed(clamped)
          const next = yield* SubscriptionRef.updateAndGet(stateRef, (s) => ({
            ...s,
            speed: clamped
          }))
          yield* notifyHud(next)
          return next
        }),

      adjustSpeed: (delta) =>
        Effect.gen(function*() {
          const s = yield* SubscriptionRef.get(stateRef)
          const clamped = Math.round(Math.max(0.5, Math.min(3.0, s.speed + delta)) * 100) / 100
          yield* backend.setSpeed(clamped)
          const next = yield* SubscriptionRef.updateAndGet(stateRef, (cur) => ({
            ...cur,
            speed: clamped
          }))
          yield* notifyHud(next)
          return next
        }),

      toggleLoopSentence: () =>
        Effect.gen(function*() {
          const prev = yield* SubscriptionRef.get(stateRef)
          const sec = currentSection(prev)
          if (!sec) return prev
          if (prev.loopRange !== null) {
            const next: PlaybackState = { ...prev, loopRange: null }
            yield* SubscriptionRef.set(stateRef, next)
            yield* notifyHud(next)
            return next
          }
          const range = getSentenceRange(sec.tokens, prev.activeWordIndex)
          const startMs = sec.timings.words[range.startWord]?.startMs ?? 0
          const endMs = sec.timings.words[range.endWord]?.endMs ?? sec.timings.durationMs
          const next: PlaybackState = {
            ...prev,
            loopRange: { startMs, endMs, sentenceIndex: range.sentenceIndex }
          }
          yield* SubscriptionRef.set(stateRef, next)
          yield* notifyHud(next)
          return next
        }),

      setListeningMode: (mode) =>
        Effect.gen(function*() {
          const next = yield* SubscriptionRef.updateAndGet(stateRef, (s) => ({
            ...s,
            listeningMode: mode
          }))
          yield* notifyHud(next)
          return next
        }),

      toggleListeningMode: () =>
        Effect.gen(function*() {
          const next = yield* SubscriptionRef.updateAndGet(stateRef, (s) => ({
            ...s,
            listeningMode: (s.listeningMode === "focused" ? "ambient" : "focused") as CS.ListeningMode
          }))
          yield* notifyHud(next)
          return next
        }),

      setAmbientCheckpointPolicy: (policy) =>
        Effect.gen(function*() {
          const next = yield* SubscriptionRef.updateAndGet(stateRef, (s) => ({
            ...s,
            ambientCheckpointPolicy: policy
          }))
          yield* notifyHud(next)
          return next
        }),

      dismissCheckpoint: (resumeIfFocused = true) =>
        Effect.gen(function*() {
          const prev = yield* SubscriptionRef.get(stateRef)
          const cleared: PlaybackState = { ...prev, activeCheckpointId: null }
          yield* SubscriptionRef.set(stateRef, cleared)
          if (resumeIfFocused && prev.listeningMode === "focused") {
            return yield* play()
          }
          yield* notifyHud(cleared)
          return cleared
        }),

      openLink: (target) =>
        Effect.gen(function*() {
          const prev = yield* SubscriptionRef.get(stateRef)
          if (!prev.course || prev.course.spec.id !== target.courseId) {
            return prev
          }
          let cur = prev
          if (target.sectionId) {
            const idx = prev.course.sections.findIndex((s) => s.spec.id === target.sectionId)
            if (idx >= 0) {
              cur = yield* selectSection(idx)
            }
          }
          const sec = currentSection(cur)
          if (!sec) return cur
          if (target.wordIndex !== undefined) {
            return yield* jumpToWord(target.wordIndex)
          }
          if (target.cueId !== undefined) {
            const cue = sec.cues.find((c) => c.id === target.cueId)
            if (cue) return yield* jumpToWord(cue.wordIndex)
          }
          if (target.timeMs !== undefined) {
            return yield* seekMs(target.timeMs)
          }
          return cur
        }),

      tick: () =>
        Effect.gen(function*() {
          const prev = yield* SubscriptionRef.get(stateRef)
          const sec = currentSection(prev)
          if (!sec || !prev.playing) return prev

          let timeMs = yield* backend.getTimeMs()

          // A-B sentence loop wrap
          if (prev.loopRange && timeMs >= prev.loopRange.endMs) {
            yield* backend.seek(prev.loopRange.startMs)
            timeMs = prev.loopRange.startMs
          }

          // Auto-pause cleanly at end of section
          const finished = sec.timings.durationMs > 0 && timeMs >= sec.timings.durationMs
          if (finished) {
            yield* backend.pause()
          }

          const activeWordIndex = findWordIndexAtTime(sec.timings.words, timeMs)
          const activeCueIndex = findCueIndexAtWord(sec.cues, activeWordIndex)

          const wordOrCueChanged =
            activeWordIndex !== prev.activeWordIndex ||
            activeCueIndex !== prev.activeCueIndex ||
            finished

          const next: PlaybackState = {
            ...prev,
            playing: finished ? false : prev.playing,
            timeMs,
            activeWordIndex,
            activeCueIndex
          }

          if (!wordOrCueChanged && Math.abs(timeMs - prev.timeMs) < 250) {
            return prev
          }

          const finalState = yield* activateCueIfNeeded(prev, next)
          yield* SubscriptionRef.set(stateRef, finalState)
          if (wordOrCueChanged) {
            yield* notifyHud(finalState)
          }
          return finalState
        })
    }
  })
