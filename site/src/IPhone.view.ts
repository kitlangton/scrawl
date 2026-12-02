// generated from src/IPhone.tsx@e3c7aa8ee1e362e5c93f05ef45ba34d1447c8976ec061fdb0d45c841b46bf800
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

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

export const Screen = <M>(h: Html.H<M>, { children }: { children?: View.Input<M> }) => {
  return (
    h.div.class("ip-bezel").children(h.div.class("ip-screen").children(h.div.class("ip-status").children(h.b.children("9:41"), h.span.class("ip-island"), h.span.class("ip-batt")), h.div.class("ip-nav").children("Deploys"), h.div.class("ip-card").children(h.div.class("ip-head").children(h.i.class("ip-title"), h.span.class("ip-live").children(h.i, "Live")), viewChild([0.72, 0.58, 0.66, 0.5].map((w, i) => (
            h.div.key(String(i)).class("ip-row").children(h.i.style(viewStyle({ width: `${w * 100}%` })), h.em.class(viewAttr(i === 1 ? "fail" : "")))
          )))), h.div.class("ip-rows").children(viewChild([0.8, 0.62, 0.7].map((w, i) => (
            h.i.key(String(i)).style(viewStyle({ width: `${w * 100}%` }))
          )))), h.div.class("ip-bar").children(h.span.children("Checkout")), viewChild(children)))
  )
}

export const MirrorVisual = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.div.class("ip-visual").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.div.class("ip-stack").children(Screen(h, { children: [h.svg.class("ip-ink").attr("viewBox", "0 0 160 330").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("d", "M84 70c-18-12-62-10-66 6-4 17 46 22 76 18 26-3 40-14 28-24-11-9-39-10-58-6"), h.path.attr("d", "M144 236c8 30 2 52-20 66M124 302l11-2M124 302l3-11")), h.span.class("ip-pin").style(viewStyle({ left: "77%", top: "16%" })).children("1"), h.span.class("ip-pin").style(viewStyle({ left: "88%", top: "70%" })).children("2")] }), h.span.class("ip-rec").children(h.i, "REC")))
  )
}

export const ScrawlKitVisual = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.div.class("ip-visual").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.div.class("ip-stack").children(Screen(h, { children: h.svg.class("ip-touch").attr("viewBox", "0 0 160 330").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.defs.children(h.linearGradient.attr("id", "ip-trail").attr("x1", "0").attr("y1", "1").attr("x2", "0").attr("y2", "0").children(h.stop.attr("offset", "0").attr("stop-color", "#0a84ff").attr("stop-opacity", "0"), h.stop.attr("offset", "1").attr("stop-color", "#0a84ff").attr("stop-opacity", "0.9"))), h.circle.attr("cx", "104").attr("cy", "122").attr("r", "8").class("ip-tap"), h.circle.attr("cx", "104").attr("cy", "122").attr("r", "16").class("ip-ring"), h.circle.attr("cx", "104").attr("cy", "122").attr("r", "25").class("ip-ring faint"), h.path.attr("d", "M54 262C58 226 60 200 66 168").attr("stroke", "url(#ip-trail)").attr("stroke-width", "9").attr("stroke-linecap", "round").attr("fill", "none"), h.circle.attr("cx", "66").attr("cy", "168").attr("r", "7").class("ip-tap"), h.circle.attr("cx", "118").attr("cy", "300").attr("r", "7").class("ip-tap"), h.circle.attr("cx", "118").attr("cy", "300").attr("r", "15").class("ip-ring long")) })))
  )
}

export const IPhoneSection = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.section.attr("id", "iphone").class("iphone-section").children(h.h2.children("iPhone"), h.div.class("feature-cards").children(h.article.class("feature-card").children(MirrorVisual(h, {}), h.div.class("feature-copy").children(h.h3.children("Plug it into your Mac"), h.p.children("Your iPhone’s screen appears in a window on the Mac, and you talk and draw over it as it records."))), h.article.class("feature-card").children(ScrawlKitVisual(h, {}), h.div.class("feature-copy").children(h.h3.children("Record inside your own app"), h.p.children("Add ScrawlKit to your iOS app to record on the phone itself, with every tap and swipe drawn on the frames.")))))
  )
}
