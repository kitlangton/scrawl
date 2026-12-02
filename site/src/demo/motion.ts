// Every motion value the stage demo uses, in one place. The dev server shows these as knobs (hover
// the stage for the ⚙ chip); production renders the defaults, or `?look=3` for the richer variant.
//
//   ?look=2  Restrained (default): springs a hair under critical, one faint sheen, no glow.
//   ?look=3  Richer: a little more overshoot, a brighter sheen and tint, slightly longer reveals.

export interface Spring {
  readonly duration: number
  readonly bounce: number
}

/** The "Restrained" look: what production renders. */
const MOTION_DEFAULTS = {
  badge: { duration: 0.55, bounce: 0.14 } as Spring,
  actions: { duration: 0.5, bounce: 0.1 } as Spring,
  rows: { duration: 0.5, bounce: 0 } as Spring,
  stagger: 120,
  sheen: 0.16,
  sheenMs: 620,
  tint: 0.14,

  wordMs: 240,
  wordRise: 3,
  wordBlur: 1.5,
  clauseMs: 280,
  streamFrom: 0.4,
  streamMs: 220,
  enterMs: 260,
  enterRise: 4,

  scrollMs: 420,
  pin: { duration: 0.34, bounce: 0.22 } as Spring,
  rippleMs: 460,
  rippleAlpha: 0.5,
  inkSheen: 0.5,
}

export type MotionValues = typeof MOTION_DEFAULTS

/** The "Richer" look: `?look=3`, and a preset on the dev server's knobs. */
const MOTION_RICHER: Partial<MotionValues> = {
  badge: { duration: 0.6, bounce: 0.24 },
  actions: { duration: 0.55, bounce: 0.18 },
  rows: { duration: 0.55, bounce: 0 },
  stagger: 140,
  sheen: 0.24,
  sheenMs: 720,
  tint: 0.2,
  wordMs: 260,
  wordRise: 4,
  wordBlur: 2,
  clauseMs: 320,
  pin: { duration: 0.36, bounce: 0.3 },
  inkSheen: 0.7,
}

/**
 * The knobs on the dev server, and null in production builds, so a production page never loads the
 * knobs package for the demo.
 */
export const motionControls = import.meta.env.DEV ? (await import("./motionKnobs")).motionKnobs(MOTION_DEFAULTS, MOTION_RICHER) : null

const lookParam = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("look")
if (lookParam === "3" && motionControls?.enabled) motionControls.preset("richer")

const fixed: MotionValues | null = lookParam === "3" && !motionControls?.enabled ? { ...MOTION_DEFAULTS, ...MOTION_RICHER } : null

// Reduced motion keeps every change visible but drops the decoration: no rise, blur, overshoot,
// sheen or ink gloss. The fix still glides, because the glide is the information.
const reduceQuery = typeof window === "undefined" ? null : window.matchMedia?.("(prefers-reduced-motion: reduce)")
let reducedCache: { from: MotionValues; to: MotionValues } | null = null
const reduce = (v: MotionValues): MotionValues => {
  if (reducedCache?.from === v) return reducedCache.to
  const to: MotionValues = {
    ...v,
    badge: { ...v.badge, bounce: 0 },
    actions: { ...v.actions, bounce: 0 },
    pin: { ...v.pin, bounce: 0 },
    wordRise: 0,
    wordBlur: 0,
    enterRise: 0,
    sheen: 0,
    inkSheen: 0,
  }
  reducedCache = { from: v, to }
  return to
}

export const motion = (): MotionValues => {
  const v = fixed ?? motionControls?.get() ?? MOTION_DEFAULTS
  return reduceQuery?.matches ? reduce(v) : v
}

// Closed-form step response (0 → 1) of a SwiftUI-style spring at `ms` after it starts, so any frame
// renders identically in any order. ω = 2π / duration; ζ = 1 − bounce.
export function springAt(ms: number, s: { duration: number; bounce: number }) {
  if (ms <= 0) return 0
  const t = ms / 1000
  const w = (2 * Math.PI) / Math.max(0.01, s.duration)
  const z = Math.max(0.05, 1 - s.bounce)
  if (z >= 1) return 1 - (1 + w * t) * Math.exp(-w * t)
  const wd = w * Math.sqrt(1 - z * z)
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t))
}

// Minimum-jerk (quintic smootherstep): continuous velocity and acceleration into rest.
export const smoother = (p: number) => {
  const x = Math.min(1, Math.max(0, p))
  return x * x * x * (x * (x * 6 - 15) + 10)
}

export const easeOutCubic = (p: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3)
