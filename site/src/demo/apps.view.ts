// generated from src/demo/apps.tsx@d1a934e051f0d70e02374a528653aa69c63da7a3b3a6c53c6d00173212492e10
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

// TODO(port:V-ATTR) DeployCard: a ref on <h3>
// TODO(port:V-CHILD) MacWindow: the child <DeployCard> is not an E1 view of this file
// TODO(port:V-CHILD) PhoneMirror: the child <DeployCard> is not an E1 view of this file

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

export const TrafficLights = <M>(h: Html.H<M>, { inactive }: { inactive?: boolean }) => {
  return (
    h.span.class(`lights${inactive ? " inactive" : ""}`).attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.i, h.i, h.i)
  )
}

export const Sheen = <M>(h: Html.H<M>, { p, alpha }: { p: number; alpha: number }) => {
  if (p < 0 || p > 1 || alpha <= 0) return null
  return h.i.class("sheen").style(viewStyle({ backgroundPosition: `${(130 - 160 * p).toFixed(2)}% 0`, opacity: alpha }))
}

export const Spark = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  const pts = [9, 12, 10, 14, 13, 17, 15, 19, 16, 21, 18, 22]
  const d = pts.map((v, i) => `${i ? "L" : "M"}${(i / (pts.length - 1)) * 64},${24 - v}`).join(" ")
  return (
    h.svg.class("spark").attr("viewBox", "0 0 64 24").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("d", viewAttr(`${d} L64,24 L0,24 Z`)).attr("fill", "rgba(10,132,255,.18)"), h.path.attr("d", viewAttr(d)).attr("fill", "none").attr("stroke", "#0a84ff").attr("stroke-width", "1.4").attr("stroke-linejoin", "round"))
  )
}

export const PhoneStatus = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.div.class("phone-status").children(h.b.children("9:41"), h.span.class("phone-island"), h.span.class("phone-glyphs").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.svg.attr("viewBox", "0 0 18 12").children(h.rect.attr("x", "0").attr("y", "8").attr("width", "3").attr("height", "4").attr("rx", "0.8"), h.rect.attr("x", "5").attr("y", "5.5").attr("width", "3").attr("height", "6.5").attr("rx", "0.8"), h.rect.attr("x", "10").attr("y", "3").attr("width", "3").attr("height", "9").attr("rx", "0.8"), h.rect.attr("x", "15").attr("y", "0").attr("width", "3").attr("height", "12").attr("rx", "0.8")), h.svg.attr("viewBox", "0 0 16 12").children(h.path.attr("d", "M8 11.4l2-2.3a2.9 2.9 0 00-4 0zM3.6 6.6l1.3 1.5a4.7 4.7 0 016.2 0l1.3-1.5a6.6 6.6 0 00-8.8 0zM.8 3.6l1.3 1.5a8.6 8.6 0 0111.8 0l1.3-1.5a10.6 10.6 0 00-14.4 0z")), h.span.class("phone-battery").children(h.i)))
  )
}
