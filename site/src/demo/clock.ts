// The demo's frame loop, outside Effect: one requestAnimationFrame loop that steps the timeline,
// locks it to the WebAudio narration clock while that plays, and fires the scripted cue sounds and
// the marker scribble as the timeline crosses them. Demo.ts runs it as a direct Subscription while
// the demo plays, so each frame's time reaches the view in the same frame.
import type { Mode } from "../domain/Demo.ts"
import { cursorAt, type Script, T } from "./script"
import * as sfx from "./sfx"

// `?timescale=0.25` plays the timeline in slow motion (narration off) to judge motion by eye.
const TIMESCALE = (() => {
  if (typeof window === "undefined") return 1
  const v = Number(new URLSearchParams(window.location.search).get("timescale"))
  return v > 0 && v <= 4 ? v : 1
})()

/** What the loop reads from the latest render on each frame. */
interface ClockState {
  readonly t: number
  readonly mode: Mode
  readonly sound: boolean
  readonly script: Script | null
}

export interface ClockControls {
  readonly enter: (f: (latest: ClockState) => void) => void
  /** The timeline moved to `t`. */
  readonly tick: (t: number) => void
  /** The timeline reached its end. */
  readonly end: (t: number) => void
}

const cuesByMode = new Map<Mode, ReadonlyArray<sfx.Cue>>()
const cuesFor = (mode: Mode) => {
  let cues = cuesByMode.get(mode)
  if (cues === undefined) cuesByMode.set(mode, (cues = sfx.demoCues(mode)))
  return cues
}

/** Starts the loop. Returns the function that stops it. */
export function runClock(controls: ClockControls): () => void {
  let raf = 0
  let last = performance.now()
  let prev: { t: number; at: readonly [number, number] | null; speed: number } = { t: 0, at: null, speed: 0 }
  controls.enter((s) => {
    prev = { t: s.t, at: null, speed: 0 }
  })

  // Scripted cues fire as the clock crosses them; the marker voice follows the scripted pen.
  const sounds = (s: ClockState, t: number) => {
    const cursor = s.script ? cursorAt(s.script, t) : null
    const at = cursor?.at ?? null
    const dt = t - prev.t
    const stepping = s.sound && dt > 0 && dt < 250
    if (stepping) for (const c of cuesFor(s.mode)) if (c.t > prev.t && c.t <= t) sfx.play(c.sound, c.volume)
    const drawing = stepping && cursor?.drawing === true
    const v = drawing && at && prev.at ? Math.hypot(at[0] - prev.at[0], at[1] - prev.at[1]) / dt : 0
    const speed = drawing ? prev.speed + (v - prev.speed) * 0.4 : 0
    if (drawing) sfx.scribble("demo", "marker", speed / 0.45)
    else sfx.scribbleStop("demo")
    prev = { t, at, speed }
  }

  const frame = (now: number) => {
    const dt = document.hidden ? 0 : Math.min(200, Math.max(0, now - last))
    last = now
    if (TIMESCALE !== 1) for (const a of document.getAnimations()) a.playbackRate = TIMESCALE
    let done = false
    controls.enter((s) => {
      const candidate = s.t + dt * TIMESCALE
      const master = TIMESCALE === 1 ? sfx.syncNarration(s.mode, candidate, true, s.sound) : null
      const next = Math.min(T.end, master ?? candidate)
      sounds(s, next)
      if (next >= T.end) {
        done = true
        controls.end(next)
      } else if (next !== s.t) controls.tick(next)
    })
    if (!done) raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)
  return () => {
    cancelAnimationFrame(raf)
    sfx.scribbleStop("demo")
  }
}
