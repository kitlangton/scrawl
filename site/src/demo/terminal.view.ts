// generated from src/demo/terminal.tsx@967868f9feee79bd49bb49c27a68c469ddcefefa81e28ee80cd0c15ed274ab1f
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { hunkDelay } from "./stage-parts"

// TODO(port:V-CHILD) Prompt: the child <AutoHeight> is not an E1 view of this file
// TODO(port:V-ATTR) Session: a ref on <div>
// TODO(port:V-VIEW) TerminalInner: the props type uses RefObject from react

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

// React's style rule: a number gets px, except on a unitless property, and an empty value is left out.
const unitless = new Set(["animationIterationCount","aspectRatio","borderImageOutset","borderImageSlice","borderImageWidth","boxFlex","boxFlexGroup","boxOrdinalGroup","columnCount","columns","flex","flexGrow","flexPositive","flexShrink","flexNegative","flexOrder","gridArea","gridRow","gridRowEnd","gridRowSpan","gridRowStart","gridColumn","gridColumnEnd","gridColumnSpan","gridColumnStart","fontWeight","lineClamp","lineHeight","opacity","order","orphans","scale","tabSize","widows","zIndex","zoom","fillOpacity","floodOpacity","stopOpacity","strokeDasharray","strokeDashoffset","strokeMiterlimit","strokeOpacity","strokeWidth"])
const viewStyle = (style: object | null | undefined): Html.Style => {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(style ?? {})) {
    if (value === null || value === undefined || typeof value === "boolean" || value === "") continue
    out[name] = typeof value === "number" && value !== 0 && !unitless.has(name) && !name.startsWith("--")
      ? `${value}px`
      : String(value).trim()
  }
  return out as Html.Style
}

const LOGO_LEFT = ["                   ", "█▀▀█ █▀▀█ █▀▀█ █▀▀▄", "█__█ █__█ █^^^ █__█", "▀▀▀▀ █▀▀▀ ▀▀▀▀ ▀~~▀"]

const LOGO_RIGHT = ["             ▄     ", "█▀▀▀ █▀▀█ █▀▀█ █▀▀█", "█___ █__█ █__█ █^^^", "▀▀▀▀ ▀▀▀▀ ▀▀▀▀ ▀▀▀▀"]

const CELL: Record<string, string> = { "█": "full", "▀": "top", "▄": "bottom", _: "sh", "^": "top-sh", "~": "sh-top" }

const TRAIL = [1, 0.82, 0.66, 0.52, 0.4, 0.32]

const BRAILLE = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

const STREAM_TOKENS: { text: string; code?: boolean; dt: number }[] = [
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

type Tok = [string, string?]

const tsx = (src: string): Tok[] => {
  const out: Tok[] = []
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
    else if (afterOpen && (m[5] || m[6])) out.push([m[5] || m[6], "sx-tag"])
    else out.push([m[0]])
    afterOpen = false
  }
  return out
}

const DIFF: [number, " " | "-" | "+", Tok[]][] = (
  [
    [13, " ", `<h3 className="title">Deploy Activity</h3>`],
    [14, "-", `<Badge className="absolute -left-14 -top-2">`],
    [14, "+", `<Badge className="ml-2.5">`],
    [31, "-", `<ul className="space-y-0 py-px">`],
    [31, "+", `<ul className="divide-y [&>li]:py-2.5">`],
    [44, "-", `<div className="h-8 overflow-hidden pt-3.5">`],
    [44, "+", `<div className="flex h-8 justify-end gap-2">`],
  ] as const
).map(([n, sign, code]) => [n, sign, tsx(code)])

const HUNK_OF_LINE = [-1, -1, 0, -1, 1, -1, 2]

export const LogoLine = <M>(h: Html.H<M>, { line, cls }: { line: string; cls: string }) => {
  return (
    h.span.class(`lg ${cls}`).children(viewChild(Array.from(line).map((c, i) => (
        h.i.key(String(i)).class(viewAttr(CELL[c] ?? ""))
      ))))
  )
}

export const Logo = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.div.class("tui-logo").attr("role", "img").attr("aria-label", "opencode").children(viewChild(LOGO_LEFT.map((l, i) => (
        h.div.key(String(i)).children(LogoLine(h, { line: l, cls: "lg-open" }), h.i, LogoLine(h, { line: LOGO_RIGHT[i], cls: "lg-code" }))
      ))))
  )
}

export const Cursor = <M>(h: Html.H<M>, { focused }: { focused: boolean }) => {
  return h.i.class(`tcur${focused ? " on" : ""}`)
}

export const Spinner = <M>(h: Html.H<M>, { frame }: { frame: number }) => {
  const f = frame % 54
  const forward = f < 8 || (f >= 24 && f < 54)
  const pos = f < 8 ? f : f < 17 ? 7 : f < 24 ? 6 - (f - 17) : 0
  const held = f >= 8 && f < 17 ? f - 7 : f >= 24 ? f - 23 : 0
  return (
    h.span.class("tspin").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(viewChild(Array.from({ length: 8 }, (_, i) => {
        const d = forward ? pos - i : i - pos
        const trail = d >= 0 && d < TRAIL.length && d < (held ? Math.max(1, TRAIL.length - held) : TRAIL.length)
        return (
          h.i.key(String(i)).style(viewStyle({ opacity: trail ? TRAIL[d] : 0.36 })).children(viewChild(trail ? "■" : "⬝"))
        )
      })))
  )
}

export const Braille = <M>(h: Html.H<M>, { frame }: { frame: number }) => {
  return h.span.class("tbraille").children(viewChild(BRAILLE[frame % BRAILLE.length]))
}

export const Diff = <M>(h: Html.H<M>, { fixAge, tint }: { fixAge: number; tint: number }) => {
  return (
    h.div.class("tdiff").children(viewChild(DIFF.map(([n, sign, tokens], i) => {
        const hunk = HUNK_OF_LINE[i]
        const age = hunk >= 0 && fixAge >= 0 ? fixAge - hunkDelay(hunk) : -1
        const glow = age < 0 ? 0 : age < 90 ? age / 90 : Math.pow(Math.max(0, 1 - (age - 90) / 900), 2)
        const a = tint * glow
        return (
          h.div.key(String(i)).class(`td-line${sign === "+" ? " add" : sign === "-" ? " del" : ""}`).style(viewStyle({
              animationDelay: `${i * 34}ms`,
              boxShadow: a > 0.002 ? `inset 0 0 0 999px rgba(127, 216, 143, ${a.toFixed(3)})` : undefined,
            })).children(h.span.class("td-num").children(viewChild(n)), h.span.class("td-sign").children(viewChild(sign === " " ? " " : sign)), h.span.class("td-code").children(viewChild(tokens.map(([s, c], j) =>
                c ? (
                  h.span.key(String(j)).class(viewAttr(c)).children(viewChild(s))
                ) : (
                  s
                ),
              ))))
        )
      })))
  )
}

export const StreamedResponse = <M>(h: Html.H<M>, { streamElapsed, done, from, fadeMs }: { streamElapsed: number; done: boolean; from: number; fadeMs: number }) => {
  let firstPending = STREAM_TOKENS.length
  for (let i = 0; i < STREAM_TOKENS.length; i++) {
    if (streamElapsed < STREAM_TOKENS[i].dt) {
      firstPending = i
      break
    }
  }
  const showCaret = !done && streamElapsed >= 0
  const caret = (
    h.span.class("tstream-cur-wrap").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.i.class("tstream-cur"))
  )
  return (
    h.div.class("ta-text enter").children(viewChild(STREAM_TOKENS.map((tok, i) => {
        const age = streamElapsed - tok.dt
        const visible = done || age >= 0
        const k = done ? 1 : Math.min(1, Math.max(0, age) / fadeMs)
        const opacity = visible ? from + (1 - from) * (1 - (1 - k) * (1 - k)) : 0
        const inner = tok.code ? h.span.class("tx-code").children(viewChild(tok.text)) : tok.text
        return (
          h.span.key(String(i)).class("tok-slot").children(viewChild(showCaret && i === firstPending && caret), h.span.class("tok").style(viewStyle({ opacity: opacity >= 0.999 ? undefined : +opacity.toFixed(3) })).children(viewChild(inner)))
        )
      })), viewChild(showCaret && firstPending === STREAM_TOKENS.length && caret))
  )
}

export const Home = <M>(h: Html.H<M>, { children }: { children: View.Input<M> }) => {
  return (
    h.div.class("tui-home").children(h.div.class("th-grow"), h.div.class("th-gap3"), Logo(h, {}), h.div.class("th-gap1"), h.div.class("th-prompt").children(viewChild(children)), h.div.class("th-grow"), h.div.class("th-footer").children(h.span.children(h.span.class("tx-ok").children("⊙"), " 2 MCP ", h.span.class("tx-mute").children("/mcps")), h.span.class("tx-mute").children("2.0.0")))
  )
}
