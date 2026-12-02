// One "How it works" diagram: it plays on a loop only while it is on screen, and reduced motion
// shows its settled pose and never moves. Nothing renders in it until the page has loaded and the
// diagram comes near the viewport.
import { Mount, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Schema } from "effect"
import { Anchors } from "../domain/Demo.ts"
import { buildScript, type Script } from "../demo/script"
import { CropDiagram, H, MomentsDiagram, W, WordsDiagram, ZoomDiagram } from "./diagrams"
import { WatchVisual } from "./HowMounts"

export const Diagram = Schema.Literals(["moments", "words", "crop", "zoom"])
export type Diagram = typeof Diagram.Type

export const VisualMessage = UiSchema.TaggedEnum({
  ScaledBox: { scale: Schema.Number },
  ShowedBox: { shown: Schema.Boolean },
  ReachedBox: {},
  ChangedReducedMotion: { reduced: Schema.Boolean },
  TickedFrame: { delta: Schema.Number },
})

const scripts = new WeakMap<Anchors, Script>()
const scriptFor = (anchors: Anchors | null): Script | null => {
  if (anchors === null) return null
  let script = scripts.get(anchors)
  if (script === undefined) scripts.set(anchors, (script = buildScript("mac", anchors)))
  return script
}

const Box = <M>(h: Html.H<M>, diagram: Diagram, t: number, anchors: Anchors | null) => {
  switch (diagram) {
    case "moments":
      return MomentsDiagram(h, t)
    case "words":
      return WordsDiagram(h, t, scriptFor(anchors))
    case "crop":
      return CropDiagram(h, t, scriptFor(anchors))
    case "zoom":
      return ZoomDiagram(h, t)
  }
}

export const Visual = Html.component({
  name: "Visual",
  props: Schema.Struct({
    diagram: Diagram,
    loop: Schema.Number,
    settled: Schema.Number,
    label: Schema.String,
    anchors: Schema.NullOr(Anchors),
  }),
  model: Schema.Struct({ t: Schema.Number, shown: Schema.Boolean, ready: Schema.Boolean, scale: Schema.Number, reduced: Schema.Boolean }),
  message: VisualMessage,
}).make({
  init: () => ({ t: 0, shown: false, ready: false, scale: 0, reduced: false }),
  update: {
    ScaledBox: ($, { scale }) => $.evolve({ scale }),
    ShowedBox: ($, { shown }) => $.evolve({ shown }),
    ReachedBox: ($) => $.evolve({ ready: true }),
    ChangedReducedMotion: ($, { reduced }) => $.evolve({ reduced }),
    TickedFrame: ($, { delta }) => $.evolve({ t: (t) => (t + Math.min(100, Math.max(0, delta))) % $.props.loop }),
  },
  subscriptions: ({ model }) => [
    model.shown && !model.reduced && HtmlSubscription.onAnimationFrame((delta) => VisualMessage.TickedFrame({ delta })),
  ],
  view: (h, model) =>
    h.div
      .class("how-visual")
      .attr("role", "img")
      .attr("aria-label", h.props.label)
      .onMount(
        WatchVisual().pipe(
          Mount.map((e) =>
            e._tag === "Scaled"
              ? VisualMessage.ScaledBox({ scale: e.scale })
              : e._tag === "Shown"
                ? VisualMessage.ShowedBox({ shown: e.shown })
                : e._tag === "Reached"
                  ? VisualMessage.ReachedBox()
                  : VisualMessage.ChangedReducedMotion({ reduced: e.reduced }),
          ),
        ),
      )
      .children(
        h.div
          .class("how-box")
          .style({ width: `${W}px`, height: `${H}px`, transform: `scale(${model.scale})` })
          .attr("aria-hidden", "true")
          .attr("inert", "")
          .children(model.ready && Box(h, h.props.diagram, model.reduced ? h.props.settled : model.t, h.props.anchors)),
      ),
})
