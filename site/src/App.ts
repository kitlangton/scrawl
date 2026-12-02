// The page: the hero with its 3D brush and download, the stage demo, the iPhone and "How it works"
// sections, the controls and the install commands.
import { Component, Mount, UiSchema, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { BrushFallback } from "./brush/paths"
import { Copy } from "./Copy"
import { Demo } from "./demo/Demo"
import { Download, downloadHref } from "./Download"
import { HowItWorks } from "./how/HowItWorks"
import { IPhoneSection } from "./IPhone"
import { DetectPlatform, WaitForLoad } from "./mounts"
import { Platform } from "./platform"
import { BREW, MAC_ZIP, SKILL } from "./release"

// three.js is in the brush's own chunk, loaded once the page is idle.
const Brush3D = Component.lazy("Brush3D", () => import("./brush/Brush3D").then((module) => module.Brush3D))

const REPO = "https://github.com/kitlangton/scrawl"
const ZIP = `https://scrawl.kitlangton.com${MAC_ZIP}`

const INSTALL = `curl -LO ${ZIP}
unzip Scrawl-latest-arm64.zip -d /Applications
open /Applications/Scrawl.app`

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
})

const CodeBlock = <M, C extends View.Input<M>>(h: Html.H<M>, title: string, copy: C) =>
  h.div.class("code-block").children(h.div.class("code-head").children(h.span(title), copy))

const Prompt = <M>(h: Html.H<M>, line: string) => h.div.children(h.span.class("dim").children("$ "), line)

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
            h.a.attr("href", "#iphone").children("iPhone"),
            h.a.attr("href", "#how").children("How it works"),
            h.a.attr("href", "#install").children("Install"),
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
        IPhoneSection(h),
        HowItWorks(h, {}),
        h.section.class("split").children(
          h.div(h.h2("Controls")),
          h.ul.class("shortcuts").children(
            CONTROLS.map(([keys, label]) =>
              h.li.key(label).children(h.span.class("combo").children(keys.map((k) => h.kbd.key(k).children(k))), h.span(label)),
            ),
          ),
        ),
        h.section.attr("id", "install").class("split").children(
          h.div(h.h2("Install"), Download(h, { key: "install", props: { platform, canShare, brew: false } })),
          h.div.class("code-blocks").children(
            CodeBlock(h, "Homebrew", Copy(h, { key: "brew", props: { text: BREW } })).children(h.pre(Prompt(h, BREW))),
            CodeBlock(h, "Terminal", Copy(h, { key: "terminal", props: { text: INSTALL } })).children(
              h.pre(INSTALL.split("\n").map((l) => Prompt(h, l).key(l))),
            ),
            CodeBlock(h, "For agents", Copy(h, { key: "agents", props: { text: SKILL } })).children(
              h.pre(Prompt(h, SKILL)),
              h.p.class("code-note").children(
                "With the skill, an agent that gets a Scrawl paste reads the contact sheet and transcript, opens the keyframes the narration points at, and uses the ",
                h.code("scrawl"),
                " command to look closer.",
              ),
            ),
          ),
        ),
      ),
      h.footer.class("foot").children(
        h.img.attrs({ src: "/app-icon-64.png", width: "20", height: "20", decoding: "async", alt: "" }),
        h.span("Scrawl"),
        h.a.attr("href", REPO).children("GitHub"),
      ),
    )
  },
})
