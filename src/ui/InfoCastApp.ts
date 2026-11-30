/**
 * `@effect/ui-emacs` Supervisory & Narrator Surface (`*InfoCast*`).
 *
 * Left-pane learning studio with:
 * - Live `header-line` transport bar (play/pause, clock, speed, loop, ambient/focused)
 * - Word-by-word highlighted interactive transcript (click/RET any word to scrub)
 * - Inline Checkpoint cards (single-choice, predict-output, pick-line, micro-exercise)
 * - Quiz Tab (all question types + rubric self-check + weak-spot review)
 * - Assignment Tab (coding & Feynman workspaces + progressive hints + check runner)
 * - Mastery, Ambient Bookmarks & Org-roam Backlinks strip
 * - Plain `special-mode` shortcuts respecting `keys/global.el` (`M-hjkl` untouched!)
 *
 * @since 0.1.0
 */
import * as Command from "@effect/ui/Command"
import * as Subscription from "@effect/ui/Subscription"
import * as UiSchema from "@effect/ui/UiSchema"
import * as Emacs from "@effect/ui-emacs/Emacs"
import * as EmacsCommand from "@effect/ui-emacs/EmacsCommand"
import * as EmacsSubscription from "@effect/ui-emacs/EmacsSubscription"
import { Button, Toaster, ToastMessage } from "@effect/ui-emacs/kit"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import * as Runtime from "../InfoCastRuntime.ts"

const formatClock = (ms: number): string => {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(sec / 60)
  const s = String(sec % 60).padStart(2, "0")
  return `${String(m).padStart(2, "0")}:${s}`
}

const CmdResult = Schema.Struct({
  ok: Schema.Boolean,
  message: Schema.String
})
type CmdResult = typeof CmdResult.Type

const okRes = (message: string): CmdResult => ({ ok: true, message })
const errRes = (err: unknown): CmdResult => ({ ok: false, message: String(err) })

// -----------------------------------------------------------------------------
// Typed Effect UI Commands
// -----------------------------------------------------------------------------

export class TogglePlayCmd extends Command.Service<TogglePlayCmd>()("infocast/TogglePlay", {
  args: {},
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => () =>
      rt.engine.togglePlay().pipe(
        Effect.map((s) => okRes(s.playing ? "Playing" : "Paused")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class ScrubDeltaCmd extends Command.Service<ScrubDeltaCmd>()("infocast/ScrubDelta", {
  args: { deltaMs: Schema.Number },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ deltaMs }) =>
      rt.engine.scrubDeltaMs(deltaMs).pipe(
        Effect.map((s) => okRes(`Seeked to ${formatClock(s.timeMs)}`)),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class JumpToWordCmd extends Command.Service<JumpToWordCmd>()("infocast/JumpToWord", {
  args: { wordIndex: Schema.Number },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ wordIndex }) =>
      rt.engine.jumpToWord(wordIndex).pipe(
        Effect.map((s) => okRes(`Word #${s.activeWordIndex}`)),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class StepCueCmd extends Command.Service<StepCueCmd>()("infocast/StepCue", {
  args: { delta: Schema.Number },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ delta }) =>
      rt.engine.stepCue(delta).pipe(
        Effect.map((s) => okRes(`Cue ${s.activeCueIndex + 1}`)),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class RewindSentenceCmd extends Command.Service<RewindSentenceCmd>()(
  "infocast/RewindSentence",
  { args: {}, success: CmdResult }
) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => () =>
      rt.engine.rewindSentence().pipe(
        Effect.map(() => okRes("Rewound to sentence start")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class AdjustSpeedCmd extends Command.Service<AdjustSpeedCmd>()("infocast/AdjustSpeed", {
  args: {
    delta: Schema.optionalKey(Schema.Number),
    exact: Schema.optionalKey(Schema.Number)
  },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ delta, exact }) =>
      (exact !== undefined ? rt.engine.setSpeed(exact) : rt.engine.adjustSpeed(delta ?? 0)).pipe(
        Effect.map((s) => okRes(`Speed ${s.speed.toFixed(2)}x`)),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class ToggleLoopCmd extends Command.Service<ToggleLoopCmd>()("infocast/ToggleLoop", {
  args: {},
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => () =>
      rt.engine.toggleLoopSentence().pipe(
        Effect.map((s) => okRes(s.loopRange ? "Sentence A-B loop ON" : "Loop OFF")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class ToggleListeningModeCmd extends Command.Service<ToggleListeningModeCmd>()(
  "infocast/ToggleListeningMode",
  { args: {}, success: CmdResult }
) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => () =>
      rt.engine.toggleListeningMode().pipe(
        Effect.map((s) => okRes(`Listening mode: ${s.listeningMode}`))
      )
    )
  )
}

export class SelectSectionCmd extends Command.Service<SelectSectionCmd>()("infocast/SelectSection", {
  args: { sectionIndex: Schema.Number },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ sectionIndex }) =>
      rt.selectSection(sectionIndex).pipe(
        Effect.map(() => okRes(`Switched to section #${sectionIndex + 1}`)),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class SetTabCmd extends Command.Service<SetTabCmd>()("infocast/SetTab", {
  args: { tab: Schema.Literals(["lesson", "quiz", "assignment", "review"]) },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ tab }) =>
      rt.setTab(tab).pipe(Effect.as(okRes(`Tab: ${tab}`)))
    )
  )
}

export class AnswerCheckpointCmd extends Command.Service<AnswerCheckpointCmd>()(
  "infocast/AnswerCheckpoint",
  { args: { checkpointId: Schema.String, answer: Schema.String }, success: CmdResult }
) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ answer, checkpointId }) =>
      rt.answerCheckpoint(checkpointId, answer).pipe(
        Effect.map((r) => okRes(r.feedback)),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class DismissCheckpointCmd extends Command.Service<DismissCheckpointCmd>()(
  "infocast/DismissCheckpoint",
  { args: {}, success: CmdResult }
) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => () =>
      rt.engine.dismissCheckpoint(true).pipe(
        Effect.map(() => okRes("Resumed")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class AnswerQuizCmd extends Command.Service<AnswerQuizCmd>()("infocast/AnswerQuiz", {
  args: {
    questionId: Schema.String,
    answer: Schema.String,
    selfPassed: Schema.optionalKey(Schema.Boolean)
  },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ answer, questionId, selfPassed }) =>
      rt.answerQuizQuestion(questionId, answer, selfPassed).pipe(
        Effect.map((r) => okRes(r.feedback)),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class OpenAssignmentCmd extends Command.Service<OpenAssignmentCmd>()(
  "infocast/OpenAssignment",
  {
    args: { assignmentId: Schema.String, reset: Schema.optionalKey(Schema.Boolean) },
    success: CmdResult
  }
) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ assignmentId, reset }) =>
      rt.openAssignment(assignmentId, reset).pipe(
        Effect.map((p) => okRes(`Opened ${p}`)),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class CheckAssignmentCmd extends Command.Service<CheckAssignmentCmd>()(
  "infocast/CheckAssignment",
  { args: { assignmentId: Schema.String }, success: CmdResult }
) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ assignmentId }) =>
      rt.checkAssignment(assignmentId).pipe(
        Effect.map((r) => okRes(r.passed ? "PASSED" : "FAILED")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class RevealHintCmd extends Command.Service<RevealHintCmd>()("infocast/RevealHint", {
  args: { assignmentId: Schema.String },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ assignmentId }) =>
      rt.revealNextHint(assignmentId).pipe(Effect.map((h) => okRes(h ?? "No more hints")))
    )
  )
}

export class CopyOrgLinkCmd extends Command.Service<CopyOrgLinkCmd>()("infocast/CopyOrgLink", {
  args: {},
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => () =>
      rt.copyCurrentOrgLink().pipe(
        Effect.map((u) => okRes(u ? `Copied ${u}` : "No active section")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class OpenOrgRoamCmd extends Command.Service<OpenOrgRoamCmd>()("infocast/OpenOrgRoam", {
  args: { nodeId: Schema.optionalKey(Schema.String) },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ nodeId }) =>
      rt.openOrgRoamForCurrent(nodeId).pipe(
        Effect.as(okRes("Opened Org-roam")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class AskTutorCmd extends Command.Service<AskTutorCmd>()("infocast/AskTutor", {
  args: { question: Schema.String },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ question }) =>
      rt.askTutor(question).pipe(
        Effect.as(okRes("Sent to Tutor")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export class DropBookmarkCmd extends Command.Service<DropBookmarkCmd>()("infocast/DropBookmark", {
  args: { note: Schema.optionalKey(Schema.String) },
  success: CmdResult
}) {
  static readonly layer = this.toLayer(
    Runtime.InfoCastRuntime.useSync((rt) => ({ note }) =>
      rt.dropBookmark(note).pipe(
        Effect.map((bm) => okRes(bm ? `Bookmarked @w${bm.wordIndex}` : "Nothing playing")),
        Effect.catch((e) => Effect.succeed(errRes(e)))
      )
    )
  )
}

export const InfoCastCommandsLayer = Layer.mergeAll(
  TogglePlayCmd.layer,
  ScrubDeltaCmd.layer,
  JumpToWordCmd.layer,
  StepCueCmd.layer,
  RewindSentenceCmd.layer,
  AdjustSpeedCmd.layer,
  ToggleLoopCmd.layer,
  ToggleListeningModeCmd.layer,
  SelectSectionCmd.layer,
  SetTabCmd.layer,
  AnswerCheckpointCmd.layer,
  DismissCheckpointCmd.layer,
  AnswerQuizCmd.layer,
  OpenAssignmentCmd.layer,
  CheckAssignmentCmd.layer,
  RevealHintCmd.layer,
  CopyOrgLinkCmd.layer,
  OpenOrgRoamCmd.layer,
  AskTutorCmd.layer,
  DropBookmarkCmd.layer
)

// -----------------------------------------------------------------------------
// Model & Messages
// -----------------------------------------------------------------------------

const ActiveTabSchema = Schema.Literals(["lesson", "quiz", "assignment", "review"])

const InfoCastMessage = UiSchema.TaggedEnum({
  SnapshotReceived: { snapshot: Schema.Any },
  TogglePlay: {},
  ScrubDelta: { deltaMs: Schema.Number },
  JumpToWord: { wordIndex: Schema.Number },
  StepCue: { delta: Schema.Number },
  RewindSentence: {},
  AdjustSpeed: {
    delta: Schema.optionalKey(Schema.Number),
    exact: Schema.optionalKey(Schema.Number)
  },
  PickSpeed: {},
  SpeedPicked: { choice: Schema.Option(Schema.String) },
  PickSection: {},
  SectionPicked: { choice: Schema.Option(Schema.String) },
  ToggleLoop: {},
  ToggleListeningMode: {},
  SetTab: { tab: ActiveTabSchema },
  SetDraftAnswer: { key: Schema.String, value: Schema.String },
  SubmitCheckpoint: { checkpointId: Schema.String, answer: Schema.String },
  DismissCheckpoint: {},
  SubmitQuiz: {
    questionId: Schema.String,
    answer: Schema.String,
    selfPassed: Schema.optionalKey(Schema.Boolean)
  },
  OpenAssignment: {
    assignmentId: Schema.String,
    reset: Schema.optionalKey(Schema.Boolean)
  },
  CheckAssignment: { assignmentId: Schema.String },
  RevealHint: { assignmentId: Schema.String },
  CopyOrgLink: {},
  OpenOrgRoam: { nodeId: Schema.optionalKey(Schema.String) },
  PromptTutor: {},
  TutorQuestionEntered: { question: Schema.Option(Schema.String) },
  DropBookmark: {},
  CmdDone: { result: CmdResult },
  QuitStudio: {}
})

const InfoCastInner = Emacs.component({
  name: "InfoCastStudio",
  model: Schema.Struct({
    snapshot: Schema.Any,
    draftAnswers: Schema.Record(Schema.String, Schema.String),
    banner: Schema.NullOr(Schema.String)
  }),
  message: InfoCastMessage
}).make({
  init: () => ({
    snapshot: null as Runtime.InfoCastSnapshot | null,
    draftAnswers: {},
    banner: null
  }),

  update: {
    SnapshotReceived: ($, { snapshot }) => $.evolve({ snapshot }),

    TogglePlay: ($) =>
      $.run(Command.map(TogglePlayCmd.make({}), (result) => InfoCastMessage.CmdDone({ result }))),

    ScrubDelta: ($, { deltaMs }) =>
      $.run(
        Command.map(ScrubDeltaCmd.make({ deltaMs }), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      ),

    JumpToWord: ($, { wordIndex }) =>
      $.run(
        Command.map(JumpToWordCmd.make({ wordIndex }), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      ),

    StepCue: ($, { delta }) =>
      $.run(
        Command.map(StepCueCmd.make({ delta }), (result) => InfoCastMessage.CmdDone({ result }))
      ),

    RewindSentence: ($) =>
      $.run(
        Command.map(RewindSentenceCmd.make({}), (result) => InfoCastMessage.CmdDone({ result }))
      ),

    AdjustSpeed: ($, { delta, exact }) =>
      $.run(
        Command.map(
          AdjustSpeedCmd.make({
            ...(delta !== undefined ? { delta } : {}),
            ...(exact !== undefined ? { exact } : {})
          }),
          (result) => InfoCastMessage.CmdDone({ result })
        )
      ),

    PickSpeed: ($) =>
      $.run(
        EmacsCommand.completingRead(
          {
            prompt: "Playback speed: ",
            candidates: ["0.75", "1.0", "1.25", "1.5", "1.75", "2.0", "2.5"],
            requireMatch: true
          },
          (choice) => InfoCastMessage.SpeedPicked({ choice })
        )
      ),

    SpeedPicked: ($, { choice }) => {
      if (Option.isNone(choice)) return $.model
      const num = Number.parseFloat(choice.value)
      if (!Number.isFinite(num)) return $.model
      return $.run(
        Command.map(AdjustSpeedCmd.make({ exact: num }), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      )
    },

    PickSection: ($) => {
      const snap = $.model.snapshot as Runtime.InfoCastSnapshot | null
      const sections = snap?.playback.course?.sections ?? []
      if (sections.length === 0) return $.model
      const candidates = sections.map((s, i) => `${i + 1}. ${s.chapterTitle} / ${s.spec.title}`)
      return $.run(
        EmacsCommand.completingRead(
          { prompt: "Jump to section: ", candidates, requireMatch: true },
          (choice) => InfoCastMessage.SectionPicked({ choice })
        )
      )
    },

    SectionPicked: ($, { choice }) => {
      if (Option.isNone(choice)) return $.model
      const m = /^(\d+)\./.exec(choice.value)
      if (!m) return $.model
      return $.run(
        Command.map(SelectSectionCmd.make({ sectionIndex: Number(m[1]) - 1 }), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      )
    },

    ToggleLoop: ($) =>
      $.run(Command.map(ToggleLoopCmd.make({}), (result) => InfoCastMessage.CmdDone({ result }))),

    ToggleListeningMode: ($) =>
      $.run(
        Command.map(ToggleListeningModeCmd.make({}), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      ),

    SetTab: ($, { tab }) =>
      $.run(Command.map(SetTabCmd.make({ tab }), (result) => InfoCastMessage.CmdDone({ result }))),

    SetDraftAnswer: ($, { key, value }) =>
      $.evolve({ draftAnswers: { ...$.model.draftAnswers, [key]: value } }),

    SubmitCheckpoint: ($, { answer, checkpointId }) =>
      $.run(
        Command.map(AnswerCheckpointCmd.make({ checkpointId, answer }), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      ),

    DismissCheckpoint: ($) =>
      $.run(
        Command.map(DismissCheckpointCmd.make({}), (result) => InfoCastMessage.CmdDone({ result }))
      ),

    SubmitQuiz: ($, { answer, questionId, selfPassed }) =>
      $.run(
        Command.map(
          AnswerQuizCmd.make({
            questionId,
            answer,
            ...(selfPassed !== undefined ? { selfPassed } : {})
          }),
          (result) => InfoCastMessage.CmdDone({ result })
        )
      ),

    OpenAssignment: ($, { assignmentId, reset }) =>
      $.run(
        Command.map(
          OpenAssignmentCmd.make({
            assignmentId,
            ...(reset !== undefined ? { reset } : {})
          }),
          (result) => InfoCastMessage.CmdDone({ result })
        )
      ),

    CheckAssignment: ($, { assignmentId }) =>
      $.run(
        Command.map(CheckAssignmentCmd.make({ assignmentId }), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      ),

    RevealHint: ($, { assignmentId }) =>
      $.run(
        Command.map(RevealHintCmd.make({ assignmentId }), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      ),

    CopyOrgLink: ($) =>
      $.run(Command.map(CopyOrgLinkCmd.make({}), (result) => InfoCastMessage.CmdDone({ result }))),

    OpenOrgRoam: ($, { nodeId }) =>
      $.run(
        Command.map(
          OpenOrgRoamCmd.make({ ...(nodeId !== undefined ? { nodeId } : {}) }),
          (result) => InfoCastMessage.CmdDone({ result })
        )
      ),

    PromptTutor: ($) =>
      $.run(
        EmacsCommand.readString({ prompt: "Ask Tutor: " }, (question) =>
          InfoCastMessage.TutorQuestionEntered({ question })
        )
      ),

    TutorQuestionEntered: ($, { question }) => {
      if (Option.isNone(question) || question.value.trim().length === 0) return $.model
      return $.run(
        Command.map(AskTutorCmd.make({ question: question.value }), (result) =>
          InfoCastMessage.CmdDone({ result })
        )
      )
    },

    DropBookmark: ($) =>
      $.run(
        Command.map(DropBookmarkCmd.make({}), (result) => InfoCastMessage.CmdDone({ result }))
      ),

    CmdDone: ($, { result }) =>
      $.evolve({ banner: result.message }).send(
        Toaster,
        ToastMessage.Show({
          id: `ic-${Date.now()}`,
          text: result.ok ? result.message : `Error: ${result.message}`
        })
      ),

    QuitStudio: ($) => $.run(EmacsCommand.quit())
  },

  subscriptions: () => [
    Subscription.make(
      "infocast-snapshot-stream",
      Stream.unwrap(
        Runtime.InfoCastRuntime.use((rt) =>
          Effect.succeed(
            SubscriptionRef.changes(rt.snapshot).pipe(
              Stream.map((snapshot) => InfoCastMessage.SnapshotReceived({ snapshot }))
            )
          )
        )
      )
    ),
    EmacsSubscription.shortcuts([
      { key: "SPC", message: InfoCastMessage.TogglePlay() },
      { key: ",", message: InfoCastMessage.ScrubDelta({ deltaMs: -5000 }) },
      { key: ".", message: InfoCastMessage.ScrubDelta({ deltaMs: 5000 }) },
      { key: "<", message: InfoCastMessage.ScrubDelta({ deltaMs: -30000 }) },
      { key: ">", message: InfoCastMessage.ScrubDelta({ deltaMs: 30000 }) },
      { key: "r", message: InfoCastMessage.RewindSentence() },
      { key: "[", message: InfoCastMessage.StepCue({ delta: -1 }) },
      { key: "]", message: InfoCastMessage.StepCue({ delta: 1 }) },
      { key: "-", message: InfoCastMessage.AdjustSpeed({ delta: -0.1 }) },
      { key: "+", message: InfoCastMessage.AdjustSpeed({ delta: 0.1 }) },
      { key: "=", message: InfoCastMessage.AdjustSpeed({ delta: 0.1 }) },
      { key: "0", message: InfoCastMessage.AdjustSpeed({ exact: 1.0 }) },
      { key: "s", message: InfoCastMessage.PickSpeed() },
      { key: "l", message: InfoCastMessage.ToggleLoop() },
      { key: "m", message: InfoCastMessage.ToggleListeningMode() },
      { key: "g", message: InfoCastMessage.PickSection() },
      { key: "1", message: InfoCastMessage.SetTab({ tab: "lesson" }) },
      { key: "2", message: InfoCastMessage.SetTab({ tab: "quiz" }) },
      { key: "3", message: InfoCastMessage.SetTab({ tab: "assignment" }) },
      { key: "4", message: InfoCastMessage.SetTab({ tab: "review" }) },
      { key: "t", message: InfoCastMessage.PromptTutor() },
      { key: "n", message: InfoCastMessage.OpenOrgRoam({}) },
      { key: "y", message: InfoCastMessage.CopyOrgLink() },
      { key: "k", message: InfoCastMessage.DropBookmark() },
      { key: "q", message: InfoCastMessage.QuitStudio() }
    ])
  ],

  view: (h, model) => {
    const snap = model.snapshot as Runtime.InfoCastSnapshot | null
    const pb = snap?.playback ?? null
    const course = pb?.course ?? null
    const sec = course && pb ? (course.sections[pb.sectionIndex] ?? null) : null
    const activeCue =
      sec && pb && pb.activeCueIndex >= 0 ? (sec.cues[pb.activeCueIndex] ?? null) : null

    const headerSummary =
      pb && sec
        ? `${pb.playing ? "▶" : "⏸"} ${formatClock(pb.timeMs)}/${formatClock(pb.durationMs)}  ${pb.speed.toFixed(2)}x${pb.loopRange ? " [LOOP]" : ""}  |  ${pb.listeningMode.toUpperCase()}  |  ${sec.spec.title} (Cue ${pb.activeCueIndex + 1}/${sec.cues.length})`
        : "InfoCast — No course loaded (run M-x infocast-open)"

    const activeCheckpoint =
      pb?.activeCheckpointId && sec
        ? ((sec.spec.checkpoints ?? []).find((c) => c.id === pb.activeCheckpointId) ?? null)
        : null

    return h.col.children(
      h.headerLine(h.span.face("bold").children(headerSummary)),

      h.row(
        Button(h, { onPress: InfoCastMessage.TogglePlay() }).children(
          pb?.playing ? "[⏸ Pause (SPC)]" : "[▶ Play (SPC)]"
        ),
        " ",
        Button(h, { onPress: InfoCastMessage.RewindSentence() }).children("[↺ Sent (r)]"),
        " ",
        Button(h, { onPress: InfoCastMessage.ScrubDelta({ deltaMs: -5000 }) }).children("[-5s (,)]"),
        " ",
        Button(h, { onPress: InfoCastMessage.ScrubDelta({ deltaMs: 5000 }) }).children("[+5s (.)]"),
        " ",
        Button(h, { onPress: InfoCastMessage.PickSpeed() }).children(
          `[${(pb?.speed ?? 1).toFixed(2)}x (s)]`
        ),
        " ",
        Button(h, { onPress: InfoCastMessage.ToggleLoop() }).children(
          pb?.loopRange ? "[Loop:ON (l)]" : "[Loop (l)]"
        ),
        " ",
        Button(h, { onPress: InfoCastMessage.ToggleListeningMode() }).children(
          `[Mode:${pb?.listeningMode ?? "focused"} (m)]`
        )
      ),

      h.row(
        Button(h, { onPress: InfoCastMessage.SetTab({ tab: "lesson" }) })
          .face(snap?.activeTab === "lesson" ? "bold" : "default")
          .children("[1:Lesson]"),
        " ",
        Button(h, { onPress: InfoCastMessage.SetTab({ tab: "quiz" }) })
          .face(snap?.activeTab === "quiz" ? "bold" : "default")
          .children(`[2:Quiz (${sec?.spec.quiz?.length ?? 0})]`),
        " ",
        Button(h, { onPress: InfoCastMessage.SetTab({ tab: "assignment" }) })
          .face(snap?.activeTab === "assignment" ? "bold" : "default")
          .children(`[3:Assignment (${sec?.spec.assignments?.length ?? 0})]`),
        " ",
        Button(h, { onPress: InfoCastMessage.SetTab({ tab: "review" }) })
          .face(snap?.activeTab === "review" ? "bold" : "default")
          .children("[4:Mastery & Notes]"),
        "  ",
        Button(h, { onPress: InfoCastMessage.PickSection() }).children("[Sections (g)]"),
        " ",
        Button(h, { onPress: InfoCastMessage.PromptTutor() }).children("[Ask Tutor (t)]"),
        " ",
        Button(h, { onPress: InfoCastMessage.OpenOrgRoam({}) }).children("[Org-roam (n)]"),
        " ",
        Button(h, { onPress: InfoCastMessage.CopyOrgLink() }).children("[Link (y)]")
      ),

      (model.banner || snap?.statusMessage) &&
        h.row.face("shadow").children(`• ${model.banner ?? snap?.statusMessage ?? ""}`),

      h.separator,

      !course || !sec || !pb
        ? h.col.children(
            h.heading.face("bold").children("Welcome to InfoCast"),
            h.row.face("shadow").children(
              "Open a compiled course with M-x infocast-open or run `infocast build <course-dir> --verify`."
            )
          )
        : h.col.children(
            snap?.activeTab === "lesson" &&
              h.col.children(
                h.heading.face("bold").children(`${sec.chapterTitle} — ${sec.spec.title}`),
                h.row.face("shadow").children(
                  `Concepts: ${sec.spec.concepts.join(", ")}  |  Stage: ${activeCue ? `${activeCue.snapshot.stageId} (${activeCue.snapshot.stageKind})` : "none"}`
                ),
                h.separator,
                ...Array.from({ length: Math.ceil(sec.tokens.length / 10) }, (_, lineIdx) => {
                  const slice = sec.tokens.slice(lineIdx * 10, lineIdx * 10 + 10)
                  return h.row.key(`tline-${lineIdx}`).children(
                    ...slice.flatMap((tok) => {
                      const isActive = tok.index === pb.activeWordIndex
                      const isPast = tok.index < pb.activeWordIndex
                      const face = isActive ? "highlight" : isPast ? "default" : "shadow"
                      return [
                        Button(h, {
                          onPress: InfoCastMessage.JumpToWord({ wordIndex: tok.index })
                        })
                          .key(`w-${tok.index}`)
                          .face(face)
                          .children(isActive ? `[${tok.raw}]` : tok.raw),
                        " "
                      ]
                    })
                  )
                }),

                activeCheckpoint &&
                  h.col.children(
                    h.separator,
                    h.heading.face("warning").children(`Checkpoint (Paused): ${activeCheckpoint.prompt}`),
                    activeCheckpoint.kind === "single-choice"
                      ? h.col.children(
                          ...activeCheckpoint.options.map((opt) =>
                            h.row.key(opt.id).children(
                              Button(h, {
                                onPress: InfoCastMessage.SubmitCheckpoint({
                                  checkpointId: activeCheckpoint.id,
                                  answer: opt.id
                                })
                              }).children(`[${opt.id}] ${opt.label}`)
                            )
                          )
                        )
                      : h.row(
                          "Answer: ",
                          h.input
                            .value(model.draftAnswers[`cp:${activeCheckpoint.id}`] ?? "")
                            .placeholder("type answer or line id...")
                            .on("input", ({ value }) =>
                              InfoCastMessage.SetDraftAnswer({
                                key: `cp:${activeCheckpoint.id}`,
                                value
                              })
                            ),
                          " ",
                          Button(h, {
                            onPress: InfoCastMessage.SubmitCheckpoint({
                              checkpointId: activeCheckpoint.id,
                              answer: model.draftAnswers[`cp:${activeCheckpoint.id}`] ?? ""
                            })
                          }).children("[Check]")
                        ),
                    snap.lastCheckpointResult?.checkpointId === activeCheckpoint.id &&
                      h.col.children(
                        h.row
                          .face(snap.lastCheckpointResult.result.correct ? "success" : "warning")
                          .children(snap.lastCheckpointResult.result.feedback),
                        h.row.face("shadow").children(snap.lastCheckpointResult.result.explanation)
                      ),
                    h.row(
                      Button(h, { onPress: InfoCastMessage.DismissCheckpoint() }).children(
                        "[Continue Narration]"
                      ),
                      " ",
                      Button(h, { onPress: InfoCastMessage.PromptTutor() }).children("[Ask Tutor]")
                    )
                  ),

                pb.pendingAmbientCheckpoints.length > 0 &&
                  h.col.children(
                    h.separator,
                    h.row.face("warning").children(
                      `Pending ambient checkpoints (${pb.pendingAmbientCheckpoints.length}): review when ready.`
                    )
                  ),

                snap.backlinks.length > 0 &&
                  h.col.children(
                    h.separator,
                    h.heading.face("bold").children(`Linked Org-roam Notes (${snap.backlinks.length})`),
                    ...snap.backlinks.map((bl) =>
                      h.row.key(bl.id).children(
                        Button(h, { onPress: InfoCastMessage.OpenOrgRoam({ nodeId: bl.id }) }).children(
                          `• ${bl.title}`
                        )
                      )
                    )
                  )
              ),

            snap?.activeTab === "quiz" &&
              h.col.children(
                h.heading.face("bold").children(`Quiz — ${sec.spec.title}`),
                (sec.spec.quiz ?? []).length === 0
                  ? h.row.face("shadow").children("(No quiz questions in this section)")
                  : h.col.children(
                      ...(sec.spec.quiz ?? []).map((q, idx) => {
                        const res = snap.quizResults[q.id]
                        const draftKey = `q:${q.id}`
                        return h.col.key(q.id).children(
                          h.row(h.b(`Q${idx + 1}. ${q.prompt}`)),
                          q.kind === "single-choice"
                            ? h.col.children(
                                ...q.options.map((opt) =>
                                  h.row.key(opt.id).children(
                                    Button(h, {
                                      onPress: InfoCastMessage.SubmitQuiz({
                                        questionId: q.id,
                                        answer: opt.id
                                      })
                                    }).children(`  (${opt.id}) ${opt.label}`)
                                  )
                                )
                              )
                            : q.kind === "short-answer"
                              ? h.col.children(
                                  h.row.face("shadow").children(`Rubric: ${q.rubric.join(" | ")}`),
                                  h.row(
                                    h.input
                                      .value(model.draftAnswers[draftKey] ?? "")
                                      .placeholder("your explanation...")
                                      .on("input", ({ value }) =>
                                        InfoCastMessage.SetDraftAnswer({ key: draftKey, value })
                                      )
                                  ),
                                  h.row(
                                    Button(h, {
                                      onPress: InfoCastMessage.SubmitQuiz({
                                        questionId: q.id,
                                        answer: model.draftAnswers[draftKey] ?? "",
                                        selfPassed: true
                                      })
                                    }).children("[Mark Mastered (Rubric)]"),
                                    " ",
                                    Button(h, {
                                      onPress: InfoCastMessage.SubmitQuiz({
                                        questionId: q.id,
                                        answer: model.draftAnswers[draftKey] ?? "",
                                        selfPassed: false
                                      })
                                    }).children("[Show Model Answer]")
                                  )
                                )
                              : h.row(
                                  "Answer: ",
                                  h.input
                                    .value(model.draftAnswers[draftKey] ?? "")
                                    .placeholder(
                                      q.kind === "multi-select"
                                        ? "comma-separated option ids..."
                                        : "type answer..."
                                    )
                                    .on("input", ({ value }) =>
                                      InfoCastMessage.SetDraftAnswer({ key: draftKey, value })
                                    ),
                                  " ",
                                  Button(h, {
                                    onPress: InfoCastMessage.SubmitQuiz({
                                      questionId: q.id,
                                      answer: model.draftAnswers[draftKey] ?? ""
                                    })
                                  }).children("[Submit]")
                                ),
                          res &&
                            h.col.children(
                              h.row.face(res.correct ? "success" : "warning").children(
                                `${res.correct ? "✓" : "✗"} ${res.feedback} (${res.gradingKind})`
                              ),
                              h.row.face("shadow").children(`  ${res.explanation}`)
                            ),
                          h.separator
                        )
                      })
                    )
              ),

            snap?.activeTab === "assignment" &&
              h.col.children(
                h.heading.face("bold").children(`Assignments — ${sec.spec.title}`),
                (sec.spec.assignments ?? []).length === 0
                  ? h.row.face("shadow").children("(No assignments in this section)")
                  : h.col.children(
                      ...(sec.spec.assignments ?? []).map((a) => {
                        const status = snap.progress?.assignments[a.id]
                        const checkOut = snap.assignmentOutputs[a.id]
                        const hintsShown = snap.hintLevels[a.id] ?? 0
                        return h.col.key(a.id).children(
                          h.row(
                            h.b(`${a.title} [${a.kind}]`),
                            "  ",
                            h.badge
                              .face(status?.status === "passed" ? "success" : "warning")
                              .children(`[${status?.status ?? "not_started"}]`)
                          ),
                          h.row(a.prompt),
                          h.row(
                            Button(h, {
                              onPress: InfoCastMessage.OpenAssignment({ assignmentId: a.id })
                            }).children("[Open Workspace Buffer]"),
                            " ",
                            Button(h, {
                              onPress: InfoCastMessage.CheckAssignment({ assignmentId: a.id })
                            }).children("[Run Check]"),
                            " ",
                            Button(h, {
                              onPress: InfoCastMessage.RevealHint({ assignmentId: a.id })
                            }).children(`[Hint (${hintsShown}/${a.hints.length})]`),
                            " ",
                            Button(h, {
                              onPress: InfoCastMessage.OpenAssignment({
                                assignmentId: a.id,
                                reset: true
                              })
                            }).children("[Reset]")
                          ),
                          ...a.hints.slice(0, hintsShown).map((hint, idx) =>
                            h.row.key(`hint-${idx}`).face("shadow").children(`  Hint ${idx + 1}: ${hint}`)
                          ),
                          checkOut &&
                            h.col.children(
                              h.row.face(checkOut.passed ? "success" : "error").children(
                                checkOut.passed ? "✓ Checks Passed" : "✗ Checks Failed"
                              ),
                              h.row.face("shadow").children(checkOut.output.slice(0, 600))
                            ),
                          h.separator
                        )
                      })
                    )
              ),

            snap?.activeTab === "review" &&
              h.col.children(
                h.heading.face("bold").children("Concept Mastery & Spaced Review"),
                Object.values(snap.progress?.concepts ?? {}).length === 0
                  ? h.row.face("shadow").children("Complete checkpoints, quizzes, or assignments to track mastery.")
                  : h.col.children(
                      ...Object.values(snap.progress?.concepts ?? {}).map((cm) =>
                        h.row.key(cm.concept).children(
                          h.badge.face(cm.score >= 0.75 ? "success" : "warning").children(
                            `${Math.round(cm.score * 100)}%`
                          ),
                          `  ${cm.concept}  (${cm.correct}/${cm.attempts}, next review in ${cm.intervalDays}d)`
                        )
                      )
                    ),
                h.separator,
                h.heading.face("bold").children(
                  `Ambient Bookmarks (${snap.progress?.bookmarks.length ?? 0})`
                ),
                ...(snap.progress?.bookmarks ?? []).map((bm) =>
                  h.row.key(bm.id).children(
                    Button(h, {
                      onPress: InfoCastMessage.JumpToWord({ wordIndex: bm.wordIndex })
                    }).children(`[@w${bm.wordIndex} ${formatClock(bm.timeMs)}]`),
                    ` ${bm.excerpt}${bm.note ? ` — ${bm.note}` : ""}`
                  )
                )
              )
          ),

      h.br,
      h.row.face("shadow").children(
        "Keys: SPC play · ,/. ±5s · r rewind sentence · [/] cues · -/+/s speed · l loop · m mode · t tutor · n roam · y org-link · C-c I global"
      )
    )
  }
})

export const InfoCastApp = Emacs.component({
  name: "InfoCastApp",
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    Toaster(h, {
      props: { echoArea: true },
      view: (toaster) =>
        toaster.root(h.col).children(
          InfoCastInner(h, {}),
          toaster.toasts.map((t) =>
            h.row.key(t.id).face("highlight").children(`• ${t.text}`)
          )
        )
    })
})
