/**
 * Deterministic narration script tokenizer preserving exact character offsets,
 * sentence boundaries (for `r` rewind-sentence & `l` A-B sentence loop), and
 * natural punctuation pause hints for synthetic timing.
 *
 * @since 0.1.0
 */
import type * as CS from "../schema/CourseSchema.ts"

export const normalizeWord = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/^[^a-z0-9_]+/gi, "")
    .replace(/[^a-z0-9_]+$/gi, "")

const pauseAfterWord = (raw: string, endsParagraph: boolean): number => {
  if (endsParagraph) return 460
  if (/[.!?]["')\]]*$/.test(raw)) return 300
  if (/[;:]["')\]]*$/.test(raw)) return 210
  if (/[,—–]["')\]]*$/.test(raw)) return 150
  return 0
}

const endsSentence = (raw: string): boolean => /[.!?]["')\]]*$/.test(raw)

export const tokenizeScript = (script: string): ReadonlyArray<CS.ScriptToken> => {
  const tokens: Array<CS.ScriptToken> = []
  const regex = /\S+/g
  let match: RegExpExecArray | null = null
  let sentenceIndex = 0
  let tokenIndex = 0

  while ((match = regex.exec(script)) !== null) {
    const raw = match[0]
    const charStart = match.index
    const charEnd = charStart + raw.length
    const trailing = script.slice(charEnd)
    const endsParagraph = /^\s*\n\s*\n/.test(trailing)
    const normalized = normalizeWord(raw)

    tokens.push({
      index: tokenIndex,
      raw,
      normalized,
      sentenceIndex,
      charStart,
      charEnd,
      pauseAfterMs: pauseAfterWord(raw, endsParagraph)
    })

    tokenIndex += 1
    if (endsSentence(raw) || endsParagraph) {
      sentenceIndex += 1
    }
  }

  return tokens
}

export const getContextSnippet = (
  tokens: ReadonlyArray<CS.ScriptToken>,
  wordIndex: number,
  radius = 4
): string => {
  const start = Math.max(0, wordIndex - radius)
  const end = Math.min(tokens.length, wordIndex + radius + 1)
  return tokens
    .slice(start, end)
    .map((t) => (t.index === wordIndex ? `[${t.raw}]` : t.raw))
    .join(" ")
}

export const getSentenceRange = (
  tokens: ReadonlyArray<CS.ScriptToken>,
  wordIndex: number
): { readonly startWord: number; readonly endWord: number; readonly sentenceIndex: number } => {
  const clamped = Math.max(0, Math.min(tokens.length - 1, wordIndex))
  const tok = tokens[clamped]
  if (!tok) return { startWord: 0, endWord: 0, sentenceIndex: 0 }
  const sIdx = tok.sentenceIndex
  let startWord = clamped
  while (startWord > 0 && tokens[startWord - 1]!.sentenceIndex === sIdx) {
    startWord -= 1
  }
  let endWord = clamped
  while (endWord + 1 < tokens.length && tokens[endWord + 1]!.sentenceIndex === sIdx) {
    endWord += 1
  }
  return { startWord, endWord, sentenceIndex: sIdx }
}
