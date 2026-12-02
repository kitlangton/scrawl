// The feature map as a whole static document: no client script, kept out of search engines.
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Audit } from "../../scripts/feature-audit.ts"
import { FeatureMap } from "./FeatureMap"
import css from "./map.css?raw"

export const FeatureMapPage = Html.component({
  name: "FeatureMapPage",
  props: Schema.Struct({ audit: Audit }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => h.div.class("map-page").style({ display: "contents" }).children(FeatureMap(h, h.props.audit)),
})

/** The map page's HTML. */
export const renderMapPage = (audit: Audit) =>
  HtmlServer.renderToHtml(FeatureMapPage, { audit }, { static: true }).pipe(
    Effect.map(
      (rendered) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="robots" content="noindex,nofollow" />
    <meta name="color-scheme" content="dark" />
    <meta name="theme-color" content="#0a0a0b" />
    <title>Scrawl feature map</title>
    <link rel="icon" href="/favicon.ico" sizes="32x32" />
    <style>${css.replaceAll("</style", "<\\/style")}</style>
  </head>
  <body>${rendered.html}</body>
</html>
`,
    ),
  )
