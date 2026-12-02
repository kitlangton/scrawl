import { expect, it } from "@effect/vitest"
import { withPage } from "./testing/browser"
import "./mounts.ts"

it("the download follows the detected platform", () =>
  withPage("/?platform=windows", async (page) => {
    await expect(page.getByRole("link", { name: "Download for Windows" })).toBeTruthy()
    await page.getByRole("link", { name: "Download for Windows" }).first().waitFor()
    await expect.poll(() => page.locator("a.nav-dl").getAttribute("href")).toMatch(/windows/)
  }))

it("a phone gets a link to send itself", () =>
  withPage(
    "/?platform=mobile",
    async (page) => {
      await page.getByRole("button", { name: /Copy link for your computer|Send yourself the link/ }).first().waitFor()
      expect(await page.locator("a.nav-dl").getAttribute("href")).toBe("#install")
    },
    { width: 390, height: 844 },
  ))
