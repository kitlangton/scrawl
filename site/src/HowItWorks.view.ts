// generated from src/HowItWorks.tsx@6ebb75ffd2d38957a949d8e11a7f225274df34d993db918159019868f04826e4
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { BROKEN } from "./demo/apps"
import { INK_SHADOW, inkPath } from "./demo/ink"
import { smoother, springAt } from "./demo/motion"
import { AREA, lerp, NARRATION, progress, type Rect, type Script, STAGE, strokeAt, T } from "./demo/script"
import { MacWindow } from "./demo/apps.view.ts"
import { InkPath } from "./demo/ink.view.ts"
import { FrameBadge, KeyframeScene, MenuBar } from "./demo/stage-parts.view.ts"
import { Terminal } from "./demo/terminal.view.ts"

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

const W = 480

const H = 288

type Spring = { duration: number; bounce: number }

const SNAPPY: Spring = { duration: 0.25, bounce: 0 }

const CALM: Spring = { duration: 0.4, bounce: 0 }

const SMOOTH: Spring = { duration: 0.45, bounce: 0 }

const CAMERA: Spring = { duration: 1.1, bounce: 0 }

const RETURN: Spring = { duration: 0.9, bounce: 0 }

const spring = (t: number, at: number, s: Spring) => Math.min(1, springAt(t - at, s))

const fadeOut = (t: number, at: number, ms = 450) => 1 - smoother((t - at) / ms)

const listeners = new Set<(now: number) => void>()

let raf = 0

const frame = (now: number) => {
  for (const l of listeners) l(now)
  raf = listeners.size ? requestAnimationFrame(frame) : 0
}

const TRACK_Y = 206

const X0 = 24

const X1 = 456

const SWEEP: [number, number] = [300, 3900]

const PAUSE: [number, number] = [252, 352]

const timeAt = (x: number) => SWEEP[0] + ((x - X0) / (X1 - X0)) * (SWEEP[1] - SWEEP[0])

type Moment = { x: number; kind: "draw" | "click" | "cue"; label: string; n: number }

const MOMENTS: Moment[] = [
  { x: 88, kind: "draw", label: "draw", n: 1 },
  { x: 198, kind: "click", label: "click", n: 2 },
  { x: 404, kind: "cue", label: "“now”", n: 3 },
]

const MARK_COLOR = { draw: "#ff3b30", click: "#f5f5f7", cue: "#ffd60a" }

const THUMB = { w: 92, h: 62, top: 54 }

const RATE = 1.5

const SPEECH_START = 300

const recAt = (t: number) => (t - SPEECH_START) * RATE

const DURATION = T.finish - T.record

const AXIS = { y: 30, x0: 24, x1: 456 }

const axisX = (ms: number) => lerp(AXIS.x0, AXIS.x1, ms / DURATION)

const ROW = { x: 150, top: [62, 168], thumbW: 110 }

const THUMB_H = (ROW.thumbW * AREA.h) / AREA.w

const FULL: Rect = { x: 0, y: 0, w: STAGE.w, h: STAGE.h }

const VIEW: Rect = (() => {
  const h = AREA.h + 40
  const w = (h * W) / H
  return { x: AREA.x + AREA.w / 2 - w / 2, y: AREA.y + AREA.h / 2 - h / 2, w, h }
})()

const lerpRect = (a: Rect, b: Rect, k: number): Rect => ({ x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), w: lerp(a.w, b.w, k), h: lerp(a.h, b.h, k) })

const CROP_INK: [number, number] = [500, 1700]

const CROP_AT = 2000

const ZOOM_AT = 2900

const BACK_AT = 6200

const COMMAND = `scrawl zoom latest --at "colliding"`

const TYPE: [number, number] = [300, 300 + COMMAND.length * 28]

const CELLS_AT = TYPE[1] + 350

const CELL = { w: 102, h: 58, gap: 8, top: 58 }

const ZOOM_FROM = 2860

const ZOOM_STEP = 2000 / 11

const zoomClock = (ms: number) => `0:${String(Math.floor(ms / 1000)).padStart(2, "0")}.${String(Math.round(ms % 1000)).padStart(3, "0")}`

export const Thumb = <M>(h: Html.H<M>, { kind, n }: { kind: Moment["kind"]; n: number }) => {
  const { w, h } = THUMB
  return (
    h.g.children(h.rect.attr("width", viewAttr(w)).attr("height", viewAttr(h)).attr("rx", "7").attr("fill", "#1c1c1f").attr("stroke", "rgba(255,255,255,.12)"), viewChild([0, 1, 2].map((i) => (
        h.circle.key(String(i)).attr("cx", viewAttr(9 + i * 6)).attr("cy", "8").attr("r", "2").attr("fill", "rgba(255,255,255,.22)")
      ))), viewChild(kind === "cue" ? (
        [h.rect.attr("x", "10").attr("y", "18").attr("width", "40").attr("height", "5").attr("rx", "2.5").attr("fill", "rgba(255,255,255,.5)"), viewChild([14, 22, 18, 28, 24, 32].map((v, i) => (
            h.rect.key(String(i)).attr("x", viewAttr(12 + i * 11)).attr("y", viewAttr(54 - v)).attr("width", "7").attr("height", viewAttr(v)).attr("rx", "1.5").attr("fill", "#0a84ff").attr("opacity", "0.75")
          )))].flat()
      ) : (
        [h.rect.attr("x", "10").attr("y", "18").attr("width", "34").attr("height", "5").attr("rx", "2.5").attr("fill", "rgba(255,255,255,.5)"), h.rect.attr("x", "48").attr("y", "17").attr("width", "18").attr("height", "7").attr("rx", "3.5").attr("fill", "#30d158").attr("opacity", "0.85"), viewChild([30, 38].map((y) => (
            h.rect.key(String(y)).attr("x", "10").attr("y", viewAttr(y)).attr("width", "60").attr("height", "4").attr("rx", "2").attr("fill", "rgba(255,255,255,.16)")
          ))), h.rect.attr("x", "52").attr("y", "46").attr("width", "30").attr("height", "9").attr("rx", "3").attr("fill", "#0a84ff")].flat()
      )), viewChild(kind === "draw" && h.ellipse.attr("cx", "42").attr("cy", "20.5").attr("rx", "30").attr("ry", "9").attr("fill", "none").attr("stroke", "#ff3b30").attr("stroke-width", "2").attr("transform", "rotate(-4 42 20.5)")), viewChild(kind === "click" && (
        [h.circle.attr("cx", "67").attr("cy", "50.5").attr("r", "9").attr("fill", "none").attr("stroke", "#fff").attr("stroke-width", "1.4").attr("opacity", "0.7"), h.circle.attr("cx", "67").attr("cy", "50.5").attr("r", "2.6").attr("fill", "#fff")]
      )), h.rect.attr("x", viewAttr(w - 21)).attr("y", "5").attr("width", "16").attr("height", "14").attr("rx", "7").attr("fill", "rgba(18,18,20,.86)").attr("stroke", "rgba(255,255,255,.16)"), h.svgText.attr("x", viewAttr(w - 13)).attr("y", "15").attr("text-anchor", "middle").attr("font-size", "9").attr("font-weight", "700").attr("fill", "#fff").children(viewChild(n)))
  )
}

export const MomentsDiagram = <M>(h: Html.H<M>, { t }: { t: number }) => {
  const x = lerp(X0, X1, progress(t, SWEEP[0], SWEEP[1]))
  const env = fadeOut(t, 6900)
  const headIn = smoother(progress(t, 0, 300)) * (1 - smoother(progress(t, SWEEP[1], SWEEP[1] + 300)))
  const pauseIn = smoother(progress(t, timeAt(PAUSE[0]), timeAt(PAUSE[0]) + 300))
  const seg = (a: number, b: number) => (x > a ? h.line.attr("x1", viewAttr(a)).attr("x2", viewAttr(Math.min(x, b))).attr("y1", viewAttr(TRACK_Y)).attr("y2", viewAttr(TRACK_Y)) : null)
  return (
    h.svg.class("how-svg").attr("viewBox", viewAttr(`0 0 ${W} ${H}`)).attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.line.attr("x1", viewAttr(X0)).attr("x2", viewAttr(X1)).attr("y1", viewAttr(TRACK_Y)).attr("y2", viewAttr(TRACK_Y)).attr("stroke", "rgba(255,255,255,.08)").attr("stroke-width", "2").attr("stroke-linecap", "round"), h.g.attr("opacity", viewAttr(env)).children(h.g.attr("stroke", "rgba(255,255,255,.4)").attr("stroke-width", "2").attr("stroke-linecap", "round").children(viewChild(seg(X0, PAUSE[0])), viewChild(seg(PAUSE[1], X1))), h.g.attr("stroke", "rgba(255,255,255,.4)").attr("stroke-width", "2").attr("stroke-dasharray", "2 5").attr("stroke-linecap", "round").children(viewChild(seg(PAUSE[0], PAUSE[1]))), h.svgText.class("how-label").attr("x", viewAttr((PAUSE[0] + PAUSE[1]) / 2)).attr("y", viewAttr(TRACK_Y + 26)).attr("text-anchor", "middle").attr("opacity", viewAttr(pauseIn * 0.7)).children("pause"), viewChild(MOMENTS.map((m) => {
          const at = timeAt(m.x)
          const mark = spring(t, at, SNAPPY)
          const rise = spring(t, at + 60, CALM)
          const ripple = progress(t, at, at + 460)
          const stemTop = THUMB.top + THUMB.h + 6
          return (
            h.g.key(String(m.n)).children(viewChild(rise > 0 && (
                [h.line.attr("x1", viewAttr(m.x)).attr("x2", viewAttr(m.x)).attr("y1", viewAttr(TRACK_Y - 8)).attr("y2", viewAttr(lerp(TRACK_Y - 8, stemTop, rise))).attr("stroke", "rgba(255,255,255,.18)").attr("stroke-width", "1"), h.g.attr("transform", viewAttr(`translate(${m.x - THUMB.w / 2} ${(THUMB.top + (1 - rise) * 30).toFixed(2)})`)).attr("opacity", viewAttr(rise)).children(Thumb(h, { kind: m.kind, n: m.n }))]
              )), viewChild(mark > 0 && (
                [viewChild(ripple < 1 && (
                    h.circle.attr("cx", viewAttr(m.x)).attr("cy", viewAttr(TRACK_Y)).attr("r", viewAttr(5 + 13 * (1 - (1 - ripple) ** 3))).attr("fill", "none").attr("stroke", viewAttr(MARK_COLOR[m.kind])).attr("stroke-width", "1.5").attr("opacity", viewAttr(0.6 * (1 - ripple) ** 2))
                  )), h.circle.attr("cx", viewAttr(m.x)).attr("cy", viewAttr(TRACK_Y)).attr("r", viewAttr(5 * (0.6 + 0.4 * mark))).attr("fill", viewAttr(MARK_COLOR[m.kind])).attr("opacity", viewAttr(mark)), h.svgText.class("how-label").attr("x", viewAttr(m.x)).attr("y", viewAttr(TRACK_Y + 26)).attr("text-anchor", "middle").attr("opacity", viewAttr(mark * 0.9)).children(viewChild(m.label))].flat()
              )))
          )
        }))), h.g.attr("opacity", viewAttr(headIn)).attr("transform", viewAttr(`translate(${x.toFixed(2)} 0)`)).children(h.line.attr("y1", viewAttr(TRACK_Y - 14)).attr("y2", viewAttr(TRACK_Y + 8)).attr("stroke", "#fff").attr("stroke-width", "1.5").attr("stroke-linecap", "round")))
  )
}

export const WordsDiagram = <M>(h: Html.H<M>, { t, script }: { t: number; script: Script | null }) => {
  const { words, clause2 } = NARRATION.mac
  const rec = recAt(t)
  const env = fadeOut(t, 9300)
  const rel = words.map(([w, at, end]) => [w, at - T.record, end - T.record] as const)
  const clauses = [rel.slice(0, clause2), rel.slice(clause2)]
  const frames = script?.frames ?? []
  const head = Math.max(0, Math.min(DURATION, rec))
  const headIn = smoother(progress(t, SPEECH_START, SPEECH_START + 300)) * (1 - smoother(progress(rec, DURATION - 300, DURATION)))
  return (
    [h.svg.class("how-svg").attr("viewBox", viewAttr(`0 0 ${W} ${H}`)).attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.line.attr("x1", viewAttr(AXIS.x0)).attr("x2", viewAttr(AXIS.x1)).attr("y1", viewAttr(AXIS.y)).attr("y2", viewAttr(AXIS.y)).attr("stroke", "rgba(255,255,255,.08)").attr("stroke-width", "2").attr("stroke-linecap", "round"), h.g.attr("opacity", viewAttr(env)).children(viewChild(rel.map(([, at], i) => {
            const on = smoother(progress(rec, at - 35, at + 165))
            return on > 0 ? h.rect.key(String(i)).attr("x", viewAttr(axisX(at) - 1)).attr("y", viewAttr(AXIS.y - 6)).attr("width", "2").attr("height", "12").attr("rx", "1").attr("fill", "#f5f5f7").attr("opacity", viewAttr(0.75 * on)) : null
          })), viewChild(clauses.map((c, i) => {
            const f = frames[i]
            const shown = f ? spring(rec / RATE, f.t / RATE, CALM) : 0
            if (shown <= 0) return null
            const a = axisX(c[0][1]) - 3
            const b = axisX(c[c.length - 1][1]) + 5
            return (
              h.path.key(String(i)).attr("d", viewAttr(`M${a} ${AXIS.y + 11}v4H${b}v-4`)).attr("fill", "none").attr("stroke", "rgba(255,255,255,.35)").attr("stroke-width", "1").attr("opacity", viewAttr(shown)).attr("transform", viewAttr(`translate(0 ${((1 - shown) * -3).toFixed(2)})`))
            )
          }))), h.g.attr("opacity", viewAttr(headIn)).attr("transform", viewAttr(`translate(${axisX(head).toFixed(2)} 0)`)).children(h.line.attr("y1", viewAttr(AXIS.y - 11)).attr("y2", viewAttr(AXIS.y + 11)).attr("stroke", "#fff").attr("stroke-width", "1.5").attr("stroke-linecap", "round"))), viewChild(clauses.map((c, i) => {
        const f = frames[i]
        const top = ROW.top[i]
        const shown = f ? spring(rec / RATE, f.t / RATE, CALM) : 0
        const k = ROW.thumbW / AREA.w
        return (
          h.div.key(String(i)).class("how-row").style(viewStyle({ top })).children(h.div.class("how-slot").style(viewStyle({ width: ROW.thumbW, height: THUMB_H })).children(viewChild(script && f && shown > 0 && (
                h.div.class("how-thumb sheet-card").style(viewStyle({ opacity: shown * env, transform: shown < 1 ? `scale(${(0.96 + 0.04 * shown).toFixed(4)})` : undefined })).children(KeyframeScene(h, { mode: "mac", script: script, frame: f, scale: k }), FrameBadge(h, { n: f.n, k: k * 1.8 }))
              ))), h.div.class("how-quote").style(viewStyle({ opacity: env })).children(h.span.class("how-when").style(viewStyle({ opacity: shown })).children("#", viewChild(i + 1), " · 0:0", viewChild(Math.floor((f?.t ?? 0) / 1000))), h.p.children(viewChild(c.map(([w, at], j) => {
                  const a = Math.min(1, Math.max(0, (rec - (at - 35)) / 240))
                  const e = 1 - (1 - a) ** 3
                  return (
                    h.span.key(String(j)).children(h.span.class("how-word").style(viewStyle({
                          opacity: e,
                          transform: e < 1 ? `translate3d(0, ${((1 - e) * 3).toFixed(2)}px, 0)` : undefined,
                          filter: e > 0 && e < 1 ? `blur(${((1 - e) * 1.5).toFixed(2)}px)` : undefined,
                        })).children(viewChild(j === 0 ? "“" : ""), viewChild(w), viewChild(j === c.length - 1 ? "”" : "")), " ")
                  )
                })))))
        )
      }))].flat()
  )
}

export const CropDiagram = <M>(h: Html.H<M>, { t, script }: { t: number; script: Script | null }) => {
  const back = spring(t, BACK_AT, RETURN)
  const zoom = spring(t, ZOOM_AT, CAMERA) * (1 - back)
  const view = lerpRect(FULL, VIEW, zoom)
  const s = W / view.w
  const out = fadeOut(t, BACK_AT, 400)
  const crop = lerpRect(FULL, AREA, spring(t, CROP_AT + 120, SMOOTH))
  const cropIn = smoother(progress(t, CROP_AT, CROP_AT + 200)) * out
  const box = { x: (crop.x - view.x) * s, y: (crop.y - view.y) * s, w: crop.w * s, h: crop.h * s }
  const dim = cropIn * (0.45 + 0.51 * zoom)
  const circle = script?.strokes.find((st) => st.id === "circle")
  const live = circle && t > CROP_INK[0] ? strokeAt(circle, lerp(circle.t0, circle.t1, progress(t, CROP_INK[0], CROP_INK[1]))) : null
  const badge = spring(t, ZOOM_AT + 700, CALM) * out
  return (
    [h.div.class("sheet-scene wallpaper").style(viewStyle({ width: STAGE.w, height: STAGE.h, transform: `scale(${s.toFixed(5)}) translate(${(-view.x).toFixed(2)}px, ${(-view.y).toFixed(2)}px)` })).children(MenuBar(h, { t: 0 }), MacWindow(h, { fix: BROKEN }), viewChild(script && Terminal(h, { t: 0, mode: "mac", script: script })), viewChild(live && (
          h.svg.class("ink").attr("viewBox", viewAttr(`0 0 ${STAGE.w} ${STAGE.h}`)).style(viewStyle({ ...INK_SHADOW, opacity: out })).children(InkPath(h, { d: inkPath(live.points, 9, 0) }))
        ))), viewChild(cropIn > 0 && (
        h.svg.class("how-svg").attr("viewBox", viewAttr(`0 0 ${W} ${H}`)).attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("fill-rule", "evenodd").attr("d", viewAttr(`M-2 -2H${W + 2}V${H + 2}H-2ZM${box.x} ${box.y}h${box.w}v${box.h}H${box.x}Z`)).attr("fill", viewAttr(`rgba(11,11,14,${dim.toFixed(3)})`)), h.rect.attr("x", viewAttr(box.x)).attr("y", viewAttr(box.y)).attr("width", viewAttr(box.w)).attr("height", viewAttr(box.h)).attr("rx", "2").attr("fill", "none").attr("stroke", "#fff").attr("stroke-width", "1.5").attr("opacity", viewAttr(cropIn * (0.9 - 0.6 * zoom))))
      )), viewChild(badge > 0 && (
        h.div.class("how-crop-badge").style(viewStyle({ left: box.x, top: box.y, width: box.w, height: box.h, opacity: badge })).children(FrameBadge(h, { n: 1, k: 0.9 }))
      ))].flat()
  )
}

export const ZoomCell = <M>(h: Html.H<M>, { i }: { i: number }) => {
  const k = smoother(i / 11)
  const bx = lerp(74, 44, k)
  return (
    h.svg.attr("width", viewAttr(CELL.w)).attr("height", viewAttr(CELL.h)).attr("viewBox", viewAttr(`0 0 ${CELL.w} ${CELL.h}`)).attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.rect.attr("x", "0.5").attr("y", "0.5").attr("width", viewAttr(CELL.w - 1)).attr("height", viewAttr(CELL.h - 1)).attr("rx", "6").attr("fill", "#1c1c1f").attr("stroke", "rgba(255,255,255,.12)"), h.rect.attr("x", "10").attr("y", "11").attr("width", "44").attr("height", "6").attr("rx", "3").attr("fill", "rgba(255,255,255,.55)"), h.rect.attr("x", viewAttr(bx)).attr("y", viewAttr(lerp(9, 10, k))).attr("width", "22").attr("height", "10").attr("rx", "5").attr("fill", "#12301b").attr("stroke", "#30d158").attr("stroke-opacity", "0.6"), h.circle.attr("cx", viewAttr(bx + 6)).attr("cy", viewAttr(lerp(14, 15, k))).attr("r", "1.8").attr("fill", "#30d158"), viewChild([26, 33].map((y) => (
        h.rect.key(String(y)).attr("x", "10").attr("y", viewAttr(y)).attr("width", "70").attr("height", "3.5").attr("rx", "1.75").attr("fill", "rgba(255,255,255,.14)")
      ))), h.rect.attr("x", "4").attr("y", viewAttr(CELL.h - 15)).attr("width", "46").attr("height", "11").attr("rx", "5.5").attr("fill", "rgba(18,18,20,.86)").attr("stroke", "rgba(255,255,255,.14)"), h.svgText.attr("x", "27").attr("y", viewAttr(CELL.h - 7)).attr("text-anchor", "middle").class("how-cell-time").children(viewChild(zoomClock(ZOOM_FROM + i * ZOOM_STEP))))
  )
}

export const ZoomDiagram = <M>(h: Html.H<M>, { t }: { t: number }) => {
  const env = fadeOut(t, 6400)
  const typed = Math.floor(progress(t, TYPE[0], TYPE[1]) * COMMAND.length)
  const typing = t >= TYPE[0] - 200 && t < CELLS_AT
  const said = spring(t, CELLS_AT + 12 * 45 + 150, CALM)
  const x0 = (W - (CELL.w * 4 + CELL.gap * 3)) / 2
  return (
    h.div.class("how-zoom").style(viewStyle({ opacity: env })).children(h.div.class("how-cmd").style(viewStyle({ left: x0, right: x0 })).children(h.span.class("dim").children("$ "), viewChild(COMMAND.slice(0, typed)), h.i.class(`how-caret${typing ? " on" : ""}`)), viewChild(Array.from({ length: 12 }, (_, i) => {
        const k = spring(t, CELLS_AT + i * 45, CALM)
        if (k <= 0) return null
        const col = i % 4
        const row = Math.floor(i / 4)
        return (
          h.div.key(String(i)).class("how-cell").style(viewStyle({
              left: x0 + col * (CELL.w + CELL.gap),
              top: CELL.top + row * (CELL.h + CELL.gap),
              opacity: k,
              transform: k < 1 ? `translate3d(0, ${((1 - k) * -8).toFixed(2)}px, 0)` : undefined,
            })).children(ZoomCell(h, { i: i }))
        )
      })), h.div.class("how-said").style(viewStyle({ left: x0, opacity: said })).children("Said: ", h.span.children("“it's colliding with the title,”")))
  )
}
