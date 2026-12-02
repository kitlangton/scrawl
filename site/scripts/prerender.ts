// Renders the page to static HTML after `vite build`, so crawlers, link
// previews and agents get the copy without running JavaScript, and the first
// paint doesn't wait for the bundle. The client hydrates this markup from the
// state the render embeds.
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Data, Effect, FileSystem, Path, Runtime } from "effect"
import { audit, MAP_DIR, type Audit } from "./feature-audit.ts"

/** A build output prerender needs is missing or wrong. The runner prints the message and exits 1. */
class PrerenderFailed extends Data.TaggedError("PrerenderFailed")<{ readonly message: string; readonly cause?: unknown }> {
  override readonly [Runtime.errorReported] = false
}

// The SSR bundle that `vite build --ssr src/entry-server.tsx` writes.
type EntryServer = { readonly render: (template: string) => Promise<string>; readonly mapPage: (report: Audit) => Promise<string> }
const isEntryServer = (module: unknown): module is EntryServer =>
  typeof module === "object" && module !== null &&
  typeof (module as Record<string, unknown>)["render"] === "function" &&
  typeof (module as Record<string, unknown>)["mapPage"] === "function"

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const site = path.join(import.meta.dir, "..")
  const dist = path.join(site, "dist")
  const ssr = path.join(site, "dist-ssr")

  const entry = yield* Effect.tryPromise({
    try: () => import(path.join(ssr, "entry-server.js")),
    catch: (cause) => new PrerenderFailed({ message: `prerender: cannot load ${path.join(ssr, "entry-server.js")}`, cause }),
  })
  if (!isEntryServer(entry)) return yield* new PrerenderFailed({ message: "prerender: entry-server.js has no render and mapPage" })
  const template = yield* fs.readFileString(path.join(dist, "index.html"))
  if (!template.includes("<!--app-html-->")) return yield* new PrerenderFailed({ message: "prerender: no <!--app-html--> in dist/index.html" })
  let html = yield* Effect.tryPromise({
    try: () => entry.render(template),
    catch: (cause) => new PrerenderFailed({ message: "prerender: the page did not render", cause }),
  })

  // One small stylesheet: inline it so the first paint needs one request.
  const [link, href] = /<link rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"[^>]*>/.exec(html) ?? []
  if (link !== undefined && href !== undefined) {
    const css = (yield* fs.readFileString(path.join(dist, href))).replaceAll("</style", "<\\/style")
    html = html.replace(link, () => `<style>${css}</style>`)
  }

  yield* fs.writeFileString(path.join(dist, "index.html"), html)

  // The feature map: unlinked, noindex, and left out of the sitemap and llms.txt.
  const report = audit()
  if (report.errors.length) return yield* new PrerenderFailed({ message: `feature map:\n${report.errors.join("\n")}` })
  yield* fs.makeDirectory(path.join(dist, MAP_DIR), { recursive: true })
  const map = yield* Effect.tryPromise({
    try: () => entry.mapPage(report),
    catch: (cause) => new PrerenderFailed({ message: "prerender: the feature map did not render", cause }),
  })
  yield* fs.writeFileString(path.join(dist, MAP_DIR, "index.html"), map)
  yield* Console.log(`feature map: /${MAP_DIR}/ (${report.issues.length} to look at)`)
  yield* fs.remove(ssr, { recursive: true, force: true })
  yield* Console.log(`prerendered dist/index.html (${(html.length / 1024).toFixed(1)} kB)`)
})

// The one runner: a PrerenderFailed prints its message; anything else gets runMain's report. Both exit 1.
program.pipe(
  Effect.tapErrorTag("PrerenderFailed", (error) => Console.error(error.message)),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain,
)
