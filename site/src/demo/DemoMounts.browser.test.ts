import { expect, it } from "@effect/vitest"
import type { Page } from "playwright"
import { withPage } from "../testing/browser"
import { T } from "./script"
import "./DemoMounts.ts"

const demoT = (page: Page) => page.evaluate(() => window.__scrawlDemo?.t() ?? -1)

const ready = async (page: Page) => {
  await page.locator(".stage-wrap").scrollIntoViewIfNeeded()
  await page.locator(".stage-live").waitFor()
  await expect.poll(() => page.evaluate(() => window.__scrawlDemo?.ready() === true), { timeout: 20_000 }).toBe(true)
}

it("the clock plays the timeline, the scrubber seeks it, and the capture hook seeks at once", () =>
  withPage("/", async (page) => {
    await ready(page)
    // The stage scales to its box.
    const scale = await page.locator(".stage").evaluate((el) => el.getBoundingClientRect().width / 1200)
    const wrap = await page.locator(".stage-wrap").evaluate((el) => el.clientWidth / 1200)
    expect(Math.abs(scale - wrap)).toBeLessThan(0.01)
    await page.getByRole("button", { name: "Play with sound" }).click()
    await expect.poll(() => demoT(page), { timeout: 10_000 }).toBeGreaterThan(500)
    await page.getByRole("button", { name: "Pause", exact: true }).click()
    const box = (await page.locator(".track").boundingBox())!
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 4 })
    await page.mouse.up()
    expect(Math.abs((await demoT(page)) - T.end / 2)).toBeLessThan(T.end * 0.02)
    // The hook renders before it returns, as motion captures need.
    const seen = await page.evaluate(async (t) => {
      await window.__scrawlDemo!.seek(t)
      return [window.__scrawlDemo!.t(), document.querySelector(".edge-glow") !== null]
    }, T.keysUp + 300)
    expect(seen).toEqual([T.keysUp + 300, true])
  }))

it("the pen draws a stroke on the stage in draw mode", () =>
  withPage("/", async (page) => {
    await ready(page)
    await page.getByRole("button", { name: "⇧ Draw" }).click()
    await page.locator(".stage-wrap").scrollIntoViewIfNeeded()
    const box = (await page.locator(".stage-wrap").boundingBox())!
    const x = box.x + box.width / 3
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 150, y + 60, { steps: 12 })
    await page.mouse.up()
    const d = await page.locator(".stage-live > svg.ink path").last().getAttribute("d")
    expect(d?.length ?? 0).toBeGreaterThan(100)
  }))

it("the terminal follows its session to the bottom, and the prompt eases to its pasted height", () =>
  withPage("/", async (page) => {
    await ready(page)
    const height = () => page.locator(".auto-height").evaluate((el) => parseFloat((el as HTMLElement).style.height))
    const empty = await height()
    await page.evaluate((t) => window.__scrawlDemo!.seek(t), T.paste + 400)
    await expect.poll(height).toBeGreaterThan(empty)
    await page.evaluate((t) => window.__scrawlDemo!.seek(t), T.end - 100)
    await expect.poll(() => page.locator(".ts-content").evaluate((el) => (el as HTMLElement).style.transform)).toMatch(/^translate3d\(0(px)?, -\d/)
  }))

it("the glass buttons get their filter where the browser can use it", () =>
  withPage("/", async (page) => {
    await ready(page)
    const glass = await page.locator(".demo").evaluate((el) => el.classList.contains("svg-glass"))
    const filter = await page.locator("#scrawl-liquid-glass feDisplacementMap").count()
    expect(filter).toBe(glass ? 1 : 0)
    // The wet-ink sheen canvas sits on the stage.
    expect(await page.locator("canvas.stage-gpu-canvas").count()).toBe(1)
  }))
