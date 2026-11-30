/**
 * Durable atomic JSON persistence for course library, learner progress,
 * ambient bookmarks, and SM-2 spaced-review concept mastery under
 * `$XDG_STATE_HOME/infocast/`.
 *
 * @since 0.1.0
 */
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as CS from "../schema/CourseSchema.ts"

export const defaultStateDir = (): string => {
  if (process.env.INFOCAST_STATE_DIR) return process.env.INFOCAST_STATE_DIR
  const xdg = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state")
  return path.join(xdg, "infocast")
}

const writeJsonAtomic = (filePath: string, data: unknown): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`
  const fd = fs.openSync(tmp, "w")
  try {
    fs.writeSync(fd, `${JSON.stringify(data, null, 2)}\n`, undefined, "utf8")
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(tmp, filePath)
}

export const emptyProgress = (courseId: string): CS.CourseProgress => ({
  format: "infocast-progress/1",
  courseId,
  lastPositionMs: 0,
  completedSections: [],
  completedCheckpoints: [],
  pendingAmbientCheckpoints: [],
  quizAttempts: [],
  assignments: {},
  concepts: {},
  bookmarks: [],
  updatedAt: new Date().toISOString()
})

/**
 * SM-2-inspired spaced-review concept mastery update.
 */
export const updateConceptMastery = (
  existing: CS.ConceptMastery | undefined,
  concept: string,
  correct: boolean,
  now = new Date()
): CS.ConceptMastery => {
  const attempts = (existing?.attempts ?? 0) + 1
  const correctCount = (existing?.correct ?? 0) + (correct ? 1 : 0)
  const prevEase = existing?.easeFactor ?? 2.5
  const prevInterval = existing?.intervalDays ?? 0

  let easeFactor = prevEase
  let intervalDays: number
  if (correct) {
    easeFactor = Math.min(3.0, Math.round((prevEase + 0.1) * 100) / 100)
    if (prevInterval <= 0) intervalDays = 1
    else if (prevInterval === 1) intervalDays = 4
    else intervalDays = Math.min(90, Math.round(prevInterval * easeFactor))
  } else {
    easeFactor = Math.max(1.3, Math.round((prevEase - 0.25) * 100) / 100)
    intervalDays = 1
  }

  // Exponentially weighted mastery score favoring recent performance
  const prevScore = existing?.score ?? 0.5
  const score = Math.round((prevScore * 0.55 + (correct ? 1.0 : 0.0) * 0.45) * 1000) / 1000
  const nextReview = new Date(now.getTime() + intervalDays * 86_400_000)

  return {
    concept,
    score,
    attempts,
    correct: correctCount,
    intervalDays,
    easeFactor,
    lastReviewedAt: now.toISOString(),
    nextReviewAt: nextReview.toISOString()
  }
}

export interface MasteryStoreShape {
  readonly stateDir: string
  readonly getLibrary: () => Effect.Effect<CS.LibraryIndex, CS.PersistenceError>
  readonly registerCourse: (entry: CS.LibraryEntry) => Effect.Effect<CS.LibraryIndex, CS.PersistenceError>
  readonly getProgress: (courseId: string) => Effect.Effect<CS.CourseProgress, CS.PersistenceError>
  readonly saveProgress: (progress: CS.CourseProgress) => Effect.Effect<CS.CourseProgress, CS.PersistenceError>
  readonly recordConceptResult: (
    courseId: string,
    concepts: ReadonlyArray<string>,
    correct: boolean
  ) => Effect.Effect<CS.CourseProgress, CS.PersistenceError>
  readonly addBookmark: (
    courseId: string,
    bookmark: CS.AmbientBookmark
  ) => Effect.Effect<CS.CourseProgress, CS.PersistenceError>
  readonly listDueConcepts: (courseId: string, now?: Date) => Effect.Effect<ReadonlyArray<CS.ConceptMastery>, CS.PersistenceError>
}

export class MasteryStore extends Context.Service<
  MasteryStore,
  MasteryStoreShape
>()("infocast/MasteryStore") {}

export const makeFileMasteryStore = (stateDir = defaultStateDir()): MasteryStoreShape => {
  const libraryPath = path.join(stateDir, "library.json")
  const progressPath = (courseId: string) =>
    path.join(stateDir, "progress", `${courseId.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`)

  const getLibrary = (): Effect.Effect<CS.LibraryIndex, CS.PersistenceError> =>
    Effect.try({
      try: () => {
        if (!fs.existsSync(libraryPath)) {
          return { format: "infocast-library/1" as const, courses: {} }
        }
        return JSON.parse(fs.readFileSync(libraryPath, "utf8")) as CS.LibraryIndex
      },
      catch: (err) => new CS.PersistenceError({ path: libraryPath, reason: String(err) })
    })

  const getProgress = (courseId: string): Effect.Effect<CS.CourseProgress, CS.PersistenceError> =>
    Effect.try({
      try: () => {
        const p = progressPath(courseId)
        if (!fs.existsSync(p)) return emptyProgress(courseId)
        return JSON.parse(fs.readFileSync(p, "utf8")) as CS.CourseProgress
      },
      catch: (err) => new CS.PersistenceError({ path: progressPath(courseId), reason: String(err) })
    })

  const saveProgress = (progress: CS.CourseProgress): Effect.Effect<CS.CourseProgress, CS.PersistenceError> =>
    Effect.try({
      try: () => {
        const stamped: CS.CourseProgress = {
          ...progress,
          updatedAt: new Date().toISOString()
        }
        writeJsonAtomic(progressPath(progress.courseId), stamped)
        return stamped
      },
      catch: (err) =>
        new CS.PersistenceError({ path: progressPath(progress.courseId), reason: String(err) })
    })

  return {
    stateDir,
    getLibrary,
    registerCourse: (entry) =>
      Effect.gen(function*() {
        const lib = yield* getLibrary()
        const next: CS.LibraryIndex = {
          format: "infocast-library/1",
          courses: { ...lib.courses, [entry.courseId]: entry }
        }
        yield* Effect.try({
          try: () => writeJsonAtomic(libraryPath, next),
          catch: (err) => new CS.PersistenceError({ path: libraryPath, reason: String(err) })
        })
        return next
      }),
    getProgress,
    saveProgress,
    recordConceptResult: (courseId, concepts, correct) =>
      Effect.gen(function*() {
        const cur = yield* getProgress(courseId)
        const nextConcepts = { ...cur.concepts }
        const now = new Date()
        for (const c of concepts) {
          nextConcepts[c] = updateConceptMastery(nextConcepts[c], c, correct, now)
        }
        return yield* saveProgress({ ...cur, concepts: nextConcepts })
      }),
    addBookmark: (courseId, bookmark) =>
      Effect.gen(function*() {
        const cur = yield* getProgress(courseId)
        return yield* saveProgress({
          ...cur,
          bookmarks: [...cur.bookmarks, bookmark]
        })
      }),
    listDueConcepts: (courseId, now = new Date()) =>
      Effect.gen(function*() {
        const cur = yield* getProgress(courseId)
        const nowMs = now.getTime()
        return Object.values(cur.concepts)
          .filter((cm) => Date.parse(cm.nextReviewAt) <= nowMs || cm.score < 0.7)
          .sort((a, b) => a.score - b.score)
      })
  }
}

export const fileMasteryStoreLayer = (stateDir?: string) =>
  Layer.succeed(MasteryStore, makeFileMasteryStore(stateDir))
