/**
 * Narrow, capability-scoped Emacs Host Port for InfoCast.
 *
 * Bridges PlaybackEngine, Stage rendering, Exercise workspaces, Ambient HUD,
 * Org-roam backlinks, and `agent-shell` Tutor over `effect-ui-commands-register`
 * RPCs (never generic `eval`), with a clean in-memory fake for tests.
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as CS from "./schema/CourseSchema.ts"

export interface OrgBacklink {
  readonly id: string
  readonly title: string
  readonly file: string
}

export interface AmbientHudPayload {
  readonly active: boolean
  readonly playing: boolean
  readonly speed: number
  readonly timeMs: number
  readonly durationMs: number
  readonly courseId: string
  readonly sectionTitle: string
  readonly listeningMode: CS.ListeningMode
  readonly pendingCheckpoints: number
  readonly looping: boolean
}

export interface EmacsRpcCaller {
  readonly call: (
    method: string,
    args: Record<string, unknown>
  ) => Effect.Effect<unknown, { readonly code: string; readonly message: string }>
}

export interface InfoCastHostShape {
  readonly renderTextStage: (args: {
    readonly stageId: string
    readonly stageKind: "code" | "prose" | "table"
    readonly title: string
    readonly lang: string
    readonly lines: ReadonlyArray<CS.RenderedLine>
    readonly callouts: ReadonlyArray<CS.CalloutSpec>
    readonly orgRemark?: boolean | undefined
    readonly infocastLink?: string | undefined
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly showRepoAnchor: (args: {
    readonly repoRoot: string
    readonly filePath: string
    readonly startLine?: number | undefined
    readonly endLine?: number | undefined
    readonly symbol?: string | undefined
    readonly callouts: ReadonlyArray<CS.CalloutSpec>
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly renderVisualStage: (args: {
    readonly stageId: string
    readonly stageKind: string
    readonly title: string
    readonly mediaPath: string
    readonly highlightIds: ReadonlyArray<string>
    readonly dimOthers: boolean
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly showPdfAnchor: (args: {
    readonly pdfPath: string
    readonly page: number
    readonly bbox?: readonly [number, number, number, number] | undefined
    readonly searchText?: string | undefined
    readonly orgRemark?: boolean | undefined
    readonly infocastLink?: string | undefined
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly renderCanvasStage: (args: {
    readonly stageId: string
    readonly title: string
    readonly htmlPath?: string | undefined
    readonly fallbackText?: string | undefined
    readonly cueId: string
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly openExercise: (args: {
    readonly courseId: string
    readonly assignmentId: string
    readonly kind: "coding" | "feynman"
    readonly title: string
    readonly entryFilePath: string
    readonly hints: ReadonlyArray<string>
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly askTutor: (args: {
    readonly cwd: string
    readonly prompt: string
    readonly courseId: string
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly listOrgBacklinks: (args: {
    readonly courseId: string
    readonly sectionId: string
    readonly concepts: ReadonlyArray<string>
  }) => Effect.Effect<ReadonlyArray<OrgBacklink>, CS.HostRpcError>

  readonly openOrgNode: (args: {
    readonly nodeId?: string | undefined
    readonly seedTitle?: string | undefined
    readonly infocastLink: string
    readonly linkDescription: string
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly copyOrgLink: (args: {
    readonly uri: string
    readonly description: string
  }) => Effect.Effect<void, CS.HostRpcError>

  readonly updateAmbientHud: (payload: AmbientHudPayload) => Effect.Effect<void, CS.HostRpcError>

  readonly clearStage: () => Effect.Effect<void, CS.HostRpcError>
}

export class InfoCastHost extends Context.Service<
  InfoCastHost,
  InfoCastHostShape
>()("infocast/InfoCastHost") {}

const mapRpc = (
  rpc: EmacsRpcCaller,
  method: string,
  args: Record<string, unknown>
): Effect.Effect<unknown, CS.HostRpcError> =>
  rpc.call(method, args).pipe(
    Effect.mapError((err) =>
      new CS.HostRpcError({ method, code: err.code, message: err.message })
    )
  )

export const makeEmacsInfoCastHost = (rpc: EmacsRpcCaller): InfoCastHostShape => ({
  renderTextStage: (args) => mapRpc(rpc, "infocast.renderTextStage", args).pipe(Effect.asVoid),
  showRepoAnchor: (args) => mapRpc(rpc, "infocast.showRepoAnchor", args).pipe(Effect.asVoid),
  renderVisualStage: (args) => mapRpc(rpc, "infocast.renderVisualStage", args).pipe(Effect.asVoid),
  showPdfAnchor: (args) => mapRpc(rpc, "infocast.showPdfAnchor", args).pipe(Effect.asVoid),
  renderCanvasStage: (args) => mapRpc(rpc, "infocast.renderCanvasStage", args).pipe(Effect.asVoid),
  openExercise: (args) => mapRpc(rpc, "infocast.openExercise", args).pipe(Effect.asVoid),
  askTutor: (args) => mapRpc(rpc, "infocast.askTutor", args).pipe(Effect.asVoid),
  listOrgBacklinks: (args) =>
    mapRpc(rpc, "infocast.listOrgBacklinks", args).pipe(
      Effect.map((res) => (Array.isArray(res) ? (res as Array<OrgBacklink>) : [])),
      Effect.catch(() => Effect.succeed([]))
    ),
  openOrgNode: (args) => mapRpc(rpc, "infocast.openOrgNode", args).pipe(Effect.asVoid),
  copyOrgLink: (args) => mapRpc(rpc, "infocast.copyOrgLink", args).pipe(Effect.asVoid),
  updateAmbientHud: (payload) =>
    mapRpc(rpc, "infocast.updateAmbientHud", { ...payload }).pipe(
      Effect.asVoid,
      Effect.catch(() => Effect.void)
    ),
  clearStage: () => mapRpc(rpc, "infocast.clearStage", {}).pipe(Effect.asVoid)
})

export const makeFakeInfoCastHost = (): {
  readonly host: InfoCastHostShape
  readonly calls: Array<{ readonly method: string; readonly args: unknown }>
} => {
  const calls: Array<{ readonly method: string; readonly args: unknown }> = []
  const rec = (method: string) => (args: unknown) =>
    Effect.sync(() => {
      calls.push({ method, args })
    })

  return {
    calls,
    host: {
      renderTextStage: rec("infocast.renderTextStage"),
      showRepoAnchor: rec("infocast.showRepoAnchor"),
      renderVisualStage: rec("infocast.renderVisualStage"),
      showPdfAnchor: rec("infocast.showPdfAnchor"),
      renderCanvasStage: rec("infocast.renderCanvasStage"),
      openExercise: rec("infocast.openExercise"),
      askTutor: rec("infocast.askTutor"),
      listOrgBacklinks: (args) =>
        Effect.sync(() => {
          calls.push({ method: "infocast.listOrgBacklinks", args })
          return []
        }),
      openOrgNode: rec("infocast.openOrgNode"),
      copyOrgLink: rec("infocast.copyOrgLink"),
      updateAmbientHud: rec("infocast.updateAmbientHud"),
      clearStage: () =>
        Effect.sync(() => {
          calls.push({ method: "infocast.clearStage", args: {} })
        })
    }
  }
}

/**
 * Dispatches any `ResolvedCue` to the right Emacs host RPC based on stage kind.
 */
export const dispatchStageCueToHost = (
  host: InfoCastHostShape,
  course: CS.CompiledCourse,
  section: CS.CompiledSection,
  cue: CS.ResolvedCue,
  infocastLink: string
): Effect.Effect<void> =>
  Effect.gen(function*() {
    const stage = section.spec.stages.find((s) => s.id === cue.snapshot.stageId)
    if (!stage) return

    switch (stage.kind) {
      case "code":
      case "prose": {
        yield* host
          .renderTextStage({
            stageId: stage.id,
            stageKind: stage.kind,
            title: stage.kind === "code" ? stage.filename ?? stage.id : stage.title ?? stage.id,
            lang: stage.kind === "code" ? stage.lang : stage.format,
            lines: cue.snapshot.renderedLines ?? [],
            callouts: cue.snapshot.callouts,
            ...(stage.kind === "prose" && stage.orgRemark !== undefined
              ? { orgRemark: stage.orgRemark }
              : {}),
            infocastLink
          })
          .pipe(Effect.catch(() => Effect.void))
        return
      }
      case "table": {
        const headerLine = `| ${stage.headers.join(" | ")} |`
        const sepLine = `|${stage.headers.map(() => "---").join("|")}|`
        const focusSet = new Set(cue.snapshot.focus)
        const lines: Array<CS.RenderedLine> = [
          { id: "__header", text: headerLine, changed: false, focused: true },
          { id: "__sep", text: sepLine, changed: false, focused: true },
          ...stage.rows.map((r) => ({
            id: r.id,
            text: `| ${r.cells.join(" | ")} |`,
            changed: false,
            focused: focusSet.size === 0 || focusSet.has(r.id)
          }))
        ]
        yield* host
          .renderTextStage({
            stageId: stage.id,
            stageKind: "table",
            title: stage.caption ?? stage.id,
            lang: "org",
            lines,
            callouts: cue.snapshot.callouts,
            infocastLink
          })
          .pipe(Effect.catch(() => Effect.void))
        return
      }
      case "repo": {
        const fileId = cue.snapshot.fileId ?? Object.keys(stage.files)[0]
        const fileSpec = fileId ? stage.files[fileId] : undefined
        if (!fileSpec) return
        const anchorSpec = cue.snapshot.anchorId ? fileSpec.anchors[cue.snapshot.anchorId] : undefined
        const lineTuple = anchorSpec?.lines ?? anchorSpec?.fallbackLines
        yield* host
          .showRepoAnchor({
            repoRoot: stage.repoRoot,
            filePath: fileSpec.path,
            ...(lineTuple ? { startLine: lineTuple[0], endLine: lineTuple[1] } : {}),
            ...(anchorSpec?.symbol !== undefined ? { symbol: anchorSpec.symbol } : {}),
            callouts: cue.snapshot.callouts
          })
          .pipe(Effect.catch(() => Effect.void))
        return
      }
      case "svg":
      case "diagram":
      case "math":
      case "plot":
      case "score":
      case "concept-graph": {
        if (!cue.snapshot.mediaPath) return
        yield* host
          .renderVisualStage({
            stageId: stage.id,
            stageKind: stage.kind,
            title: ("title" in stage && stage.title) || stage.id,
            mediaPath: cue.snapshot.mediaPath,
            highlightIds: cue.snapshot.highlightIds,
            dimOthers: cue.snapshot.dimOthers
          })
          .pipe(Effect.catch(() => Effect.void))
        return
      }
      case "pdf": {
        const anchorSpec = cue.snapshot.anchorId
          ? stage.anchors[cue.snapshot.anchorId]
          : Object.values(stage.anchors)[0]
        yield* host
          .showPdfAnchor({
            pdfPath: stage.path,
            page: anchorSpec?.page ?? 1,
            ...(anchorSpec?.bbox !== undefined ? { bbox: anchorSpec.bbox } : {}),
            ...(anchorSpec?.searchText !== undefined ? { searchText: anchorSpec.searchText } : {}),
            ...(stage.orgRemark !== undefined ? { orgRemark: stage.orgRemark } : {}),
            infocastLink
          })
          .pipe(Effect.catch(() => Effect.void))
        return
      }
      case "canvas": {
        const htmlPath = cue.snapshot.mediaPath ?? stage.htmlPath
        yield* host
          .renderCanvasStage({
            stageId: stage.id,
            title: stage.title ?? stage.id,
            ...(htmlPath !== undefined ? { htmlPath } : {}),
            ...(stage.fallbackText !== undefined ? { fallbackText: stage.fallbackText } : {}),
            cueId: cue.id
          })
          .pipe(Effect.catch(() => Effect.void))
        return
      }
      case "video":
        // Video clips are launched by PlaybackEngine via MpvPlayer.playVideoClip
        return
    }
    void course
  })
