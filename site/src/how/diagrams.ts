// The four "How it works" diagrams, each a view of its loop time `t` in a 480 × 288 box.
import type { Html } from "@effect/ui/html"
import { BrokenMacWindow } from "../demo/apps"
import { INK_SHADOW, inkPath } from "../demo/ink"
import { smoother, springAt } from "../demo/motion"
import { AREA, lerp, NARRATION, progress, type Rect, type Script, STAGE, strokeAt, T } from "../demo/script"
import { FrameBadge, InkPath, KeyframeScene, MenuBar, px } from "../demo/stage"
import { IdleTerminal } from "../demo/terminal"

export const W = 480
export const H = 288

interface Spring {
  readonly duration: number
  readonly bounce: number
}
const SNAPPY: Spring = { duration: 0.25, bounce: 0 }
const CALM: Spring = { duration: 0.4, bounce: 0 }
const SMOOTH: Spring = { duration: 0.45, bounce: 0 }
const CAMERA: Spring = { duration: 1.1, bounce: 0 }
const RETURN: Spring = { duration: 0.9, bounce: 0 }

const spring = (t: number, at: number, s: Spring) => Math.min(1, springAt(t - at, s))
// The whole diagram cools out together before the loop starts again.
const fadeOut = (t: number, at: number, ms = 450) => 1 - smoother((t - at) / ms)

const num = (n: number) => String(n)

/* ---------- 1. Frames only when something happens ---------- */

const TRACK_Y = 206
const X0 = 24
const X1 = 456
const SWEEP: readonly [number, number] = [300, 3900]
const PAUSE: readonly [number, number] = [252, 352]
const timeAt = (x: number) => SWEEP[0] + ((x - X0) / (X1 - X0)) * (SWEEP[1] - SWEEP[0])

type Kind = "draw" | "click" | "cue"
interface Moment {
  readonly x: number
  readonly kind: Kind
  readonly label: string
  readonly n: number
}
const MOMENTS: ReadonlyArray<Moment> = [
  { x: 88, kind: "draw", label: "draw", n: 1 },
  { x: 198, kind: "click", label: "click", n: 2 },
  { x: 404, kind: "cue", label: "“now”", n: 3 },
]
const MARK_COLOR: Record<Kind, string> = { draw: "#ff3b30", click: "#f5f5f7", cue: "#ffd60a" }
const THUMB = { w: 92, h: 62, top: 54 }

const Thumb = <M>(h: Html.H<M>, kind: Kind, n: number) => {
  const { w, h: th } = THUMB
  return h.g(
    h.rect.attrs({ width: num(w), height: num(th), rx: "7", fill: "#1c1c1f", stroke: "rgba(255,255,255,.12)" }),
    [0, 1, 2].map((i) => h.circle.key(String(i)).attrs({ cx: num(9 + i * 6), cy: "8", r: "2", fill: "rgba(255,255,255,.22)" })),
    kind === "cue"
      ? [
          h.rect.attrs({ x: "10", y: "18", width: "40", height: "5", rx: "2.5", fill: "rgba(255,255,255,.5)" }),
          ...[14, 22, 18, 28, 24, 32].map((v, i) =>
            h.rect.key(String(i)).attrs({ x: num(12 + i * 11), y: num(54 - v), width: "7", height: num(v), rx: "1.5", fill: "#0a84ff", opacity: "0.75" }),
          ),
        ]
      : [
          h.rect.attrs({ x: "10", y: "18", width: "34", height: "5", rx: "2.5", fill: "rgba(255,255,255,.5)" }),
          h.rect.attrs({ x: "48", y: "17", width: "18", height: "7", rx: "3.5", fill: "#30d158", opacity: "0.85" }),
          ...[30, 38].map((y) => h.rect.key(String(y)).attrs({ x: "10", y: num(y), width: "60", height: "4", rx: "2", fill: "rgba(255,255,255,.16)" })),
          h.rect.attrs({ x: "52", y: "46", width: "30", height: "9", rx: "3", fill: "#0a84ff" }),
        ],
    kind === "draw" &&
      h.ellipse.attrs({ cx: "42", cy: "20.5", rx: "30", ry: "9", fill: "none", stroke: "#ff3b30", "stroke-width": "2", transform: "rotate(-4 42 20.5)" }),
    kind === "click" && [
      h.circle.attrs({ cx: "67", cy: "50.5", r: "9", fill: "none", stroke: "#fff", "stroke-width": "1.4", opacity: "0.7" }),
      h.circle.attrs({ cx: "67", cy: "50.5", r: "2.6", fill: "#fff" }),
    ],
    h.rect.attrs({ x: num(w - 21), y: "5", width: "16", height: "14", rx: "7", fill: "rgba(18,18,20,.86)", stroke: "rgba(255,255,255,.16)" }),
    h.svgText.attrs({ x: num(w - 13), y: "15", "text-anchor": "middle", "font-size": "9", "font-weight": "700", fill: "#fff" }).children(String(n)),
  )
}

export const MomentsDiagram = <M>(h: Html.H<M>, t: number) => {
  const x = lerp(X0, X1, progress(t, SWEEP[0], SWEEP[1]))
  const env = fadeOut(t, 6900)
  const headIn = smoother(progress(t, 0, 300)) * (1 - smoother(progress(t, SWEEP[1], SWEEP[1] + 300)))
  const pauseIn = smoother(progress(t, timeAt(PAUSE[0]), timeAt(PAUSE[0]) + 300))
  const seg = (a: number, b: number) =>
    x > a ? h.line.attrs({ x1: num(a), x2: num(Math.min(x, b)), y1: num(TRACK_Y), y2: num(TRACK_Y) }) : null
  return h.svg.class("how-svg").attr("viewBox", `0 0 ${W} ${H}`).attr("aria-hidden", "true").children(
    h.line.attrs({ x1: num(X0), x2: num(X1), y1: num(TRACK_Y), y2: num(TRACK_Y), stroke: "rgba(255,255,255,.08)", "stroke-width": "2", "stroke-linecap": "round" }),
    h.g.attr("opacity", num(env)).children(
      h.g.attrs({ stroke: "rgba(255,255,255,.4)", "stroke-width": "2", "stroke-linecap": "round" }).children(seg(X0, PAUSE[0]), seg(PAUSE[1], X1)),
      h.g.attrs({ stroke: "rgba(255,255,255,.4)", "stroke-width": "2", "stroke-dasharray": "2 5", "stroke-linecap": "round" }).children(seg(PAUSE[0], PAUSE[1])),
      h.svgText
        .class("how-label")
        .attrs({ x: num((PAUSE[0] + PAUSE[1]) / 2), y: num(TRACK_Y + 26), "text-anchor": "middle", opacity: num(pauseIn * 0.7) })
        .children("pause"),
      MOMENTS.map((m) => {
        const at = timeAt(m.x)
        const mark = spring(t, at, SNAPPY)
        const rise = spring(t, at + 60, CALM)
        const ripple = progress(t, at, at + 460)
        const stemTop = THUMB.top + THUMB.h + 6
        return h.g.key(String(m.n)).children(
          rise > 0 && [
            h.line.attrs({ x1: num(m.x), x2: num(m.x), y1: num(TRACK_Y - 8), y2: num(lerp(TRACK_Y - 8, stemTop, rise)), stroke: "rgba(255,255,255,.18)", "stroke-width": "1" }),
            h.g
              .attr("transform", `translate(${m.x - THUMB.w / 2} ${(THUMB.top + (1 - rise) * 30).toFixed(2)})`)
              .attr("opacity", num(rise))
              .children(Thumb(h, m.kind, m.n)),
          ],
          mark > 0 && [
            ripple < 1 &&
              h.circle.attrs({
                cx: num(m.x),
                cy: num(TRACK_Y),
                r: num(5 + 13 * (1 - (1 - ripple) ** 3)),
                fill: "none",
                stroke: MARK_COLOR[m.kind],
                "stroke-width": "1.5",
                opacity: num(0.6 * (1 - ripple) ** 2),
              }),
            h.circle.attrs({ cx: num(m.x), cy: num(TRACK_Y), r: num(5 * (0.6 + 0.4 * mark)), fill: MARK_COLOR[m.kind], opacity: num(mark) }),
            h.svgText.class("how-label").attrs({ x: num(m.x), y: num(TRACK_Y + 26), "text-anchor": "middle", opacity: num(mark * 0.9) }).children(m.label),
          ],
        )
      }),
    ),
    h.g.attr("opacity", num(headIn)).attr("transform", `translate(${x.toFixed(2)} 0)`).children(
      h.line.attrs({ y1: num(TRACK_Y - 14), y2: num(TRACK_Y + 8), stroke: "#fff", "stroke-width": "1.5", "stroke-linecap": "round" }),
    ),
  )
}

/* ---------- 2. Each frame keeps its words ---------- */

const RATE = 1.5
const SPEECH_START = 300
const recAt = (t: number) => (t - SPEECH_START) * RATE
const DURATION = T.finish - T.record
const AXIS = { y: 30, x0: 24, x1: 456 }
const axisX = (ms: number) => lerp(AXIS.x0, AXIS.x1, ms / DURATION)
const ROW = { x: 150, top: [62, 168], thumbW: 110 }
const THUMB_H = (ROW.thumbW * AREA.h) / AREA.w

export const WordsDiagram = <M>(h: Html.H<M>, t: number, script: Script | null) => {
  const { words, clause2 } = NARRATION.mac
  const rec = recAt(t)
  const env = fadeOut(t, 9300)
  const rel = words.map(([w, at, end]) => [w, at - T.record, end - T.record] as const)
  const clauses = [rel.slice(0, clause2), rel.slice(clause2)]
  const frames = script?.frames ?? []
  const head = Math.max(0, Math.min(DURATION, rec))
  const headIn = smoother(progress(t, SPEECH_START, SPEECH_START + 300)) * (1 - smoother(progress(rec, DURATION - 300, DURATION)))
  return [
    h.svg.class("how-svg").attr("viewBox", `0 0 ${W} ${H}`).attr("aria-hidden", "true").children(
      h.line.attrs({ x1: num(AXIS.x0), x2: num(AXIS.x1), y1: num(AXIS.y), y2: num(AXIS.y), stroke: "rgba(255,255,255,.08)", "stroke-width": "2", "stroke-linecap": "round" }),
      h.g.attr("opacity", num(env)).children(
        rel.map(([, at], i) => {
          const on = smoother(progress(rec, at - 35, at + 165))
          return on > 0
            ? h.rect.key(String(i)).attrs({ x: num(axisX(at) - 1), y: num(AXIS.y - 6), width: "2", height: "12", rx: "1", fill: "#f5f5f7", opacity: num(0.75 * on) })
            : null
        }),
        clauses.map((c, i) => {
          const f = frames[i]
          const shown = f ? spring(rec / RATE, f.t / RATE, CALM) : 0
          if (shown <= 0) return null
          const a = axisX(c[0]?.[1] ?? 0) - 3
          const b = axisX(c[c.length - 1]?.[1] ?? 0) + 5
          return h.path.key(String(i)).attrs({
            d: `M${a} ${AXIS.y + 11}v4H${b}v-4`,
            fill: "none",
            stroke: "rgba(255,255,255,.35)",
            "stroke-width": "1",
            opacity: num(shown),
            transform: `translate(0 ${((1 - shown) * -3).toFixed(2)})`,
          })
        }),
      ),
      h.g.attr("opacity", num(headIn)).attr("transform", `translate(${axisX(head).toFixed(2)} 0)`).children(
        h.line.attrs({ y1: num(AXIS.y - 11), y2: num(AXIS.y + 11), stroke: "#fff", "stroke-width": "1.5", "stroke-linecap": "round" }),
      ),
    ),
    ...clauses.map((c, i) => {
      const f = frames[i]
      const shown = f ? spring(rec / RATE, f.t / RATE, CALM) : 0
      const k = ROW.thumbW / AREA.w
      return h.div.key(String(i)).class("how-row").style({ top: px(ROW.top[i] ?? 0) }).children(
        h.div.class("how-slot").style({ width: px(ROW.thumbW), height: px(THUMB_H) }).children(
          script &&
            f &&
            shown > 0 &&
            h.div
              .class("how-thumb sheet-card")
              .style({ opacity: num(shown * env), transform: shown < 1 ? `scale(${(0.96 + 0.04 * shown).toFixed(4)})` : undefined })
              .children(KeyframeScene(h, "mac", script, f, k), FrameBadge(h, f.n, k * 1.8)),
        ),
        h.div.class("how-quote").style({ opacity: num(env) }).children(
          h.span.class("how-when").style({ opacity: num(shown) }).children(`#${i + 1} · 0:0${Math.floor((f?.t ?? 0) / 1000)}`),
          h.p(
            c.map(([w, at], j) => {
              const a = Math.min(1, Math.max(0, (rec - (at - 35)) / 240))
              const e = 1 - (1 - a) ** 3
              return h.span.key(String(j)).children(
                h.span
                  .class("how-word")
                  .style({
                    opacity: num(e),
                    transform: e < 1 ? `translate3d(0, ${((1 - e) * 3).toFixed(2)}px, 0)` : undefined,
                    filter: e > 0 && e < 1 ? `blur(${((1 - e) * 1.5).toFixed(2)}px)` : undefined,
                  })
                  .children(`${j === 0 ? "“" : ""}${w}${j === c.length - 1 ? "”" : ""}`),
                " ",
              )
            }),
          ),
        ),
      )
    }),
  ]
}

/* ---------- 3. Cropped to where you worked ---------- */

const FULL: Rect = { x: 0, y: 0, w: STAGE.w, h: STAGE.h }
// The camera ends on the crop with a little margin, at the box's aspect.
const VIEW: Rect = (() => {
  const vh = AREA.h + 40
  const vw = (vh * W) / H
  return { x: AREA.x + AREA.w / 2 - vw / 2, y: AREA.y + AREA.h / 2 - vh / 2, w: vw, h: vh }
})()
const lerpRect = (a: Rect, b: Rect, k: number): Rect => ({ x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), w: lerp(a.w, b.w, k), h: lerp(a.h, b.h, k) })
const CROP_INK: readonly [number, number] = [500, 1700]
const CROP_AT = 2000
const ZOOM_AT = 2900
const BACK_AT = 6200

// The still screen behind the crop, built once.
const CropWindow = <M>(h: Html.H<M>, _key: "crop-window") => BrokenMacWindow(h)
const CropTerminal = <M>(h: Html.H<M>, script: Script) => IdleTerminal(h, script)

export const CropDiagram = <M>(h: Html.H<M>, t: number, script: Script | null) => {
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
  return [
    h.div
      .class("sheet-scene wallpaper")
      .style({ width: px(STAGE.w), height: px(STAGE.h), transform: `scale(${s.toFixed(5)}) translate(${(-view.x).toFixed(2)}px, ${(-view.y).toFixed(2)}px)` })
      .children(
        MenuBar(h, 0),
        h.lazy(CropWindow, "crop-window"),
        script && h.lazy(CropTerminal, script),
        live &&
          h.svg
            .class("ink")
            .attr("viewBox", `0 0 ${STAGE.w} ${STAGE.h}`)
            .style({ filter: INK_SHADOW.filter, opacity: num(out) })
            .children(InkPath(h, inkPath(live.points, 9, 0))),
      ),
    cropIn > 0 &&
      h.svg.class("how-svg").attr("viewBox", `0 0 ${W} ${H}`).attr("aria-hidden", "true").children(
        h.path.attrs({
          "fill-rule": "evenodd",
          d: `M-2 -2H${W + 2}V${H + 2}H-2ZM${box.x} ${box.y}h${box.w}v${box.h}H${box.x}Z`,
          fill: `rgba(11,11,14,${dim.toFixed(3)})`,
        }),
        h.rect.attrs({ x: num(box.x), y: num(box.y), width: num(box.w), height: num(box.h), rx: "2", fill: "none", stroke: "#fff", "stroke-width": "1.5", opacity: num(cropIn * (0.9 - 0.6 * zoom)) }),
      ),
    badge > 0 &&
      h.div
        .class("how-crop-badge")
        .style({ left: px(box.x), top: px(box.y), width: px(box.w), height: px(box.h), opacity: num(badge) })
        .children(FrameBadge(h, 1, 0.9)),
  ]
}

/* ---------- 4. A closer look when needed ---------- */

const COMMAND = `scrawl zoom latest --at "colliding"`
const TYPE: readonly [number, number] = [300, 300 + COMMAND.length * 28]
const CELLS_AT = TYPE[1] + 350
const CELL = { w: 102, h: 58, gap: 8, top: 58 }
const ZOOM_FROM = 2860
const ZOOM_STEP = 2000 / 11
const zoomClock = (ms: number) => `0:${String(Math.floor(ms / 1000)).padStart(2, "0")}.${String(Math.round(ms % 1000)).padStart(3, "0")}`

const ZoomCell = <M>(h: Html.H<M>, i: number) => {
  // The badge slides in over the burst and lands on the title.
  const k = smoother(i / 11)
  const bx = lerp(74, 44, k)
  return h.svg.attrs({ width: num(CELL.w), height: num(CELL.h), viewBox: `0 0 ${CELL.w} ${CELL.h}`, "aria-hidden": "true" }).children(
    h.rect.attrs({ x: "0.5", y: "0.5", width: num(CELL.w - 1), height: num(CELL.h - 1), rx: "6", fill: "#1c1c1f", stroke: "rgba(255,255,255,.12)" }),
    h.rect.attrs({ x: "10", y: "11", width: "44", height: "6", rx: "3", fill: "rgba(255,255,255,.55)" }),
    h.rect.attrs({ x: num(bx), y: num(lerp(9, 10, k)), width: "22", height: "10", rx: "5", fill: "#12301b", stroke: "#30d158", "stroke-opacity": "0.6" }),
    h.circle.attrs({ cx: num(bx + 6), cy: num(lerp(14, 15, k)), r: "1.8", fill: "#30d158" }),
    [26, 33].map((y) => h.rect.key(String(y)).attrs({ x: "10", y: num(y), width: "70", height: "3.5", rx: "1.75", fill: "rgba(255,255,255,.14)" })),
    h.rect.attrs({ x: "4", y: num(CELL.h - 15), width: "46", height: "11", rx: "5.5", fill: "rgba(18,18,20,.86)", stroke: "rgba(255,255,255,.14)" }),
    h.svgText.class("how-cell-time").attrs({ x: "27", y: num(CELL.h - 7), "text-anchor": "middle" }).children(zoomClock(ZOOM_FROM + i * ZOOM_STEP)),
  )
}

export const ZoomDiagram = <M>(h: Html.H<M>, t: number) => {
  const env = fadeOut(t, 6400)
  const typed = Math.floor(progress(t, TYPE[0], TYPE[1]) * COMMAND.length)
  const typing = t >= TYPE[0] - 200 && t < CELLS_AT
  const said = spring(t, CELLS_AT + 12 * 45 + 150, CALM)
  const x0 = (W - (CELL.w * 4 + CELL.gap * 3)) / 2
  return h.div.class("how-zoom").style({ opacity: num(env) }).children(
    h.div.class("how-cmd").style({ left: px(x0), right: px(x0) }).children(
      h.span.class("dim").children("$ "),
      COMMAND.slice(0, typed),
      h.i.class("how-caret", typing && "on"),
    ),
    Array.from({ length: 12 }, (_, i) => {
      const k = spring(t, CELLS_AT + i * 45, CALM)
      if (k <= 0) return null
      const col = i % 4
      const row = Math.floor(i / 4)
      return h.div
        .key(String(i))
        .class("how-cell")
        .style({
          left: px(x0 + col * (CELL.w + CELL.gap)),
          top: px(CELL.top + row * (CELL.h + CELL.gap)),
          opacity: num(k),
          transform: k < 1 ? `translate3d(0, ${((1 - k) * -8).toFixed(2)}px, 0)` : undefined,
        })
        .children(ZoomCell(h, i))
    }),
    h.div.class("how-said").style({ left: px(x0), opacity: num(said) }).children("Said: ", h.span("“it's colliding with the title,”")),
  )
}
