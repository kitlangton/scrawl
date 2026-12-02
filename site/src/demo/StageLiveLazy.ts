// The stage's moving parts, loaded from a chunk of their own: the import() is the only reference to
// ./StageLive. The demo renders them once the stage is near the viewport, and PrepareDemo preloads
// the chunk with the page's other sections.
import { Component } from "@effect/ui"

export const StageLive = Component.lazy("StageLive", () => import("./StageLive").then((module) => module.StageLive))
