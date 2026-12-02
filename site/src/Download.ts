// The download button for the visitor's platform, with its requirements line and the
// "Other platforms" list.
import { Command, Component, UiSchema, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Copy } from "./Copy"
import { Platform } from "./platform"
import { BREW, MAC_DMG, RELEASE, WINDOWS_DOWNLOAD } from "./release"

const SITE = "https://scrawl.kitlangton.com/"
const REQUIRES = `Apple silicon · macOS ${RELEASE.macos} or later`

export const DownloadMessage = UiSchema.TaggedEnum({
  ClickedOtherPlatforms: {},
  ClickedSendLink: {},
  CompletedShareLink: { copied: Schema.Boolean },
  CompletedWaitLinkCopied: {},
})

/** Opens the share sheet, or copies the site's address where the browser has none. */
export class ShareLink extends Command.Service<ShareLink>()("site/ShareLink", {
  args: { canShare: Schema.Boolean },
  success: DownloadMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      return ({ canShare }) =>
        Effect.callback<typeof DownloadMessage.Type>((resume) => {
          const done = (copied: boolean) => resume(Effect.succeed(DownloadMessage.CompletedShareLink({ copied })))
          if (canShare) {
            navigator.share({ title: "Scrawl", text: "Scrawl for Mac and Windows", url: SITE }).then(
              () => done(false),
              () => done(false),
            )
            return
          }
          const write = navigator.clipboard?.writeText(SITE)
          if (write === undefined) return done(true)
          write.then(
            () => done(true),
            () => done(true),
          )
        })
    }),
  )
}

/** Holds "Link copied" for as long as the confirmation shows. */
export const WaitLinkCopied = Command.make("WaitLinkCopied", {}, () =>
  Effect.sleep("1400 millis").pipe(Effect.as(DownloadMessage.CompletedWaitLinkCopied())),
)

const Apple = <M>(h: Html.H<M>) =>
  h.svg.attr("viewBox", "0 0 17 21").attr("aria-hidden", "true").children(
    h.path.attr(
      "d",
      "M11.2 4.3c.6-.8 1-1.8.9-2.8-.9 0-2 .6-2.6 1.4-.6.7-1.1 1.7-.9 2.7 1 .1 2-.5 2.6-1.3zM12.1 5.8c-1.4-.1-2.7.8-3.3.8-.7 0-1.7-.8-2.9-.8C4.4 5.9 3 6.8 2.2 8.1c-1.6 2.7-.4 6.8 1.1 9 .8 1.1 1.7 2.3 2.8 2.3 1.1 0 1.6-.7 2.9-.7 1.4 0 1.8.7 2.9.7 1.2 0 2-1.1 2.7-2.2.9-1.3 1.2-2.5 1.2-2.6 0 0-2.4-.9-2.4-3.6 0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7z",
    ),
  )

const Windows = <M>(h: Html.H<M>) =>
  h.svg.attr("viewBox", "0 0 16 16").attr("aria-hidden", "true").class("icon-windows").children(h.path.attr("d", "M0 0h7.6v7.6H0zM8.4 0H16v7.6H8.4zM0 8.4h7.6V16H0zM8.4 8.4H16V16H8.4z"))

const Share = <M>(h: Html.H<M>) =>
  h.svg.attr("viewBox", "0 0 16 20").attr("aria-hidden", "true").class("icon-share").children(
    h.path.attr("d", "M8 1v11M4.5 4.5 8 1l3.5 3.5M5.5 8H3.5A1.5 1.5 0 0 0 2 9.5v7A1.5 1.5 0 0 0 3.5 18h9a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 12.5 8h-2"),
  )

const Chevron = <M>(h: Html.H<M>) => h.svg.attr("viewBox", "0 0 10 6").attr("aria-hidden", "true").class("chevron").children(h.path.attr("d", "M1 1l4 4 4-4"))

const Unavailable = <M, C extends View.Input<M>>(h: Html.H<M>, icon: C, label: string) =>
  h.span.class("btn-primary btn-unavailable").attr("aria-disabled", "true").children(icon, label)

const Primary = (h: Html.H<typeof DownloadMessage.Type>, platform: Platform, canShare: boolean, linkCopied: boolean) => {
  switch (platform.kind) {
    case "mac":
      return h.a.class("btn-primary").attr("href", MAC_DMG).children(Apple(h), "Download for Mac")
    case "mac-intel":
      return Unavailable(h, Apple(h), "Download for Mac")
    case "windows":
      return WINDOWS_DOWNLOAD
        ? h.a.class("btn-primary").attr("href", WINDOWS_DOWNLOAD).children(Windows(h), "Download for Windows")
        : Unavailable(h, Windows(h), "Windows: coming soon")
    case "linux":
      return Unavailable(h, null, "Linux: coming soon")
    case "mobile":
      return h.button
        .class("btn-primary")
        .on("click", DownloadMessage.ClickedSendLink())
        .children(Share(h), canShare ? "Send yourself the link" : linkCopied ? "Link copied" : "Copy link for your computer")
  }
}

function meta(platform: Platform): string {
  switch (platform.kind) {
    case "mac":
      if (platform.macos && platform.macos < RELEASE.macos) return `Needs macOS ${RELEASE.macos} or later. This Mac has macOS ${platform.macos}.`
      return `Version ${RELEASE.version} · ${REQUIRES}`
    case "mac-intel":
      return `Needs a Mac with Apple silicon and macOS ${RELEASE.macos} or later.`
    case "windows":
      return WINDOWS_DOWNLOAD
        ? `Preview ${RELEASE.version} · Windows 10 and 11, x64 · Not signed yet: if Windows warns, click More info, then Run anyway.`
        : "Scrawl is Mac-only today. Windows is on the way."
    case "linux":
      return WINDOWS_DOWNLOAD ? "Scrawl runs on Mac and Windows today." : "Scrawl is Mac-only today."
    case "mobile":
      return WINDOWS_DOWNLOAD ? "Scrawl runs on your Mac or PC." : "Scrawl runs on your Mac."
  }
}

const Soon = <M>(h: Html.H<M>) => h.span.class("soon").children("Soon")

/** The download for a platform the visitor isn't on: an href, or null while it isn't out yet. */
export const downloadHref = (platform: Platform): string => {
  if (platform.kind === "mac") return MAC_DMG
  if (platform.kind === "windows" && WINDOWS_DOWNLOAD) return WINDOWS_DOWNLOAD
  return "#install"
}

export const DownloadNoDeps = Html.component({
  name: "Download",
  props: Schema.Struct({ platform: Platform, canShare: Schema.Boolean, brew: Schema.Boolean }),
  model: Schema.Struct({ open: Schema.Boolean, touched: Schema.Boolean, linkCopied: Schema.Boolean }),
  message: DownloadMessage,
}).make({
  init: () => ({ open: false, touched: false, linkCopied: false }),
  update: {
    ClickedOtherPlatforms: ($) => $.evolve({ touched: true, open: (open) => !open }),
    ClickedSendLink: ($) => $.run(ShareLink.make({ canShare: $.props.canShare })),
    CompletedShareLink: ($, { copied }) => (copied ? $.evolve({ linkCopied: true }).run(WaitLinkCopied.make()) : $.model),
    CompletedWaitLinkCopied: ($) => $.evolve({ linkCopied: false }),
  },
  view: (h, model) => {
    const { platform, canShare, brew } = h.props
    const id = h.id("platforms")
    return h.div.class("download").attr("data-platform", platform.kind).children(
      Primary(h, platform, canShare, model.linkCopied),
      h.p.key(platform.kind).class("download-meta").children(meta(platform)),
      h.button
        .class("download-more")
        .attr("aria-expanded", `${model.open}`)
        .attr("aria-controls", id)
        .on("click", DownloadMessage.ClickedOtherPlatforms())
        .children("Other platforms", Chevron(h)),
      h.div
        .class("platforms")
        .attr("id", id)
        .attr("data-open", `${model.open}`)
        .attr("data-touched", `${model.touched}`)
        .attr("inert", model.open ? undefined : "")
        .children(
          h.div.class("platforms-clip").children(
            h.ul.class("platform-list").children(
              h.li(
                h.div.class("platform-row").children(
                  h.span.class("platform-name").children("Mac"),
                  h.span.class("platform-detail").children(`Apple silicon, macOS ${RELEASE.macos}+`),
                  h.a.class("platform-action").attr("href", MAC_DMG).children("Download"),
                ),
                brew &&
                  h.div.class("platform-brew").children(h.code(h.span.class("dim").children("$ "), BREW), Copy(h, { props: { text: BREW } })),
              ),
              h.li(
                h.div.class("platform-row").children(
                  h.span.class("platform-name").children("Windows"),
                  h.span.class("platform-detail").children(WINDOWS_DOWNLOAD ? "x64, preview, unsigned" : "x64"),
                  WINDOWS_DOWNLOAD ? h.a.class("platform-action").attr("href", WINDOWS_DOWNLOAD).children("Download") : Soon(h),
                ),
              ),
              h.li(h.div.class("platform-row").children(h.span.class("platform-name").children("Linux"), Soon(h))),
            ),
          ),
        ),
    )
  },
})

export const Download = DownloadNoDeps.pipe(Component.provide(ShareLink.layer))
