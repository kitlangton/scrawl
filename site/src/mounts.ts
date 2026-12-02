// Mounts the page's sections share: waiting for the page to load, and detecting the platform.
import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { afterLoad, afterLoadNear } from "./idle"
import { type Platform, watchPlatform } from "./platform"

/**
 * Ends once the page has loaded and the main thread is idle, and with `near`, once the element is
 * also within 200 px of the viewport. Optional work waits on it, so it never competes with the
 * first paint.
 */
export const WaitForLoad = Mount.make("WaitForLoad", { args: { near: Schema.Boolean } }, (node: HTMLElement, { near }) =>
  Effect.callback<void>((resume) => {
    const cancel = near ? afterLoadNear(node, () => resume(Effect.void)) : afterLoad(() => resume(Effect.void))
    return Effect.sync(cancel)
  }),
)

export interface Detected {
  readonly platform: Platform
  readonly canShare: boolean
}

/** The visitor's platform: a guess at once, then the client hints' answer when it differs. */
export const DetectPlatform = Mount.makeStream("DetectPlatform", {}, () =>
  Stream.callback<Detected>(
    Effect.fnUntraced(function* (queue) {
      const canShare = typeof navigator.share === "function"
      const send = (platform: Platform) => Queue.offerUnsafe(queue, { platform, canShare })
      yield* Effect.acquireRelease(Effect.sync(() => watchPlatform(send, send)), (cancel) => Effect.sync(cancel))
    }),
  ),
)
