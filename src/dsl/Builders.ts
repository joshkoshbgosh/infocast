/**
 * Ergonomic TypeScript authoring DSL for `infocast/1` courses.
 *
 * Adapts `effect-institute`'s `stack` / `line` / `slot` / `on("word")` model
 * and generalizes it to all multi-modal stages (code, repo, prose, table, svg,
 * diagram, math, plot, pdf, canvas, video, score, concept-graph).
 *
 * @since 0.1.0
 */
import type * as CS from "../schema/CourseSchema.ts"

// -----------------------------------------------------------------------------
// Line & Slot Primitives
// -----------------------------------------------------------------------------

export const slot = Object.assign(
  (
    name: string,
    variants: Record<string, string>,
    defaultVariant?: string
  ): CS.SlotSpec => {
    const keys = Object.keys(variants)
    const fallback = defaultVariant ?? keys[0] ?? ""
    return {
      kind: "slot",
      name,
      variants,
      defaultVariant: fallback
    }
  },
  {
    optional: (
      name: string,
      content: string,
      defaultShown = false
    ): CS.OptionalSlotSpec => ({
      kind: "optional",
      name,
      content,
      defaultShown
    })
  }
)

export const line = (
  id: string,
  content: CS.LinePart | ReadonlyArray<CS.LinePart>
): CS.LineSpec => ({
  id,
  parts: Array.isArray(content) ? [...content] : [content as CS.LinePart]
})

export const stack = (...lines: ReadonlyArray<CS.LineSpec>): Array<CS.LineSpec> => [...lines]

// -----------------------------------------------------------------------------
// Multi-Modal Stage Builders
// -----------------------------------------------------------------------------

export const stage = {
  code: (
    id: string,
    opts: Omit<CS.CodeStageSpec, "kind" | "id">
  ): CS.CodeStageSpec => ({ kind: "code", id, ...opts }),

  repo: (
    id: string,
    opts: Omit<CS.RepoStageSpec, "kind" | "id">
  ): CS.RepoStageSpec => ({ kind: "repo", id, ...opts }),

  prose: (
    id: string,
    opts: Omit<CS.ProseStageSpec, "kind" | "id">
  ): CS.ProseStageSpec => ({ kind: "prose", id, ...opts }),

  table: (
    id: string,
    opts: Omit<CS.TableStageSpec, "kind" | "id">
  ): CS.TableStageSpec => ({ kind: "table", id, ...opts }),

  svg: (
    id: string,
    opts: {
      readonly title?: string
      readonly variants: Record<string, string>
      readonly defaultVariant?: string
    }
  ): CS.SvgStageSpec => ({
    kind: "svg",
    id,
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    variants: opts.variants,
    defaultVariant: opts.defaultVariant ?? Object.keys(opts.variants)[0] ?? "default"
  }),

  diagram: (
    id: string,
    opts: {
      readonly title?: string
      readonly engine: CS.DiagramEngine
      readonly variants: Record<string, string>
      readonly defaultVariant?: string
    }
  ): CS.DiagramStageSpec => ({
    kind: "diagram",
    id,
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    engine: opts.engine,
    variants: opts.variants,
    defaultVariant: opts.defaultVariant ?? Object.keys(opts.variants)[0] ?? "default"
  }),

  math: (
    id: string,
    opts: {
      readonly title?: string
      readonly engine?: CS.MathEngine
      readonly steps: Record<string, string>
      readonly defaultStep?: string
      readonly caption?: string
    }
  ): CS.MathStageSpec => ({
    kind: "math",
    id,
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    engine: opts.engine ?? "mathjax",
    steps: opts.steps,
    defaultStep: opts.defaultStep ?? Object.keys(opts.steps)[0] ?? "default",
    ...(opts.caption !== undefined ? { caption: opts.caption } : {})
  }),

  plot: (
    id: string,
    opts: {
      readonly title?: string
      readonly engine?: CS.PlotEngine
      readonly variants: Record<string, string>
      readonly defaultVariant?: string
    }
  ): CS.PlotStageSpec => ({
    kind: "plot",
    id,
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    engine: opts.engine ?? "vega-lite",
    variants: opts.variants,
    defaultVariant: opts.defaultVariant ?? Object.keys(opts.variants)[0] ?? "default"
  }),

  pdf: (
    id: string,
    opts: Omit<CS.PdfStageSpec, "kind" | "id">
  ): CS.PdfStageSpec => ({ kind: "pdf", id, ...opts }),

  canvas: (
    id: string,
    opts: Omit<CS.CanvasStageSpec, "kind" | "id">
  ): CS.CanvasStageSpec => ({ kind: "canvas", id, ...opts }),

  video: (
    id: string,
    opts: Omit<CS.VideoStageSpec, "kind" | "id">
  ): CS.VideoStageSpec => ({ kind: "video", id, ...opts }),

  score: (
    id: string,
    opts: {
      readonly title?: string
      readonly engine?: CS.ScoreEngine
      readonly variants: Record<string, CS.ScoreVariantSpec>
      readonly defaultVariant?: string
    }
  ): CS.ScoreStageSpec => ({
    kind: "score",
    id,
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    engine: opts.engine ?? "lilypond",
    variants: opts.variants,
    defaultVariant: opts.defaultVariant ?? Object.keys(opts.variants)[0] ?? "default"
  }),

  conceptGraph: (
    id: string,
    opts: Omit<CS.ConceptGraphStageSpec, "kind" | "id">
  ): CS.ConceptGraphStageSpec => ({ kind: "concept-graph", id, ...opts })
}

// -----------------------------------------------------------------------------
// Fluent Word-Anchored Cue Builders
// -----------------------------------------------------------------------------

export interface CueBuilder {
  readonly spec: CS.CueSpec
  id(id: string): CueBuilder
  stage(stageId: string): CueBuilder
  variant(variant: string): CueBuilder
  file(fileId: string, anchorId?: string): CueBuilder
  anchor(anchorId: string): CueBuilder
  slots(updates: Record<string, string>): CueBuilder
  focus(...targets: ReadonlyArray<string>): CueBuilder
  unfocus(): CueBuilder
  callout(target: string, text: string, opts?: { readonly style?: CS.CalloutStyle }): CueBuilder
  clearCallouts(): CueBuilder
  layers(...layerIds: ReadonlyArray<string>): CueBuilder
  highlight(ids: ReadonlyArray<string>, opts?: { readonly dimOthers?: boolean }): CueBuilder
  playClip(clipId: string): CueBuilder
  videoClip(clipId: string): CueBuilder
  pauseFor(checkpointId: string): CueBuilder
  build(): CS.CueSpec
}

const makeCueBuilder = (spec: CS.CueSpec): CueBuilder => ({
  spec,
  id: (id) => makeCueBuilder({ ...spec, id }),
  stage: (stageId) => makeCueBuilder({ ...spec, stageId }),
  variant: (variant) => makeCueBuilder({ ...spec, variant }),
  file: (fileId, anchorId) =>
    makeCueBuilder({
      ...spec,
      fileId,
      ...(anchorId !== undefined ? { anchorId } : {})
    }),
  anchor: (anchorId) => makeCueBuilder({ ...spec, anchorId }),
  slots: (updates) =>
    makeCueBuilder({ ...spec, slots: { ...(spec.slots ?? {}), ...updates } }),
  focus: (...targets) =>
    makeCueBuilder({ ...spec, focus: [...targets], unfocus: false }),
  unfocus: () => makeCueBuilder({ ...spec, unfocus: true, focus: [] }),
  callout: (target, text, opts) =>
    makeCueBuilder({
      ...spec,
      callouts: [
        ...(spec.callouts ?? []),
        { target, text, ...(opts?.style !== undefined ? { style: opts.style } : {}) }
      ]
    }),
  clearCallouts: () => makeCueBuilder({ ...spec, clearCallouts: true, callouts: [] }),
  layers: (...layerIds) => makeCueBuilder({ ...spec, showLayers: [...layerIds] }),
  highlight: (ids, opts) =>
    makeCueBuilder({
      ...spec,
      highlightIds: [...ids],
      ...(opts?.dimOthers !== undefined ? { dimOthers: opts.dimOthers } : {})
    }),
  playClip: (clipId) => makeCueBuilder({ ...spec, playClip: clipId }),
  videoClip: (clipId) => makeCueBuilder({ ...spec, videoClip: clipId }),
  pauseFor: (checkpointId) => makeCueBuilder({ ...spec, pauseFor: checkpointId }),
  build: () => spec
})

export const atStart = (): CueBuilder =>
  makeCueBuilder({ anchor: { kind: "start" } })

export const on = (
  word: string,
  opts?: { readonly nth?: number; readonly after?: string; readonly before?: string }
): CueBuilder =>
  makeCueBuilder({
    anchor: {
      kind: "word",
      word,
      ...(opts?.nth !== undefined ? { nth: opts.nth } : {}),
      ...(opts?.after !== undefined ? { after: opts.after } : {}),
      ...(opts?.before !== undefined ? { before: opts.before } : {})
    }
  })

export const onPhrase = (
  phrase: string,
  opts?: { readonly nth?: number; readonly after?: string }
): CueBuilder =>
  makeCueBuilder({
    anchor: {
      kind: "phrase",
      phrase,
      ...(opts?.nth !== undefined ? { nth: opts.nth } : {}),
      ...(opts?.after !== undefined ? { after: opts.after } : {})
    }
  })

// -----------------------------------------------------------------------------
// Course / Chapter / Section Constructors
// -----------------------------------------------------------------------------

export const section = (
  id: string,
  opts: Omit<CS.SectionSpec, "id" | "flow"> & {
    readonly flow: ReadonlyArray<CS.CueSpec | CueBuilder>
  }
): CS.SectionSpec => ({
  ...opts,
  id,
  flow: opts.flow.map((item) => ("build" in item ? item.build() : item))
})

export const chapter = (
  id: string,
  opts: Omit<CS.ChapterSpec, "id">
): CS.ChapterSpec => ({
  id,
  ...opts
})

export const course = (
  id: string,
  opts: Omit<CS.CourseSpec, "format" | "id">
): CS.CourseSpec => ({
  format: "infocast/1",
  id,
  ...opts
})
