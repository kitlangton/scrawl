// generated from src/demo/ink.tsx@de0a8aacb3db3a339f5bdf5e170a677db4c6ea561b56cf544efb652b6d329e31
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { INK, type Point } from "./script"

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

export const InkPath = <M>(h: Html.H<M>, { d }: { d: string }) => {
  if (!d) return null
  return h.path.attr("d", viewAttr(d)).attr("fill", viewAttr(INK))
}

export const PinMark = <M>(h: Html.H<M>, { n, at, scale = 1 }: { n: number; at: Point; scale?: number }) => {
  return (
    h.g.attr("transform", viewAttr(`translate(${at[0]} ${at[1]}) scale(${scale})`)).children(h.circle.attr("r", "10").attr("fill", viewAttr(INK)).attr("stroke", "#fff").attr("stroke-width", "2"), h.svgText.attr("y", "4.2").attr("text-anchor", "middle").attr("font-size", "11.5").attr("font-weight", "700").attr("fill", "#fff").attr("font-family", "-apple-system, system-ui, sans-serif").children(viewChild(n)))
  )
}
