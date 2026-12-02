// generated from src/demo/stage-parts.tsx@5d6c5858d3ed127c70e86366b6d80d69cf887c2891d8c0d56aab4a550e817149
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { AGENT, AREA, clock, type Mode, PHONE, PILL, type Pill, pillState, pillWidth, progress, type Rect, recStart, revealEnd, type Script, STAGE, strokeAt, T, type Cursor as CursorState, MAC_WINDOW } from "./script"
import { INK_SHADOW } from "./ink"
import { BROKEN } from "./apps"
import { easeOutCubic, motion, smoother, springAt } from "./motion"
import { MacWindow, PhoneMirror } from "./apps.view.ts"
import { InkPath, PinMark } from "./ink.view.ts"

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

const pressedAt = (t: number, at: number) => t >= at - 60 && t < at + 160

export const terminalActive = (t: number) => t >= T.promptClick

const APPLE =
  "M11.2 4.3c.6-.8 1-1.8.9-2.8-.9 0-2 .6-2.6 1.4-.6.7-1.1 1.7-.9 2.7 1 .1 2-.5 2.6-1.3zM12.1 5.8c-1.4-.1-2.7.8-3.3.8-.7 0-1.7-.8-2.9-.8C4.4 5.9 3 6.8 2.2 8.1c-1.6 2.7-.4 6.8 1.1 9 .8 1.1 1.7 2.3 2.8 2.3 1.1 0 1.6-.7 2.9-.7 1.4 0 1.8.7 2.9.7 1.2 0 2-1.1 2.7-2.2.9-1.3 1.2-2.5 1.2-2.6 0 0-2.4-.9-2.4-3.6 0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7z"

type IslandProps = {
  state: Pill
  phone: boolean
  // The iPhone chip was clicked (`phonePressed` while the button is down).
  phoneOn: boolean
  phonePressed: boolean
  recText: string
  // 1 while the switch chips show, 0 once they've folded into Cancel · Finish.
  chips: number
}

const islandItems = (state: Pill, phone: boolean, chips: number): number[] => {
  const reveal = phone ? PILL.items.revealPhone : PILL.items.reveal
  if (state === "notch" || state === "reveal") return reveal
  if (state === "recording") return chips > 0.5 ? reveal : PILL.items.recording
  return PILL.items[state]
}

type Leaving = { state: Pill; opacity: number } | null

const ISLAND_SWAPS: [number, Pill][] = [
  [T.finish + 50, "recording"],
  [T.copied, "processing"],
]

const FOLD_MS = 160

const KEYS = ["⌥", "⇧", "S"]

const TAPS = [
  { down: T.keys, up: T.keysUp },
  { down: T.finish - 160, up: T.finish + 120 },
]

const ramp = (t: number, a: number, b: number) => (t <= a ? 0 : t >= b ? 1 : (t - a) / (b - a))

export const captureArea = (mode: Mode): Rect => (mode === "mac" ? AREA : { x: PHONE.x - 6, y: PHONE.y - 6, w: PHONE.w + 12, h: PHONE.h + 12 })

export const MenuBarInner = <M>(h: Html.H<M>, { active }: { active: boolean }) => {
  const app = active ? "Ghostty" : "Pulse"
  return (
    h.div.class("menubar").children(h.div.class("menubar-left").children(h.svg.class("apple").attr("viewBox", "0 0 17 21").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("d", viewAttr(APPLE))), h.b.children(viewChild(app)), h.span.children("File"), h.span.children("Edit"), h.span.children("View"), h.span.children("Window"), h.span.children("Help")), h.div.class("menubar-right").children(h.span.class("menubar-extra menubar-scrawl").children(h.img.attr("src", "/menubar-icon@2x.png").attr("width", "16").attr("height", "16").attr("decoding", "async").attr("alt", "")), h.span.class("menubar-extra").children(h.span.class("battery").children(h.i)), h.span.class("menubar-extra").children(h.svg.attr("viewBox", "0 0 20 14").class("wifi").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("d", "M10 13.2l2.3-2.6a3.4 3.4 0 00-4.6 0zM4.9 7.5l1.5 1.7a5.4 5.4 0 017.2 0l1.5-1.7a7.6 7.6 0 00-10.2 0zM1.6 4.1l1.5 1.7a10 10 0 0113.8 0l1.5-1.7a12.2 12.2 0 00-16.8 0z"))), h.span.class("menubar-extra").children(h.svg.attr("viewBox", "0 0 16 16").class("spot").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.circle.attr("cx", "6.6").attr("cy", "6.6").attr("r", "4.6").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-width", "1.7"), h.path.attr("d", "M10 10l4 4").attr("stroke", "currentColor").attr("stroke-width", "1.9").attr("stroke-linecap", "round"))), h.span.class("menubar-extra").children(h.svg.attr("viewBox", "0 0 18 16").class("cc").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.rect.attr("x", "1").attr("y", "1.5").attr("width", "16").attr("height", "5.6").attr("rx", "2.8").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-width", "1.3"), h.circle.attr("cx", "4.4").attr("cy", "4.3").attr("r", "1.7"), h.rect.attr("x", "1").attr("y", "8.9").attr("width", "16").attr("height", "5.6").attr("rx", "2.8"), h.circle.attr("cx", "13.6").attr("cy", "11.7").attr("r", "1.7").attr("fill", "#2b2b33"))), h.span.class("menubar-clock").children("Tue Oct 13  9:41 AM")))
  )
}

export const MenuBar = <M>(h: Html.H<M>, { t }: { t: number }) => {
  return MenuBarInner(h, { active: terminalActive(t) })
}

export const Chip = <M>(h: Html.H<M>, {
  w,
  children,
  on,
  primary,
  dim,
  pressed,
  round,
}: {
  w: number
  children: View.Input<M>
  on?: boolean
  primary?: boolean
  dim?: boolean
  pressed?: boolean
  round?: boolean
}) => {
  const cls = ["chip", on && "on", primary && "primary", dim && "dim", pressed && "pressed", round && "round"].filter(Boolean).join(" ")
  return (
    h.span.class(viewAttr(cls)).style(viewStyle({ width: w })).children(viewChild(children))
  )
}

export const Divider = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => h.span.class("island-divider")

export const CloseChip = <M>(h: Html.H<M>, { w }: { w: number }) => (
  Chip(h, { w: w, round: true, children: h.svg.attr("viewBox", "0 0 10 10").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("d", "M2 2l6 6M8 2L2 8")) })
)

export const RecordingContent = <M>(h: Html.H<M>, { phone, phoneOn, phonePressed, recText, chips }: Omit<IslandProps, "state">) => {
  const reveal = phone ? PILL.items.revealPhone : PILL.items.reveal
  const [lead] = reveal
  const [, , cancel, finish] = PILL.items.recording
  const blur = (k: number) => (k > 0.001 && k < 0.999 ? `blur(${(Math.sin(Math.PI * k) * 2).toFixed(2)}px)` : undefined)
  return (
    [h.span.class("island-lead").style(viewStyle({ width: lead })).children(h.span.class("rec-slot").children(h.i.class("rec-halo"), h.i.class("rec-dot")), h.b.children(viewChild(recText))), Divider(h, {}), h.span.class("island-trail").children(viewChild(chips > 0.001 && (
          h.span.class("island-chips").style(viewStyle({ opacity: chips, filter: blur(chips) })).children(Chip(h, { w: reveal[2], children: "Area" }), Chip(h, { w: reveal[3], children: "Window" }), Chip(h, { w: reveal[4], on: !phoneOn, children: "Screen" }), viewChild(phone && (
              Chip(h, { w: reveal[5], on: phoneOn, pressed: phonePressed, children: "iPhone" })
            )), Divider(h, {}), CloseChip(h, { w: reveal[reveal.length - 1] }))
        )), viewChild(chips < 0.999 && (
          h.span.class("island-controls").style(viewStyle({ opacity: 1 - chips, filter: blur(chips) })).children(Chip(h, { w: cancel, children: "Cancel" }), Chip(h, { w: finish, primary: true, children: "Finish" }))
        )))]
  )
}

export const IslandContent = <M>(h: Html.H<M>, { state, ...props }: IslandProps) => {
  const items = islandItems(state, props.phone, props.chips)
  const [lead, , c2, c3, c4] = items
  return (
    [viewChild((state === "reveal" || state === "recording") && RecordingContent(h, { ...props })), viewChild(state === "processing" && (
        h.span.class("island-lead").style(viewStyle({ width: lead })).children(h.span.class("orbit").children(viewChild(Array.from({ length: 8 }, (_, i) => (
              h.i.key(String(i)).style(viewStyle({ transform: `rotate(${i * 45}deg) translateY(-7.2px)`, animationDelay: `${(i / 8) * 0.476 - 0.476}s` }))
            )))), h.b.children("Processing…"))
      )), viewChild(state === "copied" && (
        [h.span.class("island-lead").style(viewStyle({ width: lead })).children(h.span.class("check").children(h.svg.attr("viewBox", "0 0 12 12").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("d", "M2.6 6.3l2.2 2.2 4.6-4.9"))), h.b.children("Copied")), Divider(h, {}), Chip(h, { w: c2, primary: true, children: "Paste" }), Chip(h, { w: c3, children: "Inspect" }), CloseChip(h, { w: c4 })]
      ))].flat()
  )
}

export const IslandInner = <M>(h: Html.H<M>, { gone, leaving, ...props }: IslandProps & { gone: boolean; leaving: Leaving }) => {
  const { state } = props
  const width = pillWidth(islandItems(state, props.phone, props.chips))
  const recording = state === "reveal" || state === "recording"
  return (
    h.div.class(`island ${state}${recording ? " pinned" : ""}${gone ? " gone" : ""}`).style(viewStyle({ left: PILL.cx, top: PILL.top, width, height: PILL.h })).attr("aria-hidden", viewAria(gone) as Html.Attributes["aria-hidden"]).children(viewChild(leaving && (
        h.div.class("island-content island-leaving").style(viewStyle({ opacity: leaving.opacity })).attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(IslandContent(h, { ...props, state: leaving.state, chips: 0, phoneOn: false, phonePressed: false }))
      )), h.div.class("island-content").key(String(recording ? "recording" : state)).children(IslandContent(h, { ...props })))
  )
}

export const Island = <M>(h: Html.H<M>, { t, mode }: { t: number; mode: Mode }) => {
  const state = pillState(t, mode)
  const phone = mode === "iphone"
  const fold = revealEnd(mode)
  const chips = t < fold ? 1 : +(1 - smoother((t - fold) / FOLD_MS)).toFixed(3)
  const gone = state === "notch" || t >= T.paste
  const swap = ISLAND_SWAPS.find(([at]) => t >= at && t < at + 140)
  const leaving = swap ? { state: swap[1], opacity: +(1 - smoother((t - swap[0]) / 140)).toFixed(3) } : null
  const recording = state === "reveal" || state === "recording"
  return (
    IslandInner(h, { state: state, phone: phone, phoneOn: phone && t >= T.phoneClick - 60, phonePressed: phone && pressedAt(t, T.phoneClick), recText: recording ? clock(t - recStart(mode, t)) : clock(T.finish - recStart(mode, t)), chips: state === "notch" ? 1 : chips, gone: gone, leaving: leaving })
  )
}

export const EdgeGlow = <M>(h: Html.H<M>, { t }: { t: number }) => {
  const s = (t - T.keysUp) / 1000
  if (s <= 0 || s >= 1.1) return null
  const smoothstep = (a: number, b: number, x: number) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return k * k * (3 - 2 * k)
  }
  const env = smoothstep(0, 0.12, s) * (1 - smoothstep(0.35, 1.1, s))
  return h.div.class("edge-glow").style(viewStyle({ opacity: +env.toFixed(3) })).attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"])
}

export const Ink = <M>(h: Html.H<M>, { t, script }: { t: number; script: Script }) => {
  if (t < T.circle[0]) return null
  const fade = 1 - progress(t, T.finish, T.finish + 280)
  if (fade <= 0) return null
  const m = motion()
  return (
    h.svg.class("ink").attr("viewBox", viewAttr(`0 0 ${STAGE.w} ${STAGE.h}`)).style(viewStyle({ opacity: fade, ...INK_SHADOW })).children(viewChild(script.strokes.map((s) => {
        const live = strokeAt(s, t)
        return live ? InkPath(h, { d: live.d }) : null
      })), viewChild(script.pins.map((p) => {
        if (t < p.t) return null
        const age = t - p.t
        const scale = age > 1200 ? 1 : Math.max(0, springAt(age, m.pin))
        return PinMark(h, { n: p.n, at: p.at, scale: scale })
      })))
  )
}

export const Ripples = <M>(h: Html.H<M>, { t, script }: { t: number; script: Script }) => {
  const { rippleMs, rippleAlpha } = motion()
  const active = script.clicks.filter((c) => t > c.t && t < c.t + rippleMs)
  if (!active.length) return null
  return (
    h.svg.class("ink").attr("viewBox", viewAttr(`0 0 ${STAGE.w} ${STAGE.h}`)).children(viewChild(active.map((c) => {
        const p = progress(t, c.t, c.t + rippleMs)
        // A quick ring that opens fast and fades on a convex tail.
        const fade = (1 - p) * (1 - p)
        return h.circle.key(String(c.t)).attr("cx", viewAttr(c.at[0])).attr("cy", viewAttr(c.at[1])).attr("r", viewAttr(6 + 16 * easeOutCubic(p))).attr("fill", "none").attr("stroke", "#fff").attr("stroke-width", "1.5").attr("opacity", viewAttr(rippleAlpha * fade))
      })))
  )
}

export const Cursor = <M>(h: Html.H<M>, { c, ibeam }: { c: CursorState; ibeam?: boolean }) => {
  const [x, y] = c.at
  return (
    h.div.class("cursor").style(viewStyle({ transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)` })).children(viewChild(c.shift ? (
        h.svg.class("cursor-glyph").attr("width", "26").attr("height", "26").attr("viewBox", "0 0 26 26").style(viewStyle({ transform: `translate(-2px, -24px) scale(${c.pressed ? 0.94 : 1})` })).children(h.path.attr("d", "M3 23l2-7L18 3l5 5L10 21z").attr("fill", "#f2f2f2").attr("stroke", "#111").attr("stroke-width", "1.3").attr("stroke-linejoin", "round"), h.path.attr("d", "M3 23l2-7 5 5z").attr("fill", "#ff3b30").attr("stroke", "#111").attr("stroke-width", "1.3").attr("stroke-linejoin", "round"), h.path.attr("d", "M15.5 5.5l5 5").attr("stroke", "#111").attr("stroke-width", "1.3"))
      ) : ibeam ? (
        h.svg.attr("width", "10").attr("height", "20").attr("viewBox", "0 0 10 20").style(viewStyle({ transform: "translate(-5px, -10px)" })).children(h.path.attr("d", "M1.5 1.5c2 0 3.5.6 3.5 2v13c0 1.4-1.5 2-3.5 2M8.5 1.5c-2 0-3.5.6-3.5 2v13c0 1.4 1.5 2 3.5 2M3 10h4").attr("fill", "none").attr("stroke", "#fff").attr("stroke-width", "3").attr("stroke-linecap", "round"), h.path.attr("d", "M1.5 1.5c2 0 3.5.6 3.5 2v13c0 1.4-1.5 2-3.5 2M8.5 1.5c-2 0-3.5.6-3.5 2v13c0 1.4 1.5 2 3.5 2M3 10h4").attr("fill", "none").attr("stroke", "#000").attr("stroke-width", "1.1").attr("stroke-linecap", "round"))
      ) : (
        h.svg.class("cursor-glyph").attr("width", "22").attr("height", "28").attr("viewBox", "0 0 22 28").style(viewStyle({ transform: `translate(-2px, -2px) scale(${c.pressed ? 0.88 : 1})`, transformOrigin: "2px 2px" })).children(h.path.attr("d", "M2 2v20.5l5.2-5 3.4 8 3.6-1.5-3.4-7.8h7.3z").attr("fill", "#000").attr("stroke", "#fff").attr("stroke-width", "1.6").attr("stroke-linejoin", "round"))
      )), viewChild(c.shift && h.span.class("cursor-key").children("⇧")))
  )
}

export const Keys = <M>(h: Html.H<M>, { t, mode }: { t: number; mode: Mode }) => {
  const cx = mode === "mac" ? MAC_WINDOW.x + MAC_WINDOW.w / 2 : PHONE.x + PHONE.w / 2
  const tap = TAPS.find((k) => t >= k.down - 150 && t < k.up + 350)
  const paste = t >= T.paste - 400 && t < T.paste + 500
  if (tap) {
    const out = progress(t, tap.up, tap.up + 350)
    return (
      h.div.class("keys").style(viewStyle({ left: cx, top: 646, opacity: (1 - out) * Math.min(1, progress(t, tap.down - 150, tap.down)) })).children(viewChild(KEYS.map((k, i) => (
          h.kbd.key(String(k)).class(viewAttr(t >= tap.down + i * 80 && t < tap.up ? "down" : "")).children(viewChild(k))
        ))))
    )
  }
  if (paste) {
    const out = progress(t, T.paste + 250, T.paste + 500)
    return (
      h.div.class("keys small").style(viewStyle({ left: AGENT.x + AGENT.w / 2, top: AGENT.y + AGENT.h - 150, opacity: (1 - out) * Math.min(1, progress(t, T.paste - 400, T.paste - 250)) })).children(h.kbd.class(viewAttr(t >= T.paste - 300 && t < T.paste + 250 ? "down" : "")).children("⌥"), h.kbd.class(viewAttr(t >= T.paste - 150 && t < T.paste + 250 ? "down" : "")).children("⇧"), h.kbd.class(viewAttr(t >= T.paste && t < T.paste + 200 ? "down" : "")).children("V"))
    )
  }
  return null
}

export const Caption = <M>(h: Html.H<M>, { t, script }: { t: number; script: Script }) => {
  const { words: all, clause2 } = script.narration
  const first = all[0][1]
  if (t < first - 300 || t > T.finish + 400) return null
  const m = motion()
  const swap = all[clause2][1] - 60
  const c1Words = all.slice(0, clause2)
  const c2Words = all.slice(clause2)
  const envIn = easeOutCubic(progress(t, first - 280, first - 20))
  const envOut = 1 - easeOutCubic(progress(t, T.finish, T.finish + 320))
  const opacity = Math.min(envIn, envOut)
  if (opacity <= 0.005) return null
  const glide = smoother(progress(t, swap - 240, swap + 300))
  const [a, b] = script.speech
  const x = a[0] + (b[0] - a[0]) * glide
  const y = a[1] + (b[1] - a[1]) * glide + (1 - envIn) * 4
  const D = m.clauseMs
  const c1Out = easeOutCubic(progress(t, swap - 0.6 * D, swap + 0.1 * D))
  const c2In = easeOutCubic(progress(t, swap - 0.25 * D, swap + 0.75 * D))
  let talk = 0
  for (const [, at, end] of all) talk = Math.max(talk, Math.min(ramp(t, at - 90, at + 30), 1 - ramp(t, end + 60, end + 260)))
  const renderWord = ([w, at, end]: [string, number, number], i: number) => {
    const dt = t - (at - 35)
    const text = w.replace("—", "\u2060—\u2060")
    if (dt <= 0) {
      return (
        h.span.key(String(i)).class("w-slot").children(h.span.class("w pending").children(viewChild(text)), " ")
      )
    }
    const appear = easeOutCubic(dt / m.wordMs)
    const rise = (1 - appear) * m.wordRise
    const blur = (1 - appear) * m.wordBlur
    // The word being spoken sits at full white; spoken words settle back to 68%.
    const now = Math.min(ramp(t, at - 80, at), 1 - ramp(t, end + 120, end + 340))
    return (
      h.span.key(String(i)).class("w-slot").children(h.span.class("w").style(viewStyle({
            opacity: appear,
            color: `rgba(255, 255, 255, ${(0.68 + 0.32 * now).toFixed(3)})`,
            transform: rise > 0.02 ? `translate3d(0, ${rise.toFixed(2)}px, 0)` : undefined,
            filter: blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : undefined,
          })).children(viewChild(text)), " ")
    )
  }
  const clauseStyle = (shown: number, dir: number): Readonly<Record<string, string | number | null | undefined>> => ({
    opacity: shown,
    transform: shown < 0.999 ? `translate3d(0, ${(dir * 3 * (1 - shown)).toFixed(2)}px, 0)` : undefined,
    filter: shown > 0.001 && shown < 0.999 && m.wordBlur > 0 ? `blur(${(m.wordBlur * (1 - shown)).toFixed(2)}px)` : undefined,
  })
  return (
    h.div.class("caption").style(viewStyle({
        transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) translate(-100%, -50%)`,
        opacity,
      })).children(h.span.class("wave").children(viewChild([0, 1, 2, 3, 4].map((i) => {
          const amp = 0.16 + talk * (0.19 + 0.65 * Math.abs(Math.sin(t / (90 + i * 23) + i * 1.7)))
          return h.i.key(String(i)).style(viewStyle({ transform: `scaleY(${amp.toFixed(3)})` }))
        }))), h.div.class("caption-clauses").children(h.p.class("caption-clause").style(viewStyle(clauseStyle(1 - c1Out, -1))).attr("aria-hidden", viewAria(c1Out >= 0.99) as Html.Attributes["aria-hidden"]).children(viewChild(c1Words.map(renderWord))), h.p.class("caption-clause").style(viewStyle(clauseStyle(c2In, 1))).attr("aria-hidden", viewAria(c2In <= 0.01) as Html.Attributes["aria-hidden"]).children(viewChild(c2Words.map(renderWord)))))
  )
}

export const KeyframeScene = <M>(h: Html.H<M>, {
  mode,
  script,
  frame,
  scale,
}: {
  mode: Mode
  script: Script
  frame: Script["frames"][number]
  scale: number
}) => {
  const area = captureArea(mode)
  return (
    h.div.class("sheet-scene wallpaper").style(viewStyle({ width: STAGE.w, height: STAGE.h, transform: `scale(${scale}) translate(${-area.x}px, ${-area.y}px)` })).children(viewChild(mode === "mac" ? MacWindow(h, { fix: BROKEN }) : PhoneMirror(h, { fix: BROKEN })), h.svg.class("ink").attr("viewBox", viewAttr(`0 0 ${STAGE.w} ${STAGE.h}`)).style(viewStyle(INK_SHADOW)).children(viewChild(script.strokes
          .filter((st) => frame.strokes.includes(st.id))
          .map((st) => (
            InkPath(h, { d: st.sheetPath })
          ))), viewChild(script.pins
          .filter((p) => frame.pins.includes(p.n))
          .map((p) => (
            PinMark(h, { n: p.n, at: p.at, scale: 1.7 })
          )))))
  )
}

export const FrameBadge = <M>(h: Html.H<M>, { n, k }: { n: number; k: number }) => {
  const s = Math.max(k, 0.42)
  return (
    h.span.class("frame-badge").style(viewStyle({ height: 22 * s, minWidth: 22 * s, padding: `0 ${6.5 * s}px`, fontSize: 12 * s, top: 6 * s, right: 6 * s })).children(viewChild(n))
  )
}

export const ContactSheet = <M>(h: Html.H<M>, {
  mode,
  script,
  width,
  height,
  develop,
}: {
  mode: Mode
  script: Script
  width: number
  height?: number
  develop?: boolean
}) => {
  const area = captureArea(mode)
  const portrait = area.h > area.w
  const cell = portrait ? 440 : 640
  const fw0 = Math.min(cell, (960 * area.w) / area.h)
  const fh0 = (fw0 * area.h) / area.w
  const n = script.frames.length
  const w0 = 32 + cell * n + 14 * (n - 1)
  const h0 = 32 + fh0
  const k = Math.min(width / w0, (height ?? Infinity) / h0)
  return (
    h.div.class("sheet").style(viewStyle({ width: w0 * k, height: h0 * k, padding: 16 * k, gap: 14 * k, borderRadius: Math.max(2, 6 * k) })).children(viewChild(script.frames.map((f, idx) => (
        h.div.key(String(f.n)).class("sheet-frame").style(viewStyle({ width: cell * k, height: fh0 * k })).children(h.div.class(`sheet-card${develop ? " develop" : ""}`).style(viewStyle({ width: fw0 * k, height: fh0 * k, borderRadius: 10 * k, animationDelay: develop ? `${idx * 85}ms` : undefined })).children(KeyframeScene(h, { mode: mode, script: script, frame: f, scale: (fw0 * k) / area.w }), FrameBadge(h, { n: f.n, k: k })))
      ))))
  )
}
