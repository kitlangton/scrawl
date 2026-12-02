import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { BEATS, T } from "./script"
import { DemoNoDeps as Demo, DemoMessage, PlaySound, SyncNarration, WaitPulse } from "./Demo"

type S = Effect.Success<ReturnType<typeof Story.make<typeof Demo>>>

// Resolves the sounds and the narration sync a step issued, oldest first, and returns their names.
const settle = (s: S): Array<string> => {
  const names: Array<string> = []
  for (;;) {
    const next = s.pending.find((p) => p.command.name === "demo/PlaySound" || p.command.name === "demo/SyncNarration")
    if (next === undefined) return names
    names.push(next.command.name)
    if (next.command.name === "demo/PlaySound") s.resolve(PlaySound, Component.noop)
    else s.resolve(SyncNarration, Component.noop)
  }
}

describe("Demo", () => {
  it.effect("story: the play button starts the demo with sound and pulses the sound button", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Demo, {})
      assert.deepStrictEqual([s.model.started, s.model.playing, s.model.t], [false, false, 0])
      s.send(DemoMessage.ClickedPlayOverlay())
      assert.deepStrictEqual(s.pending.find((p) => p.command.name === "demo/PlaySound")?.command.args, {
        stop: false,
        enable: true,
        sound: "start",
        volume: 0.9,
      })
      assert.deepStrictEqual(settle(s), ["demo/PlaySound", "demo/SyncNarration"])
      assert.deepStrictEqual([s.model.started, s.model.playing, s.model.sound, s.model.soundPulse], [true, true, true, true])
      s.resolve(WaitPulse, DemoMessage.CompletedWaitPulse())
      assert.isFalse(s.model.soundPulse)
    }),
  )

  it.effect("story: the clock moves the timeline, and the end stops it", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Demo, {})
      s.send(DemoMessage.ClickedPlayPause())
      settle(s)
      s.resolve(WaitPulse, DemoMessage.CompletedWaitPulse())
      assert.deepStrictEqual(s.subscriptions.includes("RunClock"), true)
      s.send(DemoMessage.Ticked({ t: 1234 }))
      assert.strictEqual(s.model.t, 1234)
      s.send(DemoMessage.ReachedEnd({ t: T.end }))
      assert.deepStrictEqual(settle(s), ["demo/SyncNarration"])
      assert.deepStrictEqual([s.model.playing, s.model.t], [false, T.end])
      assert.isFalse(s.subscriptions.includes("RunClock"))
    }),
  )

  it.effect("story: watching the other mode clears the drawing and starts over", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Demo, {})
      s.send(DemoMessage.StartedStroke({ point: [10, 10, 0.5] }))
      s.send(DemoMessage.EndedStroke())
      s.send(DemoMessage.ReachedEnd({ t: T.end }))
      settle(s)
      s.send(DemoMessage.ClickedWatchOther())
      settle(s)
      assert.deepStrictEqual([s.model.mode, s.model.t, s.model.playing, s.model.user.length], ["iphone", 0, true, 0])
    }),
  )

  it.effect("story: the pen draws a stroke, and ⌘Z takes it back", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Demo, {})
      s.send(DemoMessage.StartedStroke({ point: [10, 10, 0.5] }))
      s.send(DemoMessage.MovedPen({ point: [20, 15, 0.5] }))
      s.send(DemoMessage.MovedPen({ point: [30, 25, 0.5] }))
      s.send(DemoMessage.EndedStroke())
      assert.deepStrictEqual(s.model.user, [{ points: [[10, 10, 0.5], [20, 15, 0.5], [30, 25, 0.5]], done: true }])
      // A move after the pen lifts draws nothing.
      s.send(DemoMessage.MovedPen({ point: [40, 40, 0.5] }))
      assert.strictEqual(s.model.user[0]?.points.length, 3)
      s.send(DemoMessage.PressedStageKey({ key: "z", command: true }))
      assert.deepStrictEqual(s.model.user, [])
    }),
  )

  it.effect("story: arrow keys step through the beats, and the scrubber pauses and seeks", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Demo, {})
      s.send(DemoMessage.PressedStageKey({ key: "ArrowRight", command: false }))
      settle(s)
      assert.strictEqual(s.model.t, BEATS[1]?.t)
      s.send(DemoMessage.PressedStageKey({ key: "ArrowLeft", command: false }))
      settle(s)
      assert.strictEqual(s.model.t, BEATS[0]?.t)
      s.send(DemoMessage.PressedScrubber({ fraction: 0.5 }))
      settle(s)
      assert.deepStrictEqual([s.model.playing, s.model.t], [false, T.end / 2])
      s.send(DemoMessage.DraggedScrubber({ fraction: 2 }))
      settle(s)
      assert.strictEqual(s.model.t, T.end)
    }),
  )

  it.effect("story: muting and unmuting, and holding shift", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Demo, {})
      s.send(DemoMessage.ClickedSound())
      assert.deepStrictEqual(settle(s), ["demo/PlaySound", "demo/SyncNarration"])
      assert.isFalse(s.model.sound)
      s.send(DemoMessage.ClickedSound())
      settle(s)
      s.resolve(WaitPulse, DemoMessage.CompletedWaitPulse())
      assert.isTrue(s.model.sound)
      s.send(DemoMessage.PressedShift())
      assert.isTrue(s.model.shiftDown)
      s.send(DemoMessage.BlurredWindow())
      assert.isFalse(s.model.shiftDown)
    }),
  )

  it.effect("story: the capture hook seeks a paused timeline", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Demo, {})
      s.send(DemoMessage.RequestedSeek({ t: 15000 }))
      settle(s)
      assert.deepStrictEqual([s.model.started, s.model.playing, s.model.t], [true, false, 15000])
      s.send(DemoMessage.RequestedMode({ mode: "iphone" }))
      assert.strictEqual(s.model.mode, "iphone")
    }),
  )
})
