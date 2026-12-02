// generated from src/demo/Demo.tsx@d74548d134a9167083f65fada234244bd44fb25d927745716db81f07aff7b83c
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { type Mode } from "./script"

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

export const ReplayIcon = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => (
  h.svg.attr("viewBox", "0 0 16 16").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-width", "1.6").attr("stroke-linecap", "round").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.path.attr("d", "M3 8a5 5 0 105-5H5.5"), h.path.attr("d", "M7 1L5 3l2 2"))
)

export const MacIcon = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => (
  h.svg.attr("viewBox", "0 0 18 16").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-width", "1.4").attr("stroke-linejoin", "round").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.rect.attr("x", "1.5").attr("y", "1.5").attr("width", "15").attr("height", "10").attr("rx", "2"), h.path.attr("d", "M6.5 14.5h5M9 11.5v3").attr("stroke-linecap", "round"))
)

export const PhoneIcon = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => (
  h.svg.attr("viewBox", "0 0 12 18").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-width", "1.4").attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).children(h.rect.attr("x", "1.5").attr("y", "1").attr("width", "9").attr("height", "16").attr("rx", "2.4"), h.path.attr("d", "M4.6 3.2h2.8").attr("stroke-linecap", "round").attr("stroke-width", "1.6"))
)

export const ModeSwitch = <M>(h: Html.H<M>, { mode, onMode }: { mode: Mode; onMode: (m: Mode) => M }) => {
  return (
    h.div.class("mode-switch").attr("role", "tablist").attr("aria-label", "Capture source").children(h.span.class(`mode-thumb ${mode}`).attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]), h.button.attr("role", "tab").attr("aria-selected", viewAria(mode === "mac") as Html.Attributes["aria-selected"]).class(viewAttr(mode === "mac" ? "on" : "")).on("click", () => onMode("mac")).children(MacIcon(h, {}), "Mac Screen"), h.button.attr("role", "tab").attr("aria-selected", viewAria(mode === "iphone") as Html.Attributes["aria-selected"]).class(viewAttr(mode === "iphone" ? "on" : "")).on("click", () => onMode("iphone")).children(PhoneIcon(h, {}), "iPhone Mirror"))
  )
}
