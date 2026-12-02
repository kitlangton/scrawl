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

const root = document.getElementById("root")!
const state = document.getElementById("state")?.textContent
const Main = state ? HtmlHydrate.hydrate(App, {}, root, JSON.parse(state) as Renderer.State) : BrowserHost.mount(App, {}, root)

Layer.launch(Main.pipe(Layer.provide(DevLive))).pipe(Effect.runFork)
