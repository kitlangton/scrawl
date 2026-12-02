import { Locator, Scene } from "@effect/ui/testing"
import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { IPhone } from "./IPhone"

describe("IPhone", () => {
  it.effect("scene: shows both ways to capture an iPhone", () =>
    Effect.gen(function* () {
      const s = yield* Scene.make(IPhone, {})
      s.expect(Locator.text("Plug it into your Mac")).toExist()
      s.expect(Locator.text("Record inside your own app")).toExist()
    }),
  )
})
