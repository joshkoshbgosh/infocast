/**
 * Audio & Video Clip Engine backed by `mpv` JSON IPC (`--input-ipc-server`)
 * plus a zero-dependency Synthetic Text-Clock backend for silent study & tests.
 *
 * @since 0.1.0
 */
import * as cp from "node:child_process"
import * as fs from "node:fs"
import * as net from "node:net"
import * as os from "node:os"
import * as path from "node:path"
import * as Effect from "effect/Effect"
import * as Scope from "effect/Scope"
import * as CS from "../schema/CourseSchema.ts"

export interface AudioBackend {
  readonly load: (audioPath: string | null, durationMs: number) => Effect.Effect<void, CS.PlaybackError>
  readonly play: () => Effect.Effect<void, CS.PlaybackError>
  readonly pause: () => Effect.Effect<void, CS.PlaybackError>
  readonly seek: (timeMs: number) => Effect.Effect<void, CS.PlaybackError>
  readonly setSpeed: (speed: number) => Effect.Effect<void, CS.PlaybackError>
  readonly getTimeMs: () => Effect.Effect<number, CS.PlaybackError>
  readonly playInlineClip: (audioPath: string) => Effect.Effect<void, CS.PlaybackError>
  readonly playVideoClip: (opts: {
    readonly url: string
    readonly startSec: number
    readonly endSec?: number | undefined
  }) => Effect.Effect<void, CS.PlaybackError>
}

/**
 * Pure wall-clock synthetic backend — drives exact millisecond progress at any
 * speed with zero audio binaries required.
 */
export const makeSyntheticAudioBackend = (nowFn: () => number = Date.now): AudioBackend => {
  let playing = false
  let speed = 1.0
  let durationMs = 0
  let basePosMs = 0
  let startedAtWallMs = nowFn()

  const computePos = (): number => {
    if (!playing) return basePosMs
    const elapsed = (nowFn() - startedAtWallMs) * speed
    const next = Math.max(0, Math.min(durationMs, basePosMs + elapsed))
    if (next >= durationMs && durationMs > 0) {
      basePosMs = durationMs
      playing = false
      return durationMs
    }
    return next
  }

  return {
    load: (_audioPath, dur) =>
      Effect.sync(() => {
        durationMs = Math.max(0, dur)
        basePosMs = 0
        playing = false
      }),
    play: () =>
      Effect.sync(() => {
        if (!playing) {
          startedAtWallMs = nowFn()
          playing = true
        }
      }),
    pause: () =>
      Effect.sync(() => {
        basePosMs = computePos()
        playing = false
      }),
    seek: (timeMs) =>
      Effect.sync(() => {
        basePosMs = Math.max(0, Math.min(durationMs || Number.MAX_SAFE_INTEGER, timeMs))
        startedAtWallMs = nowFn()
      }),
    setSpeed: (nextSpeed) =>
      Effect.sync(() => {
        basePosMs = computePos()
        speed = Math.max(0.5, Math.min(3.0, nextSpeed))
        startedAtWallMs = nowFn()
      }),
    getTimeMs: () => Effect.sync(() => Math.round(computePos())),
    playInlineClip: (_audioPath) => Effect.void,
    playVideoClip: (_opts) => Effect.void
  }
}

/**
 * Real `mpv` JSON IPC audio engine managed inside an Effect `Scope`.
 * Falls back transparently to synthetic timing whenever a section has
 * `audioPath === null` (silent/text-clock mode).
 */
export const makeMpvAudioBackend = (): Effect.Effect<AudioBackend, CS.PlaybackError, Scope.Scope> =>
  Effect.gen(function*() {
    const syntheticFallback = makeSyntheticAudioBackend()
    const sockPath = path.join(os.tmpdir(), `infocast-mpv-${process.pid}-${Date.now()}.sock`)
    let proc: cp.ChildProcess | null = null
    let socket: net.Socket | null = null
    let usingMpv = false
    let reqCounter = 1
    const pending = new Map<number, (val: unknown) => void>()
    let lineBuf = ""

    const sendMpv = (command: ReadonlyArray<unknown>): Promise<unknown> =>
      new Promise((resolve, reject) => {
        if (!socket || socket.destroyed) {
          reject(new Error("mpv IPC socket not connected"))
          return
        }
        const id = reqCounter++
        pending.set(id, resolve)
        socket.write(`${JSON.stringify({ command, request_id: id })}\n`)
        setTimeout(() => {
          if (pending.has(id)) {
            pending.delete(id)
            resolve(null)
          }
        }, 1200)
      })

    const ensureMpv = async (): Promise<boolean> => {
      if (socket && !socket.destroyed) return true
      const which = cp.spawnSync("which", ["mpv"], { encoding: "utf8" })
      if (which.status !== 0) return false

      try {
        fs.rmSync(sockPath, { force: true })
        proc = cp.spawn(
          "mpv",
          [
            "--idle=yes",
            "--no-video",
            "--no-terminal",
            "--really-quiet",
            `--input-ipc-server=${sockPath}`
          ],
          { stdio: "ignore" }
        )

        // Wait up to 1.5s for socket file
        const deadline = Date.now() + 1500
        while (!fs.existsSync(sockPath) && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 30))
        }
        if (!fs.existsSync(sockPath)) return false

        socket = await new Promise<net.Socket>((resolve, reject) => {
          const s = net.createConnection(sockPath, () => resolve(s))
          s.on("error", reject)
        })
        socket.setEncoding("utf8")
        socket.on("data", (chunk: string) => {
          lineBuf += chunk
          let nl = lineBuf.indexOf("\n")
          while (nl >= 0) {
            const line = lineBuf.slice(0, nl).trim()
            lineBuf = lineBuf.slice(nl + 1)
            if (line.length > 0) {
              try {
                const msg = JSON.parse(line) as { request_id?: number; data?: unknown }
                if (msg.request_id !== undefined && pending.has(msg.request_id)) {
                  const fn = pending.get(msg.request_id)!
                  pending.delete(msg.request_id)
                  fn(msg.data)
                }
              } catch {
                // ignore malformed IPC events
              }
            }
            nl = lineBuf.indexOf("\n")
          }
        })
        return true
      } catch {
        return false
      }
    }

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        try {
          socket?.destroy()
        } catch {
          // ignore
        }
        try {
          proc?.kill("SIGTERM")
        } catch {
          // ignore
        }
        try {
          fs.rmSync(sockPath, { force: true })
        } catch {
          // ignore
        }
      })
    )

    return {
      load: (audioPath, durationMs) =>
        Effect.gen(function*() {
          yield* syntheticFallback.load(audioPath, durationMs)
          if (audioPath && fs.existsSync(audioPath)) {
            const ready = yield* Effect.promise(() => ensureMpv())
            if (ready) {
              usingMpv = true
              yield* Effect.promise(async () => {
                await sendMpv(["set_property", "pause", true])
                await sendMpv(["loadfile", audioPath, "replace"])
              })
              return
            }
          }
          usingMpv = false
        }),
      play: () =>
        usingMpv
          ? Effect.promise(() => sendMpv(["set_property", "pause", false]).then(() => undefined))
          : syntheticFallback.play(),
      pause: () =>
        usingMpv
          ? Effect.promise(() => sendMpv(["set_property", "pause", true]).then(() => undefined))
          : syntheticFallback.pause(),
      seek: (timeMs) =>
        usingMpv
          ? Effect.promise(() =>
              sendMpv(["seek", Math.max(0, timeMs) / 1000, "absolute"]).then(() => undefined)
            )
          : syntheticFallback.seek(timeMs),
      setSpeed: (speed) => {
        const clamped = Math.max(0.5, Math.min(3.0, speed))
        return usingMpv
          ? Effect.promise(() => sendMpv(["set_property", "speed", clamped]).then(() => undefined))
          : syntheticFallback.setSpeed(clamped)
      },
      getTimeMs: () =>
        usingMpv
          ? Effect.promise(async () => {
              const sec = await sendMpv(["get_property", "time-pos"])
              return typeof sec === "number" && Number.isFinite(sec) ? Math.round(sec * 1000) : 0
            })
          : syntheticFallback.getTimeMs(),
      playInlineClip: (audioPath) =>
        Effect.try({
          try: () => {
            if (fs.existsSync(audioPath)) {
              cp.spawn("mpv", ["--no-video", "--no-terminal", "--really-quiet", audioPath], {
                stdio: "ignore",
                detached: true
              }).unref()
            }
          },
          catch: (err) => new CS.PlaybackError({ reason: String(err) })
        }),
      playVideoClip: (opts) =>
        Effect.try({
          try: () => {
            const args = [`--start=${opts.startSec}`]
            if (opts.endSec !== undefined) args.push(`--end=${opts.endSec}`)
            args.push(opts.url)
            cp.spawn("mpv", args, { stdio: "ignore", detached: true }).unref()
          },
          catch: (err) => new CS.PlaybackError({ reason: String(err) })
        })
    }
  })
