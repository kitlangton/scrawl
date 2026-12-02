import { Story } from "@effect/ui/testing"
import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { StageLive, StageLiveEvents, StageLiveMessage } from "./StageLive"

const rect = { x: 1, y: 2, w: 3, h: 4 }
const anchors = { badge: rect, actions: rect, title: rect }

describe("StageLive", () => {
  it.effect("story: a measurement of the broken card reaches the demo", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(StageLive, { t: 0, mode: "mac", anchors: null, user: [], tuned: 0 })
      s.send(StageLiveMessage.MeasuredAnchors({ anchors })).emitted(StageLiveEvents.MeasuredAnchors({ anchors }))
    }),
  )
})
