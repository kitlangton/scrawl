import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Visual, VisualMessage } from "./Visual"

const props = { diagram: "zoom", loop: 1000, settled: 400, label: "A diagram", anchors: null } as const

describe("Visual", () => {
  it.effect("story: plays on a loop only while it shows, with each frame capped at 100 ms", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Visual, props)
      assert.deepStrictEqual(s.subscriptions, [])
      s.send(VisualMessage.ShowedBox({ shown: true }))
      assert.deepStrictEqual(s.subscriptions, ["@effect/ui/html/animationFrame"])
      s.send(VisualMessage.TickedFrame({ delta: 60 }))
      s.send(VisualMessage.TickedFrame({ delta: 5000 }))
      assert.strictEqual(s.model.t, 160)
      for (let i = 0; i < 9; i++) s.send(VisualMessage.TickedFrame({ delta: 100 }))
      assert.strictEqual(s.model.t, 60)
      s.send(VisualMessage.ShowedBox({ shown: false }))
      assert.deepStrictEqual(s.subscriptions, [])
    }),
  )

  it.effect("story: reduced motion stops the loop", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Visual, props)
      s.send(VisualMessage.ShowedBox({ shown: true }))
      s.send(VisualMessage.ChangedReducedMotion({ reduced: true }))
      assert.deepStrictEqual(s.subscriptions, [])
      s.send(VisualMessage.ScaledBox({ scale: 0.75 }))
      s.send(VisualMessage.ReachedBox())
      assert.deepStrictEqual([s.model.scale, s.model.ready], [0.75, true])
    }),
  )
})
