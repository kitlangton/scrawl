import { getStroke } from "perfect-freehand"
import type { Point } from "./script"

const avg = (a: number, b: number) => (a + b) / 2

const fixed = (v: number) => v.toFixed(2)

function outlinePath(points: ReadonlyArray<ReadonlyArray<number>>) {
  const len = points.length
  if (len < 4) return ""
  const at = (i: number): readonly [number, number] => {
    const p = points[i]
    return [p?.[0] ?? 0, p?.[1] ?? 0]
  }
  let [ax, ay] = at(0)
  let [bx, by] = at(1)
  const [cx, cy] = at(2)
  let d = `M${fixed(ax)},${fixed(ay)} Q${fixed(bx)},${fixed(by)} ${fixed(avg(bx, cx))},${fixed(avg(by, cy))}`
  for (let i = 2; i < len - 1; i++) {
    ;[ax, ay] = at(i)
    ;[bx, by] = at(i + 1)
    d += ` Q${fixed(ax)},${fixed(ay)} ${fixed(avg(ax, bx))},${fixed(avg(ay, by))}`
  }
  return d + " Z"
}

// A uniform, round-capped marker line. Scripted strokes are analytical curves (`streamline = 0`)
// so the growing ink tip never lags or steps at segment boundaries; user strokes smooth raw input.
export function inkPath(points: ReadonlyArray<Point | readonly [number, number, number]>, size = 4.5, streamline = 0) {
  return outlinePath(
    getStroke(points as Array<Point | [number, number, number]>, {
      size,
      thinning: 0.12,
      smoothing: 0.5,
      streamline,
      simulatePressure: false,
      last: true,
      start: { cap: true, taper: 0 },
      end: { cap: true, taper: 0 },
    }),
  )
}

// Strokes share one shadow at the layer level so overlapping strokes read as one shape.
export const INK_SHADOW = { filter: "drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35))" } as const
