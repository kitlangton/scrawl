// The stage demo: a scripted capture on a Mac or an iPhone mirror, played on a timeline with
// narration, a scrubber and beats, and a stage the visitor can draw on.
import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { Anchors, ControlSound, Mode, PenPoint, UserStroke } from "../domain/Demo.ts"
import { MacWindow, PhoneMirror } from "./apps"
import { runClock } from "./clock"
import { AttachInkSheen, FillGlassFilter, MeasureStage, PrepareDemo, TrackPen, TrackScrub } from "./DemoMounts"
import { exposeHook } from "./hook"
import { INK_SHADOW, inkPath } from "./ink"
import { motion, motionControls } from "./motion"
import { AGENT, BEATS, buildScript, cursorAt, INK, type Script, STAGE, T } from "./script"
import { Sfx } from "./Sounds"
import { Caption, Cursor, EdgeGlow, fixState, Ink, Island, Keys, MenuBar, phoneLive, px, Ripples, terminalActive } from "./stage"
import { Terminal } from "./terminal"

/* ---------- messages and commands ---------- */

export const DemoMessage = UiSchema.TaggedEnum({
  BuiltLens: { lens: Schema.NullOr(Schema.String) },
  ScaledStage: { scale: Schema.Number },
  ReachedStage: {},
  MeasuredAnchors: { anchors: Anchors },
  Ticked: { t: Schema.Number },
  ReachedEnd: { t: Schema.Number },
  ClickedPlayOverlay: {},
  ClickedTapForSound: {},
  ClickedReplay: {},
  ClickedWatchOther: {},
  ClickedModeTab: { mode: Mode },
  ClickedPlayPause: {},
  ClickedSound: {},
  ClickedBeat: { t: Schema.Number },
  ClickedDraw: {},
  PressedStageKey: { key: Schema.String, command: Schema.Boolean },
  StartedStroke: { point: PenPoint },
  MovedPen: { point: PenPoint },
  EndedStroke: {},
  PressedScrubber: { fraction: Schema.Number },
  DraggedScrubber: { fraction: Schema.Number },
  PressedShift: {},
  ReleasedShift: {},
  BlurredWindow: {},
  TunedMotion: {},
  CompletedWaitPulse: {},
  RequestedSeek: { t: Schema.Number },
  RequestedMode: { mode: Mode },
  RequestedPlay: {},
})
export type DemoMessage = typeof DemoMessage.Type

/** Plays a control sound, after the optional narration stop and sound switch. */
export class PlaySound extends Command.Service<PlaySound>()("demo/PlaySound", {
  args: {
    stop: Schema.Boolean,
    enable: Schema.NullOr(Schema.Boolean),
    sound: Schema.NullOr(ControlSound),
    volume: Schema.Number,
  },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sfx = yield* Sfx
      return (cue) => sfx.cue(cue)
    }),
  )
}

/** Starts, moves or stops the narration to match the timeline. */
export class SyncNarration extends Command.Service<SyncNarration>()("demo/SyncNarration", {
  args: { mode: Mode, t: Schema.Number, playing: Schema.Boolean, sound: Schema.Boolean },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sfx = yield* Sfx
      return ({ mode, t, playing, sound }) => sfx.sync(mode, t, playing, sound)
    }),
  )
}

/** Holds the sound button's pulse for as long as its animation runs. */
export const WaitPulse = Command.make("WaitPulse", {}, () => Effect.sleep("900 millis").pipe(Effect.as(DemoMessage.CompletedWaitPulse())))

/* ---------- the Model ---------- */

const DemoModel = Schema.Struct({
  mode: Mode,
  sound: Schema.Boolean,
  started: Schema.Boolean,
  playing: Schema.Boolean,
  t: Schema.Number,
  soundPulse: Schema.Boolean,
  drawMode: Schema.Boolean,
  shiftDown: Schema.Boolean,
  user: Schema.Array(UserStroke),
  anchors: Schema.NullOr(Anchors),
  scale: Schema.Number,
  ready: Schema.Boolean,
  lens: Schema.NullOr(Schema.String),
  tuned: Schema.Number,
})
type DemoModel = typeof DemoModel.Type

const DemoDef = Html.component({ name: "Demo", model: DemoModel, message: DemoMessage })

// The script follows the measured layout; one per mode and measurement.
const scripts = new WeakMap<Anchors, Map<string, Script>>()
const scriptFor = (mode: Mode, anchors: Anchors | null): Script | null => {
  if (anchors === null) return null
  let byMode = scripts.get(anchors)
  if (byMode === undefined) scripts.set(anchors, (byMode = new Map()))
  let script = byMode.get(mode)
  if (script === undefined) byMode.set(mode, (script = buildScript(mode, anchors)))
  return script
}

const beatIndex = (t: number) => {
  let i = 0
  BEATS.forEach((b, j) => {
    if (t >= b.t) i = j
  })
  return i
}

const beatAt = (i: number) => BEATS[Math.max(0, Math.min(BEATS.length - 1, i))]?.t ?? 0

/* ---------- update ---------- */

type Fields = Partial<{ -readonly [K in keyof DemoModel]: DemoModel[K] }>
type Commands = Array<Command.Command<DemoMessage | Component.Noop, PlaySound | SyncNarration>>

/** What a handler does: the Model fields it changes and the Commands it runs, in order. */
interface Plan {
  readonly model: DemoModel
  readonly fields: Fields
  readonly commands: Commands
}

const plan = (model: DemoModel): Plan => ({ model, fields: {}, commands: [] })
const current = (p: Plan): DemoModel => ({ ...p.model, ...p.fields })
const set = (p: Plan, fields: Fields): Plan => ({ ...p, fields: { ...p.fields, ...fields } })
const cmd = (p: Plan, ...commands: Commands): Plan => ({ ...p, commands: [...p.commands, ...commands] })

const sync = (p: Plan): Plan => {
  const m = current(p)
  return cmd(p, SyncNarration.make({ mode: m.mode, t: m.t, playing: m.playing, sound: m.sound }))
}

// A click on the page's own controls.
const click = (p: Plan, sound: ControlSound, stop = false) => cmd(p, PlaySound.make({ stop, enable: null, sound, volume: 0.8 }))

const pulse = (p: Plan) => cmd(set(p, { soundPulse: true }), WaitPulse.make())

const seek = (p: Plan, v: number) => sync(set(p, { t: Math.max(0, Math.min(T.end, v)) }))

const pause = (p: Plan) => sync(set(p, { playing: false }))

const play = (p: Plan) => sync(set(p, { playing: true, t: current(p).t >= T.end ? 0 : current(p).t }))

const start = (p: Plan, withSound: boolean, cue: ControlSound | null) => {
  const next = cmd(p, PlaySound.make({ stop: false, enable: withSound, sound: withSound ? cue : null, volume: 0.9 }))
  return play(set(withSound && cue !== null ? pulse(next) : next, { started: true, sound: withSound }))
}

const toggle = (p: Plan) => {
  const m = current(p)
  return m.playing ? pause(click(p, "press")) : start(p, m.sound, !m.started && m.sound ? "start" : "press")
}

const switchMode = (p: Plan, mode: Mode) => {
  const m = current(p)
  if (mode === m.mode) return p
  return start(set(seek(click(p, "toggle", true), 0), { user: [], mode }), m.sound, null)
}

const replay = (p: Plan) => start(set(seek(click(p, "pulse", true), 0), { user: [] }), current(p).sound, null)

const onLast = (user: ReadonlyArray<UserStroke>, f: (s: UserStroke) => UserStroke): ReadonlyArray<UserStroke> => {
  const last = user[user.length - 1]
  return !last || last.done ? user : [...user.slice(0, -1), f(last)]
}

const key = (p: Plan, k: string, command: boolean) => {
  const m = current(p)
  const i = beatIndex(m.t)
  if (k === "ArrowRight") return seek(p, beatAt(i + 1))
  if (k === "ArrowLeft") return seek(p, m.t - beatAt(i) > 700 ? beatAt(i) : beatAt(i - 1))
  if (k === " ") return toggle(p)
  if (k === "z" && command) return set(p, { user: m.user.slice(0, -1) })
  return p
}

/* ---------- view ---------- */

const ReplayIcon = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "aria-hidden": "true" }).children(
    h.path.attr("d", "M3 8a5 5 0 105-5H5.5"),
    h.path.attr("d", "M7 1L5 3l2 2"),
  )

const MacIcon = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 18 16", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linejoin": "round", "aria-hidden": "true" }).children(
    h.rect.attrs({ x: "1.5", y: "1.5", width: "15", height: "10", rx: "2" }),
    h.path.attrs({ d: "M6.5 14.5h5M9 11.5v3", "stroke-linecap": "round" }),
  )

const PhoneIcon = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 12 18", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "aria-hidden": "true" }).children(
    h.rect.attrs({ x: "1.5", y: "1", width: "9", height: "16", rx: "2.4" }),
    h.path.attrs({ d: "M4.6 3.2h2.8", "stroke-linecap": "round", "stroke-width": "1.6" }),
  )

const PLAY_PATH = "M4.5 2.8v10.4a.6.6 0 00.9.5l8.3-5.2a.6.6 0 000-1L5.4 2.3a.6.6 0 00-.9.5z"
const SPEAKER = "M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z"

const ModeSwitch = (h: Html.H<DemoMessage>, mode: Mode) =>
  h.div.class("mode-switch").attr("role", "tablist").attr("aria-label", "Capture source").children(
    h.span.class("mode-thumb", mode).attr("aria-hidden", "true"),
    h.button
      .attr("role", "tab")
      .attr("aria-selected", `${mode === "mac"}`)
      .class(mode === "mac" && "on")
      .on("click", DemoMessage.ClickedModeTab({ mode: "mac" }))
      .children(MacIcon(h), "Mac Screen"),
    h.button
      .attr("role", "tab")
      .attr("aria-selected", `${mode === "iphone"}`)
      .class(mode === "iphone" && "on")
      .on("click", DemoMessage.ClickedModeTab({ mode: "iphone" }))
      .children(PhoneIcon(h), "iPhone Mirror"),
  )

const Controls = (h: Html.H<DemoMessage>, model: DemoModel) => {
  const { t, playing, drawMode, sound, soundPulse } = model
  const current = beatIndex(t)
  return h.div.class("controls").children(
    h.div.class("controls-left").children(
      h.button
        .class("icon-btn")
        .on("click", DemoMessage.ClickedPlayPause())
        .attr("aria-label", playing ? "Pause" : "Play")
        .children(
          playing
            ? h.svg.attr("viewBox", "0 0 16 16").children(
                h.rect.attrs({ x: "3.5", y: "2.5", width: "3", height: "11", rx: "1" }),
                h.rect.attrs({ x: "9.5", y: "2.5", width: "3", height: "11", rx: "1" }),
              )
            : h.svg.attr("viewBox", "0 0 16 16").children(h.path.attr("d", PLAY_PATH)),
        ),
      h.button.class("icon-btn").on("click", DemoMessage.ClickedReplay()).attr("aria-label", "Replay").children(ReplayIcon(h)),
      h.button
        .class("sound-btn", sound && "on", sound && playing && "live", soundPulse && "pulse")
        .on("click", DemoMessage.ClickedSound())
        .attr("aria-pressed", `${sound}`)
        .attr("aria-label", sound ? "Mute sound" : "Enable sound")
        .children(
          h.svg.attr("viewBox", "0 0 16 16").attr("aria-hidden", "true").children(
            h.path.attrs({ d: SPEAKER, fill: "currentColor" }),
            sound
              ? [
                  h.path.attrs({ class: "sound-wave w1", d: "M10.5 5.5a3.5 3.5 0 010 5", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round" }),
                  h.path.attrs({ class: "sound-wave w2", d: "M12.3 3.7a6 6 0 010 8.6", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round" }),
                ]
              : h.path.attrs({ class: "sound-mute", d: "M10.5 6l4 4M14.5 6l-4 4", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round" }),
          ),
          h.span.class("sound-label").children(sound ? "Sound" : "Muted"),
        ),
    ),
    h.div.class("scrubber").children(
      h.div
        .class("track")
        .onMount(
          TrackScrub().pipe(
            Mount.map(({ first, fraction }) => (first ? DemoMessage.PressedScrubber({ fraction }) : DemoMessage.DraggedScrubber({ fraction }))),
          ),
        )
        .children(
          BEATS.map((b, i) => {
            const end = BEATS[i + 1]?.t ?? T.end
            const fill = Math.min(1, Math.max(0, (t - b.t) / (end - b.t)))
            return h.div.key(b.label).class("seg").style({ flexGrow: String(end - b.t) }).children(h.i.style({ transform: `scaleX(${fill})` }))
          }),
        ),
      h.div.class("beats").children(
        BEATS.map((b, i) => {
          const end = BEATS[i + 1]?.t ?? T.end
          return h.button
            .key(b.label)
            .class(i === current && "on")
            .style({ flexGrow: String(end - b.t) })
            .on("click", DemoMessage.ClickedBeat({ t: b.t }))
            .children(h.span(String(i + 1)), h.em(b.label))
        }),
      ),
    ),
    h.div.class("controls-right").children(
      h.button
        .class("draw-btn", drawMode && "on")
        .on("click", DemoMessage.ClickedDraw())
        .attr("title", "Draw (or hold ⇧ and drag)")
        .children(h.kbd("⇧"), " Draw"),
    ),
  )
}

const GlassFilter = (h: Html.H<DemoMessage>, lens: string) =>
  h.svg.class("liquid-glass-defs").attr("aria-hidden", "true").onMount(FillGlassFilter({ lens }))

const UserInk = <M>(h: Html.H<M>, _key: "user-ink", user: ReadonlyArray<UserStroke>) =>
  h.svg
    .class("ink")
    .attr("viewBox", `0 0 ${STAGE.w} ${STAGE.h}`)
    .style({ filter: INK_SHADOW.filter })
    .children(user.map((s, i) => h.lazy(StrokePath, s, i)))

const StrokePath = <M>(h: Html.H<M>, s: UserStroke, i: number) =>
  h.path.key(String(i)).attr("d", inkPath(s.points, 4.5, 0.5) || undefined).attr("fill", INK)

const StageLive = (h: Html.H<DemoMessage>, model: DemoModel, script: Script | null) => {
  const { t, mode } = model
  const look = motion()
  const fix = fixState(t)
  const cursor = script ? cursorAt(script, t) : null
  const overTerminal =
    !!cursor && cursor.at[0] > AGENT.x && cursor.at[0] < AGENT.x + AGENT.w && cursor.at[1] > AGENT.y + 28 && cursor.at[1] < AGENT.y + AGENT.h
  return h.div.class("stage-live").children(
    MenuBar(h, t),
    mode === "mac" ? MacWindow(h, fix, look.sheen, terminalActive(t)) : PhoneMirror(h, fix, look.sheen, phoneLive(t)),
    script && Terminal(h, t, mode, script),
    EdgeGlow(h, t),
    script && Ink(h, t, script),
    script && Caption(h, t, script),
    Keys(h, t, mode),
    Island(h, t, mode),
    script && Ripples(h, t, script),
    model.user.length > 0 && h.lazy(UserInk, "user-ink", model.user),
    h.canvas
      .class("stage-gpu-canvas")
      .attr("aria-hidden", "true")
      .onMount(AttachInkSheen({ t, intensity: look.inkSheen, script })),
    cursor && Cursor(h, cursor, overTerminal && t >= T.promptClick - 400 && t < T.paste + 120),
  )
}

const DemoView = DemoDef.view((h, model) => {
  const { mode, sound, started, playing, t, lens } = model
  const look = motion()
  const script = scriptFor(mode, model.anchors)
  const ended = started && !playing && t >= T.end - 50
  const other: Mode = mode === "mac" ? "iphone" : "mac"
  const drawing = model.shiftDown || model.drawMode
  return h.div
    .class("demo", lens !== null && "svg-glass")
    // CSS-driven reveals (blocks entering the terminal, diff lines, contact-sheet cards) read these.
    .style({ "--m-enter-ms": `${look.enterMs}ms`, "--m-enter-rise": `${look.enterRise}px`, "--m-scroll-ms": `${look.scrollMs}ms` })
    .onMount(PrepareDemo().pipe(Mount.map((lens) => DemoMessage.BuiltLens({ lens }))))
    .children(
      lens !== null && GlassFilter(h, lens),
      ModeSwitch(h, mode),
      h.div
        .class("stage-wrap", drawing && "drawing")
        .attr("tabindex", "0")
        .attr("aria-label", "Scrawl demo")
        .on(
          "keydown",
          ({ key, meta, ctrl }) =>
            key === "ArrowRight" || key === "ArrowLeft" || key === " " || (key === "z" && (meta || ctrl))
              ? DemoMessage.PressedStageKey({ key, command: meta || ctrl })
              : undefined,
          { preventDefault: true },
        )
        .onMount(
          TrackPen({ drawMode: model.drawMode }).pipe(
            Mount.map((e) =>
              e._tag === "Started"
                ? DemoMessage.StartedStroke({ point: e.point })
                : e._tag === "Moved"
                  ? DemoMessage.MovedPen({ point: e.point })
                  : DemoMessage.EndedStroke(),
            ),
          ),
        )
        .children(
          h.div
            .class("stage wallpaper")
            .style({ width: px(STAGE.w), height: px(STAGE.h), transform: `scale(${model.scale})` })
            .attr("aria-hidden", "true")
            .attr("inert", "")
            .onMount(
              MeasureStage({ mode, broken: t < T.fix[0], ready: model.ready }).pipe(
                Mount.map((e) =>
                  e._tag === "Scaled"
                    ? DemoMessage.ScaledStage({ scale: e.scale })
                    : e._tag === "Reached"
                      ? DemoMessage.ReachedStage()
                      : DemoMessage.MeasuredAnchors({ anchors: e.anchors }),
                ),
              ),
            )
            .children(model.ready && StageLive(h, model, script)),
          !started &&
            h.button
              .class("stage-play liquid-glass")
              .on("click", DemoMessage.ClickedPlayOverlay())
              .children(h.svg.attr("viewBox", "0 0 16 16").attr("aria-hidden", "true").children(h.path.attr("d", PLAY_PATH)), "Play with sound"),
          started &&
            playing &&
            !sound &&
            h.button
              .class("stage-sound-hint liquid-glass")
              .on("click", DemoMessage.ClickedTapForSound())
              .children(
                h.svg.attr("viewBox", "0 0 16 16").attr("aria-hidden", "true").children(
                  h.path.attrs({ d: SPEAKER, fill: "currentColor" }),
                  h.path.attrs({ d: "M10.5 6l4 4M14.5 6l-4 4", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round" }),
                ),
                "Tap for sound",
              ),
          ended &&
            h.div.class("stage-end").children(
              h.button.class("stage-btn liquid-glass").on("click", DemoMessage.ClickedReplay()).children(ReplayIcon(h), "Replay"),
              h.button
                .class("stage-btn primary liquid-glass liquid-glass-primary")
                .on("click", DemoMessage.ClickedWatchOther())
                .children(
                  other === "iphone" ? PhoneIcon(h) : MacIcon(h),
                  other === "iphone" ? "Watch iPhone Mirror" : "Watch Mac Screen",
                  h.span.attr("aria-hidden", "true").children("→"),
                ),
            ),
        ),
      Controls(h, model),
    )
})

export const DemoNoDeps = DemoDef.make({
  init: () => ({
    mode: "mac",
    sound: true,
    started: false,
    playing: false,
    t: 0,
    soundPulse: false,
    drawMode: false,
    shiftDown: false,
    user: [],
    anchors: null,
    scale: 1,
    ready: false,
    lens: null,
    tuned: 0,
  }),
  update: {
    BuiltLens: ($, { lens }) => $.evolve({ lens }),
    ScaledStage: ($, { scale }) => $.evolve({ scale }),
    ReachedStage: ($) => $.evolve({ ready: true }),
    MeasuredAnchors: ($, { anchors }) => $.evolve({ anchors }),
    Ticked: ($, { t }) => $.evolve({ t }),
    ReachedEnd: ($, { t }) => {
      const p = sync(set(plan($.model), { t, playing: false }))
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedPlayOverlay: ($) => {
      const p = start(plan($.model), true, "start")
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedTapForSound: ($) =>
      {
      const p = pulse(set(cmd(plan($.model), PlaySound.make({ stop: false, enable: true, sound: "start", volume: 0.85 })), { sound: true }))
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedReplay: ($) => {
      const p = replay(plan($.model))
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedWatchOther: ($) => {
      const p = switchMode(plan($.model), $.model.mode === "mac" ? "iphone" : "mac")
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedModeTab: ($, { mode }) => {
      const p = switchMode(plan($.model), mode)
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedPlayPause: ($) => {
      const p = toggle(plan($.model))
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedSound: ($) => {
      const next = !$.model.sound
      const toggled = set(cmd(plan($.model), PlaySound.make({ stop: false, enable: next, sound: next ? "start" : null, volume: 0.75 })), { sound: next })
      const p = sync(next ? pulse(toggled) : toggled)
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedBeat: ($, { t }) => {
      const p = start(seek(click(plan($.model), "tick"), t), $.model.sound, null)
      return $.evolve(p.fields).run(...p.commands)
    },
    ClickedDraw: ($) => {
      const p = set(click(plan($.model), "toggle"), { drawMode: !$.model.drawMode })
      return $.evolve(p.fields).run(...p.commands)
    },
    PressedStageKey: ($, { key: k, command }) => {
      const p = key(plan($.model), k, command)
      return $.evolve(p.fields).run(...p.commands)
    },
    StartedStroke: ($, { point }) => $.evolve({ user: (user) => [...user, { points: [point], done: false }] }),
    MovedPen: ($, { point }) => $.evolve({ user: (user) => onLast(user, (s) => ({ ...s, points: [...s.points, point] })) }),
    EndedStroke: ($) => $.evolve({ user: (user) => onLast(user, (s) => ({ ...s, done: true })) }),
    PressedScrubber: ($, { fraction }) => {
      const p = seek(pause(plan($.model)), fraction * T.end)
      return $.evolve(p.fields).run(...p.commands)
    },
    DraggedScrubber: ($, { fraction }) => {
      const p = seek(plan($.model), fraction * T.end)
      return $.evolve(p.fields).run(...p.commands)
    },
    PressedShift: ($) => $.evolve({ shiftDown: true }),
    ReleasedShift: ($) => $.evolve({ shiftDown: false }),
    BlurredWindow: ($) => $.evolve({ shiftDown: false }),
    TunedMotion: ($) => $.evolve({ tuned: (n) => n + 1 }),
    CompletedWaitPulse: ($) => $.evolve({ soundPulse: false }),
    RequestedSeek: ($, { t }) => {
      const p = seek(pause(set(plan($.model), { started: true })), t)
      return $.evolve(p.fields).run(...p.commands)
    },
    RequestedMode: ($, { mode }) => $.evolve({ mode }),
    RequestedPlay: ($) =>
      {
      const p = play(set(cmd(plan($.model), PlaySound.make({ stop: false, enable: false, sound: null, volume: 0 })), { started: true, sound: false }))
      return $.evolve(p.fields).run(...p.commands)
    },
  },
  view: DemoView,
  subscriptions: ({ model }) => {
    const script = scriptFor(model.mode, model.anchors)
    return [
      model.playing &&
        Subscription.direct<{ readonly t: number; readonly mode: Mode; readonly sound: boolean; readonly script: Script | null }, DemoMessage>(
          "RunClock",
          undefined,
          { t: model.t, mode: model.mode, sound: model.sound, script },
          (_, controls) =>
            runClock({
              enter: controls.enter,
              tick: (t) => controls.emit(DemoMessage.Ticked({ t })),
              end: (t) => controls.emit(DemoMessage.ReachedEnd({ t })),
            }),
        ),
      Subscription.direct<{ readonly ready: boolean; readonly t: number }, DemoMessage>(
        "ExposeDemoHook",
        undefined,
        { ready: script !== null, t: model.t },
        (_, controls) =>
          exposeHook({
            enter: controls.enter,
            seek: (t) => controls.emit(DemoMessage.RequestedSeek({ t })),
            mode: (mode) => controls.emit(DemoMessage.RequestedMode({ mode })),
            play: () => controls.emit(DemoMessage.RequestedPlay()),
          }),
      ),
      motionControls.enabled &&
        Subscription.direct<null, DemoMessage>("WatchMotionKnobs", undefined, null, (_, controls) =>
          motionControls.subscribe(() => controls.emit(DemoMessage.TunedMotion())),
        ),
      HtmlSubscription.onDocument("keydown", ({ shift }) => (shift && !model.shiftDown ? DemoMessage.PressedShift() : undefined)),
      HtmlSubscription.onDocument("keyup", ({ shift }) => (!shift && model.shiftDown ? DemoMessage.ReleasedShift() : undefined)),
      HtmlSubscription.onWindow("blur", () => (model.shiftDown ? DemoMessage.BlurredWindow() : undefined)),
    ]
  },
})

export const Demo = DemoNoDeps.pipe(Component.provide(Layer.mergeAll(PlaySound.layer, SyncNarration.layer).pipe(Layer.provide(Sfx.layer))))
