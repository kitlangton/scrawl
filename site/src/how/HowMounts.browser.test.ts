import { expect, it } from "@effect/vitest"
import { withPage } from "../testing/browser"
import "./HowMounts.ts"

it("a diagram scales to its card and plays while it shows, and the probe's script draws the keyframes", () =>
  withPage("/", async (page) => {
    await page.locator("#how").scrollIntoViewIfNeeded()
    const first = page.locator(".how-visual").first()
    await first.locator("svg.how-svg").waitFor({ timeout: 20_000 })
    const scale = await first.locator(".how-box").evaluate((el) => (el as HTMLElement).style.transform)
    expect(scale).toMatch(/^scale\(0\.\d+|^scale\(1/)
    const head = () => first.locator("svg.how-svg > g").last().getAttribute("transform")
    const a = await head()
    await expect.poll(head, { timeout: 5_000 }).not.toBe(a)
    // "Each frame keeps its words" shows a keyframe drawn from the measured script.
    const words = page.locator(".how-visual").nth(1)
    await words.scrollIntoViewIfNeeded()
    await words.locator(".how-thumb").first().waitFor({ timeout: 20_000 })
  }))
