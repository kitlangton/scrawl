// generated from src/map/FeatureMap.tsx@9f127c894a6351f550320e7d4fb58e83aeff4676f0af6d51715efd9d170300e1
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { Audit } from "../../scripts/feature-audit.ts"
import { FEATURES, FLOW, GROUPS, PLATFORMS, STATUS_KINDS, parseStatus, type Feature, type Platform, type Status } from "../features"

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

// A React boolean attribute: present and empty when the value is truthy.
const viewFlag = (value: unknown): string | undefined => (value ? "" : undefined)

const REPO = "https://github.com/kitlangton/scrawl"

const KIND_LABEL: Record<Status["kind"], string> = {
  stable: "Stable",
  main: "On main",
  experiment: "Experiment",
  branch: "Branch only",
  review: "In review",
}

const KIND_MEANS: Record<Status["kind"], string> = {
  stable: "in a release; the version that first had it",
  main: "merged, not in a release yet",
  experiment: "on main, off until its flag is set",
  branch: "not on main",
  review: "an open pull request",
}

const PLATFORM_LABEL: Record<Platform, string> = { mac: "Mac", windows: "Windows", linux: "Linux" }

const statusOf = (f: Feature) => parseStatus(f.status)

function statusDetail(s: Status): string {
  switch (s.kind) {
    case "stable":
      return s.version
    case "main":
      return ""
    case "experiment":
      return s.flag
    case "branch":
      return s.branch
    case "review":
      return `#${s.pr}`
  }
}

function age(added: string | undefined, today: string): string {
  if (!added) return ""
  const d = Math.round((Date.parse(today) - Date.parse(added)) / 86_400_000)
  return d < 14 ? `${d} d` : `${Math.floor(d / 7)} wk`
}

function docHref(doc: string): string {
  const [path, anchor] = doc.split("#")
  return `${REPO}/blob/main/${path}${anchor ? `#${anchor}` : ""}`
}

export const StatusBadge = <M>(h: Html.H<M>, { status }: { status: Status }) => {
  const detail = statusDetail(status)
  return (
    h.span.class(`st st-${status.kind}`).children(h.i, viewChild(KIND_LABEL[status.kind]), viewChild(detail && h.em.children(viewChild(detail))))
  )
}

export const Platforms = <M>(h: Html.H<M>, { on }: { on: Platform[] }) => {
  return (
    h.span.class("pf").children(viewChild(PLATFORMS.map((p) => (
        h.span.key(String(p)).class(viewAttr(on.includes(p) ? "" : "off")).attr("title", viewAttr(on.includes(p) ? undefined : `Not on ${PLATFORM_LABEL[p]}`)).children(viewChild(PLATFORM_LABEL[p]))
      ))))
  )
}

export const Row = <M>(h: Html.H<M>, { f, issues }: { f: Feature; issues: string[] }) => {
  const status = statusOf(f)
  const links: { href: string; label: string }[] = []
  if (status.kind === "branch") links.push({ href: `${REPO}/tree/${status.branch}`, label: status.branch })
  if (f.pr) links.push({ href: `${REPO}/pull/${f.pr}`, label: `#${f.pr}` })
  for (const doc of f.docs ?? []) links.push({ href: docHref(doc), label: doc.replace(/^docs\//, "") })
  return (
    h.li.attr("id", viewAttr(f.id)).class(viewAttr(issues.length ? "row flagged" : "row")).children(h.div.class("row-name").children(viewChild(f.name)), h.div.class("row-body").children(h.p.children(viewChild(f.says)), viewChild(f.note && h.p.class("note").children(viewChild(f.note))), viewChild((f.shortcuts?.length || f.config?.length || f.flag) && (
          h.p.class("keys").children(viewChild(f.shortcuts?.map((s) => (
              h.kbd.key(String(s.keys)).attr("title", viewAttr(s.does)).children(viewChild(s.keys))
            ))), viewChild(f.config?.map((c) => (
              h.code.key(String(c.key)).attr("title", viewAttr(c.does)).children(viewChild(c.key))
            ))), viewChild(f.flag && h.code.attr("title", "Experiment flag on its branch").children("experiments.", viewChild(f.flag))))
        )), viewChild(links.length > 0 && (
          h.p.class("links").children(viewChild(links.map((l) => (
              h.a.key(String(l.href)).attr("href", viewAttr(l.href)).children(viewChild(l.label))
            ))))
        )), viewChild(issues.map((text) => (
          h.p.key(String(text)).class("issue").children(viewChild(text))
        )))), h.div.class("row-meta").children(StatusBadge(h, { status: status }), Platforms(h, { on: f.platforms })))
  )
}

export const ByVersion = <M>(h: Html.H<M>, { list, newest }: { list: Feature[]; newest: string }) => {
  const versions = new Map<string, Feature[]>()
  for (const f of list) {
    const s = statusOf(f)
    const v = s.kind === "stable" ? s.version : ""
    versions.set(v, [...(versions.get(v) ?? []), f])
  }
  const order = [...versions.keys()].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  return (
    h.div.class("versions").children(viewChild(order.map((v) => (
        h.details.key(String(v)).attr("open", viewFlag(v === newest)).children(h.summary.children(h.span.children(viewChild(v)), h.span.class("count").children(viewChild(versions.get(v)!.length))), h.ul.children(viewChild(versions.get(v)!.map((f) => (
              h.li.key(String(f.id)).children(h.a.attr("href", viewAttr(`#${f.id}`)).children(viewChild(f.name)))
            )))))
      ))))
  )
}

export const Board = <M>(h: Html.H<M>, { audit }: { audit: Audit }) => {
  const byKind = new Map<Status["kind"], Feature[]>(STATUS_KINDS.map((k) => [k, []]))
  for (const f of FEATURES) byKind.get(statusOf(f).kind)!.push(f)
  const name = (id: string) => FEATURES.find((f) => f.id === id)?.name ?? id
  return (
    h.section.class("board").attr("id", "status").children(h.h2.children("Status"), h.div.class("cols").children(viewChild(STATUS_KINDS.map((kind) => {
          const list = byKind.get(kind)!
          return (
            h.div.key(String(kind)).class("col").children(h.h3.children(h.span.class(`st st-${kind}`).children(h.i, viewChild(KIND_LABEL[kind])), h.span.class("count").children(viewChild(list.length))), h.p.class("means").children(viewChild(KIND_MEANS[kind])), viewChild(kind === "stable" ? (
                ByVersion(h, { list: list, newest: audit.release.version })
              ) : (
                h.ul.children(viewChild(list.map((f) => {
                    const s = statusOf(f)
                    const extra = [s.kind === "main" ? "" : statusDetail(s), age(f.added, audit.today)].filter(Boolean).join(" · ")
                    return (
                      h.li.key(String(f.id)).children(h.a.attr("href", viewAttr(`#${f.id}`)).children(viewChild(f.name)), viewChild(extra && h.span.children(viewChild(extra))))
                    )
                  })))
              )))
          )
        }))), h.div.class("look").children(h.h3.children("Needs a look"), viewChild(audit.issues.length ? (
          h.ul.children(viewChild(audit.issues.map((i) => (
              h.li.key(String(`${i.feature}${i.text}`)).children(viewChild(i.feature ? h.a.attr("href", viewAttr(`#${i.feature}`)).children(viewChild(name(i.feature))) : null), " ", viewChild(i.text))
            ))))
        ) : (
          h.p.class("means").children("Nothing.")
        ))))
  )
}

export const References = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  const shortcuts = FEATURES.flatMap((f) => (f.shortcuts ?? []).map((s) => ({ ...s, f })))
  const config = FEATURES.flatMap((f) => (f.config ?? []).map((c) => ({ ...c, f }))).sort((a, b) => a.key.localeCompare(b.key))
  const flags = FEATURES.flatMap((f) => {
    const s = statusOf(f)
    return s.kind === "experiment" && !f.config?.some((c) => c.key === s.flag) ? [{ flag: s.flag, f }] : []
  })
  return (
    [h.section.class("group").attr("id", "shortcuts").children(h.h2.children("Shortcuts"), h.table.class("ref").children(h.tbody.children(viewChild(shortcuts.map(({ keys, does, f }) => (
              h.tr.key(String(keys + does)).children(h.td.class("k").children(h.kbd.children(viewChild(keys))), h.td.children(viewChild(does)), h.td.class("m").children(h.a.attr("href", viewAttr(`#${f.id}`)).children(viewChild(f.name))), h.td.class("m").children(StatusBadge(h, { status: statusOf(f) })))
            )))))), h.section.class("group").attr("id", "config").children(h.h2.children("Config keys ", h.code.children("~/.config/scrawl/config.json")), h.table.class("ref").children(h.tbody.children(viewChild(config.map(({ key, value, does, f }) => (
              h.tr.key(String(key)).children(h.td.class("k").children(h.code.children(viewChild(key))), h.td.children(viewChild(does), " ", h.code.class("val").children(viewChild(value))), h.td.class("m").children(h.a.attr("href", viewAttr(`#${f.id}`)).children(viewChild(f.name))), h.td.class("m").children(StatusBadge(h, { status: statusOf(f) })))
            ))), viewChild(flags.map(({ flag, f }) => (
              h.tr.key(String(flag)).children(h.td.class("k").children(h.code.children("experiments.", viewChild(flag))), h.td.children("Turn the experiment on ", h.code.class("val").children("true")), h.td.class("m").children(h.a.attr("href", viewAttr(`#${f.id}`)).children(viewChild(f.name))), h.td.class("m").children(StatusBadge(h, { status: statusOf(f) })))
            ))))))]
  )
}

export const FeatureMap = <M>(h: Html.H<M>, { audit }: { audit: Audit }) => {
  const issuesFor = (id: string) => audit.issues.filter((i) => i.feature === id).map((i) => i.text)
  return (
    [h.header.class("top").children(h.a.class("brand").attr("href", "/").children(h.img.attr("src", "/app-icon-64.png").attr("width", "22").attr("height", "22").attr("alt", ""), "Scrawl"), h.nav.children(h.a.attr("href", "#status").children("Status"), viewChild(GROUPS.map((g) => (
            h.a.key(String(g.id)).attr("href", viewAttr(`#${g.id}`)).children(viewChild(g.title))
          ))), h.a.attr("href", "#shortcuts").children("Shortcuts"), h.a.attr("href", "#config").children("Config"))), h.main.class("map").children(h.section.class("intro").children(h.h1.children("Feature map"), h.p.class("meta").children(viewChild(FEATURES.length), " features · newest release ", viewChild(audit.release.version), " (", viewChild(audit.release.date), ") · built ", viewChild(audit.today), " from", " ", h.a.attr("href", viewAttr(`${REPO}/blob/main/site/src/features.json`)).children("site/src/features.json")), h.ol.class("flow").children(viewChild(FLOW.map((step) => (
              h.li.key(String(step.title)).children(h.a.attr("href", viewAttr(`#${step.group}`)).children(h.strong.children(viewChild(step.title)), h.span.children(viewChild(step.detail))))
            ))))), Board(h, { audit: audit }), viewChild(GROUPS.map((g) => {
          const list = FEATURES.filter((f) => f.group === g.id)
          if (!list.length) return null
          return (
            h.section.key(String(g.id)).class("group").attr("id", viewAttr(g.id)).children(h.h2.children(viewChild(g.title)), h.ul.class("rows").children(viewChild(list.map((f) => (
                  Row(h, { f: f, issues: issuesFor(f.id) })
                )))))
          )
        })), References(h, {}))]
  )
}
