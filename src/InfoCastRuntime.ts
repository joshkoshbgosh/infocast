/**
 * Central `InfoCastRuntime` Effect Service coordinating:
 * - PlaybackEngine (word/cue sync, speed, scrubbing, sentence rewind, A-B loop, ambient mode)
 * - Multi-modal Emacs stage dispatch via InfoCastHost
 * - Durable MasteryStore (progress, SM-2 concepts, ambient bookmarks, library)
 * - Quizzes, checkpoints, coding & Feynman assignments, and agent-shell Tutor
 * - Global Unix-socket Ambient Control Server (`control.sock`) so `C-c I` and
 *   `infocast ctl` work from any Emacs workspace or shell!
 *
 * @since 0.1.0
 */
import * as fs from "node:fs"
import * as net from "node:net"
import * as path from "node:path"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Scope from "effect/Scope"
import * as SubscriptionRef from "effect/SubscriptionRef"
import * as CS from "./schema/CourseSchema.ts"
import {
  buildTutorContextPacket,
  gradeCheckpoint,
  gradeQuizQuestion,
  materializeAssignmentWorkspace,
  runCodingAssignmentCheck,
  type GradeResult
} from "./assessment/AssessmentEngine.ts"
import * as MasteryStore from "./assessment/MasteryStore.ts"
import { formatInfocastLink, loadCompiledCourse, parseInfocastLink } from "./compiler/CourseCompiler.ts"
import { getContextSnippet } from "./compiler/WordTokenizer.ts"
import * as HostBridge from "./EmacsHostBridge.ts"
import type { AudioBackend } from "./playback/MpvPlayer.ts"
import * as Playback from "./playback/PlaybackEngine.ts"

export type InfoCastTab = "lesson" | "quiz" | "assignment" | "review"

export interface InfoCastSnapshot {
  readonly playback: Playback.PlaybackState
  readonly activeTab: InfoCastTab
  readonly progress: CS.CourseProgress | null
  readonly library: CS.LibraryIndex
  readonly backlinks: ReadonlyArray<HostBridge.OrgBacklink>
  readonly lastCheckpointResult: {
    readonly checkpointId: string
    readonly result: GradeResult
  } | null
  readonly quizResults: Record<string, GradeResult>
  readonly assignmentOutputs: Record<string, { readonly passed: boolean; readonly output: string }>
  readonly hintLevels: Record<string, number>
  readonly statusMessage: string | null
  readonly errorMessage: string | null
}

export interface ControlCommand {
  readonly cmd:
    | "togglePlay"
    | "play"
    | "pause"
    | "seekDelta"
    | "seekMs"
    | "adjustSpeed"
    | "setSpeed"
    | "rewindSentence"
    | "stepCue"
    | "toggleLoop"
    | "toggleListeningMode"
    | "setListeningMode"
    | "dropBookmark"
    | "copyOrgLink"
    | "openLink"
    | "openCourse"
    | "askTutor"
    | "checkAssignment"
    | "revealHint"
    | "resetAssignment"
    | "status"
  readonly deltaMs?: number | undefined
  readonly timeMs?: number | undefined
  readonly delta?: number | undefined
  readonly speed?: number | undefined
  readonly mode?: CS.ListeningMode | undefined
  readonly note?: string | undefined
  readonly uri?: string | undefined
  readonly manifestPath?: string | undefined
  readonly question?: string | undefined
  readonly assignmentId?: string | undefined
}

export interface InfoCastRuntimeShape {
  readonly snapshot: SubscriptionRef.SubscriptionRef<InfoCastSnapshot>
  readonly engine: Playback.PlaybackEngineShape
  readonly loadManifest: (manifestPath: string) => Effect.Effect<InfoCastSnapshot, CS.InfoCastDomainError>
  readonly selectSection: (sectionIndex: number) => Effect.Effect<InfoCastSnapshot, CS.InfoCastDomainError>
  readonly setTab: (tab: InfoCastTab) => Effect.Effect<InfoCastSnapshot>
  readonly answerCheckpoint: (checkpointId: string, answer: string) => Effect.Effect<GradeResult, CS.InfoCastDomainError>
  readonly answerQuizQuestion: (
    questionId: string,
    answer: string | ReadonlyArray<string>,
    selfPassed?: boolean
  ) => Effect.Effect<GradeResult, CS.InfoCastDomainError>
  readonly openAssignment: (assignmentId: string, reset?: boolean) => Effect.Effect<string, CS.InfoCastDomainError>
  readonly checkAssignment: (assignmentId: string) => Effect.Effect<{ readonly passed: boolean; readonly output: string }, CS.InfoCastDomainError>
  readonly revealNextHint: (assignmentId: string) => Effect.Effect<string | null>
  readonly dropBookmark: (note?: string) => Effect.Effect<CS.AmbientBookmark | null, CS.InfoCastDomainError>
  readonly currentOrgLink: () => Effect.Effect<{ readonly uri: string; readonly description: string } | null>
  readonly copyCurrentOrgLink: () => Effect.Effect<string | null, CS.InfoCastDomainError>
  readonly openOrgRoamForCurrent: (nodeId?: string) => Effect.Effect<void, CS.InfoCastDomainError>
  readonly askTutor: (question: string) => Effect.Effect<void, CS.InfoCastDomainError>
  readonly handleControl: (cmd: ControlCommand) => Effect.Effect<Record<string, unknown>>
  readonly tick: () => Effect.Effect<void>
}

export class InfoCastRuntime extends Context.Service<
  InfoCastRuntime,
  InfoCastRuntimeShape
>()("infocast/InfoCastRuntime") {}

export const makeInfoCastRuntime = (opts: {
  readonly backend: AudioBackend
  readonly host: HostBridge.InfoCastHostShape
  readonly store: MasteryStore.MasteryStoreShape
}): Effect.Effect<InfoCastRuntimeShape> =>
  Effect.gen(function*() {
    const initialLibrary = yield* opts.store
      .getLibrary()
      .pipe(Effect.catch(() => Effect.succeed<CS.LibraryIndex>({ format: "infocast-library/1", courses: {} })))

    let snapshotRef!: SubscriptionRef.SubscriptionRef<InfoCastSnapshot>

    const syncHud = (pb: Playback.PlaybackState): Effect.Effect<void> => {
      const sec = pb.course?.sections[pb.sectionIndex]
      return opts.host
        .updateAmbientHud({
          active: pb.course !== null,
          playing: pb.playing,
          speed: pb.speed,
          timeMs: pb.timeMs,
          durationMs: pb.durationMs,
          courseId: pb.course?.spec.id ?? "",
          sectionTitle: sec?.spec.title ?? "",
          listeningMode: pb.listeningMode,
          pendingCheckpoints: pb.pendingAmbientCheckpoints.length,
          looping: pb.loopRange !== null
        })
        .pipe(Effect.catch(() => Effect.void))
    }

    const engine = yield* Playback.makePlaybackEngine(opts.backend, {
      onCueActivated: (sec, cue, pb) => {
        if (!pb.course) return Effect.void
        const link = formatInfocastLink({
          courseId: pb.course.spec.id,
          sectionId: sec.spec.id,
          wordIndex: cue.wordIndex
        })
        return HostBridge.dispatchStageCueToHost(opts.host, pb.course, sec, cue, link)
      },
      onAmbientHudUpdated: (pb) =>
        Effect.gen(function*() {
          if (snapshotRef) {
            yield* SubscriptionRef.update(snapshotRef, (s) => ({ ...s, playback: pb }))
          }
          yield* syncHud(pb)
        })
    })

    const initialPb = yield* SubscriptionRef.get(engine.state)
    snapshotRef = yield* SubscriptionRef.make<InfoCastSnapshot>({
      playback: initialPb,
      activeTab: "lesson",
      progress: null,
      library: initialLibrary,
      backlinks: [],
      lastCheckpointResult: null,
      quizResults: {},
      assignmentOutputs: {},
      hintLevels: {},
      statusMessage: null,
      errorMessage: null
    })

    const refreshBacklinks = (pb: Playback.PlaybackState): Effect.Effect<void> =>
      Effect.gen(function*() {
        const sec = pb.course?.sections[pb.sectionIndex]
        if (!pb.course || !sec) return
        const links = yield* opts.host
          .listOrgBacklinks({
            courseId: pb.course.spec.id,
            sectionId: sec.spec.id,
            concepts: sec.spec.concepts
          })
          .pipe(Effect.catch(() => Effect.succeed([])))
        yield* SubscriptionRef.update(snapshotRef, (s) => ({ ...s, backlinks: links }))
      })

    const loadManifest = (manifestPath: string) =>
      Effect.gen(function*() {
        const compiled = yield* loadCompiledCourse(manifestPath)
        const lib = yield* opts.store.registerCourse({
          courseId: compiled.spec.id,
          title: compiled.spec.title,
          courseDir: compiled.courseDir,
          manifestPath: path.resolve(manifestPath),
          tags: [...(compiled.spec.tags ?? [])],
          lastOpenedAt: new Date().toISOString()
        })
        const progress = yield* opts.store.getProgress(compiled.spec.id)
        let startIdx = 0
        if (progress.lastSectionId) {
          const found = compiled.sections.findIndex((s) => s.spec.id === progress.lastSectionId)
          if (found >= 0) startIdx = found
        }
        const pb = yield* engine.loadCourse(compiled, startIdx)
        const next = yield* SubscriptionRef.updateAndGet(snapshotRef, (s) => ({
          ...s,
          playback: pb,
          progress,
          library: lib,
          activeTab: "lesson" as const,
          lastCheckpointResult: null,
          statusMessage: `Loaded course: ${compiled.spec.title}`,
          errorMessage: null
        }))
        yield* refreshBacklinks(pb)
        return next
      })

    const selectSection = (sectionIndex: number) =>
      Effect.gen(function*() {
        const pb = yield* engine.selectSection(sectionIndex)
        const sec = pb.course?.sections[pb.sectionIndex]
        if (pb.course && sec) {
          const curProg = yield* opts.store.getProgress(pb.course.spec.id)
          const saved = yield* opts.store.saveProgress({
            ...curProg,
            lastSectionId: sec.spec.id,
            lastPositionMs: 0
          })
          yield* SubscriptionRef.update(snapshotRef, (s) => ({
            ...s,
            playback: pb,
            progress: saved,
            lastCheckpointResult: null
          }))
          yield* refreshBacklinks(pb)
        }
        return yield* SubscriptionRef.get(snapshotRef)
      })

    const currentOrgLink = () =>
      Effect.gen(function*() {
        const snap = yield* SubscriptionRef.get(snapshotRef)
        const pb = snap.playback
        const sec = pb.course?.sections[pb.sectionIndex]
        if (!pb.course || !sec) return null
        const uri = formatInfocastLink({
          courseId: pb.course.spec.id,
          sectionId: sec.spec.id,
          wordIndex: pb.activeWordIndex,
          ...(snap.activeTab !== "lesson" ? { tab: snap.activeTab } : {})
        })
        const snippet = getContextSnippet(sec.tokens, pb.activeWordIndex, 3)
        return {
          uri,
          description: `${pb.course.spec.title}: ${sec.spec.title} ("${snippet}")`
        }
      })

    const dropBookmark = (note?: string) =>
      Effect.gen(function*() {
        const snap = yield* SubscriptionRef.get(snapshotRef)
        const pb = snap.playback
        const sec = pb.course?.sections[pb.sectionIndex]
        if (!pb.course || !sec) return null
        const bm: CS.AmbientBookmark = {
          id: `bm-${Date.now()}`,
          courseId: pb.course.spec.id,
          sectionId: sec.spec.id,
          wordIndex: pb.activeWordIndex,
          timeMs: pb.timeMs,
          excerpt: getContextSnippet(sec.tokens, pb.activeWordIndex, 5),
          ...(note !== undefined && note.trim().length > 0 ? { note: note.trim() } : {}),
          createdAt: new Date().toISOString()
        }
        const saved = yield* opts.store.addBookmark(pb.course.spec.id, bm)
        yield* SubscriptionRef.update(snapshotRef, (s) => ({
          ...s,
          progress: saved,
          statusMessage: `Bookmarked word #${bm.wordIndex}: "${bm.excerpt}"`
        }))
        return bm
      })

    const findAssignment = (
      snap: InfoCastSnapshot,
      assignmentId?: string
    ): { readonly section: CS.CompiledSection; readonly assignment: CS.AssignmentSpec } | null => {
      const course = snap.playback.course
      if (!course) return null
      const curSec = course.sections[snap.playback.sectionIndex]
      if (curSec) {
        const found = (curSec.spec.assignments ?? []).find(
          (a) => assignmentId === undefined || a.id === assignmentId
        )
        if (found) return { section: curSec, assignment: found }
      }
      for (const sec of course.sections) {
        const found = (sec.spec.assignments ?? []).find((a) => a.id === assignmentId)
        if (found) return { section: sec, assignment: found }
      }
      return null
    }

    const openAssignment = (assignmentId: string, reset = false) =>
      Effect.gen(function*() {
        const snap = yield* SubscriptionRef.get(snapshotRef)
        const course = snap.playback.course
        const hit = findAssignment(snap, assignmentId)
        if (!course || !hit) {
          return yield* Effect.fail(
            new CS.CourseNotFoundError({
              courseId: assignmentId,
              reason: `Assignment "${assignmentId}" not found`
            })
          )
        }
        const { entryFilePath } = yield* materializeAssignmentWorkspace({
          stateDir: opts.store.stateDir,
          courseDir: course.courseDir,
          courseId: course.spec.id,
          assignment: hit.assignment,
          reset
        })
        yield* opts.host.openExercise({
          courseId: course.spec.id,
          assignmentId: hit.assignment.id,
          kind: hit.assignment.kind,
          title: hit.assignment.title,
          entryFilePath,
          hints: hit.assignment.hints
        })
        const prog = yield* opts.store.getProgress(course.spec.id)
        const existing = prog.assignments[hit.assignment.id]
        const saved = yield* opts.store.saveProgress({
          ...prog,
          assignments: {
            ...prog.assignments,
            [hit.assignment.id]: {
              assignmentId: hit.assignment.id,
              status: existing?.status === "passed" ? "passed" : "in_progress",
              attempts: existing?.attempts ?? 0,
              hintsUsed: existing?.hintsUsed ?? 0,
              updatedAt: new Date().toISOString()
            }
          }
        })
        yield* SubscriptionRef.update(snapshotRef, (s) => ({
          ...s,
          progress: saved,
          statusMessage: `Opened assignment workspace: ${entryFilePath}`
        }))
        return entryFilePath
      })

    const checkAssignment = (assignmentId: string) =>
      Effect.gen(function*() {
        const snap = yield* SubscriptionRef.get(snapshotRef)
        const course = snap.playback.course
        const hit = findAssignment(snap, assignmentId)
        if (!course || !hit) {
          return yield* Effect.fail(
            new CS.CourseNotFoundError({
              courseId: assignmentId,
              reason: `Assignment "${assignmentId}" not found`
            })
          )
        }
        const { workspaceDir } = yield* materializeAssignmentWorkspace({
          stateDir: opts.store.stateDir,
          courseDir: course.courseDir,
          courseId: course.spec.id,
          assignment: hit.assignment
        })

        let passed = true
        let output = "Feynman response ready — compare against rubric or press 't' for Tutor review."
        if (hit.assignment.kind === "coding") {
          const res = yield* runCodingAssignmentCheck({
            workspaceDir,
            assignment: hit.assignment
          })
          passed = res.passed
          output = res.output
        }

        const prog0 = yield* opts.store.recordConceptResult(
          course.spec.id,
          hit.assignment.concepts,
          passed
        )
        const prevStatus = prog0.assignments[hit.assignment.id]
        const saved = yield* opts.store.saveProgress({
          ...prog0,
          assignments: {
            ...prog0.assignments,
            [hit.assignment.id]: {
              assignmentId: hit.assignment.id,
              status: passed ? "passed" : "in_progress",
              attempts: (prevStatus?.attempts ?? 0) + 1,
              hintsUsed: prevStatus?.hintsUsed ?? 0,
              lastOutput: output,
              updatedAt: new Date().toISOString()
            }
          }
        })
        yield* SubscriptionRef.update(snapshotRef, (s) => ({
          ...s,
          progress: saved,
          assignmentOutputs: { ...s.assignmentOutputs, [hit.assignment.id]: { passed, output } },
          statusMessage: passed
            ? `Assignment PASSED: ${hit.assignment.title}`
            : `Assignment check failed: ${hit.assignment.title}`
        }))
        return { passed, output }
      })

    const revealNextHint = (assignmentId: string) =>
      Effect.gen(function*() {
        const snap = yield* SubscriptionRef.get(snapshotRef)
        const hit = findAssignment(snap, assignmentId)
        if (!hit || hit.assignment.hints.length === 0) return null
        const curLevel = snap.hintLevels[assignmentId] ?? 0
        const nextLevel = Math.min(hit.assignment.hints.length, curLevel + 1)
        const hint = hit.assignment.hints[nextLevel - 1] ?? null
        yield* SubscriptionRef.update(snapshotRef, (s) => ({
          ...s,
          hintLevels: { ...s.hintLevels, [assignmentId]: nextLevel },
          statusMessage: hint ? `Hint ${nextLevel}/${hit.assignment.hints.length}: ${hint}` : s.statusMessage
        }))
        return hint
      })

    const askTutor = (question: string) =>
      Effect.gen(function*() {
        const snap = yield* SubscriptionRef.get(snapshotRef)
        const pb = snap.playback
        const sec = pb.course?.sections[pb.sectionIndex]
        if (!pb.course || !sec) {
          return yield* Effect.fail(
            new CS.CourseNotFoundError({ courseId: "none", reason: "No active course loaded" })
          )
        }
        const cue = pb.activeCueIndex >= 0 ? (sec.cues[pb.activeCueIndex] ?? null) : null
        const latestOutput = Object.values(snap.assignmentOutputs)[0]?.output
        const packet = buildTutorContextPacket({
          course: pb.course,
          section: sec,
          wordIndex: pb.activeWordIndex,
          cue,
          question,
          exerciseOutput: latestOutput
        })
        yield* opts.host.askTutor({
          cwd: pb.course.courseDir,
          prompt: packet,
          courseId: pb.course.spec.id
        })
        yield* SubscriptionRef.update(snapshotRef, (s) => ({
          ...s,
          statusMessage: "Sent lesson context & question to agent-shell Tutor."
        }))
      })

    const copyCurrentOrgLink = () =>
      Effect.gen(function*() {
        const info = yield* currentOrgLink()
        if (!info) return null
        yield* opts.host.copyOrgLink(info)
        yield* SubscriptionRef.update(snapshotRef, (s) => ({
          ...s,
          statusMessage: `Copied Org link: [[${info.uri}]]`
        }))
        return info.uri
      })

    const openOrgRoamForCurrent = (nodeId?: string) =>
      Effect.gen(function*() {
        const snap = yield* SubscriptionRef.get(snapshotRef)
        const sec = snap.playback.course?.sections[snap.playback.sectionIndex]
        const link = yield* currentOrgLink()
        if (!link) return
        yield* opts.host.openOrgNode({
          ...(nodeId !== undefined ? { nodeId } : {}),
          seedTitle: sec?.spec.title ?? snap.playback.course?.spec.title ?? "InfoCast Note",
          infocastLink: link.uri,
          linkDescription: link.description
        })
      })

    const handleControl = (cmd: ControlCommand): Effect.Effect<Record<string, unknown>> =>
      Effect.gen(function*() {
        switch (cmd.cmd) {
          case "togglePlay":
            yield* engine.togglePlay()
            break
          case "play":
            yield* engine.play()
            break
          case "pause":
            yield* engine.pause()
            break
          case "seekDelta":
            yield* engine.scrubDeltaMs(cmd.deltaMs ?? 0)
            break
          case "seekMs":
            yield* engine.seekMs(cmd.timeMs ?? 0)
            break
          case "adjustSpeed":
            yield* engine.adjustSpeed(cmd.delta ?? 0)
            break
          case "setSpeed":
            yield* engine.setSpeed(cmd.speed ?? 1.0)
            break
          case "rewindSentence":
            yield* engine.rewindSentence()
            break
          case "stepCue":
            yield* engine.stepCue(cmd.delta ?? 1)
            break
          case "toggleLoop":
            yield* engine.toggleLoopSentence()
            break
          case "toggleListeningMode":
            yield* engine.toggleListeningMode()
            break
          case "setListeningMode":
            if (cmd.mode) yield* engine.setListeningMode(cmd.mode)
            break
          case "dropBookmark": {
            const bm = yield* dropBookmark(cmd.note)
            return { ok: true, bookmark: bm }
          }
          case "copyOrgLink": {
            const uri = yield* copyCurrentOrgLink()
            return { ok: true, uri }
          }
          case "openCourse": {
            if (cmd.manifestPath) yield* loadManifest(cmd.manifestPath)
            break
          }
          case "openLink": {
            const parsed = cmd.uri ? parseInfocastLink(cmd.uri) : null
            if (!parsed) return { ok: false, error: "Invalid infocast: URI" }
            const snap = yield* SubscriptionRef.get(snapshotRef)
            if (snap.playback.course?.spec.id !== parsed.courseId) {
              const lib = yield* opts.store.getLibrary()
              const entry = lib.courses[parsed.courseId]
              if (entry) {
                yield* loadManifest(entry.manifestPath)
              } else {
                return { ok: false, error: `Course "${parsed.courseId}" not in library` }
              }
            }
            const pb = yield* engine.openLink(parsed)
            yield* SubscriptionRef.update(snapshotRef, (s) => ({
              ...s,
              playback: pb,
              ...(parsed.tab !== undefined ? { activeTab: parsed.tab } : {})
            }))
            break
          }
          case "askTutor": {
            if (cmd.question) yield* askTutor(cmd.question)
            break
          }
          case "checkAssignment": {
            if (cmd.assignmentId) {
              const res = yield* checkAssignment(cmd.assignmentId)
              return { ok: true, ...res }
            }
            break
          }
          case "revealHint": {
            if (cmd.assignmentId) {
              const hint = yield* revealNextHint(cmd.assignmentId)
              return { ok: true, hint }
            }
            break
          }
          case "resetAssignment": {
            if (cmd.assignmentId) {
              const entry = yield* openAssignment(cmd.assignmentId, true)
              return { ok: true, entryFilePath: entry }
            }
            break
          }
          case "status":
            break
        }
        const cur = yield* SubscriptionRef.get(snapshotRef)
        const sec = cur.playback.course?.sections[cur.playback.sectionIndex]
        const link = yield* currentOrgLink()
        return {
          ok: true,
          courseId: cur.playback.course?.spec.id ?? null,
          sectionId: sec?.spec.id ?? null,
          sectionTitle: sec?.spec.title ?? null,
          playing: cur.playback.playing,
          speed: cur.playback.speed,
          timeMs: cur.playback.timeMs,
          durationMs: cur.playback.durationMs,
          activeWordIndex: cur.playback.activeWordIndex,
          activeCueIndex: cur.playback.activeCueIndex,
          listeningMode: cur.playback.listeningMode,
          looping: cur.playback.loopRange !== null,
          pendingCheckpoints: cur.playback.pendingAmbientCheckpoints.length,
          orgLink: link
        }
      }).pipe(
        Effect.catch((err) => Effect.succeed({ ok: false, error: String(err) }))
      )

    return {
      snapshot: snapshotRef,
      engine,
      loadManifest,
      selectSection,
      setTab: (tab) =>
        SubscriptionRef.updateAndGet(snapshotRef, (s) => ({ ...s, activeTab: tab })),
      answerCheckpoint: (checkpointId, answer) =>
        Effect.gen(function*() {
          const snap = yield* SubscriptionRef.get(snapshotRef)
          const pb = snap.playback
          const sec = pb.course?.sections[pb.sectionIndex]
          const cp = sec?.spec.checkpoints?.find((c) => c.id === checkpointId)
          if (!pb.course || !sec || !cp) {
            return yield* Effect.fail(
              new CS.CourseNotFoundError({ courseId: checkpointId, reason: "Checkpoint not found" })
            )
          }
          const result = gradeCheckpoint(cp, answer)
          let prog = yield* opts.store.recordConceptResult(pb.course.spec.id, cp.concepts, result.correct)
          if (result.correct && !prog.completedCheckpoints.includes(checkpointId)) {
            prog = yield* opts.store.saveProgress({
              ...prog,
              completedCheckpoints: [...prog.completedCheckpoints, checkpointId]
            })
          }
          yield* SubscriptionRef.update(snapshotRef, (s) => ({
            ...s,
            progress: prog,
            lastCheckpointResult: { checkpointId, result },
            statusMessage: result.correct ? "Checkpoint passed!" : result.feedback
          }))
          return result
        }),
      answerQuizQuestion: (questionId, answer, selfPassed) =>
        Effect.gen(function*() {
          const snap = yield* SubscriptionRef.get(snapshotRef)
          const pb = snap.playback
          const sec = pb.course?.sections[pb.sectionIndex]
          const q = sec?.spec.quiz?.find((item) => item.id === questionId)
          if (!pb.course || !sec || !q) {
            return yield* Effect.fail(
              new CS.CourseNotFoundError({ courseId: questionId, reason: "Quiz question not found" })
            )
          }
          const result = gradeQuizQuestion(q, answer, selfPassed)
          let prog = yield* opts.store.recordConceptResult(pb.course.spec.id, q.concepts, result.correct)
          prog = yield* opts.store.saveProgress({
            ...prog,
            quizAttempts: [
              ...prog.quizAttempts,
              {
                sectionId: sec.spec.id,
                questionId,
                correct: result.correct,
                gradingKind: result.gradingKind,
                answer: typeof answer === "string" ? answer : answer.join(","),
                timestamp: new Date().toISOString()
              }
            ]
          })
          yield* SubscriptionRef.update(snapshotRef, (s) => ({
            ...s,
            progress: prog,
            quizResults: { ...s.quizResults, [questionId]: result },
            statusMessage: result.correct ? "Quiz answer correct!" : result.feedback
          }))
          return result
        }),
      openAssignment,
      checkAssignment,
      revealNextHint,
      dropBookmark,
      currentOrgLink,
      copyCurrentOrgLink,
      openOrgRoamForCurrent,
      askTutor,
      handleControl,
      tick: () => engine.tick().pipe(Effect.asVoid, Effect.catch(() => Effect.void))
    }
  })

/**
 * Starts a lightweight NDJSON Unix-socket control server so `infocast-global-mode`
 * (`C-c I ...`) and `infocast ctl ...` can drive playback from any Emacs workspace.
 */
export const startControlSocketServer = (
  socketPath: string,
  runtime: InfoCastRuntimeShape
): Effect.Effect<string, CS.PersistenceError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.try({
      try: () => {
        fs.mkdirSync(path.dirname(socketPath), { recursive: true })
        fs.rmSync(socketPath, { force: true })
        const server = net.createServer((conn) => {
          conn.setEncoding("utf8")
          let buf = ""
          conn.on("data", (chunk: string) => {
            buf += chunk
            let nl = buf.indexOf("\n")
            while (nl >= 0) {
              const line = buf.slice(0, nl).trim()
              buf = buf.slice(nl + 1)
              if (line.length > 0) {
                let cmd: ControlCommand
                try {
                  cmd = JSON.parse(line) as ControlCommand
                } catch {
                  conn.write(`${JSON.stringify({ ok: false, error: "Invalid JSON" })}\n`)
                  nl = buf.indexOf("\n")
                  continue
                }
                void Effect.runPromise(runtime.handleControl(cmd)).then((res) => {
                  if (!conn.destroyed) {
                    conn.write(`${JSON.stringify(res)}\n`)
                  }
                })
              }
              nl = buf.indexOf("\n")
            }
          })
        })
        server.listen(socketPath)
        return server
      },
      catch: (err) => new CS.PersistenceError({ path: socketPath, reason: String(err) })
    }),
    (server) =>
      Effect.sync(() => {
        try {
          server.close()
        } catch {
          // ignore
        }
        try {
          fs.rmSync(socketPath, { force: true })
        } catch {
          // ignore
        }
      })
  ).pipe(Effect.as(socketPath))
