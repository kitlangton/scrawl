// The install section: the download for the visitor's platform, and the Homebrew, Terminal and
// agent-skill commands with their copy buttons.
import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Copy } from "./Copy"
import { Download } from "./Download"
import { Platform } from "./platform"
import { BREW, MAC_ZIP, SKILL } from "./release"

const ZIP = `https://scrawl.kitlangton.com${MAC_ZIP}`

const INSTALL = `curl -LO ${ZIP}
unzip Scrawl-latest-arm64.zip -d /Applications
open /Applications/Scrawl.app`

const CodeBlock = <M, C extends View.Input<M>>(h: Html.H<M>, title: string, copy: C) =>
  h.div.class("code-block").children(h.div.class("code-head").children(h.span(title), copy))

const Prompt = <M>(h: Html.H<M>, line: string) => h.div.children(h.span.class("dim").children("$ "), line)

export const Install = Html.component({
  name: "Install",
  props: Schema.Struct({ platform: Platform, canShare: Schema.Boolean }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.section.attr("id", "install").class("split").children(
      h.div(h.h2("Install"), Download(h, { key: "install", props: { platform: h.props.platform, canShare: h.props.canShare, brew: false } })),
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
})
