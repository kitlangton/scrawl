// The stage's parts: the menu bar, the recording capsule, the scripted ink, the cursor, the keys,
// the caption and the contact sheet. Each is a view function of the timeline time `t`. The parts
// that change rarely are built through `h.lazy`, so a frame that moves nothing in them skips them.
import type { Html } from "@effect/ui/html"
import type { Mode } from "../domain/Demo.ts"
import { BROKEN, BrokenMacWindow, BrokenPhoneMirror, type Fix } from "./apps"
import { INK_SHADOW } from "./ink"
import { easeOutCubic, motion, smoother, springAt } from "./motion"
import {
  AGENT,
  AREA,
  clock,
  type Cursor as CursorState,
  INK,
  MAC_WINDOW,
  PHONE,
  PILL,
  type Pill,
  pillState,
  pillWidth,
  type Point,
  progress,
  type Rect,
  recStart,
  revealEnd,
  type Script,
  STAGE,
  strokeAt,
  T,
} from "./script"

export const px = (n: number) => `${n}px`

const pressedAt = (t: number, at: number) => t >= at - 60 && t < at + 160

// Ghostty becomes the key window once the cursor clicks into the OpenCode prompt.
export const terminalActive = (t: number) => t >= T.promptClick

/* ---------- ink ---------- */

export const InkPath = <M>(h: Html.H<M>, d: string) => (d ? h.path.attr("d", d).attr("fill", INK) : null)

const PinMark = <M>(h: Html.H<M>, n: number, at: Point, scale = 1) =>
  h.g.attr("transform", `translate(${at[0]} ${at[1]}) scale(${scale})`).children(
    h.circle.attrs({ r: "10", fill: INK, stroke: "#fff", "stroke-width": "2" }),
    h.svgText
      .attrs({
        y: "4.2",
        "text-anchor": "middle",
        "font-size": "11.5",
        "font-weight": "700",
        fill: "#fff",
        "font-family": "-apple-system, system-ui, sans-serif",
      })
      .children(String(n)),
  )

/* ---------- menu bar ---------- */

const APPLE =
  "M11.2 4.3c.6-.8 1-1.8.9-2.8-.9 0-2 .6-2.6 1.4-.6.7-1.1 1.7-.9 2.7 1 .1 2-.5 2.6-1.3zM12.1 5.8c-1.4-.1-2.7.8-3.3.8-.7 0-1.7-.8-2.9-.8C4.4 5.9 3 6.8 2.2 8.1c-1.6 2.7-.4 6.8 1.1 9 .8 1.1 1.7 2.3 2.8 2.3 1.1 0 1.6-.7 2.9-.7 1.4 0 1.8.7 2.9.7 1.2 0 2-1.1 2.7-2.2.9-1.3 1.2-2.5 1.2-2.6 0 0-2.4-.9-2.4-3.6 0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7z"

const MenuBarInner = <M>(h: Html.H<M>, _key: "menubar", active: boolean) =>
  h.div.class("menubar").children(
    h.div.class("menubar-left").children(
      h.svg.class("apple").attr("viewBox", "0 0 17 21").attr("aria-hidden", "true").children(h.path.attr("d", APPLE)),
      h.b(active ? "Ghostty" : "Pulse"),
      h.span("File"),
      h.span("Edit"),
      h.span("View"),
      h.span("Window"),
      h.span("Help"),
    ),
    h.div.class("menubar-right").children(
      h.span.class("menubar-extra menubar-scrawl").children(
        h.img.attrs({ src: "/menubar-icon@2x.png", width: "16", height: "16", decoding: "async", alt: "" }),
      ),
      h.span.class("menubar-extra").children(h.span.class("battery").children(h.i)),
      h.span.class("menubar-extra").children(
        h.svg.attr("viewBox", "0 0 20 14").class("wifi").attr("aria-hidden", "true").children(
          h.path.attr(
            "d",
            "M10 13.2l2.3-2.6a3.4 3.4 0 00-4.6 0zM4.9 7.5l1.5 1.7a5.4 5.4 0 017.2 0l1.5-1.7a7.6 7.6 0 00-10.2 0zM1.6 4.1l1.5 1.7a10 10 0 0113.8 0l1.5-1.7a12.2 12.2 0 00-16.8 0z",
          ),
        ),
      ),
      h.span.class("menubar-extra").children(
        h.svg.attr("viewBox", "0 0 16 16").class("spot").attr("aria-hidden", "true").children(
          h.circle.attrs({ cx: "6.6", cy: "6.6", r: "4.6", fill: "none", stroke: "currentColor", "stroke-width": "1.7" }),
          h.path.attrs({ d: "M10 10l4 4", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round" }),
        ),
      ),
      h.span.class("menubar-extra").children(
        h.svg.attr("viewBox", "0 0 18 16").class("cc").attr("aria-hidden", "true").children(
          h.rect.attrs({ x: "1", y: "1.5", width: "16", height: "5.6", rx: "2.8", fill: "none", stroke: "currentColor", "stroke-width": "1.3" }),
          h.circle.attrs({ cx: "4.4", cy: "4.3", r: "1.7" }),
          h.rect.attrs({ x: "1", y: "8.9", width: "16", height: "5.6", rx: "2.8" }),
          h.circle.attrs({ cx: "13.6", cy: "11.7", r: "1.7", fill: "#2b2b33" }),
        ),
      ),
      h.span.class("menubar-clock").children("Tue Oct 13  9:41 AM"),
    ),
  )

export const MenuBar = <M>(h: Html.H<M>, t: number) => h.lazy(MenuBarInner, "menubar", terminalActive(t))

/* ---------- the recording capsule ---------- */

const Chip = <M>(
  h: Html.H<M>,
  w: number | undefined,
  options: { readonly on?: boolean; readonly primary?: boolean; readonly pressed?: boolean; readonly round?: boolean },
) =>
  h.span
    .class("chip", options.on === true && "on", options.primary === true && "primary", options.pressed === true && "pressed", options.round === true && "round")
    .style({ width: px(w ?? 0) })

const Divider = <M>(h: Html.H<M>) => h.span.class("island-divider")

const CloseChip = <M>(h: Html.H<M>, w: number | undefined) =>
  Chip(h, w, { round: true }).children(h.svg.attr("viewBox", "0 0 10 10").attr("aria-hidden", "true").children(h.path.attr("d", "M2 2l6 6M8 2L2 8")))

interface IslandProps {
  readonly state: Pill
  readonly phone: boolean
  // The iPhone chip was clicked (`phonePressed` while the button is down).
  readonly phoneOn: boolean
  readonly phonePressed: boolean
  readonly recText: string
  // 1 while the switch chips show, 0 once they've folded into Cancel · Finish.
  readonly chips: number
}

const islandItems = (state: Pill, phone: boolean, chips: number): ReadonlyArray<number> => {
  const reveal = phone ? PILL.items.revealPhone : PILL.items.reveal
  if (state === "notch" || state === "reveal") return reveal
  if (state === "recording") return chips > 0.5 ? reveal : PILL.items.recording
  return PILL.items[state]
}

const fold = (k: number) => (k > 0.001 && k < 0.999 ? `blur(${(Math.sin(Math.PI * k) * 2).toFixed(2)}px)` : undefined)

// The recording capsule: the lead (dot + clock) stays pinned to the left edge while the trailing
// items swap in place, the switch chips fading out as Cancel · Finish fade in (src/ui.rs).
const RecordingContent = <M>(h: Html.H<M>, p: IslandProps) => {
  const reveal = p.phone ? PILL.items.revealPhone : PILL.items.reveal
  const [cancel, finish] = PILL.items.recording.slice(2)
  return [
    h.span.class("island-lead").style({ width: px(reveal[0] ?? 0) }).children(
      h.span.class("rec-slot").children(h.i.class("rec-halo"), h.i.class("rec-dot")),
      h.b(p.recText),
    ),
    Divider(h),
    h.span.class("island-trail").children(
      p.chips > 0.001 &&
        h.span.class("island-chips").style({ opacity: String(p.chips), filter: fold(p.chips) }).children(
          Chip(h, reveal[2], {}).children("Area"),
          Chip(h, reveal[3], {}).children("Window"),
          Chip(h, reveal[4], { on: !p.phoneOn }).children("Screen"),
          p.phone && Chip(h, reveal[5], { on: p.phoneOn, pressed: p.phonePressed }).children("iPhone"),
          Divider(h),
          CloseChip(h, reveal[reveal.length - 1]),
        ),
      p.chips < 0.999 &&
        h.span.class("island-controls").style({ opacity: String(1 - p.chips), filter: fold(p.chips) }).children(
          Chip(h, cancel, {}).children("Cancel"),
          Chip(h, finish, { primary: true }).children("Finish"),
        ),
    ),
  ]
}

const IslandContent = <M>(h: Html.H<M>, p: IslandProps) => {
  const [lead, , c2, c3, c4] = islandItems(p.state, p.phone, p.chips)
  if (p.state === "reveal" || p.state === "recording") return RecordingContent(h, p)
  if (p.state === "processing")
    return [
      h.span.class("island-lead").style({ width: px(lead ?? 0) }).children(
        h.span.class("orbit").children(
          Array.from({ length: 8 }, (_, i) =>
            h.i.key(String(i)).style({
              transform: `rotate(${i * 45}deg) translateY(-7.2px)`,
              animationDelay: `${(i / 8) * 0.476 - 0.476}s`,
            }),
          ),
        ),
        h.b("Processing…"),
      ),
    ]
  if (p.state === "copied")
    return [
      h.span.class("island-lead").style({ width: px(lead ?? 0) }).children(
        h.span.class("check").children(h.svg.attr("viewBox", "0 0 12 12").attr("aria-hidden", "true").children(h.path.attr("d", "M2.6 6.3l2.2 2.2 4.6-4.9"))),
        h.b("Copied"),
      ),
      Divider(h),
      Chip(h, c2, { primary: true }).children("Paste"),
      Chip(h, c3, {}).children("Inspect"),
      CloseChip(h, c4),
    ]
  return []
}

interface Leaving {
  readonly state: Pill
  readonly opacity: number
}

const IslandInner = <M>(
  h: Html.H<M>,
  _key: "island",
  state: Pill,
  phone: boolean,
  phoneOn: boolean,
  phonePressed: boolean,
  recText: string,
  chips: number,
  gone: boolean,
  leavingState: Pill | null,
  leavingOpacity: number,
) => {
  const props: IslandProps = { state, phone, phoneOn, phonePressed, recText, chips }
  const leaving: Leaving | null = leavingState === null ? null : { state: leavingState, opacity: leavingOpacity }
  const recording = state === "reveal" || state === "recording"
  return h.div
    .class("island", state, recording && "pinned", gone && "gone")
    .style({ left: px(PILL.cx), top: px(PILL.top), width: px(pillWidth(islandItems(state, phone, chips))), height: px(PILL.h) })
    .attr("aria-hidden", gone ? "true" : "false")
    .children(
      leaving &&
        h.div
          .class("island-content island-leaving")
          .style({ opacity: String(leaving.opacity) })
          .attr("aria-hidden", "true")
          .children(IslandContent(h, { ...props, state: leaving.state, chips: 0, phoneOn: false, phonePressed: false })),
      // One key across reveal and recording, so the lead never remounts when the chips fold.
      h.div.key(recording ? "recording" : state).class("island-content").children(IslandContent(h, props)),
    )
}

// The HUD's content cross-fades when its state changes: the old chips fade out in place over
// 140 ms while the new ones fade in, instead of vanishing in one frame.
const ISLAND_SWAPS: ReadonlyArray<readonly [number, Pill]> = [
  [T.finish + 50, "recording"],
  [T.copied, "processing"],
]

const FOLD_MS = 160

export const Island = <M>(h: Html.H<M>, t: number, mode: Mode) => {
  const state = pillState(t, mode)
  const phone = mode === "iphone"
  const end = revealEnd(mode)
  const chips = t < end ? 1 : +(1 - smoother((t - end) / FOLD_MS)).toFixed(3)
  const gone = state === "notch" || t >= T.paste
  const swap = ISLAND_SWAPS.find(([at]) => t >= at && t < at + 140)
  const recording = state === "reveal" || state === "recording"
  return h.lazy(
    IslandInner,
    "island",
    state,
    phone,
    phone && t >= T.phoneClick - 60,
    phone && pressedAt(t, T.phoneClick),
    recording ? clock(t - recStart(mode, t)) : clock(T.finish - recStart(mode, t)),
    state === "notch" ? 1 : chips,
    gone,
    swap ? swap[1] : null,
    swap ? +(1 - smoother((t - swap[0]) / 140)).toFixed(3) : 0,
  )
}

/* ---------- glow, ink, ripples, cursor, keys ---------- */

const smoothstep = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return k * k * (3 - 2 * k)
}

// A tap-started Screen recording: a soft red glow along the display's edges rises in 0.12 s and is
// gone by 1.1 s (laser_overlay.metal), so the start shows without the picker.
export const EdgeGlow = <M>(h: Html.H<M>, t: number) => {
  const s = (t - T.keysUp) / 1000
  if (s <= 0 || s >= 1.1) return null
  const env = smoothstep(0, 0.12, s) * (1 - smoothstep(0.35, 1.1, s))
  return h.div.class("edge-glow").style({ opacity: String(+env.toFixed(3)) }).attr("aria-hidden", "true")
}

export const Ink = <M>(h: Html.H<M>, t: number, script: Script) => {
  if (t < T.circle[0]) return null
  const fade = 1 - progress(t, T.finish, T.finish + 280)
  if (fade <= 0) return null
  const m = motion()
  return h.svg
    .class("ink")
    .attr("viewBox", `0 0 ${STAGE.w} ${STAGE.h}`)
    .style({ opacity: String(fade), filter: INK_SHADOW.filter })
    .children(
      script.strokes.map((s) => {
        const live = strokeAt(s, t)
        return live && live.d ? h.path.key(s.id).attr("d", live.d).attr("fill", INK) : null
      }),
      script.pins.map((p) => {
        if (t < p.t) return null
        const age = t - p.t
        const scale = age > 1200 ? 1 : Math.max(0, springAt(age, m.pin))
        return PinMark(h, p.n, p.at, scale).key(String(p.n))
      }),
    )
}

export const Ripples = <M>(h: Html.H<M>, t: number, script: Script) => {
  const { rippleMs, rippleAlpha } = motion()
  const active = script.clicks.filter((c) => t > c.t && t < c.t + rippleMs)
  if (!active.length) return null
  return h.svg
    .class("ink")
    .attr("viewBox", `0 0 ${STAGE.w} ${STAGE.h}`)
    .children(
      active.map((c) => {
        const p = progress(t, c.t, c.t + rippleMs)
        // A quick ring that opens fast and fades on a convex tail.
        const fade = (1 - p) * (1 - p)
        return h.circle.key(String(c.t)).attrs({
          cx: String(c.at[0]),
          cy: String(c.at[1]),
          r: String(6 + 16 * easeOutCubic(p)),
          fill: "none",
          stroke: "#fff",
          "stroke-width": "1.5",
          opacity: String(rippleAlpha * fade),
        })
      }),
    )
}

const IBEAM = "M1.5 1.5c2 0 3.5.6 3.5 2v13c0 1.4-1.5 2-3.5 2M8.5 1.5c-2 0-3.5.6-3.5 2v13c0 1.4 1.5 2 3.5 2M3 10h4"

export const Cursor = <M>(h: Html.H<M>, c: CursorState, ibeam: boolean) => {
  const [x, y] = c.at
  return h.div
    .class("cursor")
    .style({ transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)` })
    .children(
      c.shift
        ? h.svg
            .class("cursor-glyph")
            .attrs({ width: "26", height: "26", viewBox: "0 0 26 26" })
            .style({ transform: `translate(-2px, -24px) scale(${c.pressed ? 0.94 : 1})` })
            .children(
              h.path.attrs({ d: "M3 23l2-7L18 3l5 5L10 21z", fill: "#f2f2f2", stroke: "#111", "stroke-width": "1.3", "stroke-linejoin": "round" }),
              h.path.attrs({ d: "M3 23l2-7 5 5z", fill: "#ff3b30", stroke: "#111", "stroke-width": "1.3", "stroke-linejoin": "round" }),
              h.path.attrs({ d: "M15.5 5.5l5 5", stroke: "#111", "stroke-width": "1.3" }),
            )
        : ibeam
          ? h.svg
              .attrs({ width: "10", height: "20", viewBox: "0 0 10 20" })
              .style({ transform: "translate(-5px, -10px)" })
              .children(
                h.path.attrs({ d: IBEAM, fill: "none", stroke: "#fff", "stroke-width": "3", "stroke-linecap": "round" }),
                h.path.attrs({ d: IBEAM, fill: "none", stroke: "#000", "stroke-width": "1.1", "stroke-linecap": "round" }),
              )
          : h.svg
              .class("cursor-glyph")
              .attrs({ width: "22", height: "28", viewBox: "0 0 22 28" })
              .style({ transform: `translate(-2px, -2px) scale(${c.pressed ? 0.88 : 1})`, transformOrigin: "2px 2px" })
              .children(
                h.path.attrs({ d: "M2 2v20.5l5.2-5 3.4 8 3.6-1.5-3.4-7.8h7.3z", fill: "#000", stroke: "#fff", "stroke-width": "1.6", "stroke-linejoin": "round" }),
              ),
      c.shift && h.span.class("cursor-key").children("⇧"),
    )
}

const KEYS = ["⌥", "⇧", "S"]

// The two taps of ⌥⇧S: one starts recording as the keys come up, the next finishes as S goes down.
const TAPS = [
  { down: T.keys, up: T.keysUp },
  { down: T.finish - 160, up: T.finish + 120 },
]

export const Keys = <M>(h: Html.H<M>, t: number, mode: Mode) => {
  const cx = mode === "mac" ? MAC_WINDOW.x + MAC_WINDOW.w / 2 : PHONE.x + PHONE.w / 2
  const tap = TAPS.find((k) => t >= k.down - 150 && t < k.up + 350)
  const paste = t >= T.paste - 400 && t < T.paste + 500
  if (tap) {
    const out = progress(t, tap.up, tap.up + 350)
    return h.div
      .class("keys")
      .style({ left: px(cx), top: px(646), opacity: String((1 - out) * Math.min(1, progress(t, tap.down - 150, tap.down))) })
      .children(KEYS.map((k, i) => h.kbd.key(k).class(t >= tap.down + i * 80 && t < tap.up && "down").children(k)))
  }
  if (paste) {
    const out = progress(t, T.paste + 250, T.paste + 500)
    return h.div
      .class("keys small")
      .style({
        left: px(AGENT.x + AGENT.w / 2),
        top: px(AGENT.y + AGENT.h - 150),
        opacity: String((1 - out) * Math.min(1, progress(t, T.paste - 400, T.paste - 250))),
      })
      .children(
        h.kbd.class(t >= T.paste - 300 && t < T.paste + 250 && "down").children("⌥"),
        h.kbd.class(t >= T.paste - 150 && t < T.paste + 250 && "down").children("⇧"),
        h.kbd.class(t >= T.paste && t < T.paste + 200 && "down").children("V"),
      )
  }
  return null
}

/* ---------- the caption ---------- */

// The spoken words follow the pen: each clause's pill sits beside the mark it describes.
// Both clauses occupy the same CSS grid cell so the pill size stays constant and never reflows.
const ramp = (t: number, a: number, b: number) => (t <= a ? 0 : t >= b ? 1 : (t - a) / (b - a))

type Word = readonly [string, number, number]

export const Caption = <M>(h: Html.H<M>, t: number, script: Script) => {
  const { words: all, clause2 } = script.narration
  const first = all[0]?.[1] ?? 0
  if (t < first - 300 || t > T.finish + 400) return null
  const m = motion()
  const swap = (all[clause2]?.[1] ?? 0) - 60
  const c1Words = all.slice(0, clause2)
  const c2Words = all.slice(clause2)

  const envIn = easeOutCubic(progress(t, first - 280, first - 20))
  const envOut = 1 - easeOutCubic(progress(t, T.finish, T.finish + 320))
  const opacity = Math.min(envIn, envOut)
  if (opacity <= 0.005) return null

  // The pill travels to the second mark on a minimum-jerk curve while the clauses cross.
  const glide = smoother(progress(t, swap - 240, swap + 300))
  const [a, b] = script.speech
  const x = a[0] + (b[0] - a[0]) * glide
  const y = a[1] + (b[1] - a[1]) * glide + (1 - envIn) * 4

  const D = m.clauseMs
  const c1Out = easeOutCubic(progress(t, swap - 0.6 * D, swap + 0.1 * D))
  const c2In = easeOutCubic(progress(t, swap - 0.25 * D, swap + 0.75 * D))
  // Loudness envelope for the wave: eases up into speech and back down after it.
  let talk = 0
  for (const [, at, end] of all) talk = Math.max(talk, Math.min(ramp(t, at - 90, at + 30), 1 - ramp(t, end + 60, end + 260)))

  const renderWord = ([w, at, end]: Word, i: number) => {
    const dt = t - (at - 35)
    const text = w.replace("—", "⁠—⁠")
    if (dt <= 0) return h.span.key(String(i)).class("w-slot").children(h.span.class("w pending").children(text), " ")
    const appear = easeOutCubic(dt / m.wordMs)
    const rise = (1 - appear) * m.wordRise
    const blur = (1 - appear) * m.wordBlur
    // The word being spoken sits at full white; spoken words settle back to 68%.
    const now = Math.min(ramp(t, at - 80, at), 1 - ramp(t, end + 120, end + 340))
    return h.span.key(String(i)).class("w-slot").children(
      h.span
        .class("w")
        .style({
          opacity: String(appear),
          color: `rgba(255, 255, 255, ${(0.68 + 0.32 * now).toFixed(3)})`,
          transform: rise > 0.02 ? `translate3d(0, ${rise.toFixed(2)}px, 0)` : undefined,
          filter: blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : undefined,
        })
        .children(text),
      " ",
    )
  }

  const clauseStyle = (shown: number, dir: number): Html.Style => ({
    opacity: String(shown),
    transform: shown < 0.999 ? `translate3d(0, ${(dir * 3 * (1 - shown)).toFixed(2)}px, 0)` : undefined,
    filter: shown > 0.001 && shown < 0.999 && m.wordBlur > 0 ? `blur(${(m.wordBlur * (1 - shown)).toFixed(2)}px)` : undefined,
  })

  return h.div
    .class("caption")
    .style({ transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) translate(-100%, -50%)`, opacity: String(opacity) })
    .children(
      h.span.class("wave").children(
        [0, 1, 2, 3, 4].map((i) => {
          const amp = 0.16 + talk * (0.19 + 0.65 * Math.abs(Math.sin(t / (90 + i * 23) + i * 1.7)))
          return h.i.key(String(i)).style({ transform: `scaleY(${amp.toFixed(3)})` })
        }),
      ),
      h.div.class("caption-clauses").children(
        h.p.class("caption-clause").style(clauseStyle(1 - c1Out, -1)).attr("aria-hidden", c1Out >= 0.99 ? "true" : "false").children(c1Words.map(renderWord)),
        h.p.class("caption-clause").style(clauseStyle(c2In, 1)).attr("aria-hidden", c2In <= 0.01 ? "true" : "false").children(c2Words.map(renderWord)),
      ),
    )
}

/* ---------- keyframes and the contact sheet ---------- */

const captureArea = (mode: Mode): Rect => (mode === "mac" ? AREA : { x: PHONE.x - 6, y: PHONE.y - 6, w: PHONE.w + 12, h: PHONE.h + 12 })

type Frame = Script["frames"][number]

const KeyframeSceneInner = <M>(h: Html.H<M>, frame: Frame, mode: Mode, script: Script, scale: number) => {
  const area = captureArea(mode)
  return h.div
    .class("sheet-scene wallpaper")
    .style({ width: px(STAGE.w), height: px(STAGE.h), transform: `scale(${scale}) translate(${-area.x}px, ${-area.y}px)` })
    .children(
      mode === "mac" ? BrokenMacWindow(h) : BrokenPhoneMirror(h),
      h.svg
        .class("ink")
        .attr("viewBox", `0 0 ${STAGE.w} ${STAGE.h}`)
        .style({ filter: INK_SHADOW.filter })
        .children(
          script.strokes.filter((st) => frame.strokes.includes(st.id)).map((st) => (st.sheetPath ? h.path.key(st.id).attr("d", st.sheetPath).attr("fill", INK) : null)),
          script.pins.filter((p) => frame.pins.includes(p.n)).map((p) => PinMark(h, p.n, p.at, 1.7).key(String(p.n))),
        ),
    )
}

export const KeyframeScene = <M>(h: Html.H<M>, mode: Mode, script: Script, frame: Frame, scale: number) =>
  h.lazy(KeyframeSceneInner, frame, mode, script, scale)

// Corner index badge drawn by render.rs: a 22px dark pill with a faint ring, top-right.
export const FrameBadge = <M>(h: Html.H<M>, n: number, k: number) => {
  const s = Math.max(k, 0.42)
  return h.span
    .class("frame-badge")
    .style({ height: px(22 * s), minWidth: px(22 * s), padding: `0 ${6.5 * s}px`, fontSize: px(12 * s), top: px(6 * s), right: px(6 * s) })
    .children(String(n))
}

// Same geometry as render_contact_sheet: 640px cells (440 for portrait), 16px padding, 14px gaps,
// 10px card radius with a 1px #2e2e30 rim on a #141414 sheet.
const ContactSheetInner = <M>(h: Html.H<M>, script: Script, mode: Mode, width: number, height: number, develop: boolean) => {
  const area = captureArea(mode)
  const portrait = area.h > area.w
  const cell = portrait ? 440 : 640
  const fw0 = Math.min(cell, (960 * area.w) / area.h)
  const fh0 = (fw0 * area.h) / area.w
  const n = script.frames.length
  const w0 = 32 + cell * n + 14 * (n - 1)
  const h0 = 32 + fh0
  const k = Math.min(width / w0, height / h0)
  return h.div
    .class("sheet")
    .style({ width: px(w0 * k), height: px(h0 * k), padding: px(16 * k), gap: px(14 * k), borderRadius: px(Math.max(2, 6 * k)) })
    .children(
      script.frames.map((f, idx) =>
        h.div.key(String(f.n)).class("sheet-frame").style({ width: px(cell * k), height: px(fh0 * k) }).children(
          h.div
            .class("sheet-card", develop && "develop")
            .style({ width: px(fw0 * k), height: px(fh0 * k), borderRadius: px(10 * k), animationDelay: develop ? `${idx * 85}ms` : undefined })
            .children(KeyframeScene(h, mode, script, f, (fw0 * k) / area.w), FrameBadge(h, f.n, k)),
        ),
      ),
    )
}

export const ContactSheet = <M>(h: Html.H<M>, mode: Mode, script: Script, width: number, height: number, develop: boolean) =>
  h.lazy(ContactSheetInner, script, mode, width, height, develop)

/* ---------- the fix ---------- */

// The fix lands in diff order: the badge first, then the rows and the button row together. Those two
// share a start because the rows push the buttons down while the buttons rise out of their clip; any
// offset between them makes the button row bob down, up and down again. A spring within `eps` of rest
// snaps to exactly 1: the rows use a coarser eps because their padding is layout, and a long
// sub-pixel creep only shows as rounding shimmer.
const settled = (ms: number, s: { duration: number; bounce: number }, eps = 0.001) => {
  const v = springAt(ms, s)
  return ms > 250 && Math.abs(1 - v) < eps ? 1 : v
}

// The sheen starts as each element locks in, about 40% of its spring's duration after it starts.
const sheenAt = (ms: number, s: { duration: number }, sheenMs: number) => {
  const p = (ms - s.duration * 400) / sheenMs
  return p < 0 || p > 1 ? -1 : (p + smoother(p)) / 2
}

export function fixState(t: number): Fix {
  if (t < T.fix[0]) return BROKEN
  const m = motion()
  const ms = t - T.fix[0]
  return {
    badge: settled(ms, m.badge),
    rows: settled(ms - m.stagger, m.rows, 0.01),
    actions: settled(ms - m.stagger, m.actions),
    badgeSheen: sheenAt(ms, m.badge, m.sheenMs),
    actionsSheen: sheenAt(ms - m.stagger, m.actions, m.sheenMs),
  }
}

// When each diff hunk lands on the stage (ms after T.fix[0]): the badge, then rows and buttons.
export const hunkDelay = (hunk: number) => (hunk === 0 ? 0 : motion().stagger)

export const phoneLive = (t: number) => Math.min(progress(t, T.phoneRecord, T.phoneRecord + 300), 1 - progress(t, T.finish, T.finish + 300))
