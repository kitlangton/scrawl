// The demo's work on its own elements: the visitor's pen and the scrubber with pointer capture,
// the stage's scale and anchors, the terminal's scroll, the prompt's height, the wet-ink sheen
// and the glass buttons. The pen and the scroll run on every pointer move and every frame, so
// their bodies stay plain DOM code inside one listener; no Effect runs per event.
import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { Anchors, Mode, type PenPoint } from "../domain/Demo.ts"
import { afterLoad, afterLoadNear, onLoaded, sectionsWanted } from "../idle"
import { fillGlassFilter, lensDataUrl, watchPresses } from "./glass"
import { measureAnchors, sameAnchors } from "./measure"
import { type Script, STAGE } from "./script"
import * as sfx from "./sfx"
import { StageLive } from "./StageLiveLazy"

const ScriptArg = Schema.NullOr(Schema.declare((u: unknown): u is Script => typeof u === "object" && u !== null))

const listen = <K extends keyof HTMLElementEventMap>(
  target: HTMLElement,
  type: K,
  handler: (e: HTMLElementEventMap[K]) => void,
  options?: AddEventListenerOptions,
) =>
  Effect.acquireRelease(
    Effect.sync(() => target.addEventListener(type, handler, options)),
    () => Effect.sync(() => target.removeEventListener(type, handler, options)),
  )

/* ---------- the pen ---------- */

export type PenEvent =
  | { readonly _tag: "Started"; readonly point: PenPoint }
  | { readonly _tag: "Moved"; readonly point: PenPoint }
  | { readonly _tag: "Ended" }

/**
 * Draws on the stage: a press with ⇧ held, in draw mode or with a pen starts a stroke, and the
 * stroke follows the pointer, captured, until it lifts. Points are in stage units, with the pen's
 * pressure. The marker voice follows the pen's speed.
 */
export const TrackPen = Mount.makeStream("TrackPen", { args: { drawMode: Schema.Boolean } }, (node: HTMLElement, args, changes) =>
  Stream.callback<PenEvent>(
    Effect.fnUntraced(function* (queue) {
      let drawMode = args.drawMode
      yield* Stream.runForEach(changes, (next) => Effect.sync(() => void (drawMode = next.drawMode))).pipe(Effect.forkScoped)
      let pen: { x: number; y: number; at: number; speed: number; scale: number } | null = null
      const toStage = (e: PointerEvent): PenPoint => {
        const r = (node.querySelector(".stage") ?? node).getBoundingClientRect()
        const scale = r.width / STAGE.w || 1
        return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale, e.pointerType === "pen" ? e.pressure : 0.5]
      }
      yield* listen(node, "pointerdown", (e) => {
        if (!(e.shiftKey || drawMode || e.pointerType === "pen")) return
        // The overlay buttons take their own presses.
        if ((e.target as Element | null)?.closest?.("button")) return
        e.preventDefault()
        node.setPointerCapture?.(e.pointerId)
        sfx.unlock()
        const scale = (node.querySelector(".stage") ?? node).getBoundingClientRect().width / STAGE.w || 1
        pen = { x: e.clientX, y: e.clientY, at: e.timeStamp, speed: 0, scale }
        Queue.offerUnsafe(queue, { _tag: "Started", point: toStage(e) })
      })
      yield* listen(node, "pointermove", (e) => {
        const p = pen
        if (!p) return
        const dt = Math.max(1, e.timeStamp - p.at)
        const v = Math.hypot(e.clientX - p.x, e.clientY - p.y) / p.scale / dt
        const speed = p.speed + (v - p.speed) * 0.35
        pen = { ...p, x: e.clientX, y: e.clientY, at: e.timeStamp, speed }
        sfx.scribble("user", "marker", speed / 0.9)
        Queue.offerUnsafe(queue, { _tag: "Moved", point: toStage(e) })
      })
      const lift = () => {
        if (!pen) return
        sfx.scribbleStop("user")
        pen = null
        Queue.offerUnsafe(queue, { _tag: "Ended" })
      }
      yield* listen(node, "pointerup", lift)
      yield* listen(node, "pointercancel", lift)
    }),
  ),
)

/* ---------- the scrubber ---------- */

export interface Scrub {
  readonly first: boolean
  readonly fraction: number
}

/** Seeks along the track: a press, then each move while the pointer is captured. */
export const TrackScrub = Mount.makeStream("TrackScrub", {}, (node: HTMLElement) =>
  Stream.callback<Scrub>(
    Effect.fnUntraced(function* (queue) {
      let scrubbing = false
      const at = (e: PointerEvent) => {
        const r = node.getBoundingClientRect()
        return (e.clientX - r.left) / r.width
      }
      yield* listen(node, "pointerdown", (e) => {
        scrubbing = true
        node.setPointerCapture?.(e.pointerId)
        Queue.offerUnsafe(queue, { first: true, fraction: at(e) })
      })
      yield* listen(node, "pointermove", (e) => {
        if (scrubbing) Queue.offerUnsafe(queue, { first: false, fraction: at(e) })
      })
      const stop = () => void (scrubbing = false)
      yield* listen(node, "pointerup", stop)
      yield* listen(node, "pointercancel", stop)
      yield* listen(node, "lostpointercapture", stop)
    }),
  ),
)

/* ---------- the stage ---------- */

export type StageEvent = { readonly _tag: "Scaled"; readonly scale: number } | { readonly _tag: "Reached" }

/**
 * Follows the stage: its scale to the width of the box around it, and the first time it comes
 * near the viewport after load.
 */
export const MeasureStage = Mount.makeStream("MeasureStage", {}, (node: HTMLElement) =>
  Stream.callback<StageEvent>(
    Effect.fnUntraced(function* (queue) {
      const wrap = node.parentElement ?? node
      const scale = (width: number) => {
        if (width > 0) Queue.offerUnsafe(queue, { _tag: "Scaled", scale: width / STAGE.w })
      }
      scale(wrap.clientWidth)
      const ro = new ResizeObserver(([entry]) => scale(entry?.contentRect.width ?? 0))
      yield* Effect.acquireRelease(
        Effect.sync(() => ro.observe(wrap)),
        () => Effect.sync(() => ro.disconnect()),
      )
      yield* Effect.acquireRelease(
        Effect.sync(() => afterLoadNear(wrap, () => Queue.offerUnsafe(queue, { _tag: "Reached" }))),
        (cancel) => Effect.sync(cancel),
      )
    }),
  ),
)

/**
 * Where the broken card's badge, button row and title sit on the stage, measured on the stage's
 * live layer once it has rendered. The strokes target the broken layout, so it measures only while
 * nothing has been fixed.
 */
export const MeasureAnchors = Mount.makeStream(
  "MeasureAnchors",
  { args: { mode: Mode, broken: Schema.Boolean } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<Anchors>(
      Effect.fnUntraced(function* (queue) {
        const stage = node.parentElement ?? node
        let current = args
        let last: Anchors | null = null
        const measure = () => {
          if (!current.broken) return
          const badge = node.querySelector(".badge")
          const actions = node.querySelector(".actions")
          const title = node.querySelector(".card-title")
          if (!badge || !actions || !title) return
          const next = measureAnchors(stage, badge, actions, title)
          if (last && sameAnchors(last, next)) return
          last = next
          Queue.offerUnsafe(queue, next)
        }
        measure()
        void document.fonts?.ready.then(measure)
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            current = next
            measure()
            void document.fonts?.ready.then(measure)
          }),
        ).pipe(Effect.forkScoped)
      }),
    ),
)

/* ---------- the terminal ---------- */

/**
 * Sticky-bottom scrolling of the terminal session on a critically damped spring stepped by the
 * demo clock: the content starts at the top and glides up as it overflows, keeping its velocity
 * when a new block retargets it mid-glide. A seek (a backward or large step) lands at once.
 */
export const FollowScroll = Mount.makeStream("FollowScroll", { args: { t: Schema.Number, ms: Schema.Number } }, (node: HTMLElement, _args, changes) =>
  Stream.callback<never>(
    Effect.fnUntraced(function* () {
    const s = { x: 0, v: 0, t: 0, el: null as HTMLElement | null }
    const step = ({ t, ms }: { readonly t: number; readonly ms: number }) => {
      const view = node.querySelector<HTMLElement>(".ts-view")
      const content = node.querySelector<HTMLElement>(".ts-content")
      if (!view || !content) {
        s.el = null
        return
      }
      const target = Math.min(0, view.clientHeight - content.offsetHeight)
      const dt = (t - s.t) / 1000
      if (s.el !== content || dt < 0 || dt > 0.25 || ms <= 0) {
        s.x = target
        s.v = 0
      } else if (dt > 0) {
        const w = (2 * Math.PI) / (ms / 1000)
        const x0 = s.x - target
        const decay = Math.exp(-w * dt)
        const a = s.v + w * x0
        s.x = target + (x0 + a * dt) * decay
        s.v = (s.v - w * a * dt) * decay
        if (Math.abs(s.x - target) < 0.01 && Math.abs(s.v) < 0.5) {
          s.x = target
          s.v = 0
        }
      }
      s.t = t
      s.el = content
      content.style.transform = `translate3d(0, ${s.x.toFixed(2)}px, 0)`
    }
    yield* Stream.runForEach(changes, (next) => Effect.sync(() => step(next))).pipe(Effect.forkScoped)
    }),
  ),
)

/** Eases the element's height to its content's whenever `watch` changes. */
export const FitHeight = Mount.makeStream("FitHeight", { args: { watch: Schema.Boolean } }, (node: HTMLElement, _args, changes) =>
  Stream.callback<never>(
    Effect.fnUntraced(function* () {
    yield* Stream.runForEach(changes, () =>
      Effect.sync(() => {
        const inner = node.firstElementChild
        if (inner instanceof HTMLElement) node.style.height = `${inner.offsetHeight}px`
      }),
    ).pipe(Effect.forkScoped)
    }),
  ),
)

/* ---------- the wet-ink sheen ---------- */

/**
 * Draws the wet-ink sheen over the scripted strokes. Its code loads after the page, and only on a
 * screen wide enough for the sheen to show.
 */
export const AttachInkSheen = Mount.makeStream(
  "AttachInkSheen",
  { args: { t: Schema.Number, intensity: Schema.Number, script: ScriptArg } },
  (node: HTMLCanvasElement, _args, changes) =>
    Stream.callback<never>(
      Effect.fnUntraced(function* () {
      const stage = node.closest<HTMLElement>(".stage")
      if (window.innerWidth < 700 || stage === null) {
        node.hidden = true
        return
      }
      const sheen = yield* Effect.callback<Awaited<ReturnType<typeof import("./gpu-fx").createInkSheen>>>((resume) => {
        let live = true
        const cancel = afterLoad(() => {
          void import("./gpu-fx")
            .then(({ createInkSheen }) => createInkSheen(node, stage))
            .then((made) => {
              if (live) resume(Effect.succeed(made))
              else made?.dispose()
            }, () => live && resume(Effect.succeed(null)))
        })
        return Effect.sync(() => {
          live = false
          cancel()
        })
      })
      if (sheen === null) return
      yield* Effect.addFinalizer(() => Effect.sync(() => sheen.dispose()))
      yield* Stream.runForEach(changes, ({ t, intensity, script }) => Effect.sync(() => sheen.draw(t, script, intensity))).pipe(Effect.forkScoped)
    }),
    ),
)

/* ---------- the demo as a whole ---------- */

/**
 * Readies the demo: the glass lens just after the load event (null where the browser can't use it),
 * the pressed look of the glass buttons, and the audio. A press on one of the demo's controls unlocks WebAudio inside the
 * gesture, as Safari needs, and the narration preloads once the page is idle.
 */
export const PrepareDemo = Mount.makeStream("PrepareDemo", {}, (node: HTMLElement) =>
  Stream.callback<string | null>(
    Effect.fnUntraced(function* (queue) {
      // The lens is drawn on a canvas, so it waits for the load event and stays off the first load.
      yield* Effect.acquireRelease(
        Effect.sync(() => onLoaded(() => Queue.offerUnsafe(queue, lensDataUrl()))),
        (cancel) => Effect.sync(cancel),
      )
      yield* Effect.acquireRelease(Effect.sync(watchPresses), (detach) => Effect.sync(detach))
      const unlock = (e: PointerEvent | MouseEvent) => {
        const target = e.target as Element | null
        if (target?.closest?.("button") || e.shiftKey || ("pointerType" in e && e.pointerType === "pen")) sfx.unlock()
      }
      yield* listen(node, "pointerdown", unlock, { capture: true })
      yield* listen(node, "click", unlock, { capture: true })
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          // The stage's chunk loads with the page's other sections, ahead of the brush's larger chunk.
          void sectionsWanted().then(() => StageLive.preload())
          return afterLoad(() => sfx.preloadNarration())
        }),
        (cancel) =>
          Effect.sync(() => {
            cancel()
            sfx.stopNarration()
          }),
      )
    }),
  ),
)

/** Fills the glass buttons' SVG filter: its primitives have no builders, so they are built here. */
export const FillGlassFilter = Mount.makeStream("FillGlassFilter", { args: { lens: Schema.String } }, (node: SVGSVGElement, { lens }) =>
  Stream.callback<never>(() => Effect.acquireRelease(Effect.sync(() => fillGlassFilter(node, lens)), (remove) => Effect.sync(remove))),
)
