import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { App, AppMessage } from "./App"

describe("App", () => {
  it.effect("story: the page starts on the Mac download, then takes the detected platform and the brush", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(App, {})
      assert.deepStrictEqual(s.model, { brush: false, platform: { kind: "mac" }, canShare: false })
      s.send(AppMessage.DetectedPlatform({ platform: { kind: "windows" }, canShare: false }))
      s.send(AppMessage.CompletedWaitForLoad())
      assert.deepStrictEqual(s.model, { brush: true, platform: { kind: "windows" }, canShare: false })
    }),
  )
})
