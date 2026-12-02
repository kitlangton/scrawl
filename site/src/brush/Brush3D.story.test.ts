import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Brush3D, Brush3DMessage } from "./Brush3D"

describe("Brush3D", () => {
  it.effect("story: without WebGL the flat icon stays", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Brush3D, {})
      assert.isFalse(s.model.failed)
      s.send(Brush3DMessage.FailedAttachBrush())
      assert.isTrue(s.model.failed)
    }),
  )
})
