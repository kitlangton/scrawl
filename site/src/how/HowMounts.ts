// The "How it works" section's work on its elements: each diagram's box, and the hidden copy of
// the Mac window the diagrams' strokes are measured on.
import { Mount } from "@effect/ui"
import { Effect, Queue, Stream } from "effect"
import type { Anchors } from "../domain/Demo.ts"
import { measureAnchors } from "../demo/measure"
import { afterLoadNear } from "../idle"
import { W } from "./diagrams"

export type VisualEvent =
  | { readonly _tag: "Scaled"; readonly scale: number }
  | { readonly _tag: "Shown"; readonly shown: boolean }
  | { readonly _tag: "Reached" }
  | { readonly _tag: "Reduced"; readonly reduced: boolean }

/**
 * Follows a diagram's box: its scale to the box's width, whether at least a third of it shows in
 * a visible tab, the first time it comes near the viewport after load, and reduced motion.
 */
export const WatchVisual = Mount.makeStream("WatchVisual", {}, (node: HTMLElement) =>
  Stream.callback<VisualEvent>(
    Effect.fnUntraced(function* (queue) {
      const send = (e: VisualEvent) => Queue.offerUnsafe(queue, e)
      const measure = () => send({ _tag: "Scaled", scale: node.clientWidth / W })
      measure()
      const ro = new ResizeObserver(measure)
      let visible = false
      const update = () => send({ _tag: "Shown", shown: visible && !document.hidden })
      const io = new IntersectionObserver(
        ([entry]) => {
          visible = entry?.isIntersecting ?? false
          update()
        },
        { threshold: 0.35 },
      )
      const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)")
      const reduced = () => send({ _tag: "Reduced", reduced: !!mq?.matches })
      reduced()
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          ro.observe(node)
          io.observe(node)
          document.addEventListener("visibilitychange", update)
          mq?.addEventListener("change", reduced)
          return afterLoadNear(node, () => send({ _tag: "Reached" }))
        }),
        (cancel) =>
          Effect.sync(() => {
            cancel()
            ro.disconnect()
            io.disconnect()
            document.removeEventListener("visibilitychange", update)
            mq?.removeEventListener("change", reduced)
          }),
      )
    }),
  ),
)

/** Measures where the hidden Mac window's badge, button row and title sit, once fonts load too. */
export const MeasureProbe = Mount.makeStream("MeasureProbe", {}, (node: HTMLElement) =>
  Stream.callback<Anchors>(
    Effect.fnUntraced(function* (queue) {
      const measure = () => {
        const badge = node.querySelector(".badge")
        const actions = node.querySelector(".actions")
        const title = node.querySelector(".card-title")
        if (badge && actions && title) Queue.offerUnsafe(queue, measureAnchors(node, badge, actions, title))
      }
      measure()
      yield* Effect.sync(() => void document.fonts?.ready.then(measure))
    }),
  ),
)
