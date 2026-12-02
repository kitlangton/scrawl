import { Locator, Scene } from "@effect/ui/testing"
import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Install } from "./Install"
import { BREW } from "./release"

describe("Install", () => {
  it.effect("scene: shows the Homebrew command and each Terminal step", () =>
    Effect.gen(function* () {
      const s = yield* Scene.make(Install, { platform: { kind: "mac" }, canShare: false })
      s.expect(Locator.text(`$ ${BREW}`)).toExist()
      s.expect(Locator.text("$ open /Applications/Scrawl.app")).toExist()
    }),
  )
})
