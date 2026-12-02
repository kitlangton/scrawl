// The test hook for motion captures (scripts/motion): seek the timeline to any ms, switch the mode
// or play, from outside the page. Each call sends the demo a message; the promise `seek` returns
// resolves once the demo has rendered it, so a capture can step at a fixed 60 fps of demo time
// regardless of the browser's frame rate.
import type { Mode } from "../domain/Demo.ts"

declare global {
  interface Window {
    __scrawlDemo?: {
      ready: () => boolean
      t: () => number
      seek: (ms: number) => Promise<void>
      mode: (m: Mode) => void
      play: () => void
    }
  }
}

interface HookState {
  readonly ready: boolean
  readonly t: number
}

export interface HookControls {
  readonly enter: (f: (latest: HookState) => void) => void
  readonly seek: (ms: number) => void
  readonly mode: (m: Mode) => void
  readonly play: () => void
}

/** Installs `window.__scrawlDemo`. Returns the function that removes it. */
export function exposeHook(controls: HookControls): () => void {
  const read = <A>(f: (s: HookState) => A, fallback: A) => {
    let out = fallback
    controls.enter((s) => {
      out = f(s)
    })
    return out
  }
  const hook = {
    ready: () => read((s) => s.ready, false),
    t: () => read((s) => s.t, 0),
    // The render follows the message in a microtask.
    seek: (ms: number) => {
      controls.seek(ms)
      return new Promise<void>((resolve) => queueMicrotask(resolve))
    },
    mode: controls.mode,
    play: controls.play,
  }
  window.__scrawlDemo = hook
  return () => {
    if (window.__scrawlDemo === hook) delete window.__scrawlDemo
  }
}
