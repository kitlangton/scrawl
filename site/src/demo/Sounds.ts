// The demo's sound I/O as a service: WebAudio cues and the narration track (sfx.ts). Commands
// reach it through this service, so a test can swap it. The frame loop and the pen call sfx.ts
// directly, outside Effect, because they run on every frame and every pointer move.
import { Context, Effect, Layer } from "effect"
import type { ControlSound, Mode } from "../domain/Demo.ts"
import * as sfx from "./sfx.ts"

export interface Cue {
  /** Stop the narration first, as a mode switch or a replay does. */
  readonly stop: boolean
  /** Turn sound on or off, or leave it as it is. */
  readonly enable: boolean | null
  readonly sound: ControlSound | null
  readonly volume: number
}

export class Sfx extends Context.Service<Sfx, {
  /** Plays one control sound, after the optional stop and enable steps. */
  readonly cue: (cue: Cue) => Effect.Effect<void>
  /** Starts, moves or stops the narration to match the timeline. */
  readonly sync: (mode: Mode, t: number, playing: boolean, sound: boolean) => Effect.Effect<void>
}>()("scrawl-site/Sfx") {
  static readonly layer = Layer.sync(this, () => ({
    cue: (cue) =>
      Effect.sync(() => {
        if (cue.stop) sfx.stopNarration()
        if (cue.enable !== null) sfx.setEnabled(cue.enable)
        sfx.unlock()
        if (cue.sound !== null) sfx.play(cue.sound, cue.volume)
      }),
    sync: (mode, t, playing, sound) =>
      Effect.sync(() => {
        sfx.setEnabled(sound)
        sfx.syncNarration(mode, t, playing, sound)
      }),
  }))
}
