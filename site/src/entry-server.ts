/**
 * The server entry, built with `vite build --ssr` for scripts/prerender.ts. It renders the page and
 * the feature map to HTML at build time; each export is the runner for one render.
 */
import { HtmlServer } from "@effect/ui/html"
import { Effect } from "effect"
import type { Audit } from "../scripts/feature-audit.ts"
import { App } from "./App"
import { renderMapPage } from "./map/page"

/** The page in `template` (dist/index.html), with the state the browser hydrates from. */
export const render = (template: string): Promise<string> =>
  Effect.runPromise(HtmlServer.renderToHtml(App, {}, { static: true }).pipe(Effect.map((rendered) => HtmlServer.document(template, rendered))))

/** The feature map as a whole document. */
export const mapPage = (audit: Audit): Promise<string> => Effect.runPromise(renderMapPage(audit))
