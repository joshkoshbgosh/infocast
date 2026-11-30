/**
 * Deterministic Quiz, Checkpoint & Assignment Grading Engine + Isolated
 * Exercise / Feynman Teach-Back Workspace Manager.
 *
 * @since 0.1.0
 */
import * as cp from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import * as Effect from "effect/Effect"
import * as CS from "../schema/CourseSchema.ts"

export interface GradeResult {
  readonly correct: boolean
  readonly gradingKind: "deterministic" | "rubric-self" | "rubric-agent"
  readonly feedback: string
  readonly explanation: string
}

const matchesExpected = (
  actual: string,
  expected: string,
  mode: "exact" | "trimmed" | "regex" = "trimmed"
): boolean => {
  if (mode === "exact") return actual === expected
  if (mode === "regex") return new RegExp(expected, "m").test(actual)
  return actual.trim().toLowerCase() === expected.trim().toLowerCase()
}

export const gradeCheckpoint = (
  checkpoint: CS.CheckpointSpec,
  answer: string
): GradeResult => {
  switch (checkpoint.kind) {
    case "single-choice": {
      const correct = answer === checkpoint.correctOptionId
      const chosen = checkpoint.options.find((o) => o.id === answer)
      return {
        correct,
        gradingKind: "deterministic",
        feedback: chosen?.feedback ?? (correct ? "Correct!" : "Not quite — try again or review the explanation."),
        explanation: checkpoint.explanation
      }
    }
    case "predict-output": {
      const correct = matchesExpected(answer, checkpoint.expected, checkpoint.matchMode)
      return {
        correct,
        gradingKind: "deterministic",
        feedback: correct ? "Exact match!" : `Expected: ${checkpoint.expected}`,
        explanation: checkpoint.explanation
      }
    }
    case "pick-line": {
      const correct = checkpoint.correctLineIds.includes(answer.trim())
      return {
        correct,
        gradingKind: "deterministic",
        feedback: correct
          ? `Spot on (${answer}).`
          : `Expected line: ${checkpoint.correctLineIds.join(" or ")}`,
        explanation: checkpoint.explanation
      }
    }
    case "micro-exercise": {
      const ok = checkpoint.checkPattern
        ? new RegExp(checkpoint.checkPattern, "m").test(answer)
        : answer.trim() === checkpoint.solutionCode.trim()
      return {
        correct: ok,
        gradingKind: "deterministic",
        feedback: ok ? "Micro-exercise passed!" : "Check failed — try a hint or compare your edit.",
        explanation: checkpoint.explanation
      }
    }
  }
}

export const gradeQuizQuestion = (
  question: CS.QuizQuestionSpec,
  answer: string | ReadonlyArray<string>,
  selfPassed?: boolean
): GradeResult => {
  switch (question.kind) {
    case "single-choice": {
      const val = typeof answer === "string" ? answer : answer[0] ?? ""
      const correct = val === question.correctOptionId
      const chosen = question.options.find((o) => o.id === val)
      return {
        correct,
        gradingKind: "deterministic",
        feedback: chosen?.feedback ?? (correct ? "Correct!" : "Incorrect choice."),
        explanation: question.explanation
      }
    }
    case "multi-select": {
      const selected = new Set(
        typeof answer === "string"
          ? answer.split(",").map((s) => s.trim()).filter(Boolean)
          : answer
      )
      const expected = new Set(question.correctOptionIds)
      const correct =
        selected.size === expected.size &&
        [...expected].every((id) => selected.has(id))
      return {
        correct,
        gradingKind: "deterministic",
        feedback: correct
          ? "All correct options selected!"
          : `Expected options: ${question.correctOptionIds.join(", ")}`,
        explanation: question.explanation
      }
    }
    case "output-prediction": {
      const val = typeof answer === "string" ? answer : answer.join("\n")
      const correct = matchesExpected(val, question.expected, question.matchMode)
      return {
        correct,
        gradingKind: "deterministic",
        feedback: correct ? "Correct prediction!" : `Expected output: ${question.expected}`,
        explanation: question.explanation
      }
    }
    case "line-diagnosis": {
      const val = (typeof answer === "string" ? answer : answer[0] ?? "").trim()
      const correct = question.correctLineIds.includes(val)
      return {
        correct,
        gradingKind: "deterministic",
        feedback: correct
          ? `Correctly diagnosed line "${val}".`
          : `Expected line: ${question.correctLineIds.join(" or ")}`,
        explanation: question.explanation
      }
    }
    case "short-answer": {
      const correct = selfPassed === true
      return {
        correct,
        gradingKind: "rubric-self",
        feedback: correct
          ? "Marked mastered against rubric."
          : "Compare against model answer and rubric criteria, or ask the Tutor to review.",
        explanation: question.modelAnswer
      }
    }
  }
}

// -----------------------------------------------------------------------------
// Exercise & Feynman Workspace Materialization + Check Execution
// -----------------------------------------------------------------------------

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

export const workspaceDirForAssignment = (
  stateDir: string,
  courseId: string,
  assignmentId: string
): string =>
  path.join(
    stateDir,
    "workspaces",
    courseId.replace(/[^a-zA-Z0-9._-]/g, "_"),
    assignmentId.replace(/[^a-zA-Z0-9._-]/g, "_")
  )

export const materializeAssignmentWorkspace = (opts: {
  readonly stateDir: string
  readonly courseDir: string
  readonly courseId: string
  readonly assignment: CS.AssignmentSpec
  readonly reset?: boolean | undefined
}): Effect.Effect<{ readonly workspaceDir: string; readonly entryFilePath: string }, CS.PersistenceError> =>
  Effect.try({
    try: () => {
      const wsDir = workspaceDirForAssignment(opts.stateDir, opts.courseId, opts.assignment.id)
      if (opts.reset && fs.existsSync(wsDir)) {
        fs.rmSync(wsDir, { recursive: true, force: true })
      }
      fs.mkdirSync(wsDir, { recursive: true })

      if (opts.assignment.kind === "coding") {
        const starterAbs = path.resolve(opts.courseDir, opts.assignment.starterDir)
        const entryPath = path.join(wsDir, opts.assignment.entryFile)
        if (!fs.existsSync(entryPath) || opts.reset) {
          copyDirRecursive(starterAbs, wsDir)
        }
        const nmDest = path.join(wsDir, "node_modules")
        if (!fs.existsSync(nmDest)) {
          let cur = path.resolve(opts.courseDir)
          while (true) {
            const cand = path.join(cur, "node_modules")
            if (fs.existsSync(cand)) {
              fs.symlinkSync(cand, nmDest, "dir")
              break
            }
            const parent = path.dirname(cur)
            if (parent === cur) break
            cur = parent
          }
        }
        return { workspaceDir: wsDir, entryFilePath: entryPath }
      }

      // Feynman teach-back assignment materializes an Org response buffer
      const entryPath = path.join(wsDir, `${opts.assignment.id}.org`)
      if (!fs.existsSync(entryPath) || opts.reset) {
        const rubricList = opts.assignment.rubric.map((r) => `- [ ] ${r}`).join("\n")
        const template = `#+TITLE: Feynman Teach-Back: ${opts.assignment.title}\n#+INFOCAST_COURSE: ${opts.courseId}\n#+INFOCAST_ASSIGNMENT: ${opts.assignment.id}\n\n* Prompt\n${opts.assignment.prompt}\n\n* Your Explanation (in your own words)\n${opts.assignment.starterPrompt}\n\n* Self-Check Rubric\n${rubricList}\n`
        fs.writeFileSync(entryPath, template, "utf8")
      }
      return { workspaceDir: wsDir, entryFilePath: entryPath }
    },
    catch: (err) =>
      new CS.PersistenceError({
        path: workspaceDirForAssignment(opts.stateDir, opts.courseId, opts.assignment.id),
        reason: String(err)
      })
  })

export const runCodingAssignmentCheck = (opts: {
  readonly workspaceDir: string
  readonly assignment: Extract<CS.AssignmentSpec, { readonly kind: "coding" }>
}): Effect.Effect<{ readonly passed: boolean; readonly output: string }, CS.VerificationError> =>
  Effect.try({
    try: () => {
      const res = cp.spawnSync("bash", ["-lc", opts.assignment.checkCommand], {
        cwd: opts.workspaceDir,
        encoding: "utf8",
        timeout: opts.assignment.timeoutMs ?? 20_000
      })
      const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim()
      return {
        passed: res.status === 0,
        output: combined || (res.status === 0 ? "All checks passed." : `Exited with code ${res.status}`)
      }
    },
    catch: (err) =>
      new CS.VerificationError({
        target: `assignment:${opts.assignment.id}`,
        reason: String(err)
      })
  })

export const buildTutorContextPacket = (opts: {
  readonly course: CS.CompiledCourse
  readonly section: CS.CompiledSection
  readonly wordIndex: number
  readonly cue: CS.ResolvedCue | null
  readonly question: string
  readonly exerciseOutput?: string | undefined
}): string => {
  const start = Math.max(0, opts.wordIndex - 20)
  const end = Math.min(opts.section.tokens.length, opts.wordIndex + 20)
  const excerpt = opts.section.tokens
    .slice(start, end)
    .map((t) => (t.index === opts.wordIndex ? `**${t.raw}**` : t.raw))
    .join(" ")

  const stageLines = opts.cue?.snapshot.renderedLines
    ? opts.cue.snapshot.renderedLines.map((l, idx) => `${idx + 1}: ${l.text}`).join("\n")
    : undefined

  return [
    `# InfoCast Tutor Request`,
    `- **Course:** ${opts.course.spec.title} (\`${opts.course.spec.id}\`)`,
    `- **Section:** ${opts.section.spec.title} (\`${opts.section.spec.id}\`)`,
    `- **Concepts:** ${opts.section.spec.concepts.join(", ")}`,
    `- **Spoken Word Window (paused at word #${opts.wordIndex}):**`,
    `  > ${excerpt}`,
    opts.cue ? `- **Active Stage:** \`${opts.cue.snapshot.stageId}\` (${opts.cue.snapshot.stageKind})` : "",
    stageLines ? `\n\`\`\`\n${stageLines}\n\`\`\`` : "",
    opts.exerciseOutput ? `\n## Latest Exercise Check Output\n\`\`\`\n${opts.exerciseOutput}\n\`\`\`` : "",
    `\n## Learner Question\n${opts.question}`,
    `\nPlease explain clearly, check for underlying mental-model gaps, and keep it concise.`
  ]
    .filter((line) => line.length > 0)
    .join("\n")
}
