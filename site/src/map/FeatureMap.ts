// The hidden feature map, rendered to static HTML at build time from
// features.json. Nothing feature-specific lives here.
import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Result } from "effect"
import type { Audit } from "../../scripts/feature-audit.ts"
import { decodeStatus, type Feature, FEATURES, FLOW, GROUPS, type Platform, PLATFORMS, type Status, STATUS_KINDS } from "../features"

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

// The build fails on an unknown status (shapeErrors), so the fallback never shows on the deployed map.
const statusOf = (f: Feature): Status => Result.getOrElse(decodeStatus(f.status), (): Status => ({ kind: "main" }))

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

const StatusBadge = <M>(h: Html.H<M>, status: Status) => {
  const detail = statusDetail(status)
  return h.span.class(`st st-${status.kind}`).children(h.i, KIND_LABEL[status.kind], detail && h.em(detail))
}

const Platforms = <M>(h: Html.H<M>, on: ReadonlyArray<Platform>) =>
  h.span.class("pf").children(
    PLATFORMS.map((p) =>
      h.span
        .key(p)
        .class(on.includes(p) ? "" : "off")
        .attr("title", on.includes(p) ? undefined : `Not on ${PLATFORM_LABEL[p]}`)
        .children(PLATFORM_LABEL[p]),
    ),
  )

const Row = <M>(h: Html.H<M>, f: Feature, issues: ReadonlyArray<string>) => {
  const status = statusOf(f)
  const links: Array<{ readonly href: string; readonly label: string }> = []
  if (status.kind === "branch") links.push({ href: `${REPO}/tree/${status.branch}`, label: status.branch })
  if (f.pr) links.push({ href: `${REPO}/pull/${f.pr}`, label: `#${f.pr}` })
  for (const doc of f.docs ?? []) links.push({ href: docHref(doc), label: doc.replace(/^docs\//, "") })
  return h.li
    .attr("id", f.id)
    .class(issues.length ? "row flagged" : "row")
    .children(
      h.div.class("row-name").children(f.name),
      h.div.class("row-body").children(
        h.p(f.says),
        Boolean(f.note) && h.p.class("note").children(f.note),
        Boolean(f.shortcuts?.length || f.config?.length || f.flag) &&
          h.p.class("keys").children(
            (f.shortcuts ?? []).map((s) => h.kbd.key(s.keys).attr("title", s.does).children(s.keys)),
            (f.config ?? []).map((c) => h.code.key(c.key).attr("title", c.does).children(c.key)),
            f.flag && h.code.attr("title", "Experiment flag on its branch").children(`experiments.${f.flag}`),
          ),
        links.length > 0 && h.p.class("links").children(links.map((l) => h.a.key(l.href).attr("href", l.href).children(l.label))),
        issues.map((text) => h.p.key(text).class("issue").children(text)),
      ),
      h.div.class("row-meta").children(StatusBadge(h, status), Platforms(h, f.platforms)),
    )
}

// Stable features by the release that first had them, newest first; the newest release is open.
const ByVersion = <M>(h: Html.H<M>, list: ReadonlyArray<Feature>, newest: string) => {
  const versions = new Map<string, Array<Feature>>()
  for (const f of list) {
    const s = statusOf(f)
    const v = s.kind === "stable" ? s.version : ""
    versions.set(v, [...(versions.get(v) ?? []), f])
  }
  const order = [...versions.keys()].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  return h.div.class("versions").children(
    order.map((v) => {
      const features = versions.get(v) ?? []
      return h.details
        .key(v)
        .attr("open", v === newest ? "" : undefined)
        .children(
          h.summary(h.span(v), h.span.class("count").children(String(features.length))),
          h.ul(features.map((f) => h.li.key(f.id).children(h.a.attr("href", `#${f.id}`).children(f.name)))),
        )
    }),
  )
}

const Board = <M>(h: Html.H<M>, audit: Audit) => {
  const byKind = new Map<Status["kind"], Array<Feature>>(STATUS_KINDS.map((k) => [k, []]))
  for (const f of FEATURES) byKind.get(statusOf(f).kind)?.push(f)
  const name = (id: string) => FEATURES.find((f) => f.id === id)?.name ?? id
  return h.section.class("board").attr("id", "status").children(
    h.h2("Status"),
    h.div.class("cols").children(
      STATUS_KINDS.map((kind) => {
        const list = byKind.get(kind) ?? []
        return h.div.key(kind).class("col").children(
          h.h3(h.span.class(`st st-${kind}`).children(h.i, KIND_LABEL[kind]), h.span.class("count").children(String(list.length))),
          h.p.class("means").children(KIND_MEANS[kind]),
          kind === "stable"
            ? ByVersion(h, list, audit.release.version)
            : h.ul(
                list.map((f) => {
                  const s = statusOf(f)
                  const extra = [s.kind === "main" ? "" : statusDetail(s), age(f.added, audit.today)].filter(Boolean).join(" · ")
                  return h.li.key(f.id).children(h.a.attr("href", `#${f.id}`).children(f.name), extra && h.span(extra))
                }),
              ),
        )
      }),
    ),
    h.div.class("look").children(
      h.h3("Needs a look"),
      audit.issues.length
        ? h.ul(
            audit.issues.map((i) =>
              h.li.key(`${i.feature}${i.text}`).children(i.feature ? h.a.attr("href", `#${i.feature}`).children(name(i.feature)) : null, ` ${i.text}`),
            ),
          )
        : h.p.class("means").children("Nothing."),
    ),
  )
}

const RefRow = <M, C extends View.Input<M>, D extends View.Children<M>>(h: Html.H<M>, first: C, second: D, f: Feature) =>
  h.tr.children(
    h.td.class("k").children(first),
    h.td(second),
    h.td.class("m").children(h.a.attr("href", `#${f.id}`).children(f.name)),
    h.td.class("m").children(StatusBadge(h, statusOf(f))),
  )

const References = <M>(h: Html.H<M>) => {
  const shortcuts = FEATURES.flatMap((f) => (f.shortcuts ?? []).map((s) => ({ ...s, f })))
  const config = FEATURES.flatMap((f) => (f.config ?? []).map((c) => ({ ...c, f }))).sort((a, b) => a.key.localeCompare(b.key))
  const flags = FEATURES.flatMap((f) => {
    const s = statusOf(f)
    return s.kind === "experiment" && !f.config?.some((c) => c.key === s.flag) ? [{ flag: s.flag, f }] : []
  })
  return [
    h.section.class("group").attr("id", "shortcuts").children(
      h.h2("Shortcuts"),
      h.table.class("ref").children(h.tbody(shortcuts.map(({ keys, does, f }, i) => RefRow(h, h.kbd(keys), [does], f).key(`${keys}${does}:${i}`)))),
    ),
    h.section.class("group").attr("id", "config").children(
      h.h2("Config keys ", h.code("~/.config/scrawl/config.json")),
      h.table.class("ref").children(
        h.tbody(
          config.map(({ key, value, does, f }, i) => RefRow(h, h.code(key), [does, " ", h.code.class("val").children(value)], f).key(`config:${key}:${i}`)),
          flags.map(({ flag, f }) => RefRow(h, h.code(`experiments.${flag}`), ["Turn the experiment on ", h.code.class("val").children("true")], f).key(`flag:${flag}`)),
        ),
      ),
    ),
  ]
}

export const FeatureMap = <M>(h: Html.H<M>, audit: Audit) => {
  const issuesFor = (id: string) => audit.issues.filter((i) => i.feature === id).map((i) => i.text)
  return [
    h.header.class("top").children(
      h.a.class("brand").attr("href", "/").children(h.img.attrs({ src: "/app-icon-64.png", width: "22", height: "22", alt: "" }), "Scrawl"),
      h.nav(
        h.a.attr("href", "#status").children("Status"),
        GROUPS.map((g) => h.a.key(g.id).attr("href", `#${g.id}`).children(g.title)),
        h.a.attr("href", "#shortcuts").children("Shortcuts"),
        h.a.attr("href", "#config").children("Config"),
      ),
    ),
    h.main.class("map").children(
      h.section.class("intro").children(
        h.h1("Feature map"),
        h.p.class("meta").children(
          `${FEATURES.length} features · newest release ${audit.release.version} (${audit.release.date}) · built ${audit.today} from `,
          h.a.attr("href", `${REPO}/blob/main/site/src/features.json`).children("site/src/features.json"),
        ),
        h.ol.class("flow").children(
          FLOW.map((step) => h.li.key(step.title).children(h.a.attr("href", `#${step.group}`).children(h.strong(step.title), h.span(step.detail)))),
        ),
      ),
      Board(h, audit),
      GROUPS.map((g) => {
        const list = FEATURES.filter((f) => f.group === g.id)
        if (!list.length) return null
        return h.section.key(g.id).class("group").attr("id", g.id).children(h.h2(g.title), h.ul.class("rows").children(list.map((f) => Row(h, f, issuesFor(f.id)).key(f.id))))
      }),
      References(h),
    ),
  ]
}
