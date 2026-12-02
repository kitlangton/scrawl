// The stage demo's motion values as knobs, for the dev server only: src/demo/motion.ts imports this
// module behind `import.meta.env.DEV`, so production builds hold neither it nor the knobs package.
import { defineControls, knob, spring } from "knobs"
import type { MotionValues } from "./motion"

export const motionKnobs = (d: MotionValues, richer: Partial<MotionValues>) =>
  defineControls(
    "demo-motion",
    {
      badge: spring(d.badge, { label: "Badge spring", group: "Fix lands" }),
      actions: spring(d.actions, { label: "Button row spring", group: "Fix lands" }),
      rows: spring(d.rows, { label: "Row padding spring", group: "Fix lands" }),
      stagger: knob(d.stagger, { min: 0, max: 300, step: 5, unit: "ms", label: "Badge → rows → buttons", group: "Fix lands" }),
      sheen: knob(d.sheen, { min: 0, max: 0.5, step: 0.01, label: "Sheen intensity", group: "Fix lands" }),
      sheenMs: knob(d.sheenMs, { min: 200, max: 1400, step: 10, unit: "ms", label: "Sheen duration", group: "Fix lands" }),
      tint: knob(d.tint, { min: 0, max: 0.4, step: 0.01, label: "Diff applied tint", group: "Fix lands" }),

      wordMs: knob(d.wordMs, { min: 80, max: 500, step: 10, unit: "ms", label: "Word reveal", group: "Text" }),
      wordRise: knob(d.wordRise, { min: 0, max: 8, step: 0.5, unit: "px", label: "Word rise", group: "Text" }),
      wordBlur: knob(d.wordBlur, { min: 0, max: 4, step: 0.1, unit: "px", label: "Word blur", group: "Text" }),
      clauseMs: knob(d.clauseMs, { min: 120, max: 600, step: 10, unit: "ms", label: "Clause swap", group: "Text" }),
      streamFrom: knob(d.streamFrom, { min: 0, max: 1, step: 0.05, label: "Token start opacity", group: "Text" }),
      streamMs: knob(d.streamMs, { min: 60, max: 500, step: 10, unit: "ms", label: "Token fade", group: "Text" }),
      enterMs: knob(d.enterMs, { min: 120, max: 500, step: 10, unit: "ms", label: "Block enter", group: "Text" }),
      enterRise: knob(d.enterRise, { min: 0, max: 10, step: 0.5, unit: "px", label: "Block rise", group: "Text" }),

      scrollMs: knob(d.scrollMs, { min: 0, max: 900, step: 10, unit: "ms", label: "Terminal scroll glide", group: "Stage" }),
      pin: spring(d.pin, { label: "Pin drop spring", group: "Stage" }),
      rippleMs: knob(d.rippleMs, { min: 200, max: 900, step: 10, unit: "ms", label: "Click ripple", group: "Stage" }),
      rippleAlpha: knob(d.rippleAlpha, { min: 0, max: 1, step: 0.05, label: "Ripple opacity", group: "Stage" }),
      inkSheen: knob(d.inkSheen, { min: 0, max: 1, step: 0.05, label: "Wet ink sheen", group: "Stage" }),
    },
    {
      enabled: true,
      defaultLabel: "Restrained",
      presets: { richer },
      presetLabels: { richer: "Richer" },
    },
  )
