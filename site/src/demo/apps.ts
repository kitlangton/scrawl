// The apps on the stage: the Pulse dashboard in a Mac window, the same card in the iPhone mirror,
// and the deploy card whose badge, rows and buttons the fix moves.
import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { lerp, MAC_WINDOW, PHONE } from "./script"

const px = (n: number) => `${n}px`

const ROWS = [
  ["api-gateway", "a41c9e2", "prod", "ok", "2m"],
  ["billing-worker", "7f03b1d", "prod", "fail", "9m"],
  ["web-console", "c2e88a0", "staging", "ok", "14m"],
  ["search-indexer", "19bd4f7", "prod", "ok", "31m"],
] as const

export const TrafficLights = <M>(h: Html.H<M>, inactive: boolean) =>
  h.span.class("lights", inactive && "inactive").attr("aria-hidden", "true").children(h.i, h.i, h.i)

// How far the fix has carried each changed element (spring values, 0 broken → 1 fixed) and where
// the single lock-in sheen is on each (-1 when it isn't passing).
export interface Fix {
  readonly badge: number
  readonly rows: number
  readonly actions: number
  readonly badgeSheen: number
  readonly actionsSheen: number
}
export const BROKEN: Fix = { badge: 0, rows: 0, actions: 0, badgeSheen: -1, actionsSheen: -1 }

// A soft band of light crossing its element once: p runs 0 → 1, the band enters and leaves outside.
const Sheen = <M>(h: Html.H<M>, p: number, alpha: number) =>
  p < 0 || p > 1 || alpha <= 0 ? null : h.i.class("sheen").style({ backgroundPosition: `${(130 - 160 * p).toFixed(2)}% 0`, opacity: String(alpha) })

const DeployCard = <M>(h: Html.H<M>, fix: Fix, sheen: number, compact: boolean) => {
  const badgeX = compact ? -46 : -60
  const rf = Math.max(0, fix.rows)
  return h.div.class("card", compact && "compact").children(
    h.div.class("card-head").children(
      h.h3.class("card-title").children("Deploy Activity"),
      h.span
        .class("badge")
        .style({
          transform:
            fix.badge === 1 ? undefined : `translate3d(${lerp(badgeX, 0, fix.badge).toFixed(2)}px, ${lerp(-8, 0, fix.badge).toFixed(2)}px, 0)`,
        })
        .children(h.i, "Live", Sheen(h, fix.badgeSheen, sheen)),
    ),
    h.p.class("card-sub").children("Last 24 hours · 128 deploys"),
    h.ul.class("rows").children(
      ROWS.map(([name, sha, env, status, ago]) =>
        h.li.key(name).style({ paddingBlock: `${lerp(1, compact ? 5 : 6.5, rf).toFixed(2)}px` }).children(
          h.span.class("row-name").children(name, !compact && h.em(sha)),
          !compact && h.span.class("row-env", env).children(env),
          h.span.class("row-status", status).children(h.i, status === "ok" ? "Healthy" : "Failed"),
          h.span.class("row-ago").children(ago),
        ),
      ),
    ),
    h.div.class("actions").children(
      h.div
        .class("actions-inner")
        .style({ transform: fix.actions === 1 ? undefined : `translate3d(0, ${lerp(14, 0, fix.actions).toFixed(2)}px, 0)` })
        .children(
          h.button.children("Retry failed", Sheen(h, fix.actionsSheen, sheen)),
          h.button.class("primary").children("Promote", Sheen(h, fix.actionsSheen - 0.12, sheen)),
        ),
    ),
  )
}

const Icon = <M, C extends View.Children<M>>(h: Html.H<M>, children: C) =>
  h.svg
    .attrs({ viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": "1.3", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })
    .children(children)

const NavIcon = <M>(h: Html.H<M>, label: string) => {
  switch (label) {
    case "Overview":
      return Icon(h, [
        h.rect.attrs({ x: "2.5", y: "2.5", width: "4.5", height: "4.5", rx: "1.2" }),
        h.rect.attrs({ x: "9", y: "2.5", width: "4.5", height: "4.5", rx: "1.2" }),
        h.rect.attrs({ x: "2.5", y: "9", width: "4.5", height: "4.5", rx: "1.2" }),
        h.rect.attrs({ x: "9", y: "9", width: "4.5", height: "4.5", rx: "1.2" }),
      ])
    case "Deploys":
      return Icon(h, [h.circle.attrs({ cx: "8", cy: "8", r: "5.6" }), h.path.attrs({ d: "M8 10.8V5.4M5.6 7.6L8 5.2l2.4 2.4" })])
    case "Services":
      return Icon(h, [
        h.rect.attrs({ x: "2.5", y: "3", width: "11", height: "4", rx: "1.2" }),
        h.rect.attrs({ x: "2.5", y: "9", width: "11", height: "4", rx: "1.2" }),
        h.path.attrs({ d: "M5 5h.01M5 11h.01", "stroke-width": "1.8" }),
      ])
    case "Incidents":
      return Icon(h, [h.path.attrs({ d: "M8 2.6l5.6 9.8H2.4z" }), h.path.attrs({ d: "M8 6.6v2.6M8 11h.01" })])
    default:
      return Icon(h, [h.path.attrs({ d: "M3 4h10M3 8h10M3 12h6" })])
  }
}

const NAV: ReadonlyArray<readonly [string, string | null]> = [
  ["Overview", null],
  ["Deploys", null],
  ["Services", null],
  ["Incidents", "1"],
  ["Logs", null],
]

const ENVS: ReadonlyArray<readonly [string, string]> = [
  ["production", "#30d158"],
  ["staging", "#ffd60a"],
  ["preview", "#8e8e93"],
]

const SPARK = [9, 12, 10, 14, 13, 17, 15, 19, 16, 21, 18, 22]
const SPARK_D = SPARK.map((v, i) => `${i ? "L" : "M"}${(i / (SPARK.length - 1)) * 64},${24 - v}`).join(" ")

const Spark = <M>(h: Html.H<M>) =>
  h.svg.class("spark").attr("viewBox", "0 0 64 24").attr("aria-hidden", "true").children(
    h.path.attrs({ d: `${SPARK_D} L64,24 L0,24 Z`, fill: "rgba(10,132,255,.18)" }),
    h.path.attrs({ d: SPARK_D, fill: "none", stroke: "#0a84ff", "stroke-width": "1.4", "stroke-linejoin": "round" }),
  )

const MacWindowInner = <M>(
  h: Html.H<M>,
  _key: string,
  badge: number,
  rows: number,
  actions: number,
  badgeSheen: number,
  actionsSheen: number,
  sheen: number,
  inactive: boolean,
) =>
  h.div
    .class("win", inactive && "inactive")
    .style({ left: px(MAC_WINDOW.x), top: px(MAC_WINDOW.y), width: px(MAC_WINDOW.w), height: px(MAC_WINDOW.h) })
    .children(
      h.aside.class("win-side").children(
        TrafficLights(h, inactive),
        h.nav.children(
          NAV.map(([label, count]) => h.span.key(label).class(label === "Deploys" && "on").children(NavIcon(h, label), label, count !== null && h.em(count))),
          h.b("Environments"),
          ENVS.map(([label, color]) => h.span.key(label).children(h.i.style({ background: color }), label)),
        ),
        h.div.class("win-user").children(h.span("KL"), h.div(h.b("Kit Langton"), h.em("pulse.dev"))),
      ),
      h.div.class("win-main").children(
        h.header.class("win-toolbar").children(
          h.div.class("win-title").children(h.b("Deploys"), h.em("main · 3 services")),
          h.span.class("seg").children(h.span.class("on").children("24h"), h.span("7d"), h.span("30d")),
          h.span.class("win-search").children(Icon(h, [h.circle.attrs({ cx: "7", cy: "7", r: "4.2" }), h.path.attrs({ d: "M10.2 10.2l3 3" })]), "Search"),
        ),
        h.div.class("win-content").children(
          h.div.class("stats").children(
            h.div(h.em("Deploys"), h.b("128"), Spark(h)),
            h.div(h.em("Success rate"), h.b("97.6%"), h.small.class("up").children("▲ 1.2%")),
            h.div(h.em("Median duration"), h.b("4m 12s"), h.small("p95 9m 40s")),
          ),
          DeployCard(h, { badge, rows, actions, badgeSheen, actionsSheen }, sheen, false),
          h.div.class("card incidents").children(
            h.div.class("card-head").children(h.h4("Incidents"), h.span("1 open")),
            h.ul(
              h.li(h.i.class("sev-high"), "billing-worker exited with code 137", h.em("9m")),
              h.li(h.i.class("sev-low"), "web-console p95 latency above 800 ms", h.em("2h")),
              h.li(h.i, "api-gateway certificate renewed", h.em("1d")),
            ),
          ),
        ),
      ),
    )

/** The Pulse dashboard in a Mac window, built again only when the fix moves. */
export const MacWindow = <M>(h: Html.H<M>, fix: Fix, sheen: number, inactive: boolean) =>
  h.lazy(MacWindowInner, "mac-window", fix.badge, fix.rows, fix.actions, fix.badgeSheen, fix.actionsSheen, sheen, inactive)

/** The broken dashboard, built in place: for a part that is itself built through `h.lazy`. */
export const BrokenMacWindow = <M>(h: Html.H<M>) => MacWindowInner(h, "", 0, 0, 0, -1, -1, 0, false)

const PhoneStatus = <M>(h: Html.H<M>) =>
  h.div.class("phone-status").children(
    h.b("9:41"),
    h.span.class("phone-island"),
    h.span.class("phone-glyphs").attr("aria-hidden", "true").children(
      h.svg.attr("viewBox", "0 0 18 12").children(
        h.rect.attrs({ x: "0", y: "8", width: "3", height: "4", rx: "0.8" }),
        h.rect.attrs({ x: "5", y: "5.5", width: "3", height: "6.5", rx: "0.8" }),
        h.rect.attrs({ x: "10", y: "3", width: "3", height: "9", rx: "0.8" }),
        h.rect.attrs({ x: "15", y: "0", width: "3", height: "12", rx: "0.8" }),
      ),
      h.svg.attr("viewBox", "0 0 16 12").children(
        h.path.attr(
          "d",
          "M8 11.4l2-2.3a2.9 2.9 0 00-4 0zM3.6 6.6l1.3 1.5a4.7 4.7 0 016.2 0l1.3-1.5a6.6 6.6 0 00-8.8 0zM.8 3.6l1.3 1.5a8.6 8.6 0 0111.8 0l1.3-1.5a10.6 10.6 0 00-14.4 0z",
        ),
      ),
      h.span.class("phone-battery").children(h.i),
    ),
  )

const PHONE_TABS = ["Overview", "Deploys", "Alerts", "Settings"]

const PhoneMirrorInner = <M>(
  h: Html.H<M>,
  _key: string,
  badge: number,
  rows: number,
  actions: number,
  badgeSheen: number,
  actionsSheen: number,
  sheen: number,
  live: number,
) =>
  h.div
    .class("phone")
    .style({
      left: px(PHONE.x),
      top: px(PHONE.y),
      width: px(PHONE.w),
      height: px(PHONE.h),
      boxShadow: live ? `0 0 0 ${2 * live}px rgba(255,59,48,${0.85 * live}), 0 0 0 1px #3a3a3e, 0 30px 80px rgba(0,0,0,.55)` : undefined,
    })
    .children(
      h.div.class("phone-screen").children(
        PhoneStatus(h),
        h.div.class("phone-nav").children(h.span("‹ Pulse"), h.h2("Deploys")),
        DeployCard(h, { badge, rows, actions, badgeSheen, actionsSheen }, sheen, true),
        h.div.class("phone-section").children(
          h.b("Incidents"),
          h.div.class("phone-incident").children(h.i, h.span("billing-worker exited 137"), h.em("9m")),
          h.div.class("phone-incident ok").children(h.i, h.span("web-console p95 latency"), h.em("2h")),
        ),
        h.div.class("phone-tabs").children(PHONE_TABS.map((t) => h.span.key(t).class(t === "Deploys" && "on").children(h.i, t))),
        h.span.class("phone-home"),
      ),
    )

/** The same dashboard in the iPhone mirror, built again only when the fix or the live ring moves. */
export const PhoneMirror = <M>(h: Html.H<M>, fix: Fix, sheen: number, live: number) =>
  h.lazy(PhoneMirrorInner, "phone-mirror", fix.badge, fix.rows, fix.actions, fix.badgeSheen, fix.actionsSheen, sheen, live)

/** The broken phone mirror, built in place: for a part that is itself built through `h.lazy`. */
export const BrokenPhoneMirror = <M>(h: Html.H<M>) => PhoneMirrorInner(h, "", 0, 0, 0, -1, -1, 0, 0)
