//! Transcription: Deepgram nova-3 by default on macOS (`crate::deepgram`; measured word times and
//! punctuation), Apple's SpeechAnalyzer through `scrawl-helper` (measured word and segment
//! timings), Hex when `"transcriber": "hex"` is set and Hex is connected (`crate::hex`; word
//! times estimated), or a program of the user's when `"transcriber": "command"`
//! (`crate::command_transcriber`). Any Deepgram, Hex or command trouble falls back to Apple for
//! that recording; Deepgram's reason stays in `deepgram_fallback` for Settings.

use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU8, Ordering};

use anyhow::Result;

use crate::audio::RecordedAudio;
use crate::model::TranscriptData;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Engine {
    Apple,
    Hex,
    Command,
    Deepgram,
}

/// Deepgram on macOS; elsewhere the on-device engine.
impl Default for Engine {
    fn default() -> Self {
        if cfg!(target_os = "macos") {
            Self::Deepgram
        } else {
            Self::Apple
        }
    }
}

impl Engine {
    pub fn parse(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "apple" => Some(Self::Apple),
            "hex" => Some(Self::Hex),
            "command" => Some(Self::Command),
            "deepgram" => Some(Self::Deepgram),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Apple => "apple",
            Self::Hex => "hex",
            Self::Command => "command",
            Self::Deepgram => "deepgram",
        }
    }

    /// The configured engine: `"transcriber"` in the config file, the default when missing or
    /// unknown.
    pub fn configured() -> Self {
        crate::handoff::transcriber()
            .as_deref()
            .and_then(Self::parse)
            .unwrap_or_default()
    }

    /// What recordings use now: a command-line `--transcriber`, else the configured engine.
    pub fn preferred() -> Self {
        match OVERRIDE.load(Ordering::Relaxed) {
            1 => Self::Apple,
            2 => Self::Hex,
            3 => Self::Command,
            4 => Self::Deepgram,
            _ => Self::configured(),
        }
    }
}

/// The on-device engine's name in menus: Apple's SpeechAnalyzer on macOS; on Windows, Parakeet
/// through `transcribe.cpp` (`crate::win::speech`). Both are `Engine::Apple` in the config.
#[cfg(target_os = "macos")]
pub const LOCAL_ENGINE_TITLE: &str = "Apple Speech";
#[cfg(not(target_os = "macos"))]
pub const LOCAL_ENGINE_TITLE: &str = "Parakeet (on this PC)";

static OVERRIDE: AtomicU8 = AtomicU8::new(0);
static LOGGED_NOT_CONNECTED: std::sync::Once = std::sync::Once::new();
static LOGGED_NO_COMMAND: std::sync::Once = std::sync::Once::new();
/// Why the last recording that preferred Deepgram used Apple instead; cleared by a success.
static DEEPGRAM_FALLBACK: Mutex<Option<String>> = Mutex::new(None);

/// The reason the last Deepgram recording fell back to Apple, if the last one did.
pub fn deepgram_fallback() -> Option<String> {
    DEEPGRAM_FALLBACK.lock().ok()?.clone()
}

fn note_deepgram(reason: Option<String>) {
    if let Ok(mut last) = DEEPGRAM_FALLBACK.lock() {
        *last = reason;
    }
}

/// What the Settings window's Transcription controls show. A Hex preference stays saved while Hex
/// is away, but the active choice follows what recordings would really use.
#[derive(Debug, PartialEq, Eq)]
pub struct MenuState {
    pub hex_title: &'static str,
    pub hex_enabled: bool,
    pub hex_checked: bool,
    /// Ready Hex models as `(id, title, chosen)`, empty when Hex is away.
    pub models: Vec<(String, String, bool)>,
}

pub fn menu_state(
    preferred: Engine,
    status: Option<&crate::hex::Status>,
    configured_model: Option<&str>,
) -> MenuState {
    let Some(status) = status else {
        return MenuState {
            hex_title: "Hex (not running)",
            hex_enabled: false,
            hex_checked: false,
            models: Vec::new(),
        };
    };
    let chosen = crate::hex::pick_model(&status.models, configured_model);
    let models: Vec<_> = status
        .usable_models()
        .map(|model| {
            let title = if model.name.is_empty() {
                &model.id
            } else {
                &model.name
            };
            (
                model.id.clone(),
                title.clone(),
                chosen.as_deref() == Some(model.id.as_str()),
            )
        })
        .collect();
    let ready = chosen.is_some();
    MenuState {
        hex_title: if ready { "Hex" } else { "Hex (no model ready)" },
        hex_enabled: ready,
        hex_checked: ready && preferred == Engine::Hex,
        models,
    }
}

/// Pins the engine for this process (`scrawl reprocess --transcriber`).
pub fn set_override(engine: Engine) {
    OVERRIDE.store(
        match engine {
            Engine::Apple => 1,
            Engine::Hex => 2,
            Engine::Command => 3,
            Engine::Deepgram => 4,
        },
        Ordering::Relaxed,
    );
}

/// Missing microphones and a failed transcriber never prevent saving a bundle.
pub fn transcribe(wav: Option<&Path>, audio: Option<&RecordedAudio>) -> TranscriptData {
    let (Some(wav), Some(audio)) = (wav, audio.filter(|audio| audio.sample_count > 0)) else {
        return TranscriptData {
            source: "none".into(),
            ..Default::default()
        };
    };
    let engine = Engine::preferred();
    heard(
        audio,
        engine,
        || match engine {
            Engine::Apple => Ok(None),
            Engine::Hex => try_hex(audio),
            Engine::Command => try_command(wav, audio),
            Engine::Deepgram => crate::deepgram::transcribe(wav, &crate::handoff::hex_language())
                .map(Some)
                .map_err(anyhow::Error::from),
        },
        || apple(wav),
    )
}

/// What `engine`, or Apple after it, made of `audio`, on the capture clock. Every engine times
/// its words from the first sample it is given, and the microphone heard that sample
/// `audio.offset_ms` into the capture, so this one place moves them all.
fn heard(
    audio: &RecordedAudio,
    engine: Engine,
    other: impl FnOnce() -> Result<Option<TranscriptData>>,
    apple: impl FnOnce() -> TranscriptData,
) -> TranscriptData {
    let mut transcript = run(engine, other, apple);
    transcript.delay(audio.offset_ms);
    transcript
}

/// The preferred engine when it isn't Apple, with Apple as the answer to anything it can't do.
/// `other` returns `Ok(None)` when that engine isn't there at all (Hex not connected or without a
/// ready model, no usable `transcribeCommand`).
fn run(
    engine: Engine,
    other: impl FnOnce() -> Result<Option<TranscriptData>>,
    apple: impl FnOnce() -> TranscriptData,
) -> TranscriptData {
    let name = match engine {
        Engine::Apple => return apple(),
        Engine::Hex => "Hex",
        Engine::Command => "Command",
        Engine::Deepgram => crate::deepgram::TITLE,
    };
    let deepgram = engine == Engine::Deepgram;
    match other() {
        Ok(Some(transcript)) => {
            if deepgram {
                note_deepgram(None);
            }
            return transcript;
        }
        Ok(None) => {}
        Err(error) => {
            crate::capture::scrawl_log(format!(
                "{name} transcription failed, using {LOCAL_ENGINE_TITLE}: {error:#}"
            ));
            if deepgram {
                note_deepgram(Some(format!("{error:#}")));
            }
        }
    }
    apple()
}

/// Runs `transcribeCommand`. Its errors are fixed reasons (`command_transcriber::Failure`),
/// never what the program printed or was given.
fn try_command(wav: &Path, audio: &RecordedAudio) -> Result<Option<TranscriptData>> {
    let program = match crate::handoff::transcribe_command() {
        Ok(program) => program,
        Err(unusable) => {
            LOGGED_NO_COMMAND.call_once(|| {
                crate::capture::scrawl_log(format!(
                    "Command transcriber preferred but {unusable}; using {LOCAL_ENGINE_TITLE}"
                ));
            });
            return Ok(None);
        }
    };
    let transcript =
        crate::command_transcriber::transcribe(&program, wav, audio.sample_count, &mut |line| {
            crate::capture::scrawl_log(line)
        })?;
    Ok(Some(transcript))
}

fn try_hex(audio: &RecordedAudio) -> Result<Option<TranscriptData>> {
    let not_connected = |reason: String| {
        LOGGED_NOT_CONNECTED.call_once(|| {
            crate::capture::scrawl_log(format!(
                "Hex preferred but unavailable ({reason}); using {LOCAL_ENGINE_TITLE}"
            ));
        });
        Ok(None)
    };
    let client = match crate::hex::Client::connect() {
        Ok(client) => client,
        Err(error) => return not_connected(format!("{error:#}")),
    };
    let models = client.models()?;
    let configured = crate::handoff::hex_model();
    let Some(model) = crate::hex::pick_model(&models, configured.as_deref()) else {
        return not_connected("no ready model".into());
    };
    crate::hex::transcribe_audio(&client, &model, &crate::handoff::hex_language(), audio).map(Some)
}

fn apple(wav: &Path) -> TranscriptData {
    let transcript = crate::helper::transcribe(wav).unwrap_or_else(|error| {
        crate::capture::scrawl_log(format!("{LOCAL_ENGINE_TITLE} failed: {error:#}"));
        TranscriptData {
            source: "offline".into(),
            missing: Some(crate::model::MissingTranscript {
                reason: format!("{LOCAL_ENGINE_TITLE} failed ({error:#})."),
                retry: false,
            }),
            ..Default::default()
        }
    });
    if let Some(missing) = &transcript.missing {
        crate::capture::scrawl_log(format!("No transcript: {}", missing.reason));
        if missing.retry {
            crate::speech_model::ensure();
        }
    }
    transcript
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(source: &str) -> TranscriptData {
        TranscriptData {
            source: source.into(),
            ..Default::default()
        }
    }

    #[test]
    fn engine_names_parse_and_unknown_is_not_an_engine() {
        assert_eq!(Engine::parse("hex"), Some(Engine::Hex));
        assert_eq!(Engine::parse(" Apple "), Some(Engine::Apple));
        assert_eq!(Engine::parse("Command"), Some(Engine::Command));
        assert_eq!(Engine::parse(" Deepgram"), Some(Engine::Deepgram));
        assert_eq!(Engine::parse("whisper"), None);
        let default = if cfg!(target_os = "macos") {
            Engine::Deepgram
        } else {
            Engine::Apple
        };
        assert_eq!(Engine::default(), default);
    }

    /// `run` notes Deepgram's outcome in one place for the whole process; tests that go
    /// through it with Deepgram take turns.
    static DEEPGRAM_NOTE: Mutex<()> = Mutex::new(());

    /// Every engine times its words from the first sample of the WAV, and the microphone heard
    /// that sample `offset_ms` into the capture: a word 1 s into a WAV that started 200 ms
    /// late was said at 1.2 s, where the clicks and the frames of that moment are.
    #[test]
    fn every_engine_s_times_are_put_on_the_capture_clock() {
        use crate::model::{TranscriptSegment, WordTiming};
        let _turn = DEEPGRAM_NOTE.lock().unwrap_or_else(|e| e.into_inner());
        let wav = crate::audio::encode_wav_16k(&[0.0; 16]).unwrap();
        let late = |offset_ms| RecordedAudio {
            offset_ms,
            ..crate::audio::recorded_audio_from_wav(wav.clone()).unwrap()
        };
        let timed = |source: &str| TranscriptData {
            source: source.into(),
            text: "hello".into(),
            segments: vec![TranscriptSegment {
                t0: 1_000,
                t1: 1_400,
                text: "hello".into(),
            }],
            words: vec![WordTiming {
                t0: 1_000,
                t1: 1_400,
                text: "hello".into(),
            }],
            ..Default::default()
        };
        let times = |transcript: &TranscriptData| {
            (
                (transcript.words[0].t0, transcript.words[0].t1),
                (transcript.segments[0].t0, transcript.segments[0].t1),
            )
        };
        for (engine, source) in [
            (Engine::Apple, "speech-analyzer"),
            (Engine::Hex, "hex:parakeet_v3"),
            (Engine::Command, "command:whisper-scrawl"),
            (Engine::Deepgram, "deepgram:nova-3"),
        ] {
            let transcript = heard(
                &late(200),
                engine,
                || Ok(Some(timed(source))),
                || timed("speech-analyzer"),
            );
            assert_eq!(transcript.source, source);
            assert_eq!(
                times(&transcript),
                ((1_200, 1_600), (1_200, 1_600)),
                "{source}"
            );
            // Audio that began with the capture clock (a WAV read back, an iPhone movie's).
            let on_time = heard(
                &late(0),
                engine,
                || Ok(Some(timed(source))),
                || timed("speech-analyzer"),
            );
            assert_eq!(times(&on_time), ((1_000, 1_400), (1_000, 1_400)));
        }
        // Apple, answering for an engine that failed.
        let fallback = heard(
            &late(200),
            Engine::Hex,
            || Err(anyhow::anyhow!("took too long")),
            || timed("speech-analyzer"),
        );
        assert_eq!(times(&fallback), ((1_200, 1_600), (1_200, 1_600)));
    }

    #[test]
    fn deepgram_failure_uses_apple_and_names_the_reason_until_a_success() {
        use crate::deepgram::Failure;
        let _turn = DEEPGRAM_NOTE.lock().unwrap_or_else(|e| e.into_inner());
        for (failure, reason) in [
            (Failure::NoKey, "no DEEPGRAM_API_KEY"),
            (Failure::Timeout, "no answer within 120 s"),
            (Failure::Status(500), "Deepgram answered HTTP 500"),
            (Failure::Empty, "Deepgram heard no words"),
        ] {
            let result = run(
                Engine::Deepgram,
                || Err(failure.into()),
                || named("speech-analyzer"),
            );
            assert_eq!(result.source, "speech-analyzer");
            assert_eq!(deepgram_fallback().as_deref(), Some(reason));
        }
        let result = run(
            Engine::Deepgram,
            || Ok(Some(named("deepgram:nova-3"))),
            || panic!("Apple must not be asked"),
        );
        assert_eq!(result.source, "deepgram:nova-3");
        assert_eq!(deepgram_fallback(), None);
    }

    #[test]
    fn apple_preference_never_asks_another_engine() {
        let result = run(
            Engine::Apple,
            || panic!("no other engine may be asked"),
            || named("speech-analyzer"),
        );
        assert_eq!(result.source, "speech-analyzer");
    }

    #[test]
    fn the_preferred_engine_is_used_when_it_answers() {
        for (engine, source) in [
            (Engine::Hex, "hex:parakeet_v3"),
            (Engine::Command, "command:whisper-scrawl"),
        ] {
            let result = run(
                engine,
                || Ok(Some(named(source))),
                || panic!("Apple must not be asked"),
            );
            assert_eq!(result.source, source);
        }
    }

    #[test]
    fn an_unavailable_or_failing_engine_falls_back_to_apple() {
        for engine in [Engine::Hex, Engine::Command] {
            let apple = || named("speech-analyzer");
            assert_eq!(run(engine, || Ok(None), apple).source, "speech-analyzer");
            let failed = run(engine, || Err(anyhow::anyhow!("took too long")), apple);
            assert_eq!(failed.source, "speech-analyzer");
        }
    }

    #[test]
    fn menu_follows_what_recordings_would_use() {
        use crate::hex::{Model, Status};
        let status = |models: Vec<Model>| Status {
            version: "2.2.0".into(),
            models,
        };
        let ready = |id: &str, name: &str| Model {
            id: id.into(),
            name: name.into(),
            installed: true,
            verified: true,
        };

        let away = menu_state(Engine::Hex, None, None);
        assert!(!away.hex_checked && !away.hex_enabled);
        assert_eq!(away.hex_title, "Hex (not running)");

        let up = status(vec![
            ready("parakeet_v3", "Parakeet v3"),
            ready("qwen3_asr06_b", ""),
        ]);
        let hex = menu_state(Engine::Hex, Some(&up), Some("qwen3_asr06_b"));
        assert!(hex.hex_checked && hex.hex_enabled);
        assert_eq!(
            hex.models,
            vec![
                ("parakeet_v3".into(), "Parakeet v3".into(), false),
                ("qwen3_asr06_b".into(), "qwen3_asr06_b".into(), true),
            ]
        );
        let apple = menu_state(Engine::Apple, Some(&up), None);
        assert!(!apple.hex_checked && apple.hex_enabled);

        let empty = status(vec![Model {
            id: "parakeet_v3".into(),
            name: String::new(),
            installed: false,
            verified: false,
        }]);
        let none = menu_state(Engine::Hex, Some(&empty), None);
        assert!(!none.hex_checked && !none.hex_enabled && none.models.is_empty());
        assert_eq!(none.hex_title, "Hex (no model ready)");
    }

    #[test]
    fn no_audio_is_none_without_asking_any_engine() {
        assert_eq!(transcribe(None, None).source, "none");
    }
}
