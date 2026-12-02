import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { HowItWorks, HowItWorksMessage } from "./HowItWorks"

const rect = { x: 1, y: 2, w: 3, h: 4 }

describe("HowItWorks", () => {
  it.effect("story: the probe renders after load, and its measurement reaches the diagrams", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(HowItWorks, {})
      assert.deepStrictEqual(s.model, { ready: false, anchors: null })
      s.send(HowItWorksMessage.CompletedWaitForLoad())
      s.send(HowItWorksMessage.MeasuredProbe({ anchors: { badge: rect, actions: rect, title: rect } }))
      assert.deepStrictEqual(s.model, { ready: true, anchors: { badge: rect, actions: rect, title: rect } })
    }),
  )
})
