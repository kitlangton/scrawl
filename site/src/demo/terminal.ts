// OpenCode's TUI (packages/tui) inside Ghostty, using the v2 "opencode" dark theme tokens:
// background #0a0a0a / raised #141414 / prompt #1e1e1e, text #eeeeee / muted #808080,
// Build agent blue #5c9cf5, paste extmarks on warning #f5a742.
import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { Mode } from "../domain/Demo.ts"
import { TrafficLights } from "./apps"
import { FitHeight, FollowScroll } from "./DemoMounts"
import { motion, smoother } from "./motion"
import { AGENT, type Script, summaryText, T } from "./script"
import { ContactSheet, hunkDelay, px, terminalActive } from "./stage"

const LOGO_LEFT = ["                   ", "█▀▀█ █▀▀█ █▀▀█ █▀▀▄", "█__█ █__█ █^^^ █__█", "▀▀▀▀ █▀▀▀ ▀▀▀▀ ▀~~▀"]
const LOGO_RIGHT = ["             ▄     ", "█▀▀▀ █▀▀█ █▀▀█ █▀▀█", "█___ █__█ █__█ █^^^", "▀▀▀▀ ▀▀▀▀ ▀▀▀▀ ▀▀▀▀"]

// Ghostty draws block elements as exact cell sprites, so render them as cells rather than font glyphs.
const CELL: Record<string, string> = { "█": "full", "▀": "top", "▄": "bottom", _: "sh", "^": "top-sh", "~": "sh-top" }

const LogoLine = <M>(h: Html.H<M>, line: string, cls: string) =>
  h.span.class("lg", cls).children(Array.from(line).map((c, i) => h.i.key(String(i)).class(CELL[c] ?? "")))

const Logo = <M>(h: Html.H<M>, _key: "logo") =>
  h.div.class("tui-logo").attr("role", "img").attr("aria-label", "opencode").children(
    LOGO_LEFT.map((l, i) => h.div.key(String(i)).children(LogoLine(h, l, "lg-open"), h.i, LogoLine(h, LOGO_RIGHT[i] ?? "", "lg-code"))),
  )

const Caret = <M>(h: Html.H<M>, focused: boolean) => h.i.class("tcur", focused && "on")

// createFrames({ style: "blocks" }) from packages/tui/src/ui/spinner.ts: an 8-cell bidirectional
// scanner at 40ms per frame, holding 9 frames at the end and 30 at the start.
const TRAIL = [1, 0.82, 0.66, 0.52, 0.4, 0.32]

const Spinner = <M>(h: Html.H<M>, frame: number) => {
  const f = frame % 54
  const forward = f < 8 || (f >= 24 && f < 54)
  const pos = f < 8 ? f : f < 17 ? 7 : f < 24 ? 6 - (f - 17) : 0
  const held = f >= 8 && f < 17 ? f - 7 : f >= 24 ? f - 23 : 0
  return h.span.class("tspin").attr("aria-hidden", "true").children(
    Array.from({ length: 8 }, (_, i) => {
      const d = forward ? pos - i : i - pos
      const trail = d >= 0 && d < TRAIL.length && d < (held ? Math.max(1, TRAIL.length - held) : TRAIL.length)
      return h.i.key(String(i)).style({ opacity: String(trail ? (TRAIL[d] ?? 0) : 0.36) }).children(trail ? "■" : "⬝")
    }),
  )
}

const BRAILLE = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

const Braille = <M>(h: Html.H<M>, frame: number) => h.span.class("tbraille").children(BRAILLE[frame % BRAILLE.length] ?? "")

// Realistic token-burst stream for the agent's final summary (starts at t = 20180, finishes before T.done = 21400).
const STREAM_START = T.fix[0] + 180
const STREAM_TOKENS: ReadonlyArray<{ readonly text: string; readonly code?: boolean; readonly dt: number }> = [
  { text: "The ", dt: 0 },
  { text: "Live", code: true, dt: 55 },
  { text: " badge", dt: 110 },
  { text: " now sits", dt: 175 },
  { text: " in the", dt: 225 },
  { text: " title row's", dt: 295 },
  { text: " flex flow,", dt: 365 },
  { text: " rows", dt: 455 },
  { text: " are back", dt: 510 },
  { text: " to ", dt: 555 },
  { text: "py-2.5", code: true, dt: 615 },
  { text: ",", dt: 660 },
  { text: " and the", dt: 730 },
  { text: " action row", dt: 795 },
  { text: " lost its", dt: 865 },
  { text: " stray ", dt: 920 },
  { text: "14px", dt: 980 },
  { text: " top padding.", dt: 1050 },
]

interface PromptProps {
  readonly still: boolean
  readonly mode: Mode
  readonly pasteStage: number
  readonly submitted: boolean
  readonly done: boolean
  readonly focused: boolean
  readonly running: boolean
  readonly spinFrame: number
}

const Prompt = <M>(h: Html.H<M>, p: PromptProps) => {
  // The pasted lines are laid out with the chip and fade in one by one, so the prompt grows once,
  // eased, instead of stepping a line at a time.
  const lines = p.pasteStage >= 1 ? summaryText(p.mode, true) : null
  return h.div.class("tp").children(
    h.div.class("tp-box").children(
      h.span.class("tp-bar"),
      h.div.class("tp-inner").children(
        // Eases its height to its content's whenever the paste lands.
        h.div.class("auto-height").onMount(FitHeight({ watch: p.pasteStage > 0 })).children(
          h.div(
            h.div.class("tp-text").children(
              p.pasteStage >= 1
                ? [
                    h.span.class("tx-paste", !p.still && "enter-pop").children("[Image 1]"),
                    " ",
                    ...(lines ?? []).map((line, idx) =>
                      h.span.key(String(idx)).class("tp-paste-line", p.pasteStage >= idx + 2 && "on").children(idx > 0 ? "\n" : "", line),
                    ),
                    Caret(h, p.focused),
                  ]
                : h.span.class("tp-ph").children(Caret(h, p.focused), p.submitted ? "" : 'Ask anything… "Fix a TODO in the codebase"'),
            ),
          ),
        ),
        h.div.class("tp-meta").children(
          h.span.class("tx-build").children("Build"),
          " ",
          h.span.class("tx-mute").children("·"),
          " Claude Opus 5.5 ",
          h.span.class("tx-mute").children("anthropic"),
        ),
      ),
    ),
    h.div.class("tp-foot-edge").children(h.span.class("tp-cap"), h.span.class("tp-half")),
    h.div.class("tp-footer").children(
      p.running
        ? h.span.class("tp-status").children(Spinner(h, p.spinFrame), h.span("esc ", h.span.class("tx-mute").children("interrupt")))
        : h.span.class("tx-mute").children("~/code/pulse:main"),
      h.span.class("tp-keys").children(
        p.done
          ? h.span.class("tx-mute").children("18.4K (9%) · $0.11")
          : !p.submitted
            ? h.span("tab ", h.span.class("tx-mute").children("agents"))
            : null,
        h.span("ctrl+p ", h.span.class("tx-mute").children("commands")),
      ),
    ),
  )
}

type Tok = readonly [string, string?]
const tsx = (src: string): ReadonlyArray<Tok> => {
  const out: Array<Tok> = []
  const re = /(<\/?|\/?>)|([A-Za-z][\w.]*)(?==)|("[^"]*")|(=)|(\b[A-Z]\w*\b)|(\b[a-z]\w*\b(?=[\s>]))|([^<>="A-Za-z]+|[A-Za-z]+)/g
  let m: RegExpExecArray | null
  let afterOpen = false
  while ((m = re.exec(src))) {
    if (m[1]) {
      out.push([m[1], "sx-op"])
      afterOpen = m[1].startsWith("<")
      continue
    }
    if (m[2]) out.push([m[2], "sx-attr"])
    else if (m[3]) out.push([m[3], "sx-str"])
    else if (m[4]) out.push([m[4], "sx-op"])
    else if (afterOpen && (m[5] || m[6])) out.push([m[5] || m[6] || "", "sx-tag"])
    else out.push([m[0]])
    afterOpen = false
  }
  return out
}

const DIFF: ReadonlyArray<readonly [number, " " | "-" | "+", ReadonlyArray<Tok>]> = (
  [
    [13, " ", `<h3 className="title">Deploy Activity</h3>`],
    [14, "-", `<Badge className="absolute -left-14 -top-2">`],
    [14, "+", `<Badge className="ml-2.5">`],
    [31, "-", `<ul className="space-y-0 py-px">`],
    [31, "+", `<ul className="divide-y [&>li]:py-2.5">`],
    [44, "-", `<div className="h-8 overflow-hidden pt-3.5">`],
    [44, "+", `<div className="flex h-8 justify-end gap-2">`],
  ] as const
).map(([n, sign, code]) => [n, sign, tsx(code)] as const)

// Each + line takes a brief green tint as its hunk lands on the stage (badge, rows, then buttons),
// so the diff line and the element it moves read as cause and effect. Instant attack, convex decay.
const HUNK_OF_LINE = [-1, -1, 0, -1, 1, -1, 2]

const Diff = <M>(h: Html.H<M>, _key: "diff", fixAge: number, tint: number) =>
  h.div.class("tdiff").children(
    DIFF.map(([n, sign, tokens], i) => {
      const hunk = HUNK_OF_LINE[i] ?? -1
      const age = hunk >= 0 && fixAge >= 0 ? fixAge - hunkDelay(hunk) : -1
      const glow = age < 0 ? 0 : age < 90 ? age / 90 : Math.pow(Math.max(0, 1 - (age - 90) / 900), 2)
      const a = tint * glow
      return h.div
        .key(String(i))
        .class("td-line", sign === "+" && "add", sign === "-" && "del")
        .style({ animationDelay: `${i * 34}ms`, boxShadow: a > 0.002 ? `inset 0 0 0 999px rgba(127, 216, 143, ${a.toFixed(3)})` : undefined })
        .children(
          h.span.class("td-num").children(String(n)),
          h.span.class("td-sign").children(sign === " " ? " " : sign),
          h.span.class("td-code").children(tokens.map(([s, c], j) => (c ? h.span.key(String(j)).class(c).children(s) : s))),
        )
    }),
  )

// Tokens arrive at their burst times and fade from a dim start to full text colour; the caret rides
// the leading edge. Every token is laid out from the start (pending ones are transparent), so an
// arriving word never rewraps the line before it.
const StreamedResponse = <M>(h: Html.H<M>, streamElapsed: number, done: boolean, from: number, fadeMs: number) => {
  let firstPending = STREAM_TOKENS.length
  for (let i = 0; i < STREAM_TOKENS.length; i++) {
    if (streamElapsed < (STREAM_TOKENS[i]?.dt ?? 0)) {
      firstPending = i
      break
    }
  }
  const showCaret = !done && streamElapsed >= 0
  const caret = () => h.span.class("tstream-cur-wrap").attr("aria-hidden", "true").children(h.i.class("tstream-cur"))
  return h.div.class("ta-text enter").children(
    STREAM_TOKENS.map((tok, i) => {
      const age = streamElapsed - tok.dt
      const visible = done || age >= 0
      const k = done ? 1 : Math.min(1, Math.max(0, age) / fadeMs)
      const opacity = visible ? from + (1 - from) * (1 - (1 - k) * (1 - k)) : 0
      return h.span.key(String(i)).class("tok-slot").children(
        showCaret && i === firstPending && caret(),
        h.span
          .class("tok")
          .style({ opacity: opacity >= 0.999 ? undefined : String(+opacity.toFixed(3)) })
          .children(tok.code === true ? h.span.class("tx-code").children(tok.text) : tok.text),
      )
    }),
    showCaret && firstPending === STREAM_TOKENS.length && caret(),
  )
}

interface SessionProps {
  readonly step: number
  readonly fixAge: number
  readonly streamElapsed: number
  readonly brailleFrame: number
  readonly mode: Mode
  readonly script: Script
}

const Session = <M, C extends View.Input<M>>(h: Html.H<M>, p: SessionProps, composer: C) => {
  const m = motion()
  const summary = summaryText(p.mode, true)
  const hasStream = p.streamElapsed >= 0
  const done = p.step >= 4
  // The scroll offset is driven by FollowScroll on the terminal (sticky bottom), not by the view.
  return h.div.class("tui-session").children(
    h.div.class("ts-view").children(
      h.div.class("ts-content").children(
        h.div.class("tu-msg enter").children(
          h.span.class("tu-bar"),
          h.div.class("tu-inner").children(
            h.div.class("tu-images").children(ContactSheet(h, p.mode, p.script, 300, 8 * 15, true)),
            h.div.class("tu-text").children(
              h.div.class("tu-body").children(`[Image 1] ${summary.join("\n")}`),
              h.div.class("tu-files").children(h.span.class("tu-chip").children(" file "), h.span.class("tu-name").children(" contact-sheet.png ")),
            ),
          ),
        ),
        p.step >= 1 && h.div.class("tt-inline enter").children(h.span.class("tt-icon").children("→"), "Read src/components/HeaderCard.tsx"),
        p.step >= 2 &&
          h.div.class("tt-block enter").children(
            h.span.class("tt-bar"),
            h.div.class("tt-inner").children(
              h.div.class("tt-head").children(
                p.step === 2
                  ? [Braille(h, p.brailleFrame), "Preparing edit…"]
                  : h.span.class("tt-edit-done").children("← Edit src/components/HeaderCard.tsx"),
              ),
              p.step >= 3 && h.div.class("reveal-rows").children(h.lazy(Diff, "diff", p.fixAge, m.tint)),
            ),
          ),
        (hasStream || done) && StreamedResponse(h, p.streamElapsed, done, m.streamFrom, m.streamMs),
        done &&
          h.div.class("ta-foot enter").children(h.span.class("tx-build").children("Build"), h.span.class("tx-mute").children(" · Claude Opus 5.5 · 4.1s")),
      ),
    ),
    h.div.class("ts-composer").children(composer),
  )
}

const Home = <M, C extends View.Input<M>>(h: Html.H<M>, prompt: C) =>
  h.div.class("tui-home").children(
    h.div.class("th-grow"),
    h.div.class("th-gap3"),
    h.lazy(Logo, "logo"),
    h.div.class("th-gap1"),
    h.div.class("th-prompt").children(prompt),
    h.div.class("th-grow"),
    h.div.class("th-footer").children(
      h.span(h.span.class("tx-ok").children("⊙"), " 2 MCP ", h.span.class("tx-mute").children("/mcps")),
      h.span.class("tx-mute").children("2.0.0"),
    ),
  )

const TermBar = <M>(h: Html.H<M>, _key: "term-bar", active: boolean, title: string) =>
  h.div.class("term-bar").children(TrafficLights(h, !active), h.span.class("term-title").children(title))

const Tui = <M>(
  h: Html.H<M>,
  _key: "tui",
  active: boolean,
  pasteStage: number,
  submitted: boolean,
  step: number,
  fixAge: number,
  streamElapsed: number,
  spinFrame: number,
  brailleFrame: number,
  mode: Mode,
  script: Script,
  leave: number,
) => {
  const done = step >= 4
  const running = submitted && !done
  const prompt = Prompt(h, { still: false, mode, pasteStage, submitted, done, focused: active && !running, running, spinFrame })
  return h.div.class("tui").children(
    submitted &&
      leave >= 0 &&
      h.div
        .class("tui-leaving")
        .style({ opacity: String(leave) })
        .attr("aria-hidden", "true")
        .children(
          Home(h, Prompt(h, { still: true, mode, pasteStage: 4, submitted: false, done: false, focused: false, running: false, spinFrame: 0 })),
        ),
    submitted ? Session(h, { step, fixAge, streamElapsed, brailleFrame, mode, script }, prompt) : Home(h, prompt),
  )
}

export const Terminal = <M>(h: Html.H<M>, t: number, mode: Mode, script: Script) => {
  const active = terminalActive(t)
  const submitted = t >= T.submit
  const step = t >= T.done ? 4 : t >= T.diff ? 3 : t >= T.edit ? 2 : t >= T.read ? 1 : 0
  // Frame-exact ages only while something is moving, so the cached terminal skips idle frames.
  const fixAge = t >= T.fix[0] && t < T.fix[0] + 1600 ? Math.round(t - T.fix[0]) : t >= T.fix[0] + 1600 ? 1600 : -1
  const streamElapsed = t >= T.done ? 1200 : t >= STREAM_START ? Math.round(t - STREAM_START) : -1
  const running = submitted && step < 4
  const pasteStage = t >= T.submit || t < T.paste ? 0 : t < T.paste + 90 ? 1 : t < T.paste + 160 ? 2 : t < T.paste + 230 ? 3 : 4
  const spinFrame = running ? Math.floor(t / 40) % 54 : 0
  const brailleFrame = step === 2 ? Math.floor(t / 80) % BRAILLE.length : 0
  // Submitting dissolves the home screen into the session over 220 ms rather than cutting.
  const leave = t >= T.submit && t < T.submit + 220 ? +(1 - smoother((t - T.submit) / 220)).toFixed(3) : -1
  const title = step >= 1 ? "OC | Fix header badge and button row" : "OpenCode"
  return h.div
    .class("term", !active && "inactive")
    .style({ left: px(AGENT.x), top: px(AGENT.y), width: px(AGENT.w), height: px(AGENT.h) })
    .onMount(FollowScroll({ t, ms: motion().scrollMs }))
    .children(
      h.lazy(TermBar, "term-bar", active, title),
      h.lazy(Tui, "tui", active, pasteStage, submitted, step, fixAge, streamElapsed, spinFrame, brailleFrame, mode, script, leave),
    )
}

/** The terminal at rest, as the "How it works" crop diagram shows it. */
export const IdleTerminal = <M>(h: Html.H<M>, script: Script) =>
  h.div
    .class("term inactive")
    .style({ left: px(AGENT.x), top: px(AGENT.y), width: px(AGENT.w), height: px(AGENT.h) })
    .children(TermBar(h, "term-bar", false, "OpenCode"), Tui(h, "tui", false, 0, false, 0, -1, -1, 0, 0, "mac", script, -1))
