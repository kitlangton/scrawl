// The "How it works" section: four diagrams, two of them drawn on a script measured from a hidden
// copy of the demo's Mac window.
import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { BrokenMacWindow } from "../demo/apps"
import { STAGE } from "../demo/script"
import { Anchors } from "../domain/Demo.ts"
import { WaitForLoad } from "../mounts"
import { MeasureProbe } from "./HowMounts"
import { type Diagram, Visual } from "./Visual"

export const HowItWorksMessage = UiSchema.TaggedEnum({
  CompletedWaitForLoad: {},
  MeasuredProbe: { anchors: Anchors },
})

interface Card {
  readonly diagram: Diagram
  readonly loop: number
  readonly settled: number
  readonly label: string
  readonly title: string
  readonly text: string
}

const CARDS: ReadonlyArray<Card> = [
  {
    diagram: "moments",
    loop: 7600,
    settled: 6000,
    label: "A timeline where drawing, a click and the word “now” each add a frame, and a pause adds none",
    title: "Frames only when something happens",
    text: "Scrawl takes a frame when you draw, click, say “look” or “now”, or the screen changes.",
  },
  {
    diagram: "words",
    loop: 10000,
    settled: 8800,
    label: "Each spoken clause lands beside the keyframe it describes",
    title: "Each frame keeps its words",
    text: "Your speech is transcribed on your computer, and each sentence goes with the frame it was about.",
  },
  {
    diagram: "crop",
    loop: 7400,
    settled: 5000,
    label: "A full-screen recording cropped to the window that was drawn on",
    title: "Cropped to where you worked",
    text: "Record the whole screen, and each frame is cut down to the window you drew or clicked in.",
  },
  {
    diagram: "zoom",
    loop: 7200,
    settled: 4000,
    label: "The agent asks for a dense grid of frames around one moment",
    title: "A closer look when it’s needed",
    text: "The agent can ask for a dense grid of frames around any moment, by time or by a phrase you said.",
  },
]

export const HowItWorks = Html.component({
  name: "HowItWorks",
  model: Schema.Struct({ ready: Schema.Boolean, anchors: Schema.NullOr(Anchors) }),
  message: HowItWorksMessage,
}).make({
  init: () => ({ ready: false, anchors: null }),
  update: {
    CompletedWaitForLoad: ($) => $.evolve({ ready: true }),
    MeasuredProbe: ($, { anchors }) => $.evolve({ anchors }),
  },
  view: (h, model) =>
    h.section
      .attr("id", "how")
      .class("how-section")
      .onMount(WaitForLoad({ near: true }).pipe(Mount.map(() => HowItWorksMessage.CompletedWaitForLoad())))
      .children(
        model.ready &&
          h.div.class("how-probe").attr("aria-hidden", "true").attr("inert", "").children(
            h.div
              .style({ width: `${STAGE.w}px`, height: `${STAGE.h}px` })
              .onMount(MeasureProbe().pipe(Mount.map((anchors) => HowItWorksMessage.MeasuredProbe({ anchors }))))
              .children(BrokenMacWindow(h)),
          ),
        h.h2("How it works"),
        h.div.class("feature-cards").children(
          CARDS.map((card) =>
            h.article.key(card.diagram).class("feature-card").children(
              Visual(h, {
                key: card.diagram,
                props: { diagram: card.diagram, loop: card.loop, settled: card.settled, label: card.label, anchors: model.anchors },
              }),
              h.div.class("feature-copy").children(h.h3(card.title), h.p(card.text)),
            ),
          ),
        ),
      ),
})
