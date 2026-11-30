/**
 * Golden Sample Course: "Effect v4: Typed Errors, Retry Schedules & Scoped Resources"
 *
 * Showcases InfoCast's multi-modal capabilities end-to-end:
 * - Synthetic morphing TypeScript code (`stack`/`line`/`slot`/`focus`/`callout`)
 * - Graphviz `dot` diagrams & concept dependency map (compiled to crisp SVG)
 * - Progressive Math equation derivations
 * - Real codebase walkthrough (`repo` stage verified against infocast itself)
 * - Mid-lesson `.pauseFor()` checkpoint
 * - Multi-type Quiz (`single-choice`, `multi-select`, `output-prediction`, `short-answer`)
 * - Build-verified Effect v4 Coding Assignment (`starter/` fails, `solution/` passes)
 * - Non-code Feynman Teach-Back Assignment
 */
import {
  atStart,
  chapter,
  course,
  line,
  on,
  section,
  slot,
  stack,
  stage
} from "infocast/dsl/Builders"

const typedErrorStage = stage.code("typed-errors", {
  lang: "typescript",
  filename: "fetchUser.ts",
  lines: stack(
    line("imports", [
      "import { ",
      slot("imports", {
        basic: "Effect",
        tagged: "Data, Effect"
      }),
      ' } from "effect"'
    ]),
    line("err-decl", [
      slot.optional(
        "errClass",
        'class NetworkError extends Data.TaggedError("NetworkError")<{ readonly status: number }> {}'
      )
    ]),
    line("blank", ""),
    line("fn", [
      "export const fetchUser = (id: string) => ",
      slot("body", {
        untyped: "Effect.tryPromise(() => fetch(`/api/users/${id}`))",
        typed:
          "Effect.tryPromise({ try: () => fetch(`/api/users/${id}`), catch: () => new NetworkError({ status: 503 }) })"
      })
    ]),
    line("recover", [
      slot.optional(
        "catchTag",
        'export const safeUser = fetchUser("42").pipe(Effect.catchTag("NetworkError", () => Effect.succeed(null)))'
      )
    ])
  )
})

const conceptMapStage = stage.conceptGraph("resilience-map", {
  title: "Effect v4 Resilience Concept Map",
  nodes: [
    { id: "tagged-error", label: "Data.TaggedError" },
    { id: "catch-tag", label: "Effect.catchTag", prereqs: ["tagged-error"] },
    { id: "schedule", label: "Schedule.exponential", prereqs: ["tagged-error"] },
    { id: "jitter", label: "Schedule.jittered", prereqs: ["schedule"] },
    { id: "scope", label: "Effect.acquireRelease", prereqs: ["tagged-error"] }
  ]
})

const herdDiagramStage = stage.diagram("herd-diagram", {
  title: "Thundering Herd vs. Full Jitter",
  engine: "graphviz",
  variants: {
    synchronized: `digraph Herd {
      bgcolor="#0f172a"; rankdir=LR;
      node [shape=box, style="rounded,filled", fillcolor="#1e293b", fontcolor="#f8fafc", color="#ef4444"];
      C1 -> API [label="t=1.0s", color="#ef4444", fontcolor="#fca5a5"];
      C2 -> API [label="t=1.0s", color="#ef4444", fontcolor="#fca5a5"];
      C3 -> API [label="t=1.0s", color="#ef4444", fontcolor="#fca5a5"];
    }`,
    jittered: `digraph Jittered {
      bgcolor="#0f172a"; rankdir=LR;
      node [shape=box, style="rounded,filled", fillcolor="#1e293b", fontcolor="#f8fafc", color="#22c55e"];
      C1 -> API [label="t=0.8s", color="#22c55e", fontcolor="#86efac"];
      C2 -> API [label="t=1.4s", color="#22c55e", fontcolor="#86efac"];
      C3 -> API [label="t=2.3s", color="#22c55e", fontcolor="#86efac"];
    }`
  }
})

const backoffMathStage = stage.math("backoff-math", {
  title: "Exponential Backoff with Full Jitter",
  engine: "mathjax",
  steps: {
    base: String.raw`d_n = d_0 \cdot 2^n`,
    jitter: String.raw`d_n = \color{#7aa2f7}{\text{rand}(0,\, \min(d_{\max},\, d_0 \cdot 2^n))}`
  },
  caption: "Randomizing delay across [0, d_0 * 2^n] desynchronizes retrying clients."
})

const scheduleCodeStage = stage.code("retry-schedule", {
  lang: "typescript",
  filename: "schedule.ts",
  lines: stack(
    line("imp", 'import { Effect, Schedule } from "effect"'),
    line("policy", [
      'const policy = Schedule.exponential("50 millis")',
      slot.optional("cap", ".pipe(Schedule.compose(Schedule.recurs(3)))"),
      slot.optional("jitter", ".pipe(Schedule.jittered)")
    ]),
    line("run", "export const resilient = (eff: Effect.Effect<string, Error>) => Effect.retry(eff, policy)")
  )
})

const walkthroughStage = stage.repo("playback-walkthrough", {
  repoRoot: "../..",
  files: {
    playback: {
      path: "src/playback/PlaybackEngine.ts",
      anchors: {
        findWord: { symbol: "findWordIndexAtTime", fallbackLines: [72, 92] },
        ambientPolicy: { symbol: "queue-and-continue", fallbackLines: [195, 230] }
      }
    }
  }
})

export default course("effect-v4-resilience", {
  title: "Effect v4: Typed Errors, Retry Schedules & Scoped Resources",
  description:
    "A narrated, multi-modal mini-course teaching Effect v4 typed error channels, jittered retry schedules, and resilient architectures.",
  tags: ["effect", "typescript", "resilience", "distributed-systems"],
  chapters: [
    chapter("ch1-errors", {
      title: "Chapter 1: Typed Error Channels",
      sections: [
        section("01-typed-errors", {
          title: "Modeling Recoverable Failures with Data.TaggedError",
          concepts: ["effect.tagged-error", "effect.catch-tag"],
          stages: [conceptMapStage, typedErrorStage],
          script: `
            Welcome to Effect v4 resilience. Here is our concept map for the course.
            Let's start with a familiar fetch call wrapped in Effect.tryPromise.
            Right now, failures surface as an opaque UnknownException.
            By declaring a Data.TaggedError subclass, we put a structured NetworkError directly in the type channel.
            Now callers can recover selectively with Effect.catchTag without accidentally swallowing unrelated defects.
            Before moving on, check your intuition on typed error recovery.
          `,
          flow: [
            atStart().id("map").stage("resilience-map"),
            on("familiar")
              .id("untyped")
              .stage("typed-errors")
              .slots({ imports: "basic", errClass: "hidden", body: "untyped", catchTag: "hidden" })
              .focus("fn"),
            on("Data.TaggedError")
              .id("tagged")
              .slots({ imports: "tagged", errClass: "shown", body: "typed" })
              .focus("err-decl", "fn")
              .callout("err-decl", "Discriminated _tag enables exhaustive catchTag matching", {
                style: "type"
              }),
            on("Effect.catchTag")
              .id("recover")
              .slots({ catchTag: "shown" })
              .focus("recover")
              .callout("recover", "Removes NetworkError from the E channel cleanly", {
                style: "info"
              }),
            on("intuition")
              .id("checkpoint")
              .unfocus()
              .clearCallouts()
              .pauseFor("cp-catch-tag")
          ],
          checkpoints: [
            {
              kind: "single-choice",
              id: "cp-catch-tag",
              prompt: "What happens to the error type channel after handling NetworkError with Effect.catchTag?",
              concepts: ["effect.tagged-error", "effect.catch-tag"],
              options: [
                { id: "a", label: "NetworkError is removed from E; remaining errors stay typed", feedback: "Exactly right!" },
                { id: "b", label: "All errors become unknown", feedback: "No—Effect narrows the union precisely." },
                { id: "c", label: "Defects are also caught automatically", feedback: "catchTag only catches typed failures, not unexpected defects." }
              ],
              correctOptionId: "a",
              explanation:
                "Effect.catchTag narrows the typed error union E by removing the handled tag while leaving other error types and defects intact."
            }
          ]
        })
      ]
    }),
    chapter("ch2-schedules", {
      title: "Chapter 2: Composable Retry Schedules",
      sections: [
        section("02-schedules-and-backoff", {
          title: "Preventing Thundering Herds with Jittered Schedules",
          concepts: ["distributed.thundering-herd", "effect.retry", "schedule.exponential"],
          stages: [herdDiagramStage, backoffMathStage, scheduleCodeStage],
          script: `
            When an upstream API stumbles, naive retries hammer it simultaneously—creating a thundering herd.
            Mathematically, exponential backoff doubles the wait on each retry attempt.
            Adding full jitter randomizes delays inside that growing window, which spreads clients cleanly over time.
            In Effect v4, we express this declaratively using Schedule.exponential.
            Composing Schedule.recurs caps total attempts, and Schedule.jittered breaks lockstep spikes.
          `,
          flow: [
            atStart().id("herd").stage("herd-diagram").variant("synchronized"),
            on("Mathematically").id("math-base").stage("backoff-math").variant("base"),
            on("jitter").id("math-jitter").stage("backoff-math").variant("jitter"),
            on("spreads").id("diagram-jittered").stage("herd-diagram").variant("jittered"),
            on("Schedule.exponential")
              .id("code-base")
              .stage("retry-schedule")
              .slots({ cap: "hidden", jitter: "hidden" })
              .focus("policy"),
            on("Schedule.recurs")
              .id("code-cap")
              .slots({ cap: "shown" })
              .focus("policy")
              .callout("policy", "Bounds retries so failing calls fail fast eventually", { style: "warn" }),
            on("Schedule.jittered")
              .id("code-jitter")
              .slots({ jitter: "shown" })
              .focus("policy", "run")
              .callout("policy", "Breaks client synchronization across retries", { style: "info" })
          ],
          quiz: [
            {
              kind: "single-choice",
              id: "q-jitter-why",
              prompt: "Why combine Schedule.jittered with Schedule.exponential?",
              concepts: ["distributed.thundering-herd", "schedule.exponential"],
              options: [
                { id: "a", label: "To desynchronize retrying clients and avoid retry storms" },
                { id: "b", label: "To eliminate the need for a maximum retry cap" },
                { id: "c", label: "To force synchronous execution" }
              ],
              correctOptionId: "a",
              explanation: "Jitter prevents clients that failed together from retrying at identical intervals."
            },
            {
              kind: "multi-select",
              id: "q-schedule-props",
              prompt: "Which properties are true of Effect Schedule values? (comma-separated ids)",
              concepts: ["effect.retry", "schedule.exponential"],
              options: [
                { id: "a", label: "Immutable and reusable across effects" },
                { id: "b", label: "Composable with combinators like Schedule.jittered" },
                { id: "c", label: "Mutate global retry counters" }
              ],
              correctOptionIds: ["a", "b"],
              explanation: "Schedules are immutable, purely composable descriptions of recurrence policies."
            },
            {
              kind: "output-prediction",
              id: "q-recurs-count",
              prompt: "If an effect always fails and is retried with Schedule.recurs(3), how many TOTAL attempts run?",
              concepts: ["effect.retry"],
              expected: "4",
              matchMode: "trimmed",
              explanation: "1 initial attempt + 3 retries = 4 total executions."
            },
            {
              kind: "short-answer",
              id: "q-feynman-herd",
              prompt: "In 1-2 sentences, explain what a thundering herd is and how jitter fixes it.",
              concepts: ["distributed.thundering-herd"],
              modelAnswer:
                "A thundering herd occurs when many clients retry a recovering service in lockstep, overwhelming it again. Jitter randomizes retry delays so traffic ramps back smoothly.",
              rubric: [
                "Mentions synchronized / lockstep retries overwhelming a recovering dependency",
                "Explains that randomizing delay spreads load over time"
              ]
            }
          ],
          assignments: [
            {
              kind: "coding",
              id: "01-resilient-client",
              title: "Build a Bounded Retry Wrapper in Effect v4",
              prompt:
                "Implement `withBoundedRetry(effect, maxRetries)` in `retryClient.mjs` so transient failures retry up to `maxRetries` times and succeed when the effect recovers.",
              concepts: ["effect.retry", "schedule.exponential"],
              starterDir: "exercises/01-resilient-client/starter",
              solutionDir: "exercises/01-resilient-client/solution",
              entryFile: "retryClient.mjs",
              checkCommand: "node --test test.mjs",
              hints: [
                "Import `Effect` and `Schedule` from the local Effect v4 runtime.",
                "Use `Effect.retry(effect, Schedule.recurs(maxRetries))` to bound retries cleanly."
              ],
              rubric: [
                "Uses composable Effect.retry + Schedule rather than a manual mutable loop",
                "Preserves typed errors when all retries are exhausted"
              ]
            },
            {
              kind: "feynman",
              id: "02-feynman-backoff",
              title: "Teach Back: Why Typed Errors + Schedules Belong Together",
              prompt:
                "Explain to a teammate why distinguishing retryable typed errors (like 503 NetworkError) from non-retryable errors (like 400 ValidationError) matters when attaching a retry schedule.",
              concepts: ["effect.tagged-error", "effect.retry"],
              starterPrompt: "Write your explanation below in 2–4 concise paragraphs:",
              rubric: [
                "Distinguishes transient vs permanent failures",
                "Mentions selective retry predicates (`while` / `_tag`)",
                "Explains latency & cost impact of retrying permanent errors"
              ],
              hints: [
                "Think about what happens if you retry a 400 Bad Request 5 times with exponential backoff."
              ]
            }
          ]
        })
      ]
    }),
    chapter("ch3-walkthrough", {
      title: "Chapter 3: Real Codebase Walkthrough",
      sections: [
        section("03-infocast-engine-walkthrough", {
          title: "Inside InfoCast's Ambient Playback Engine",
          concepts: ["architecture.state-machine", "emacs.ambient-ux"],
          stages: [walkthroughStage],
          script: `
            InfoCast can also narrate real codebases without modifying a single file.
            First, look at findWordIndexAtTime, which binary-searches word timings in logarithmic time.
            Next, notice how ambient listening mode queues checkpoints instead of stealing your Emacs window focus.
          `,
          flow: [
            atStart().id("walk-start").stage("playback-walkthrough").file("playback", "findWord"),
            on("binary-searches")
              .id("walk-binsearch")
              .file("playback", "findWord")
              .callout("findWord", "O(log N) lookup keeps ~30Hz playback zero-lag", { style: "info" }),
            on("ambient")
              .id("walk-ambient")
              .file("playback", "ambientPolicy")
              .callout("ambientPolicy", "queue-and-continue lets you keep working in another workspace", {
                style: "note"
              })
          ]
        })
      ]
    })
  ]
})
