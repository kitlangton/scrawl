//! What's under a click or a mark comes from the macOS Accessibility tree (`ax.rs`, the
//! `agentContext` experiment). Elsewhere clicks and marks are recorded without it; these keep the
//! same items so the capture code is the same everywhere.

use std::collections::HashMap;

use crate::model::{InteractionEvent, Stroke, TargetFrame};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Target {
    Pointer(u64),
    Stroke(u64),
}

pub struct Hit;

pub type Hits = HashMap<Target, Vec<Hit>>;

pub struct Prober;

static PROBER: Prober = Prober;

impl Prober {
    pub fn shared() -> &'static Prober {
        &PROBER
    }

    pub fn begin(&self, _places: bool) {}

    pub fn places(&self) -> bool {
        false
    }

    pub fn probe(&self, _target: Target, _points: &[(f64, f64)]) {}

    pub fn finish(&self) -> Hits {
        HashMap::new()
    }
}

pub fn apply(_hits: &Hits, _events: &mut [InteractionEvent], _strokes: &mut [Stroke]) {}

pub fn stroke_probe_point(_stroke: &Stroke, _frame: TargetFrame) -> Option<(f64, f64)> {
    None
}

pub fn stroke_probe_points(_stroke: &Stroke, _frame: TargetFrame) -> Vec<(f64, f64)> {
    Vec::new()
}
