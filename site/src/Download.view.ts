// generated from src/Download.tsx@53d0d90183241c41a66dad4bc65790d8cfc71aed6a56128a66519789251667d5
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { BREW, MAC_DMG, RELEASE, WINDOWS_DOWNLOAD } from "./release"
import { Copy } from "./Copy.view.ts"

// TODO(port:V-CHILD) Primary: the child <SendLink> is not an E1 view of this file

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

export const Apple = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.svg.attr("viewBox", "0 0 17 21").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("d", "M11.2 4.3c.6-.8 1-1.8.9-2.8-.9 0-2 .6-2.6 1.4-.6.7-1.1 1.7-.9 2.7 1 .1 2-.5 2.6-1.3zM12.1 5.8c-1.4-.1-2.7.8-3.3.8-.7 0-1.7-.8-2.9-.8C4.4 5.9 3 6.8 2.2 8.1c-1.6 2.7-.4 6.8 1.1 9 .8 1.1 1.7 2.3 2.8 2.3 1.1 0 1.6-.7 2.9-.7 1.4 0 1.8.7 2.9.7 1.2 0 2-1.1 2.7-2.2.9-1.3 1.2-2.5 1.2-2.6 0 0-2.4-.9-2.4-3.6 0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7z"))
  )
}

export const Windows = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.svg.attr("viewBox", "0 0 16 16").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).class("icon-windows").children(h.path.attr("d", "M0 0h7.6v7.6H0zM8.4 0H16v7.6H8.4zM0 8.4h7.6V16H0zM8.4 8.4H16V16H8.4z"))
  )
}

export const Share = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.svg.attr("viewBox", "0 0 16 20").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).class("icon-share").children(h.path.attr("d", "M8 1v11M4.5 4.5 8 1l3.5 3.5M5.5 8H3.5A1.5 1.5 0 0 0 2 9.5v7A1.5 1.5 0 0 0 3.5 18h9a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 12.5 8h-2"))
  )
}

export const Chevron = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.svg.attr("viewBox", "0 0 10 6").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).class("chevron").children(h.path.attr("d", "M1 1l4 4 4-4"))
  )
}

export const Unavailable = <M>(h: Html.H<M>, { icon, label }: { icon: View.Input<M>; label: string }) => {
  return (
    h.span.class("btn-primary btn-unavailable").attr("aria-disabled", "true").children(viewChild(icon), viewChild(label))
  )
}

export const Soon = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return h.span.class("soon").children("Soon")
}

export const Platforms = <M>(h: Html.H<M>, { brew }: { brew: boolean }) => {
  return (
    h.ul.class("platform-list").children(h.li.children(h.div.class("platform-row").children(h.span.class("platform-name").children("Mac"), h.span.class("platform-detail").children("Apple silicon, macOS ", viewChild(RELEASE.macos), "+"), h.a.class("platform-action").attr("href", viewAttr(MAC_DMG)).children("Download")), viewChild(brew && (
          h.div.class("platform-brew").children(h.code.children(h.span.class("dim").children("$ "), viewChild(BREW)), Copy(h, { text: BREW }))
        ))), h.li.children(h.div.class("platform-row").children(h.span.class("platform-name").children("Windows"), h.span.class("platform-detail").children(viewChild(WINDOWS_DOWNLOAD ? "x64, preview, unsigned" : "x64")), viewChild(WINDOWS_DOWNLOAD ? (
            h.a.class("platform-action").attr("href", viewAttr(WINDOWS_DOWNLOAD)).children("Download")
          ) : (
            Soon(h, {})
          )))), h.li.children(h.div.class("platform-row").children(h.span.class("platform-name").children("Linux"), Soon(h, {}))))
  )
}
