// The hero's 3D brush. Its chunk holds three.js, so the page loads it only after the first paint.
import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AttachBrush } from "./BrushMounts"
import { REVEAL_FADE } from "./engine"
import { BRUSH_BOX, BrushFallback, BrushIcon } from "./paths"

export const Brush3DMessage = UiSchema.TaggedEnum({ FailedAttachBrush: {} })

export const Brush3D = Html.component({
  name: "Brush3D",
  model: Schema.Struct({ failed: Schema.Boolean }),
  message: Brush3DMessage,
}).make({
  init: () => ({ failed: false }),
  update: {
    FailedAttachBrush: ($) => $.evolve({ failed: true }),
  },
  view: (h, model) =>
    model.failed
      ? BrushFallback(h)
      : h.div
          .style({ ...BRUSH_BOX, cursor: "grab", touchAction: "none", userSelect: "none", webkitUserSelect: "none" })
          .attr("role", "img")
          .attr("aria-label", "Scrawl")
          .onMount(AttachBrush().pipe(Mount.map(() => Brush3DMessage.FailedAttachBrush())))
          .children(
            h.div.style({ position: "absolute", inset: "0", pointerEvents: "none", transition: REVEAL_FADE }).children(BrushIcon(h)),
            h.div
              .style({ position: "absolute", inset: "0", opacity: "0", filter: "blur(10px)", transform: "scale(0.96)", transition: REVEAL_FADE })
              .children(
                h.div.style({
                  position: "absolute",
                  left: "44%",
                  bottom: "24px",
                  width: "70px",
                  height: "12px",
                  marginLeft: "-35px",
                  borderRadius: "50%",
                  background: "radial-gradient(closest-side, rgba(255, 59, 48, 0.2), transparent)",
                  filter: "blur(4px)",
                  pointerEvents: "none",
                }),
              ),
          ),
})
