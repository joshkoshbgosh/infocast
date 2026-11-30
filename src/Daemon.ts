/**
 * Runnable `infocast` host daemon supporting:
 * - Shared Unix-socket daemon mode (default): persists audio & playback across
 *   Emacs workspaces, exposing BOTH `@effect/ui-emacs` (`infocast.sock`) AND
 *   the global ambient control socket (`control.sock`) for `C-c I` / `infocast ctl`.
 * - Subprocess stdio mode (`--stdio`): spawned directly via `effect-ui-start-process`.
 *
 * @since 0.1.0
 */
import * as path from "node:path"
import * as EmacsBridge from "@effect/ui-emacs/EmacsBridge"
import * as EmacsDaemon from "@effect/ui-emacs/EmacsDaemon"
import * as EmacsHost from "@effect/ui-emacs/EmacsHost"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Schedule from "effect/Schedule"
import * as MasteryStore from "./assessment/MasteryStore.ts"
import * as HostBridge from "./EmacsHostBridge.ts"
import * as Runtime from "./InfoCastRuntime.ts"
import * as MpvPlayer from "./playback/MpvPlayer.ts"
import * as InfoCastApp from "./ui/InfoCastApp.ts"

const makeBridgeRpcCaller = (
  bridge: EmacsBridge.EmacsBridgeShape,
  mountId: string
): HostBridge.EmacsRpcCaller => ({
  call: (method, args) =>
    bridge.call(mountId, method, args).pipe(
      Effect.mapError((err) => ({ code: err.code, message: err.message }))
    )
})

const runWithBridge = (
  bridge: EmacsBridge.EmacsBridgeShape,
  opts: {
    readonly stateDir?: string | undefined
    readonly controlSocketPath?: string | undefined
    readonly initialManifest?: string | undefined
  }
) =>
  Effect.scoped(
    Effect.gen(function*() {
      const mountId = "infocast"
      const stateDir = opts.stateDir ?? MasteryStore.defaultStateDir()
      const controlSock = opts.controlSocketPath ?? path.join(stateDir, "control.sock")

      const rpc = makeBridgeRpcCaller(bridge, mountId)
      const host = HostBridge.makeEmacsInfoCastHost(rpc)
      const store = MasteryStore.makeFileMasteryStore(stateDir)
      const backend = yield* MpvPlayer.makeMpvAudioBackend()
      const runtime = yield* Runtime.makeInfoCastRuntime({ backend, host, store })

      yield* Runtime.startControlSocketServer(controlSock, runtime)

      if (opts.initialManifest) {
        yield* runtime.loadManifest(opts.initialManifest).pipe(Effect.catch(() => Effect.void))
      }

      const ticker = yield* Effect.forkChild(
        runtime.tick().pipe(Effect.repeat(Schedule.spaced(Duration.millis(40))))
      )
      yield* Effect.addFinalizer(() => Fiber.interrupt(ticker))

      const rtLayer = Layer.succeed(Runtime.InfoCastRuntime, runtime)
      const commandsLayer = InfoCastApp.InfoCastCommandsLayer.pipe(Layer.provide(rtLayer))
      const fullLayer = Layer.mergeAll(
        Layer.succeed(EmacsBridge.EmacsBridge, bridge),
        rtLayer,
        commandsLayer
      )

      yield* EmacsHost.mountEffect(InfoCastApp.InfoCastApp, {}, {
        mountId,
        surface: { kind: "buffer", name: "*InfoCast*", display: "switch" }
      }).pipe(Effect.provide(fullLayer))

      yield* Effect.never
    })
  )

export const runStdio = (opts?: {
  readonly stateDir?: string | undefined
  readonly controlSocketPath?: string | undefined
  readonly initialManifest?: string | undefined
}) =>
  Effect.scoped(
    Effect.gen(function*() {
      const bridge = yield* EmacsBridge.EmacsBridge
      yield* runWithBridge(bridge, opts ?? {})
    }).pipe(Effect.provide(EmacsBridge.stdioLayer({ serverName: "infocast" })))
  )

export const runDaemon = (opts?: {
  readonly socketPath?: string | undefined
  readonly stateDir?: string | undefined
  readonly controlSocketPath?: string | undefined
  readonly initialManifest?: string | undefined
}) =>
  Effect.scoped(
    Effect.gen(function*() {
      const listener = yield* EmacsDaemon.listen({
        ...(opts?.socketPath !== undefined ? { socketPath: opts.socketPath } : {}),
        serverName: "infocast-daemon"
      })
      console.error(`infocast daemon listening on ${listener.socketPath}`)
      yield* listener.serve((bridge) => runWithBridge(bridge, opts ?? {}))
    })
  )

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/Daemon.ts") || process.argv[1].endsWith("/Daemon.js"))

if (isMain) {
  const args = process.argv.slice(2)
  const argVal = (flag: string): string | undefined => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  const useStdio = args.includes("--stdio")
  const stateDir = argVal("--state-dir")
  const socketPath = argVal("--socket")
  const controlSocketPath = argVal("--control-socket")
  const initialManifest = argVal("--course")

  const program = useStdio
    ? runStdio({ stateDir, controlSocketPath, initialManifest })
    : runDaemon({ socketPath, stateDir, controlSocketPath, initialManifest })
  void Effect.runPromise(program)
}
