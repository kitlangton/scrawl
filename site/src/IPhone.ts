// The iPhone section: mirroring a cabled iPhone, and ScrawlKit inside an iOS app.
import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

const Screen = <M, C extends View.Children<M>>(h: Html.H<M>, children: C) =>
  h.div.class("ip-bezel").children(
    h.div.class("ip-screen").children(
      h.div.class("ip-status").children(h.b("9:41"), h.span.class("ip-island"), h.span.class("ip-batt")),
      h.div.class("ip-nav").children("Deploys"),
      h.div.class("ip-card").children(
        h.div.class("ip-head").children(h.i.class("ip-title"), h.span.class("ip-live").children(h.i, "Live")),
        [0.72, 0.58, 0.66, 0.5].map((w, i) =>
          h.div.key(String(i)).class("ip-row").children(h.i.style({ width: `${w * 100}%` }), h.em.class(i === 1 && "fail")),
        ),
      ),
      h.div.class("ip-rows").children([0.8, 0.62, 0.7].map((w, i) => h.i.key(String(i)).style({ width: `${w * 100}%` }))),
      h.div.class("ip-bar").children(h.span("Checkout")),
      children,
    ),
  )

const MirrorVisual = <M>(h: Html.H<M>) =>
  h.div.class("ip-visual").attr("aria-hidden", "true").children(
    h.div.class("ip-stack").children(
      Screen(h, [
        h.svg.class("ip-ink").attr("viewBox", "0 0 160 330").attr("aria-hidden", "true").children(
          h.path.attr("d", "M84 70c-18-12-62-10-66 6-4 17 46 22 76 18 26-3 40-14 28-24-11-9-39-10-58-6"),
          h.path.attr("d", "M144 236c8 30 2 52-20 66M124 302l11-2M124 302l3-11"),
        ),
        h.span.class("ip-pin").style({ left: "77%", top: "16%" }).children("1"),
        h.span.class("ip-pin").style({ left: "88%", top: "70%" }).children("2"),
      ]),
      h.span.class("ip-rec").children(h.i, "REC"),
    ),
  )

const ScrawlKitVisual = <M>(h: Html.H<M>) =>
  h.div.class("ip-visual").attr("aria-hidden", "true").children(
    h.div.class("ip-stack").children(
      Screen(h, [
        h.svg.class("ip-touch").attr("viewBox", "0 0 160 330").attr("aria-hidden", "true").children(
          h.defs(
            h.linearGradient.attrs({ id: "ip-trail", x1: "0", y1: "1", x2: "0", y2: "0" }).children(
              h.stop.attrs({ offset: "0", "stop-color": "#0a84ff", "stop-opacity": "0" }),
              h.stop.attrs({ offset: "1", "stop-color": "#0a84ff", "stop-opacity": "0.9" }),
            ),
          ),
          h.circle.attrs({ cx: "104", cy: "122", r: "8", class: "ip-tap" }),
          h.circle.attrs({ cx: "104", cy: "122", r: "16", class: "ip-ring" }),
          h.circle.attrs({ cx: "104", cy: "122", r: "25", class: "ip-ring faint" }),
          h.path.attrs({ d: "M54 262C58 226 60 200 66 168", stroke: "url(#ip-trail)", "stroke-width": "9", "stroke-linecap": "round", fill: "none" }),
          h.circle.attrs({ cx: "66", cy: "168", r: "7", class: "ip-tap" }),
          h.circle.attrs({ cx: "118", cy: "300", r: "7", class: "ip-tap" }),
          h.circle.attrs({ cx: "118", cy: "300", r: "15", class: "ip-ring long" }),
        ),
      ]),
    ),
  )

// A component, so the page can load it from a chunk of its own.
export const IPhone = Html.component({
  name: "IPhone",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.section.attr("id", "iphone").class("iphone-section").children(
      h.h2("iPhone"),
      h.div.class("feature-cards").children(
        h.article.class("feature-card").children(
          MirrorVisual(h),
          h.div.class("feature-copy").children(
            h.h3("Plug it into your Mac"),
            h.p("Your iPhone’s screen appears in a window on the Mac, and you talk and draw over it as it records."),
          ),
        ),
        h.article.class("feature-card").children(
          ScrawlKitVisual(h),
          h.div.class("feature-copy").children(
            h.h3("Record inside your own app"),
            h.p("Add ScrawlKit to your iOS app to record on the phone itself, with every tap and swipe drawn on the frames."),
          ),
        ),
      ),
    ),
})
