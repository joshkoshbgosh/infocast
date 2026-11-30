/**
 * Pure dynamic-programming token aligner mapping raw TTS/ASR word timings
 * (or ElevenLabs character-level timestamps) back onto canonical `ScriptToken`s.
 *
 * Guarantees monotonic, gap-free `WordTiming[]` aligned 1-to-1 with script
 * tokens even when TTS expands symbols/numbers ("100ms" -> "one hundred ms").
 *
 * @since 0.1.0
 */
import type * as CS from "../schema/CourseSchema.ts"
import { normalizeWord } from "../compiler/WordTokenizer.ts"

export interface RawTimedWord {
  readonly word: string
  readonly startMs: number
  readonly endMs: number
}

export interface ElevenLabsCharacterAlignment {
  readonly characters: ReadonlyArray<string>
  readonly character_start_times_seconds: ReadonlyArray<number>
  readonly character_end_times_seconds: ReadonlyArray<number>
}

/**
 * Converts ElevenLabs `/with-timestamps` character-level arrays into raw timed words.
 */
export const aggregateCharacterTimings = (
  alignment: ElevenLabsCharacterAlignment
): ReadonlyArray<RawTimedWord> => {
  const words: Array<RawTimedWord> = []
  let curWord = ""
  let curStart = -1
  let curEnd = 0

  const len = Math.min(
    alignment.characters.length,
    alignment.character_start_times_seconds.length,
    alignment.character_end_times_seconds.length
  )

  for (let i = 0; i < len; i++) {
    const ch = alignment.characters[i]!
    const startMs = Math.round(alignment.character_start_times_seconds[i]! * 1000)
    const endMs = Math.round(alignment.character_end_times_seconds[i]! * 1000)
    if (/\s/.test(ch)) {
      if (curWord.length > 0) {
        words.push({ word: curWord, startMs: curStart, endMs: Math.max(curStart, curEnd) })
        curWord = ""
        curStart = -1
      }
    } else {
      if (curWord.length === 0) curStart = startMs
      curWord += ch
      curEnd = endMs
    }
  }

  if (curWord.length > 0) {
    words.push({ word: curWord, startMs: curStart, endMs: Math.max(curStart, curEnd) })
  }

  return words
}

const similarityScore = (a: string, b: string): number => {
  if (a === b && a.length > 0) return 3
  if (a.length === 0 || b.length === 0) return -1
  if (a.startsWith(b) || b.startsWith(a)) return 1.5
  if (a.includes(b) || b.includes(a)) return 1
  return -1.5
}

/**
 * Needleman–Wunsch DP alignment from canonical `ScriptToken`s to `RawTimedWord`s,
 * interpolating smoothly across any unaligned tokens.
 */
export const alignTimedWords = (
  tokens: ReadonlyArray<CS.ScriptToken>,
  rawWords: ReadonlyArray<RawTimedWord>,
  totalDurationMs?: number
): ReadonlyArray<CS.WordTiming> => {
  if (tokens.length === 0) return []
  const fallbackDuration =
    totalDurationMs ??
    (rawWords.length > 0 ? rawWords[rawWords.length - 1]!.endMs : tokens.length * 360)

  if (rawWords.length === 0) {
    return estimateSyntheticTimings(tokens, 165).words
  }

  const n = tokens.length
  const m = rawWords.length
  const normRaw = rawWords.map((w) => normalizeWord(w.word))

  // DP matrix (n+1) x (m+1)
  const dp: Array<Float64Array> = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  const back: Array<Uint8Array> = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1))
  // 1 = diag (match), 2 = up (skip script token), 3 = left (skip raw word)
  const gapScript = -1.0
  const gapRaw = -0.6

  for (let i = 1; i <= n; i++) {
    dp[i]![0] = i * gapScript
    back[i]![0] = 2
  }
  for (let j = 1; j <= m; j++) {
    dp[0]![j] = j * gapRaw
    back[0]![j] = 3
  }

  for (let i = 1; i <= n; i++) {
    const tNorm = tokens[i - 1]!.normalized
    for (let j = 1; j <= m; j++) {
      const diag = dp[i - 1]![j - 1]! + similarityScore(tNorm, normRaw[j - 1]!)
      const up = dp[i - 1]![j]! + gapScript
      const left = dp[i]![j - 1]! + gapRaw

      if (diag >= up && diag >= left) {
        dp[i]![j] = diag
        back[i]![j] = 1
      } else if (up >= left) {
        dp[i]![j] = up
        back[i]![j] = 2
      } else {
        dp[i]![j] = left
        back[i]![j] = 3
      }
    }
  }

  // Backtrack to assign raw word index for matched script tokens
  const matchedRaw: Array<number | null> = new Array(n).fill(null)
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    const dir = back[i]![j]!
    if (dir === 1 && i > 0 && j > 0) {
      matchedRaw[i - 1] = j - 1
      i -= 1
      j -= 1
    } else if (dir === 2 && i > 0) {
      i -= 1
    } else {
      j -= 1
    }
  }

  // Fill matched timings and interpolate any gaps monotonically
  const result: Array<{ startMs: number; endMs: number } | null> = matchedRaw.map((rawIdx) =>
    rawIdx !== null
      ? { startMs: rawWords[rawIdx]!.startMs, endMs: rawWords[rawIdx]!.endMs }
      : null
  )

  let idx = 0
  while (idx < n) {
    if (result[idx] !== null) {
      idx += 1
      continue
    }
    const gapStart = idx
    while (idx < n && result[idx] === null) idx += 1
    const gapEnd = idx // exclusive
    const count = gapEnd - gapStart

    const prevEnd = gapStart > 0 ? result[gapStart - 1]!.endMs : 0
    const nextStart = gapEnd < n ? result[gapEnd]!.startMs : Math.max(prevEnd + count * 200, fallbackDuration)
    const span = Math.max(count * 40, nextStart - prevEnd)
    const step = span / count

    for (let k = 0; k < count; k++) {
      const s = Math.round(prevEnd + k * step)
      const e = Math.round(prevEnd + (k + 1) * step)
      result[gapStart + k] = { startMs: s, endMs: Math.max(s + 20, e) }
    }
  }

  // Enforce strict monotonic non-decreasing startMs
  const finalWords: Array<CS.WordTiming> = []
  let cursor = 0
  for (let k = 0; k < n; k++) {
    const item = result[k]!
    const startMs = Math.max(cursor, item.startMs)
    const endMs = Math.max(startMs + 20, item.endMs)
    finalWords.push({
      index: k,
      word: tokens[k]!.raw,
      startMs,
      endMs
    })
    cursor = startMs
  }

  return finalWords
}

/**
 * Deterministic zero-dependency synthetic word timing estimator (syllable /
 * length + punctuation pauses) at the requested words-per-minute.
 */
export const estimateSyntheticTimings = (
  tokens: ReadonlyArray<CS.ScriptToken>,
  wpm = 165
): { readonly durationMs: number; readonly words: ReadonlyArray<CS.WordTiming> } => {
  const baseMsPerWord = Math.round(60_000 / Math.max(60, wpm))
  const words: Array<CS.WordTiming> = []
  let cursor = 0

  for (const tok of tokens) {
    const lenFactor = Math.max(0.55, Math.min(2.1, tok.normalized.length / 5.2))
    const dur = Math.round(baseMsPerWord * lenFactor)
    const startMs = cursor
    const endMs = startMs + dur
    words.push({
      index: tok.index,
      word: tok.raw,
      startMs,
      endMs
    })
    cursor = endMs + tok.pauseAfterMs
  }

  return {
    durationMs: cursor,
    words
  }
}
