// The page: the hero with its 3D brush and download, the stage demo, the iPhone and "How it works"
// sections, the controls and the install commands.
import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { BrushFallback } from "./brush/paths"
import { Demo } from "./demo/Demo"
import { Download, downloadHref } from "./Download"
import { sectionsWanted, wantSections } from "./idle"
import { DetectPlatform, WaitForLoad } from "./mounts"
import { Platform } from "./platform"

// three.js is in the brush's own chunk, loaded once the page is idle.
const Brush3D = Component.lazy("Brush3D", () => import("./brush/Brush3D").then((module) => module.Brush3D))

// The sections below the demo load from chunks of their own, so the first load parses and hydrates
// only the hero and the demo. They keep their prerendered markup while their chunks load, which
// starts once the page is idle, or sooner when a pointer or focus reaches a nav link to a section.
const IPhone = Component.lazy("IPhone", () => sectionsWanted().then(() => import("./IPhone")).then((module) => module.IPhone))
const HowItWorks = Component.lazy("HowItWorks", () => sectionsWanted().then(() => import("./how/HowItWorks")).then((module) => module.HowItWorks))
const Install = Component.lazy("Install", () => sectionsWanted().then(() => import("./Install")).then((module) => module.Install))

const REPO = "https://github.com/kitlangton/scrawl"

const CONTROLS: ReadonlyArray<readonly [ReadonlyArray<string>, string]> = [
  [["⌥", "⇧", "S"], "Start or finish"],
  [["⇧"], "Hold and drag to draw"],
  [["⇧", "click"], "Drop a numbered pin"],
  [["⌘", "Z"], "Undo"],
  [["esc"], "Cancel"],
  [["⌥", "⇧", "V"], "Paste the latest capture"],
  [["M"], "Flag a moment on iPhone"],
]

export const AppMessage = UiSchema.TaggedEnum({
  CompletedWaitForLoad: {},
  DetectedPlatform: { platform: Platform, canShare: Schema.Boolean },
  PointedAtSectionLink: {},
  CompletedLoadSections: {},
})

/** Starts loading the sections below the demo now, for a visitor about to jump to one. */
const LoadSections = Command.make("LoadSections", {}, () =>
  Effect.sync(() => {
    wantSections()
    return AppMessage.CompletedLoadSections()
  }),
)

const SectionLink = <M>(h: Html.H<M>, href: string, label: string, intent: M) =>
  h.a.attr("href", href).on("pointerenter", intent).on("focus", intent).children(label)

export const App = Html.component({
  name: "App",
  model: Schema.Struct({ brush: Schema.Boolean, platform: Platform, canShare: Schema.Boolean }),
  message: AppMessage,
}).make({
  // The prerendered page shows the Mac download; the visitor's platform replaces it once the page runs.
  init: () => ({ brush: false, platform: { kind: "mac" }, canShare: false }),
  update: {
    CompletedWaitForLoad: ($) => $.evolve({ brush: true }),
    DetectedPlatform: ($, { platform, canShare }) => $.evolve({ platform, canShare }),
    PointedAtSectionLink: ($) => $.run(LoadSections.make()),
    CompletedLoadSections: ($) => $.model,
  },
  view: (h, model) => {
    const { platform, canShare } = model
    return h.div.class("page").style({ display: "contents" }).children(
      h.header
        .class("nav")
        .onMount(DetectPlatform().pipe(Mount.map((d) => AppMessage.DetectedPlatform({ platform: d.platform, canShare: d.canShare }))))
        .children(
          h.a.class("brand").attr("href", "#").children(
            h.img.attrs({ src: "/app-icon-64.png", width: "26", height: "26", decoding: "async", alt: "" }),
            "Scrawl",
          ),
          h.nav(
            SectionLink(h, "#iphone", "iPhone", AppMessage.PointedAtSectionLink()),
            SectionLink(h, "#how", "How it works", AppMessage.PointedAtSectionLink()),
            SectionLink(h, "#install", "Install", AppMessage.PointedAtSectionLink()),
            h.a.attr("href", REPO).children("GitHub"),
            h.a.class("nav-dl").attr("href", downloadHref(platform)).children("Download"),
          ),
        ),
      h.main(
        h.section
          .class("hero")
          .onMount(WaitForLoad({ near: false }).pipe(Mount.map(() => AppMessage.CompletedWaitForLoad())))
          .children(
            model.brush ? Brush3D(h, { fallback: () => BrushFallback(h) }) : BrushFallback(h),
            h.h1("Show an agent the problem."),
            h.p.class("lede").children("Press ", h.kbd("⌥"), h.kbd("⇧"), h.kbd("S"), ", talk, click, and draw. Paste the result into your agent."),
            Download(h, { key: "hero", props: { platform, canShare, brew: true } }),
          ),
        h.section.class("demo-section").children(Demo(h, {})),
        IPhone(h, {}),
        HowItWorks(h, {}),
        h.section.class("split").children(
          h.div(h.h2("Controls")),
          h.ul.class("shortcuts").children(
            CONTROLS.map(([keys, label]) =>
              h.li.key(label).children(h.span.class("combo").children(keys.map((k) => h.kbd.key(k).children(k))), h.span(label)),
            ),
          ),
        ),
        Install(h, { props: { platform, canShare } }),
      ),
      h.footer.class("foot").children(
        h.img.attrs({ src: "/app-icon-64.png", width: "20", height: "20", decoding: "async", alt: "" }),
        h.span("Scrawl"),
        h.a.attr("href", REPO).children("GitHub"),
      ),
    )
  },
})
