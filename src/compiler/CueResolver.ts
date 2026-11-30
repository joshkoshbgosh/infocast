/**
 * Strict word-anchored cue resolver and cumulative stage snapshot evaluator.
 *
 * Adapts `effect-institute`'s `on("word")` / `nth` / `after` / `before` /
 * `phrase` matching with compile-time ambiguity errors and monotonicity checks
 * so AI-authored courses never silently drift.
 *
 * @since 0.1.0
 */
import * as Effect from "effect/Effect"
import * as CS from "../schema/CourseSchema.ts"
import { getContextSnippet, normalizeWord } from "./WordTokenizer.ts"

const findPhraseEndIndices = (
  tokens: ReadonlyArray<CS.ScriptToken>,
  phrase: string
): ReadonlyArray<{ readonly start: number; readonly end: number }> => {
  const words = phrase
    .trim()
    .split(/\s+/)
    .map(normalizeWord)
    .filter((w) => w.length > 0)
  if (words.length === 0) return []
  const hits: Array<{ readonly start: number; readonly end: number }> = []
  for (let i = 0; i <= tokens.length - words.length; i++) {
    let ok = true
    for (let j = 0; j < words.length; j++) {
      if (tokens[i + j]!.normalized !== words[j]) {
        ok = false
        break
      }
    }
    if (ok) {
      hits.push({ start: i, end: i + words.length - 1 })
    }
  }
  return hits
}

const resolveAnchor = (
  sectionId: string,
  cueIndex: number,
  tokens: ReadonlyArray<CS.ScriptToken>,
  anchor: CS.WordAnchor
): Effect.Effect<number, CS.CueResolutionError> => {
  if (anchor.kind === "start") {
    return Effect.succeed(0)
  }

  let minIndex = 0
  let maxIndex = tokens.length - 1

  if ("after" in anchor && anchor.after !== undefined) {
    const afterHits = findPhraseEndIndices(tokens, anchor.after)
    if (afterHits.length === 0) {
      return Effect.fail(
        new CS.CueResolutionError({
          sectionId,
          cueIndex,
          reason: `Anchor 'after: "${anchor.after}"' not found in script`
        })
      )
    }
    minIndex = afterHits[0]!.end + 1
  }

  if (anchor.kind === "word" && anchor.before !== undefined) {
    const beforeHits = findPhraseEndIndices(tokens, anchor.before)
    if (beforeHits.length === 0) {
      return Effect.fail(
        new CS.CueResolutionError({
          sectionId,
          cueIndex,
          reason: `Anchor 'before: "${anchor.before}"' not found in script`
        })
      )
    }
    maxIndex = beforeHits[0]!.start - 1
  }

  const rawMatches: Array<number> = []
  if (anchor.kind === "word") {
    const target = normalizeWord(anchor.word)
    for (let i = minIndex; i <= maxIndex && i < tokens.length; i++) {
      if (tokens[i]!.normalized === target) {
        rawMatches.push(i)
      }
    }
  } else {
    const hits = findPhraseEndIndices(tokens, anchor.phrase)
    for (const h of hits) {
      if (h.start >= minIndex && h.start <= maxIndex) {
        rawMatches.push(h.start)
      }
    }
  }

  const label = anchor.kind === "word" ? anchor.word : anchor.phrase
  if (rawMatches.length === 0) {
    return Effect.fail(
      new CS.CueResolutionError({
        sectionId,
        cueIndex,
        reason: `Word/phrase "${label}" not found in script window`
      })
    )
  }

  if (anchor.nth !== undefined) {
    const idx = anchor.nth - 1
    if (idx < 0 || idx >= rawMatches.length) {
      return Effect.fail(
        new CS.CueResolutionError({
          sectionId,
          cueIndex,
          reason: `Occurrence nth=${anchor.nth} for "${label}" out of range (found ${rawMatches.length})`,
          matches: rawMatches.map((wi) => ({
            wordIndex: wi,
            context: getContextSnippet(tokens, wi)
          }))
        })
      )
    }
    return Effect.succeed(rawMatches[idx]!)
  }

  if (rawMatches.length > 1) {
    return Effect.fail(
      new CS.CueResolutionError({
        sectionId,
        cueIndex,
        reason: `Ambiguous anchor "${label}" matched ${rawMatches.length} occurrences; disambiguate with { nth } or { after }`,
        matches: rawMatches.map((wi) => ({
          wordIndex: wi,
          context: getContextSnippet(tokens, wi)
        }))
      })
    )
  }

  return Effect.succeed(rawMatches[0]!)
}

export const defaultSlotsForStage = (stage: CS.StageSpec): Record<string, string> => {
  const slots: Record<string, string> = {}
  if (stage.kind === "code" || stage.kind === "prose") {
    for (const ln of stage.lines) {
      for (const part of ln.parts) {
        if (typeof part === "string") continue
        if (part.kind === "slot") {
          slots[part.name] = part.defaultVariant
        } else {
          slots[part.name] = part.defaultShown ? "shown" : "hidden"
        }
      }
    }
  }
  return slots
}

export const renderLineDocument = (
  lines: ReadonlyArray<CS.LineSpec>,
  slots: Record<string, string>,
  focus: ReadonlyArray<string>,
  prevTexts?: ReadonlyMap<string, string>
): ReadonlyArray<CS.RenderedLine> => {
  const focusSet = new Set(focus)
  return lines.map((ln) => {
    let text = ""
    for (const part of ln.parts) {
      if (typeof part === "string") {
        text += part
      } else if (part.kind === "slot") {
        const chosen = slots[part.name] ?? part.defaultVariant
        text += part.variants[chosen] ?? part.variants[part.defaultVariant] ?? ""
      } else {
        const state = slots[part.name] ?? (part.defaultShown ? "shown" : "hidden")
        if (state === "shown") {
          text += part.content
        }
      }
    }
    const prev = prevTexts?.get(ln.id)
    const changed = prev !== undefined && prev !== text
    const focused = focusSet.size === 0 || focusSet.has(ln.id)
    return { id: ln.id, text, changed, focused }
  })
}

const defaultVariantForStage = (stage: CS.StageSpec): string | undefined => {
  switch (stage.kind) {
    case "svg":
    case "diagram":
    case "plot":
    case "score":
      return stage.defaultVariant
    case "math":
      return stage.defaultStep
    default:
      return undefined
  }
}

export const resolveSectionCues = (
  section: CS.SectionSpec,
  tokens: ReadonlyArray<CS.ScriptToken>,
  mediaLookup: ReadonlyMap<string, string>,
  audioClipLookup: ReadonlyMap<string, string>
): Effect.Effect<ReadonlyArray<CS.ResolvedCue>, CS.CueResolutionError> =>
  Effect.gen(function*() {
    const stageMap = new Map<string, CS.StageSpec>()
    for (const st of section.stages) {
      stageMap.set(st.id, st)
    }

    const firstStage = section.stages[0]
    if (!firstStage) {
      return yield* Effect.fail(
        new CS.CueResolutionError({
          sectionId: section.id,
          cueIndex: 0,
          reason: `Section "${section.id}" must define at least one stage`
        })
      )
    }

    let currentStageId = firstStage.id
    const stageSlots = new Map<string, Record<string, string>>()
    for (const st of section.stages) {
      stageSlots.set(st.id, defaultSlotsForStage(st))
    }

    let currentVariant: string | undefined = defaultVariantForStage(firstStage)
    let currentFileId: string | undefined = undefined
    let currentAnchorId: string | undefined = undefined
    let currentFocus: Array<string> = []
    let currentCallouts: Array<CS.CalloutSpec> = []
    let currentLayers: Array<string> = []
    let currentHighlightIds: Array<string> = []
    let currentDimOthers = false
    let prevWordIndex = -1
    let prevRenderedByStage = new Map<string, Map<string, string>>()

    const resolved: Array<CS.ResolvedCue> = []
    const checkpointIds = new Set((section.checkpoints ?? []).map((c) => c.id))

    for (let i = 0; i < section.flow.length; i++) {
      const cue = section.flow[i]!
      const wordIndex = yield* resolveAnchor(section.id, i, tokens, cue.anchor)

      if (wordIndex < prevWordIndex) {
        return yield* Effect.fail(
          new CS.CueResolutionError({
            sectionId: section.id,
            cueIndex: i,
            reason: `Non-monotonic cue order: cue #${i} resolved to word ${wordIndex}, before previous cue at word ${prevWordIndex}`
          })
        )
      }
      prevWordIndex = wordIndex

      if (cue.stageId !== undefined) {
        if (!stageMap.has(cue.stageId)) {
          return yield* Effect.fail(
            new CS.CueResolutionError({
              sectionId: section.id,
              cueIndex: i,
              reason: `Unknown stageId "${cue.stageId}" in section "${section.id}"`
            })
          )
        }
        if (cue.stageId !== currentStageId) {
          currentStageId = cue.stageId
          currentVariant = defaultVariantForStage(stageMap.get(currentStageId)!)
          currentFocus = []
          currentCallouts = []
          currentFileId = undefined
          currentAnchorId = undefined
        }
      }

      if (cue.pauseFor !== undefined && !checkpointIds.has(cue.pauseFor)) {
        return yield* Effect.fail(
          new CS.CueResolutionError({
            sectionId: section.id,
            cueIndex: i,
            reason: `Unknown checkpoint "${cue.pauseFor}" referenced by pauseFor`
          })
        )
      }

      const activeStage = stageMap.get(currentStageId)!
      const slotsForActive = { ...(stageSlots.get(currentStageId) ?? {}) }
      if (cue.slots) {
        for (const [k, v] of Object.entries(cue.slots)) {
          slotsForActive[k] = v
        }
        stageSlots.set(currentStageId, slotsForActive)
      }

      if (cue.variant !== undefined) currentVariant = cue.variant
      if (cue.fileId !== undefined) currentFileId = cue.fileId
      if (cue.anchorId !== undefined) currentAnchorId = cue.anchorId
      if (cue.unfocus) {
        currentFocus = []
      } else if (cue.focus !== undefined) {
        currentFocus = [...cue.focus]
      }
      if (cue.clearCallouts) {
        currentCallouts = []
      }
      if (cue.callouts !== undefined && cue.callouts.length > 0) {
        currentCallouts = [...cue.callouts]
      }
      if (cue.showLayers !== undefined) currentLayers = [...cue.showLayers]
      if (cue.highlightIds !== undefined) currentHighlightIds = [...cue.highlightIds]
      if (cue.dimOthers !== undefined) currentDimOthers = cue.dimOthers

      let renderedLines: ReadonlyArray<CS.RenderedLine> | undefined = undefined
      if (activeStage.kind === "code" || activeStage.kind === "prose") {
        const prevMap = prevRenderedByStage.get(activeStage.id)
        renderedLines = renderLineDocument(activeStage.lines, slotsForActive, currentFocus, prevMap)
        const nextMap = new Map<string, string>()
        for (const rl of renderedLines) nextMap.set(rl.id, rl.text)
        prevRenderedByStage.set(activeStage.id, nextMap)
      }

      const mediaKey = `${activeStage.id}:${currentVariant ?? "default"}`
      const mediaPath = mediaLookup.get(mediaKey)
      const audioClipPath = cue.playClip ? audioClipLookup.get(cue.playClip) : undefined
      const sentenceIndex = tokens[wordIndex]?.sentenceIndex ?? 0

      resolved.push({
        cueIndex: i,
        id: cue.id ?? `cue-${i}`,
        wordIndex,
        sentenceIndex,
        snapshot: {
          stageId: activeStage.id,
          stageKind: activeStage.kind,
          ...(currentVariant !== undefined ? { variant: currentVariant } : {}),
          ...(currentFileId !== undefined ? { fileId: currentFileId } : {}),
          ...(currentAnchorId !== undefined ? { anchorId: currentAnchorId } : {}),
          slots: slotsForActive,
          focus: [...currentFocus],
          callouts: [...currentCallouts],
          showLayers: [...currentLayers],
          highlightIds: [...currentHighlightIds],
          dimOthers: currentDimOthers,
          ...(renderedLines !== undefined ? { renderedLines: [...renderedLines] } : {}),
          ...(mediaPath !== undefined ? { mediaPath } : {}),
          ...(audioClipPath !== undefined ? { audioClipPath } : {})
        },
        ...(cue.playClip !== undefined ? { playClip: cue.playClip } : {}),
        ...(cue.videoClip !== undefined ? { videoClip: cue.videoClip } : {}),
        ...(cue.pauseFor !== undefined ? { pauseFor: cue.pauseFor } : {})
      })
    }

    return resolved
  })
