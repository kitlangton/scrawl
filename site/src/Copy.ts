// A copy button for a command: it copies the text and says "Copied" for a moment.
import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"

export const CopyMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  CompletedWaitCopied: {},
})

/** Writes the text to the clipboard. A browser that refuses leaves the clipboard as it was. */
export class CopyText extends Command.Service<CopyText>()("site/CopyText", { args: { text: Schema.String } }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      return ({ text }) =>
        Effect.callback<void>((resume) => {
          const write = navigator.clipboard?.writeText(text)
          if (write === undefined) return resume(Effect.void)
          write.then(
            () => resume(Effect.void),
            () => resume(Effect.void),
          )
        })
    }),
  )
}

/** Holds "Copied" for as long as the confirmation shows. */
export const WaitCopied = Command.make("WaitCopied", {}, () => Effect.sleep("1400 millis").pipe(Effect.as(CopyMessage.CompletedWaitCopied())))

export const CopyNoDeps = Html.component({
  name: "Copy",
  props: Schema.Struct({ text: Schema.String }),
  model: Schema.Struct({ done: Schema.Boolean }),
  message: CopyMessage,
}).make({
  init: () => ({ done: false }),
  update: {
    ClickedCopy: ($) => $.evolve({ done: true }).run(CopyText.make({ text: $.props.text }), WaitCopied.make()),
    CompletedWaitCopied: ($) => $.evolve({ done: false }),
  },
  view: (h, model) => h.button.class("copy").on("click", CopyMessage.ClickedCopy()).children(model.done ? "Copied" : "Copy"),
})

export const Copy = CopyNoDeps.pipe(Component.provide(CopyText.layer))
