import { expect, it } from "@effect/vitest"
import { withPage } from "../testing/browser"
import "./BrushMounts.ts"

it("the 3D brush replaces the flat icon after load, or the flat icon stays without WebGL", () =>
  withPage("/", async (page) => {
    const hero = page.locator(".hero")
    const webgl = await page.evaluate(() => document.createElement("canvas").getContext("webgl2") !== null)
    if (!webgl) {
      await page.waitForTimeout(5_000)
      expect(await hero.locator("canvas").count()).toBe(0)
      return
    }
    await hero.locator("canvas").waitFor({ timeout: 20_000 })
    // The reveal fades the flat icon out once the brush has drawn.
    await expect.poll(() => hero.locator("canvas").evaluate((c) => (c.parentElement as HTMLElement).style.opacity), { timeout: 10_000 }).toBe("1")
  }))
