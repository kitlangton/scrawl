import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { audit } from "../../scripts/feature-audit.ts"
import { FEATURES } from "../features"
import { FeatureMapPage, renderMapPage } from "./page"

describe("FeatureMapPage", () => {
  it.effect("story: a static page with no state of its own", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(FeatureMapPage, { audit: audit() })
      assert.isNull(s.model)
    }),
  )

  it.effect("renders every feature as a row, with the status board and the references", () =>
    Effect.gen(function* () {
      const html = yield* renderMapPage(audit())
      assert.include(html, "<title>Scrawl feature map</title>")
      assert.include(html, 'id="status"')
      assert.include(html, 'id="shortcuts"')
      for (const f of FEATURES) assert.include(html, `id="${f.id}"`)
      // The page is static: no hydration state.
      assert.notInclude(html, 'id="state"')
    }),
  )
})
