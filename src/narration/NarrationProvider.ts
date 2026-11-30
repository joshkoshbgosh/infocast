/**
 * Pluggable `NarrationProvider` Effect Service with content-addressed caching:
 * - `synthetic`: zero-dependency text-clock (default for rapid preview & CI)
 * - `elevenlabs`: cloud `/with-timestamps` + `ffmpeg` `.opus` + DP aligner
 * - `local-kokoro`: offline Kokoro-82M via isolated `uv` runner + `ffmpeg`
 * - `local-piper`: offline `piper` CLI fallback + `ffmpeg`
 *
 * @since 0.1.0
 */
import * as cp from "node:child_process"
import * as crypto from "node:crypto"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as CS from "../schema/CourseSchema.ts"
import {
  aggregateCharacterTimings,
  alignTimedWords,
  estimateSyntheticTimings,
  type ElevenLabsCharacterAlignment
} from "./WordAligner.ts"

export interface SynthesizeRequest {
  readonly courseId: string
  readonly sectionId: string
  readonly script: string
  readonly tokens: ReadonlyArray<CS.ScriptToken>
  readonly outputAudioDir: string
  readonly voice?: string | undefined
  readonly wpm?: number | undefined
}

export interface NarrationProviderShape {
  readonly kind: CS.NarrationProviderKind
  readonly synthesize: (
    req: SynthesizeRequest
  ) => Effect.Effect<CS.CompiledTimings, CS.NarrationError>
}

export class NarrationProvider extends Context.Service<
  NarrationProvider,
  NarrationProviderShape
>()("infocast/NarrationProvider") {}

const defaultCacheDir = (): string => {
  const xdg = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache")
  return path.join(xdg, "infocast", "narration")
}

const cacheKey = (provider: string, voice: string, script: string): string =>
  crypto
    .createHash("sha256")
    .update(`${provider}\n${voice}\n${script.trim()}`)
    .digest("hex")
    .slice(0, 24)

const probeDurationMs = (audioPath: string): number | undefined => {
  const res = cp.spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      audioPath
    ],
    { encoding: "utf8" }
  )
  if (res.status === 0) {
    const sec = Number.parseFloat(res.stdout.trim())
    if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000)
  }
  return undefined
}

const transcodeToOpus = (inputPath: string, outputPath: string): void => {
  const res = cp.spawnSync(
    "ffmpeg",
    ["-y", "-i", inputPath, "-c:a", "libopus", "-b:a", "48k", outputPath],
    { encoding: "utf8" }
  )
  if (res.status !== 0) {
    // Fallback: copy original file if libopus unavailable
    fs.copyFileSync(inputPath, outputPath)
  }
}

// -----------------------------------------------------------------------------
// 1. Synthetic Text-Clock Provider (zero-dependency default)
// -----------------------------------------------------------------------------

export const makeSyntheticNarrationProvider = (
  defaultWpm = 165
): NarrationProviderShape => ({
  kind: "synthetic",
  synthesize: (req) =>
    Effect.sync(() => {
      const est = estimateSyntheticTimings(req.tokens, req.wpm ?? defaultWpm)
      return {
        provider: "synthetic",
        audioPath: null,
        durationMs: est.durationMs,
        words: [...est.words]
      }
    })
})

export const SyntheticNarrationLive = Layer.succeed(
  NarrationProvider,
  makeSyntheticNarrationProvider()
)

// -----------------------------------------------------------------------------
// 2. ElevenLabs Cloud Provider (native `/with-timestamps` + content cache)
// -----------------------------------------------------------------------------

export const makeElevenLabsNarrationProvider = (opts?: {
  readonly apiKey?: string | undefined
  readonly voiceId?: string | undefined
  readonly modelId?: string | undefined
  readonly cacheDir?: string | undefined
}): NarrationProviderShape => ({
  kind: "elevenlabs",
  synthesize: (req) =>
    Effect.tryPromise({
      try: async () => {
        const apiKey = opts?.apiKey ?? process.env.ELEVENLABS_API_KEY
        if (!apiKey) {
          throw new Error("ELEVENLABS_API_KEY is not set")
        }
        const voiceId = req.voice ?? opts?.voiceId ?? process.env.ELEVENLABS_VOICE_ID ?? "JBFqnCBsd6RMkjVDRZzb"
        const modelId = opts?.modelId ?? "eleven_multilingual_v2"
        const cacheRoot = opts?.cacheDir ?? defaultCacheDir()
        fs.mkdirSync(cacheRoot, { recursive: true })
        fs.mkdirSync(req.outputAudioDir, { recursive: true })

        const key = cacheKey(`elevenlabs:${modelId}`, voiceId, req.script)
        const cachedAudio = path.join(cacheRoot, `${key}.opus`)
        const cachedMeta = path.join(cacheRoot, `${key}.timings.json`)
        const destAudio = path.join(req.outputAudioDir, `${req.sectionId}.opus`)

        if (fs.existsSync(cachedAudio) && fs.existsSync(cachedMeta)) {
          fs.copyFileSync(cachedAudio, destAudio)
          const parsed = JSON.parse(fs.readFileSync(cachedMeta, "utf8")) as CS.CompiledTimings
          return { ...parsed, audioPath: destAudio }
        }

        const resp = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`,
          {
            method: "POST",
            headers: {
              "xi-api-key": apiKey,
              "content-type": "application/json"
            },
            body: JSON.stringify({
              text: req.script.trim(),
              model_id: modelId
            })
          }
        )
        if (!resp.ok) {
          throw new Error(`ElevenLabs HTTP ${resp.status}: ${await resp.text()}`)
        }
        const json = (await resp.json()) as {
          readonly audio_base64: string
          readonly alignment?: ElevenLabsCharacterAlignment
          readonly normalized_alignment?: ElevenLabsCharacterAlignment
        }

        const rawMp3 = path.join(cacheRoot, `${key}.mp3`)
        fs.writeFileSync(rawMp3, Buffer.from(json.audio_base64, "base64"))
        transcodeToOpus(rawMp3, cachedAudio)
        fs.rmSync(rawMp3, { force: true })
        fs.copyFileSync(cachedAudio, destAudio)

        const charAlign = json.alignment ?? json.normalized_alignment
        const rawWords = charAlign ? aggregateCharacterTimings(charAlign) : []
        const durationMs =
          probeDurationMs(destAudio) ??
          (rawWords.length > 0 ? rawWords[rawWords.length - 1]!.endMs : estimateSyntheticTimings(req.tokens).durationMs)
        const aligned = alignTimedWords(req.tokens, rawWords, durationMs)

        const timings: CS.CompiledTimings = {
          provider: "elevenlabs",
          audioPath: destAudio,
          durationMs,
          words: [...aligned]
        }
        fs.writeFileSync(cachedMeta, `${JSON.stringify(timings, null, 2)}\n`, "utf8")
        return timings
      },
      catch: (err) =>
        new CS.NarrationError({
          provider: "elevenlabs",
          reason: err instanceof Error ? err.message : String(err)
        })
    })
})

// -----------------------------------------------------------------------------
// 3. Local Offline Kokoro-82M via `uv` + Content Cache
// -----------------------------------------------------------------------------

const KOKORO_RUNNER_PY = `
import json, sys, soundfile as sf
from kokoro import KPipeline

script_path, out_wav, voice = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(script_path, "r", encoding="utf-8").read().strip()
pipeline = KPipeline(lang_code="a")
audio_chunks = []
for _, _, audio in pipeline(text, voice=voice, speed=1.0):
    audio_chunks.extend(audio.tolist())
sf.write(out_wav, audio_chunks, 24000)
print(json.dumps({"samples": len(audio_chunks), "sr": 24000}))
`.trim()

export const makeLocalKokoroNarrationProvider = (opts?: {
  readonly voice?: string | undefined
  readonly cacheDir?: string | undefined
}): NarrationProviderShape => ({
  kind: "local-kokoro",
  synthesize: (req) =>
    Effect.try({
      try: () => {
        const voice = req.voice ?? opts?.voice ?? "af_heart"
        const cacheRoot = opts?.cacheDir ?? defaultCacheDir()
        fs.mkdirSync(cacheRoot, { recursive: true })
        fs.mkdirSync(req.outputAudioDir, { recursive: true })

        const key = cacheKey("local-kokoro", voice, req.script)
        const cachedAudio = path.join(cacheRoot, `${key}.opus`)
        const cachedMeta = path.join(cacheRoot, `${key}.timings.json`)
        const destAudio = path.join(req.outputAudioDir, `${req.sectionId}.opus`)

        if (fs.existsSync(cachedAudio) && fs.existsSync(cachedMeta)) {
          fs.copyFileSync(cachedAudio, destAudio)
          const parsed = JSON.parse(fs.readFileSync(cachedMeta, "utf8")) as CS.CompiledTimings
          return { ...parsed, audioPath: destAudio }
        }

        const scriptFile = path.join(cacheRoot, `${key}.txt`)
        const wavFile = path.join(cacheRoot, `${key}.wav`)
        fs.writeFileSync(scriptFile, req.script.trim(), "utf8")

        const res = cp.spawnSync(
          "uv",
          [
            "run",
            "--with",
            "kokoro>=0.9.4",
            "--with",
            "soundfile",
            "python3",
            "-c",
            KOKORO_RUNNER_PY,
            scriptFile,
            wavFile,
            voice
          ],
          { encoding: "utf8", timeout: 180_000 }
        )
        fs.rmSync(scriptFile, { force: true })
        if (res.status !== 0 || !fs.existsSync(wavFile)) {
          throw new Error(`Kokoro synthesis failed: ${res.stderr || res.stdout}`)
        }

        transcodeToOpus(wavFile, cachedAudio)
        fs.rmSync(wavFile, { force: true })
        fs.copyFileSync(cachedAudio, destAudio)

        const durationMs =
          probeDurationMs(destAudio) ?? estimateSyntheticTimings(req.tokens).durationMs
        // Scale estimated word weights to match exact synthesized audio duration
        const est = estimateSyntheticTimings(req.tokens)
        const scale = est.durationMs > 0 ? durationMs / est.durationMs : 1
        const words: Array<CS.WordTiming> = est.words.map((w) => ({
          index: w.index,
          word: w.word,
          startMs: Math.round(w.startMs * scale),
          endMs: Math.round(w.endMs * scale)
        }))

        const timings: CS.CompiledTimings = {
          provider: "local-kokoro",
          audioPath: destAudio,
          durationMs,
          words
        }
        fs.writeFileSync(cachedMeta, `${JSON.stringify(timings, null, 2)}\n`, "utf8")
        return timings
      },
      catch: (err) =>
        new CS.NarrationError({
          provider: "local-kokoro",
          reason: err instanceof Error ? err.message : String(err)
        })
    })
})

// -----------------------------------------------------------------------------
// 4. Local Offline Piper Fallback Provider
// -----------------------------------------------------------------------------

export const makeLocalPiperNarrationProvider = (opts?: {
  readonly modelPath?: string | undefined
  readonly cacheDir?: string | undefined
}): NarrationProviderShape => ({
  kind: "local-piper",
  synthesize: (req) =>
    Effect.try({
      try: () => {
        const model = opts?.modelPath ?? process.env.PIPER_MODEL_PATH
        if (!model) {
          throw new Error("PIPER_MODEL_PATH is not set for local-piper provider")
        }
        const cacheRoot = opts?.cacheDir ?? defaultCacheDir()
        fs.mkdirSync(cacheRoot, { recursive: true })
        fs.mkdirSync(req.outputAudioDir, { recursive: true })

        const key = cacheKey("local-piper", model, req.script)
        const cachedAudio = path.join(cacheRoot, `${key}.opus`)
        const cachedMeta = path.join(cacheRoot, `${key}.timings.json`)
        const destAudio = path.join(req.outputAudioDir, `${req.sectionId}.opus`)

        if (fs.existsSync(cachedAudio) && fs.existsSync(cachedMeta)) {
          fs.copyFileSync(cachedAudio, destAudio)
          const parsed = JSON.parse(fs.readFileSync(cachedMeta, "utf8")) as CS.CompiledTimings
          return { ...parsed, audioPath: destAudio }
        }

        const wavFile = path.join(cacheRoot, `${key}.wav`)
        const res = cp.spawnSync("piper", ["--model", model, "--output_file", wavFile], {
          input: req.script.trim(),
          encoding: "utf8",
          timeout: 120_000
        })
        if (res.status !== 0 || !fs.existsSync(wavFile)) {
          throw new Error(`Piper synthesis failed: ${res.stderr}`)
        }
        transcodeToOpus(wavFile, cachedAudio)
        fs.rmSync(wavFile, { force: true })
        fs.copyFileSync(cachedAudio, destAudio)

        const durationMs =
          probeDurationMs(destAudio) ?? estimateSyntheticTimings(req.tokens).durationMs
        const est = estimateSyntheticTimings(req.tokens)
        const scale = est.durationMs > 0 ? durationMs / est.durationMs : 1
        const words: Array<CS.WordTiming> = est.words.map((w) => ({
          index: w.index,
          word: w.word,
          startMs: Math.round(w.startMs * scale),
          endMs: Math.round(w.endMs * scale)
        }))

        const timings: CS.CompiledTimings = {
          provider: "local-piper",
          audioPath: destAudio,
          durationMs,
          words
        }
        fs.writeFileSync(cachedMeta, `${JSON.stringify(timings, null, 2)}\n`, "utf8")
        return timings
      },
      catch: (err) =>
        new CS.NarrationError({
          provider: "local-piper",
          reason: err instanceof Error ? err.message : String(err)
        })
    })
})

export const resolveNarrationProvider = (
  kind: CS.NarrationProviderKind = "synthetic"
): NarrationProviderShape => {
  switch (kind) {
    case "elevenlabs":
      return makeElevenLabsNarrationProvider()
    case "local-kokoro":
      return makeLocalKokoroNarrationProvider()
    case "local-piper":
      return makeLocalPiperNarrationProvider()
    case "synthetic":
      return makeSyntheticNarrationProvider()
  }
}
