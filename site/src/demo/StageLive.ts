// The stage's moving parts at time `t`: the menu bar, the app window, the terminal, the ink, the
// captions, the keys, the island, the ripples, the visitor's strokes and the cursor. It tells the demo
// where the broken card sits. `tuned` changes when a motion knob moves on the dev server.
import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Anchors, Mode, UserStroke } from "../domain/Demo.ts"
import { MacWindow, PhoneMirror } from "./apps"
import { AttachInkSheen, MeasureAnchors } from "./DemoMounts"
import { INK_SHADOW, inkPath } from "./ink"
import { motion } from "./motion"
import { AGENT, cursorAt, INK, scriptFor, STAGE, T } from "./script"
import { Caption, Cursor, EdgeGlow, fixState, Ink, Island, Keys, MenuBar, phoneLive, Ripples, terminalActive } from "./stage"
import { Terminal } from "./terminal"

const UserInk = <M>(h: Html.H<M>, _key: "user-ink", user: ReadonlyArray<UserStroke>) =>
  h.svg
    .class("ink")
    .attr("viewBox", `0 0 ${STAGE.w} ${STAGE.h}`)
    .style({ filter: INK_SHADOW.filter })
    .children(user.map((s, i) => h.lazy(StrokePath, s, i)))

const StrokePath = <M>(h: Html.H<M>, s: UserStroke, i: number) =>
  h.path.key(String(i)).attr("d", inkPath(s.points, 4.5, 0.5) || undefined).attr("fill", INK)

export const StageLiveMessage = UiSchema.TaggedEnum({
  MeasuredAnchors: { anchors: Anchors },
})

export const StageLiveEvents = UiSchema.TaggedEnum({
  MeasuredAnchors: { anchors: Anchors },
})

export const StageLive = Html.component({
  name: "StageLive",
  props: Schema.Struct({
    t: Schema.Number,
    mode: Mode,
    anchors: Schema.NullOr(Anchors),
    user: Schema.Array(UserStroke),
    tuned: Schema.Number,
  }),
  model: Schema.Null,
  message: StageLiveMessage,
  events: StageLiveEvents,
}).make({
  init: () => null,
  update: {
    MeasuredAnchors: ($, { anchors }) => $.emit(StageLiveEvents.MeasuredAnchors({ anchors })),
  },
  view: (h) => {
    const { t, mode, anchors, user } = h.props
    const script = scriptFor(mode, anchors)
    const look = motion()
    const fix = fixState(t)
    const cursor = script ? cursorAt(script, t) : null
    const overTerminal =
      !!cursor && cursor.at[0] > AGENT.x && cursor.at[0] < AGENT.x + AGENT.w && cursor.at[1] > AGENT.y + 28 && cursor.at[1] < AGENT.y + AGENT.h
    return h.div
      .class("stage-live")
      .onMount(MeasureAnchors({ mode, broken: t < T.fix[0] }).pipe(Mount.map((anchors) => StageLiveMessage.MeasuredAnchors({ anchors }))))
      .children(
        MenuBar(h, t),
        mode === "mac" ? MacWindow(h, fix, look.sheen, terminalActive(t)) : PhoneMirror(h, fix, look.sheen, phoneLive(t)),
        script && Terminal(h, t, mode, script),
        EdgeGlow(h, t),
        script && Ink(h, t, script),
        script && Caption(h, t, script),
        Keys(h, t, mode),
        Island(h, t, mode),
        script && Ripples(h, t, script),
        user.length > 0 && h.lazy(UserInk, "user-ink", user),
        h.canvas
          .class("stage-gpu-canvas")
          .attr("aria-hidden", "true")
          .onMount(AttachInkSheen({ t, intensity: look.inkSheen, script })),
        cursor && Cursor(h, cursor, overTerminal && t >= T.promptClick - 400 && t < T.paste + 120),
      )
  },
})
