//! Lowers the output volume while recording (`lowerPlayback`). A warm `scrawl-helper
//! playback-volume` ramps it without blocking recording or the UI, and puts it back when told
//! to stop, when this process exits or crashes (its stdin closes), or when it is terminated.
use std::io::Write;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use crate::handoff::{default_config_path, load_config_from};

/// Restores the volume when dropped.
pub struct Guard;

static HELPER: Mutex<Option<Child>> = Mutex::new(None);

fn command(line: Option<&str>) -> anyhow::Result<()> {
    let mut helper = HELPER.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(child) = helper.as_mut()
        && child.try_wait()?.is_some()
    {
        helper.take();
    }
    if helper.is_none() {
        *helper = Some(
            Command::new(crate::helper::path()?)
                .args(["playback-volume", "--server"])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                // The helper explains a muffle that fell back to lowering on stderr.
                .stderr(helper_log())
                .spawn()?,
        );
    }
    if let Some(line) = line {
        let stdin = helper
            .as_mut()
            .and_then(|child| child.stdin.as_mut())
            .ok_or_else(|| anyhow::anyhow!("Playback helper stdin missing"))?;
        writeln!(stdin, "{line}")?;
        stdin.flush()?;
    }
    Ok(())
}

fn helper_log() -> Stdio {
    crate::capture::log_dir()
        .and_then(|dir| {
            std::fs::create_dir_all(&dir).ok()?;
            std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(dir.join("scrawl.log"))
                .ok()
        })
        .map(Stdio::from)
        .unwrap_or_else(Stdio::null)
}

/// Starts the helper ahead of the first recording, when the setting is on.
pub fn warm_up() {
    if load_config_from(&default_config_path()).lower_playback == Some(true)
        && let Err(error) = command(None)
    {
        crate::capture::scrawl_log(format!("Playback helper: {error:#}"));
    }
}

impl Guard {
    /// Lowers the volume if the setting is on.
    pub fn start() -> Option<Self> {
        let config = load_config_from(&default_config_path());
        if config.lower_playback != Some(true) {
            return None;
        }
        // `mufflePlayback` filters other apps' audio through a process tap instead of turning
        // the device down; the helper lowers the volume when it can't.
        let verb = if config.muffle_playback == Some(true) {
            "muffle"
        } else {
            "start"
        };
        match command(Some(&format!("{verb} {}", config.recording_volume()))) {
            Ok(()) => Some(Self),
            Err(error) => {
                crate::capture::scrawl_log(format!("Playback volume: {error:#}"));
                None
            }
        }
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        if let Err(error) = command(Some("stop")) {
            crate::capture::scrawl_log(format!("Restoring playback volume: {error:#}"));
        }
    }
}
