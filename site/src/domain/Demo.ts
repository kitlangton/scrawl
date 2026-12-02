// The demo's data Schemas: what its Model and messages hold.
import { Schema } from "effect"

export const Mode = Schema.Literals(["mac", "iphone"])
export type Mode = typeof Mode.Type

const Rect = Schema.Struct({ x: Schema.Number, y: Schema.Number, w: Schema.Number, h: Schema.Number })

/** Where the broken card's badge, button row and title sit on the stage, in stage units. */
export const Anchors = Schema.Struct({ badge: Rect, actions: Rect, title: Rect })
export type Anchors = typeof Anchors.Type

/** A point the visitor drew through: stage x, stage y and pen pressure. */
export const PenPoint = Schema.Tuple([Schema.Number, Schema.Number, Schema.Number])
export type PenPoint = typeof PenPoint.Type

/** One stroke the visitor drew on the stage. `done` once the pen lifts. */
export const UserStroke = Schema.Struct({ points: Schema.Array(PenPoint), done: Schema.Boolean })
export type UserStroke = typeof UserStroke.Type

/** The page's own control sounds. */
export const ControlSound = Schema.Literals(["start", "press", "tick", "toggle", "pulse"])
export type ControlSound = typeof ControlSound.Type
