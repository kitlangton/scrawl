// The 3D brush's work on its box: three.js, its frame loop and its drag all live in engine.ts.
import { Mount } from "@effect/ui"
import { Effect, Queue, Stream } from "effect"
import { startBrush } from "./engine"

/**
 * Starts the 3D brush in its box, and stops it and frees the GPU when the box goes. Ends with
 * "failed" at once when the browser has no WebGL.
 */
export const AttachBrush = Mount.makeStream("AttachBrush", {}, (node: HTMLElement) =>
  Stream.callback<"failed">(
    Effect.fnUntraced(function* (queue) {
      const [flat, live] = Array.from(node.children)
      if (!(flat instanceof HTMLElement) || !(live instanceof HTMLElement)) return Queue.offerUnsafe(queue, "failed")
      const stop = yield* Effect.acquireRelease(
        Effect.sync(() => startBrush({ host: node, flat, live, glow: live.firstElementChild instanceof HTMLElement ? live.firstElementChild : null })),
        (stop) => Effect.sync(() => stop?.()),
      )
      if (stop === null) Queue.offerUnsafe(queue, "failed")
    }),
  ),
)
