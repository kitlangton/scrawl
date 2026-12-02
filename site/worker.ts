// Every request comes through here first (run_worker_first in wrangler.jsonc):
// other hosts and plain HTTP redirect to https://scrawl.kitlangton.com, and
// hashed build assets get a long cache. Release files and the appcast are
// returned exactly as uploaded, on any host, so shipped apps keep updating.
// `wrangler dev --var ANY_HOST:1` turns the redirect off for local testing.
import { Config, ConfigProvider, Context, Data, Effect, Layer, Option } from "effect"

type Env = { ASSETS: { fetch(request: Request): Promise<Response> }; ANY_HOST?: string }

const HOST = "scrawl.kitlangton.com"

/** The ASSETS binding rejected, or a body could not be read. */
class AssetFetchFailed extends Data.TaggedError("AssetFetchFailed")<{ readonly cause: unknown }> {}

/** The static assets binding of this request. */
class Assets extends Context.Service<Assets, {
  readonly fetch: (request: Request) => Effect.Effect<Response, AssetFetchFailed>
}>()("scrawl-site/Assets") {}

// Bindings exist only inside a request, so each request builds its own layer:
// the ASSETS binding, and the vars (ANY_HOST) as the Config source.
const requestLayer = (env: Env) =>
  Layer.mergeAll(
    Layer.succeed(Assets, {
      fetch: (request) => Effect.tryPromise({ try: () => env.ASSETS.fetch(request), catch: (cause) => new AssetFetchFailed({ cause }) }),
    }),
    ConfigProvider.layer(ConfigProvider.fromUnknown(env)),
  )

const handle = Effect.fn("worker.handle")(function* (request: Request) {
  const assets = yield* Assets
  const url = new URL(request.url)
  if (url.pathname === "/appcast.xml" || url.pathname.startsWith("/releases/")) return yield* assets.fetch(request)

  const anyHost = yield* Config.option(Config.String("ANY_HOST"))
  if (Option.isNone(anyHost) && (url.hostname !== HOST || url.protocol !== "https:")) {
    url.protocol = "https:"
    url.hostname = HOST
    url.port = ""
    return Response.redirect(url.toString(), 301)
  }

  const response = yield* assets.fetch(request)
  const headers = new Headers(response.headers)
  if (url.pathname.startsWith("/assets/")) headers.set("Cache-Control", "public, max-age=31536000, immutable")
  if (url.protocol === "https:") headers.set("Strict-Transport-Security", "max-age=31536000")
  headers.set("X-Content-Type-Options", "nosniff")
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
  // The unlinked feature map (scripts/feature-audit.ts MAP_DIR).
  if (url.pathname.startsWith("/map-")) headers.set("X-Robots-Tag", "noindex, nofollow")
  if (url.pathname.endsWith(".mp4")) {
    const full = request.method === "HEAD" ? yield* assets.fetch(new Request(request.url, { headers: request.headers })) : response
    return yield* ranged(request, full, headers)
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
})

// Static assets ignore Range, but Safari and AVFoundation need byte ranges to play video.
// A HEAD is answered from the full GET so its headers match.
const ranged = Effect.fn("worker.ranged")(function* (request: Request, response: Response, headers: Headers) {
  headers.set("Accept-Ranges", "bytes")
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "")
  const [, from = "", to = ""] = match ?? []
  if (response.status !== 200 || !match || (!from && !to)) {
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
  const body = yield* Effect.tryPromise({ try: () => response.arrayBuffer(), catch: (cause) => new AssetFetchFailed({ cause }) })
  const size = body.byteLength
  const start = from ? Number(from) : Math.max(0, size - Number(to))
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1
  if (start > end) {
    headers.set("Content-Range", `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`)
  headers.set("Content-Length", String(end - start + 1))
  return new Response(request.method === "HEAD" ? null : body.slice(start, end + 1), { status: 206, headers })
})

// The one runner: each request runs with its own layer. A failed asset fetch,
// which the platform answered with a 500 before, is a plain 500 here too.
export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request).pipe(
      Effect.catchTag("AssetFetchFailed", () => Effect.succeed(new Response("Internal Server Error", { status: 500 }))),
      Effect.provide(requestLayer(env)),
      Effect.runPromise,
    )
  },
}
