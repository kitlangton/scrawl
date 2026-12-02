/**
 * The browser entry: hydrates the page scripts/prerender.ts rendered at build time, or mounts it
 * fresh on the dev server, which serves #root empty. It provides platform Layers only. In dev it
 * also reports to the machine's DevTools server (`effect-ui-devtools` on port 4774); the import
 * sits behind `import.meta.env.DEV`, so a production build holds no DevTools client.
 */
import "./styles.css"
import type { Renderer } from "@effect/ui"
import { BrowserHost, HtmlHydrate } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { App } from "./App"

const DevLive = import.meta.env.DEV
  ? (await import("@effect/ui-devtools")).DevTools.layer({ server: "http://127.0.0.1:4774" })
  : Layer.empty

// The sections below the demo, and the brush, load from chunks of their own. A browser can keep a
// failed chunk request and fail each later load of it, so a failed load reloads the page, at most
// once in 10 s so a chunk that stays broken can't loop.
window.addEventListener("vite:preloadError", () => {
  try {
    const last = Number(sessionStorage.getItem("preload-reload") ?? 0)
    if (Date.now() - last < 10_000) return
    sessionStorage.setItem("preload-reload", String(Date.now()))
  } catch {
    return
  }
  window.location.reload()
})

const root = document.getElementById("root")!
const state = document.getElementById("state")?.textContent
const Main = state ? HtmlHydrate.hydrate(App, {}, root, JSON.parse(state) as Renderer.State) : BrowserHost.mount(App, {}, root)

Layer.launch(Main.pipe(Layer.provide(DevLive))).pipe(Effect.runFork)
