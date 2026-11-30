/**
 * Canonical `infocast/1` Effect Schema definitions, multi-modal stage specs,
 * word-anchored cue IR, assessments, mastery records, and typed domain errors.
 *
 * @since 0.1.0
 */
import * as Data from "effect/Data"
import * as Schema from "effect/Schema"

// -----------------------------------------------------------------------------
// Typed Domain Errors
// -----------------------------------------------------------------------------

export class CueResolutionError extends Data.TaggedError("CueResolutionError")<{
  readonly sectionId: string
  readonly cueIndex: number
  readonly reason: string
  readonly matches?: ReadonlyArray<{ readonly wordIndex: number; readonly context: string }> | undefined
}> {}

export class StageCompileError extends Data.TaggedError("StageCompileError")<{
  readonly stageId: string
  readonly kind: string
  readonly reason: string
}> {}

export class VerificationError extends Data.TaggedError("VerificationError")<{
  readonly target: string
  readonly reason: string
  readonly output?: string | undefined
}> {}

export class NarrationError extends Data.TaggedError("NarrationError")<{
  readonly provider: string
  readonly reason: string
}> {}

export class PlaybackError extends Data.TaggedError("PlaybackError")<{
  readonly reason: string
}> {}

export class PersistenceError extends Data.TaggedError("PersistenceError")<{
  readonly path: string
  readonly reason: string
}> {}

export class HostRpcError extends Data.TaggedError("HostRpcError")<{
  readonly method: string
  readonly code: string
  readonly message: string
}> {}

export class CourseNotFoundError extends Data.TaggedError("CourseNotFoundError")<{
  readonly courseId: string
  readonly reason: string
}> {}

export type InfoCastDomainError =
  | CueResolutionError
  | StageCompileError
  | VerificationError
  | NarrationError
  | PlaybackError
  | PersistenceError
  | HostRpcError
  | CourseNotFoundError

// -----------------------------------------------------------------------------
// Structured Line / Slot Document (shared by `code` & `prose` stages)
// -----------------------------------------------------------------------------

export const SlotSpec = Schema.Struct({
  kind: Schema.Literal("slot"),
  name: Schema.String,
  variants: Schema.Record(Schema.String, Schema.String),
  defaultVariant: Schema.String
})
export type SlotSpec = typeof SlotSpec.Type

export const OptionalSlotSpec = Schema.Struct({
  kind: Schema.Literal("optional"),
  name: Schema.String,
  content: Schema.String,
  defaultShown: Schema.optional(Schema.Boolean)
})
export type OptionalSlotSpec = typeof OptionalSlotSpec.Type

export const LinePart = Schema.Union([Schema.String, SlotSpec, OptionalSlotSpec])
export type LinePart = typeof LinePart.Type

export const LineSpec = Schema.Struct({
  id: Schema.String,
  parts: Schema.Array(LinePart)
})
export type LineSpec = typeof LineSpec.Type

// -----------------------------------------------------------------------------
// Universal Multi-Modal Stage Specifications
// -----------------------------------------------------------------------------

export const CodeStageSpec = Schema.Struct({
  kind: Schema.Literal("code"),
  id: Schema.String,
  lang: Schema.String,
  filename: Schema.optional(Schema.String),
  lines: Schema.Array(LineSpec),
  verify: Schema.optional(Schema.Struct({
    states: Schema.Array(Schema.Record(Schema.String, Schema.String)),
    command: Schema.String
  }))
})
export type CodeStageSpec = typeof CodeStageSpec.Type

export const RepoAnchorSpec = Schema.Struct({
  symbol: Schema.optional(Schema.String),
  lines: Schema.optional(Schema.Tuple([Schema.Number, Schema.Number])),
  fallbackLines: Schema.optional(Schema.Tuple([Schema.Number, Schema.Number]))
})
export type RepoAnchorSpec = typeof RepoAnchorSpec.Type

export const RepoFileSpec = Schema.Struct({
  path: Schema.String,
  anchors: Schema.Record(Schema.String, RepoAnchorSpec)
})
export type RepoFileSpec = typeof RepoFileSpec.Type

export const RepoStageSpec = Schema.Struct({
  kind: Schema.Literal("repo"),
  id: Schema.String,
  repoRoot: Schema.String,
  baseCommit: Schema.optional(Schema.String),
  files: Schema.Record(Schema.String, RepoFileSpec)
})
export type RepoStageSpec = typeof RepoStageSpec.Type

export const ProseStageSpec = Schema.Struct({
  kind: Schema.Literal("prose"),
  id: Schema.String,
  format: Schema.Literals(["org", "markdown", "plain"]),
  title: Schema.optional(Schema.String),
  lines: Schema.Array(LineSpec),
  orgRemark: Schema.optional(Schema.Boolean)
})
export type ProseStageSpec = typeof ProseStageSpec.Type

export const TableStageSpec = Schema.Struct({
  kind: Schema.Literal("table"),
  id: Schema.String,
  caption: Schema.optional(Schema.String),
  headers: Schema.Array(Schema.String),
  rows: Schema.Array(Schema.Struct({
    id: Schema.String,
    cells: Schema.Array(Schema.String)
  }))
})
export type TableStageSpec = typeof TableStageSpec.Type

export const SvgStageSpec = Schema.Struct({
  kind: Schema.Literal("svg"),
  id: Schema.String,
  title: Schema.optional(Schema.String),
  variants: Schema.Record(Schema.String, Schema.String),
  defaultVariant: Schema.String
})
export type SvgStageSpec = typeof SvgStageSpec.Type

export const DiagramEngine = Schema.Literals(["graphviz", "d2", "mermaid", "plantuml", "excalidraw"])
export type DiagramEngine = typeof DiagramEngine.Type

export const DiagramStageSpec = Schema.Struct({
  kind: Schema.Literal("diagram"),
  id: Schema.String,
  title: Schema.optional(Schema.String),
  engine: DiagramEngine,
  variants: Schema.Record(Schema.String, Schema.String),
  defaultVariant: Schema.String
})
export type DiagramStageSpec = typeof DiagramStageSpec.Type

export const MathEngine = Schema.Literals(["mathjax", "typst", "latex"])
export type MathEngine = typeof MathEngine.Type

export const MathStageSpec = Schema.Struct({
  kind: Schema.Literal("math"),
  id: Schema.String,
  title: Schema.optional(Schema.String),
  engine: MathEngine,
  steps: Schema.Record(Schema.String, Schema.String),
  defaultStep: Schema.String,
  caption: Schema.optional(Schema.String)
})
export type MathStageSpec = typeof MathStageSpec.Type

export const PlotEngine = Schema.Literals(["vega-lite", "gnuplot", "svg"])
export type PlotEngine = typeof PlotEngine.Type

export const PlotStageSpec = Schema.Struct({
  kind: Schema.Literal("plot"),
  id: Schema.String,
  title: Schema.optional(Schema.String),
  engine: PlotEngine,
  variants: Schema.Record(Schema.String, Schema.String),
  defaultVariant: Schema.String
})
export type PlotStageSpec = typeof PlotStageSpec.Type

export const PdfAnchorSpec = Schema.Struct({
  page: Schema.Number,
  bbox: Schema.optional(Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number])),
  searchText: Schema.optional(Schema.String)
})
export type PdfAnchorSpec = typeof PdfAnchorSpec.Type

export const PdfStageSpec = Schema.Struct({
  kind: Schema.Literal("pdf"),
  id: Schema.String,
  path: Schema.String,
  anchors: Schema.Record(Schema.String, PdfAnchorSpec),
  orgRemark: Schema.optional(Schema.Boolean)
})
export type PdfStageSpec = typeof PdfStageSpec.Type

export const CanvasStageSpec = Schema.Struct({
  kind: Schema.Literal("canvas"),
  id: Schema.String,
  title: Schema.optional(Schema.String),
  htmlPath: Schema.optional(Schema.String),
  inlineHtml: Schema.optional(Schema.String),
  fallbackText: Schema.optional(Schema.String)
})
export type CanvasStageSpec = typeof CanvasStageSpec.Type

export const VideoClipSpec = Schema.Struct({
  startSec: Schema.Number,
  endSec: Schema.optional(Schema.Number),
  title: Schema.optional(Schema.String)
})
export type VideoClipSpec = typeof VideoClipSpec.Type

export const VideoStageSpec = Schema.Struct({
  kind: Schema.Literal("video"),
  id: Schema.String,
  url: Schema.String,
  clips: Schema.Record(Schema.String, VideoClipSpec)
})
export type VideoStageSpec = typeof VideoStageSpec.Type

export const ScoreEngine = Schema.Literals(["lilypond", "abc"])
export type ScoreEngine = typeof ScoreEngine.Type

export const ScoreVariantSpec = Schema.Struct({
  source: Schema.String,
  midi: Schema.optional(Schema.Boolean)
})
export type ScoreVariantSpec = typeof ScoreVariantSpec.Type

export const ScoreStageSpec = Schema.Struct({
  kind: Schema.Literal("score"),
  id: Schema.String,
  title: Schema.optional(Schema.String),
  engine: ScoreEngine,
  variants: Schema.Record(Schema.String, ScoreVariantSpec),
  defaultVariant: Schema.String
})
export type ScoreStageSpec = typeof ScoreStageSpec.Type

export const ConceptGraphStageSpec = Schema.Struct({
  kind: Schema.Literal("concept-graph"),
  id: Schema.String,
  title: Schema.optional(Schema.String),
  nodes: Schema.Array(Schema.Struct({
    id: Schema.String,
    label: Schema.String,
    prereqs: Schema.optional(Schema.Array(Schema.String))
  }))
})
export type ConceptGraphStageSpec = typeof ConceptGraphStageSpec.Type

export const StageSpec = Schema.Union([
  CodeStageSpec,
  RepoStageSpec,
  ProseStageSpec,
  TableStageSpec,
  SvgStageSpec,
  DiagramStageSpec,
  MathStageSpec,
  PlotStageSpec,
  PdfStageSpec,
  CanvasStageSpec,
  VideoStageSpec,
  ScoreStageSpec,
  ConceptGraphStageSpec
])
export type StageSpec = typeof StageSpec.Type

// -----------------------------------------------------------------------------
// Word-Anchored Cues & Flow
// -----------------------------------------------------------------------------

export const WordAnchor = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("start") }),
  Schema.Struct({
    kind: Schema.Literal("word"),
    word: Schema.String,
    nth: Schema.optional(Schema.Number),
    after: Schema.optional(Schema.String),
    before: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("phrase"),
    phrase: Schema.String,
    nth: Schema.optional(Schema.Number),
    after: Schema.optional(Schema.String)
  })
])
export type WordAnchor = typeof WordAnchor.Type

export const CalloutStyle = Schema.Literals(["info", "warn", "type", "note"])
export type CalloutStyle = typeof CalloutStyle.Type

export const CalloutSpec = Schema.Struct({
  target: Schema.String,
  text: Schema.String,
  style: Schema.optional(CalloutStyle)
})
export type CalloutSpec = typeof CalloutSpec.Type

export const CueSpec = Schema.Struct({
  id: Schema.optional(Schema.String),
  anchor: WordAnchor,
  stageId: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.String),
  fileId: Schema.optional(Schema.String),
  anchorId: Schema.optional(Schema.String),
  slots: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  focus: Schema.optional(Schema.Array(Schema.String)),
  unfocus: Schema.optional(Schema.Boolean),
  callouts: Schema.optional(Schema.Array(CalloutSpec)),
  clearCallouts: Schema.optional(Schema.Boolean),
  showLayers: Schema.optional(Schema.Array(Schema.String)),
  highlightIds: Schema.optional(Schema.Array(Schema.String)),
  dimOthers: Schema.optional(Schema.Boolean),
  playClip: Schema.optional(Schema.String),
  videoClip: Schema.optional(Schema.String),
  pauseFor: Schema.optional(Schema.String)
})
export type CueSpec = typeof CueSpec.Type

// -----------------------------------------------------------------------------
// Assessments: Checkpoints, Quizzes, Assignments (Code + Feynman)
// -----------------------------------------------------------------------------

export const ChoiceOption = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  feedback: Schema.optional(Schema.String)
})
export type ChoiceOption = typeof ChoiceOption.Type

export const CheckpointSpec = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("single-choice"),
    id: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    options: Schema.Array(ChoiceOption),
    correctOptionId: Schema.String,
    explanation: Schema.String,
    audioPrompt: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("predict-output"),
    id: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    expected: Schema.String,
    matchMode: Schema.optional(Schema.Literals(["exact", "trimmed", "regex"])),
    explanation: Schema.String,
    audioPrompt: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("pick-line"),
    id: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    stageId: Schema.String,
    correctLineIds: Schema.Array(Schema.String),
    explanation: Schema.String,
    audioPrompt: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("micro-exercise"),
    id: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    lang: Schema.String,
    starterCode: Schema.String,
    solutionCode: Schema.String,
    checkPattern: Schema.optional(Schema.String),
    checkCommand: Schema.optional(Schema.String),
    hints: Schema.Array(Schema.String),
    explanation: Schema.String
  })
])
export type CheckpointSpec = typeof CheckpointSpec.Type

export const QuizQuestionSpec = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("single-choice"),
    id: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    options: Schema.Array(ChoiceOption),
    correctOptionId: Schema.String,
    explanation: Schema.String,
    audioPrompt: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("multi-select"),
    id: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    options: Schema.Array(ChoiceOption),
    correctOptionIds: Schema.Array(Schema.String),
    explanation: Schema.String,
    audioPrompt: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("output-prediction"),
    id: Schema.String,
    prompt: Schema.String,
    codeSnippet: Schema.optional(Schema.String),
    concepts: Schema.Array(Schema.String),
    expected: Schema.String,
    matchMode: Schema.optional(Schema.Literals(["exact", "trimmed", "regex"])),
    explanation: Schema.String,
    audioPrompt: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("line-diagnosis"),
    id: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    stageId: Schema.String,
    correctLineIds: Schema.Array(Schema.String),
    explanation: Schema.String,
    audioPrompt: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("short-answer"),
    id: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    modelAnswer: Schema.String,
    rubric: Schema.Array(Schema.String),
    audioPrompt: Schema.optional(Schema.String)
  })
])
export type QuizQuestionSpec = typeof QuizQuestionSpec.Type

export const AssignmentSpec = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("coding"),
    id: Schema.String,
    title: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    starterDir: Schema.String,
    solutionDir: Schema.optional(Schema.String),
    entryFile: Schema.String,
    checkCommand: Schema.String,
    timeoutMs: Schema.optional(Schema.Number),
    hints: Schema.Array(Schema.String),
    rubric: Schema.optional(Schema.Array(Schema.String))
  }),
  Schema.Struct({
    kind: Schema.Literal("feynman"),
    id: Schema.String,
    title: Schema.String,
    prompt: Schema.String,
    concepts: Schema.Array(Schema.String),
    starterPrompt: Schema.String,
    rubric: Schema.Array(Schema.String),
    hints: Schema.Array(Schema.String)
  })
])
export type AssignmentSpec = typeof AssignmentSpec.Type

// -----------------------------------------------------------------------------
// Section, Chapter & Course Definitions
// -----------------------------------------------------------------------------

export const AudioClipSpec = Schema.Struct({
  path: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String)
})
export type AudioClipSpec = typeof AudioClipSpec.Type

export const SectionSpec = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  concepts: Schema.Array(Schema.String),
  stages: Schema.Array(StageSpec),
  script: Schema.String,
  flow: Schema.Array(CueSpec),
  checkpoints: Schema.optional(Schema.Array(CheckpointSpec)),
  quiz: Schema.optional(Schema.Array(QuizQuestionSpec)),
  assignments: Schema.optional(Schema.Array(AssignmentSpec)),
  audioClips: Schema.optional(Schema.Record(Schema.String, AudioClipSpec)),
  orgRefs: Schema.optional(Schema.Array(Schema.String))
})
export type SectionSpec = typeof SectionSpec.Type

export const ChapterSpec = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  summary: Schema.optional(Schema.String),
  sections: Schema.Array(SectionSpec)
})
export type ChapterSpec = typeof ChapterSpec.Type

export const CourseSpec = Schema.Struct({
  format: Schema.Literal("infocast/1"),
  id: Schema.String,
  title: Schema.String,
  description: Schema.String,
  tags: Schema.optional(Schema.Array(Schema.String)),
  voice: Schema.optional(Schema.String),
  chapters: Schema.Array(ChapterSpec)
})
export type CourseSpec = typeof CourseSpec.Type

// -----------------------------------------------------------------------------
// Compiled IR & Narration Timings
// -----------------------------------------------------------------------------

export const ScriptToken = Schema.Struct({
  index: Schema.Number,
  raw: Schema.String,
  normalized: Schema.String,
  sentenceIndex: Schema.Number,
  charStart: Schema.Number,
  charEnd: Schema.Number,
  pauseAfterMs: Schema.Number
})
export type ScriptToken = typeof ScriptToken.Type

export const WordTiming = Schema.Struct({
  index: Schema.Number,
  word: Schema.String,
  startMs: Schema.Number,
  endMs: Schema.Number
})
export type WordTiming = typeof WordTiming.Type

export const NarrationProviderKind = Schema.Literals([
  "elevenlabs",
  "local-kokoro",
  "local-piper",
  "synthetic"
])
export type NarrationProviderKind = typeof NarrationProviderKind.Type

export const CompiledTimings = Schema.Struct({
  provider: NarrationProviderKind,
  audioPath: Schema.NullOr(Schema.String),
  durationMs: Schema.Number,
  words: Schema.Array(WordTiming)
})
export type CompiledTimings = typeof CompiledTimings.Type

export const RenderedLine = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  changed: Schema.Boolean,
  focused: Schema.Boolean
})
export type RenderedLine = typeof RenderedLine.Type

export const ResolvedStageSnapshot = Schema.Struct({
  stageId: Schema.String,
  stageKind: Schema.String,
  variant: Schema.optional(Schema.String),
  fileId: Schema.optional(Schema.String),
  anchorId: Schema.optional(Schema.String),
  slots: Schema.Record(Schema.String, Schema.String),
  focus: Schema.Array(Schema.String),
  callouts: Schema.Array(CalloutSpec),
  showLayers: Schema.Array(Schema.String),
  highlightIds: Schema.Array(Schema.String),
  dimOthers: Schema.Boolean,
  renderedLines: Schema.optional(Schema.Array(RenderedLine)),
  mediaPath: Schema.optional(Schema.String),
  audioClipPath: Schema.optional(Schema.String)
})
export type ResolvedStageSnapshot = typeof ResolvedStageSnapshot.Type

export const ResolvedCue = Schema.Struct({
  cueIndex: Schema.Number,
  id: Schema.String,
  wordIndex: Schema.Number,
  sentenceIndex: Schema.Number,
  snapshot: ResolvedStageSnapshot,
  playClip: Schema.optional(Schema.String),
  videoClip: Schema.optional(Schema.String),
  pauseFor: Schema.optional(Schema.String)
})
export type ResolvedCue = typeof ResolvedCue.Type

export const CompiledMediaArtifact = Schema.Struct({
  key: Schema.String,
  stageId: Schema.String,
  variant: Schema.String,
  kind: Schema.Literals(["svg", "audio", "html"]),
  path: Schema.String
})
export type CompiledMediaArtifact = typeof CompiledMediaArtifact.Type

export const CompiledSection = Schema.Struct({
  chapterId: Schema.String,
  chapterTitle: Schema.String,
  spec: SectionSpec,
  tokens: Schema.Array(ScriptToken),
  cues: Schema.Array(ResolvedCue),
  media: Schema.Array(CompiledMediaArtifact),
  timings: CompiledTimings
})
export type CompiledSection = typeof CompiledSection.Type

export const CompiledCourse = Schema.Struct({
  format: Schema.Literal("infocast/1"),
  compiledAt: Schema.String,
  courseDir: Schema.String,
  spec: CourseSpec,
  sections: Schema.Array(CompiledSection)
})
export type CompiledCourse = typeof CompiledCourse.Type

// -----------------------------------------------------------------------------
// Durable Mastery, Bookmarks & Library State
// -----------------------------------------------------------------------------

export const ConceptMastery = Schema.Struct({
  concept: Schema.String,
  score: Schema.Number,          // 0.0 .. 1.0
  attempts: Schema.Number,
  correct: Schema.Number,
  intervalDays: Schema.Number,
  easeFactor: Schema.Number,
  lastReviewedAt: Schema.String,
  nextReviewAt: Schema.String
})
export type ConceptMastery = typeof ConceptMastery.Type

export const AmbientBookmark = Schema.Struct({
  id: Schema.String,
  courseId: Schema.String,
  sectionId: Schema.String,
  wordIndex: Schema.Number,
  timeMs: Schema.Number,
  excerpt: Schema.String,
  note: Schema.optional(Schema.String),
  createdAt: Schema.String
})
export type AmbientBookmark = typeof AmbientBookmark.Type

export const AssignmentStatus = Schema.Struct({
  assignmentId: Schema.String,
  status: Schema.Literals(["not_started", "in_progress", "passed"]),
  attempts: Schema.Number,
  hintsUsed: Schema.Number,
  lastOutput: Schema.optional(Schema.String),
  updatedAt: Schema.String
})
export type AssignmentStatus = typeof AssignmentStatus.Type

export const QuizAttemptRecord = Schema.Struct({
  sectionId: Schema.String,
  questionId: Schema.String,
  correct: Schema.Boolean,
  gradingKind: Schema.Literals(["deterministic", "rubric-self", "rubric-agent"]),
  answer: Schema.String,
  timestamp: Schema.String
})
export type QuizAttemptRecord = typeof QuizAttemptRecord.Type

export const CourseProgress = Schema.Struct({
  format: Schema.Literal("infocast-progress/1"),
  courseId: Schema.String,
  lastSectionId: Schema.optional(Schema.String),
  lastPositionMs: Schema.Number,
  completedSections: Schema.Array(Schema.String),
  completedCheckpoints: Schema.Array(Schema.String),
  pendingAmbientCheckpoints: Schema.Array(Schema.Struct({
    sectionId: Schema.String,
    checkpointId: Schema.String,
    wordIndex: Schema.Number
  })),
  quizAttempts: Schema.Array(QuizAttemptRecord),
  assignments: Schema.Record(Schema.String, AssignmentStatus),
  concepts: Schema.Record(Schema.String, ConceptMastery),
  bookmarks: Schema.Array(AmbientBookmark),
  updatedAt: Schema.String
})
export type CourseProgress = typeof CourseProgress.Type

export const LibraryEntry = Schema.Struct({
  courseId: Schema.String,
  title: Schema.String,
  courseDir: Schema.String,
  manifestPath: Schema.String,
  tags: Schema.Array(Schema.String),
  lastOpenedAt: Schema.optional(Schema.String)
})
export type LibraryEntry = typeof LibraryEntry.Type

export const LibraryIndex = Schema.Struct({
  format: Schema.Literal("infocast-library/1"),
  courses: Schema.Record(Schema.String, LibraryEntry)
})
export type LibraryIndex = typeof LibraryIndex.Type

// -----------------------------------------------------------------------------
// Playback & Org Link Types
// -----------------------------------------------------------------------------

export const ListeningMode = Schema.Literals(["focused", "ambient"])
export type ListeningMode = typeof ListeningMode.Type

export const AmbientCheckpointPolicy = Schema.Literals(["queue-and-continue", "pause-quietly"])
export type AmbientCheckpointPolicy = typeof AmbientCheckpointPolicy.Type

export const InfocastLinkTarget = Schema.Struct({
  courseId: Schema.String,
  sectionId: Schema.optional(Schema.String),
  wordIndex: Schema.optional(Schema.Number),
  cueId: Schema.optional(Schema.String),
  timeMs: Schema.optional(Schema.Number),
  tab: Schema.optional(Schema.Literals(["lesson", "quiz", "assignment", "review"]))
})
export type InfocastLinkTarget = typeof InfocastLinkTarget.Type
