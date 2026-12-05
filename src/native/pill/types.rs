//! The native pill's values shared with the coordinator, on every platform.

use super::model::Pres;
use crate::ui::{SelectionMode, motion};

/// Capsule visual style (`pillStyle: "black" | "glass"`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PillStyle {
    #[default]
    Black,
    Glass,
}

#[allow(dead_code)]
impl PillStyle {
    pub fn from_str_opt(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "glass" | "liquid" | "liquid-glass" | "1" | "true" => Some(Self::Glass),
            "black" | "dark" | "metal" | "0" | "false" => Some(Self::Black),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Black => "black",
            Self::Glass => "glass",
        }
    }

    /// Resolves the active `PillStyle` from `SCRAWL_PILL_STYLE`, `tune.json`, or `config.json`.
    pub fn current() -> Self {
        if let Ok(env) = std::env::var("SCRAWL_PILL_STYLE")
            && let Some(style) = Self::from_str_opt(&env)
        {
            return style;
        }
        if let Some(style) = motion::tune().pill_style_override() {
            return style;
        }
        crate::handoff::pill_style()
    }
}

/// User actions emitted by clicking or pressing keys on the native pill (macOS only, so
/// elsewhere nothing makes them).
#[derive(Clone, Copy, Debug)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum PillAction {
    SelectMode(SelectionMode),
    SwitchRecording(SelectionMode),
    RecordSelected,
    /// The Cancel button or ✕.
    Cancel,
    /// The cancel key pressed while the pill has the keys: the picker closes; a recording
    /// pauses or resumes on one press and cancels on two (`crate::pause`).
    CancelKey,
    /// The Pause or Resume button.
    TogglePause,
    Finish,
    Paste(Option<[f32; 2]>),
    Inspect,
    DismissCompleted,
}

/// Coordinator state snapshot synced to `NativePill`.
#[derive(Clone, Debug, PartialEq)]
pub struct PillSnapshot {
    pub pres: Pres,
    pub clock: String,
    pub reduced_motion: bool,
    pub style: PillStyle,
    /// The cancel key's code (Settings › Shortcuts): pressed on the pill, it is `CancelKey`.
    pub cancel_key: u16,
}
