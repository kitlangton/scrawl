import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { DownloadMessage, DownloadNoDeps as Download, downloadHref, ShareLink, WaitLinkCopied } from "./Download"
import { MAC_DMG, WINDOWS_DOWNLOAD } from "./release"

describe("Download", () => {
  it.effect("story: Other platforms opens and closes the list", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Download, { platform: { kind: "mac" }, canShare: false, brew: true })
      s.send(DownloadMessage.ClickedOtherPlatforms())
      assert.deepStrictEqual([s.model.open, s.model.touched], [true, true])
      s.send(DownloadMessage.ClickedOtherPlatforms())
      assert.deepStrictEqual([s.model.open, s.model.touched], [false, true])
    }),
  )

  it.effect("story: on a phone with no share sheet, the link is copied and the button says so", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Download, { platform: { kind: "mobile" }, canShare: false, brew: false })
      s.send(DownloadMessage.ClickedSendLink())
      assert.deepStrictEqual(s.pending[0]?.command.args, { canShare: false })
      s.resolve(ShareLink, DownloadMessage.CompletedShareLink({ copied: true }))
      assert.isTrue(s.model.linkCopied)
      s.resolve(WaitLinkCopied, DownloadMessage.CompletedWaitLinkCopied())
      assert.isFalse(s.model.linkCopied)
    }),
  )

  it("each platform's download link", () => {
    assert.strictEqual(downloadHref({ kind: "mac" }), MAC_DMG)
    assert.strictEqual(downloadHref({ kind: "windows" }), WINDOWS_DOWNLOAD ?? "#install")
    assert.strictEqual(downloadHref({ kind: "linux" }), "#install")
  })
})
