import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { CopyMessage, CopyNoDeps as Copy, CopyText, WaitCopied } from "./Copy"

describe("Copy", () => {
  it.effect("story: copies its text and says Copied until the wait ends", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Copy, { text: "brew install x" })
      s.send(CopyMessage.ClickedCopy())
      assert.isTrue(s.model.done)
      assert.deepStrictEqual(s.pending[0]?.command.args, { text: "brew install x" })
      s.resolve(CopyText, Component.noop)
      s.resolve(WaitCopied, CopyMessage.CompletedWaitCopied())
      assert.isFalse(s.model.done)
    }),
  )
})
