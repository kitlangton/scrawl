//! The words shown as they're said (`live_audio`, `"liveWords": true`, Apple Speech only).
//!
//! A long-lived `scrawl-helper transcribe-stream --volatile --fast` gets the microphone's 16 kHz
//! samples, quantized exactly as `audio.wav` will store them, about every 160 ms. It reports its
//! guesses at the words in progress and its finalized words, and the reader keeps a `Caption` up
//! to date with them. The stream only shows the words: it is dropped when the recording stops,
//! and the capture's transcript comes from transcribing `audio.wav` after it.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

use anyhow::{Context, Result, anyhow};
use serde::Deserialize;

use crate::live_audio::Caption;
use crate::model::TranscriptSegment;

const FEED_EVERY: Duration = Duration::from_millis(160);

pub struct Live {
    stop: Arc<AtomicBool>,
    feeder: Option<JoinHandle<Result<Feeding>>>,
}

/// Owns the helper from the moment it starts, so every way out of `feed` kills and reaps it.
struct Feeding {
    child: Child,
    stdin: Option<ChildStdin>,
}

impl Drop for Feeding {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Event {
    Done {
        #[allow(dead_code)]
        done: bool,
    },
    Ready {
        #[allow(dead_code)]
        ready: bool,
    },
    Result {
        segment: TranscriptSegment,
    },
    /// A guess at the words still being said (`--volatile`).
    Volatile { volatile: TranscriptSegment },
}

impl Live {
    /// Streams `samples` (the recorder's 16 kHz buffer, which only grows until the recording
    /// stops) to a new helper to show the words in `caption`, guessing at them about every second
    /// (`--fast`). Dropped when the recording stops. Nothing here blocks: the helper starts on
    /// the feeder thread.
    pub fn preview(samples: Arc<Mutex<Vec<f32>>>, caption: Arc<Mutex<Caption>>) -> Result<Self> {
        let mut command = Command::new(crate::helper::path()?);
        command.args(["transcribe-stream", "--volatile", "--fast"]);
        command.args(crate::speech_model::locale_args());
        Self::start_with(command, samples, caption)
    }

    fn start_with(
        mut command: Command,
        samples: Arc<Mutex<Vec<f32>>>,
        caption: Arc<Mutex<Caption>>,
    ) -> Result<Self> {
        let stop = Arc::new(AtomicBool::new(false));
        let feeder_stop = Arc::clone(&stop);
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let feeder = std::thread::Builder::new()
            .name("scrawl-live-transcribe".into())
            .spawn(move || feed(command, &samples, &feeder_stop, caption))
            .context("Could not spawn the live transcription thread")?;
        Ok(Self {
            stop,
            feeder: Some(feeder),
        })
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(feeder) = self.feeder.take() {
            feeder.thread().unpark();
            // Dropping what it fed stops the helper.
            let _ = feeder.join();
        }
    }
}

fn feed(
    mut command: Command,
    samples: &Mutex<Vec<f32>>,
    stop: &AtomicBool,
    caption: Arc<Mutex<Caption>>,
) -> Result<Feeding> {
    let show = |caption: &Mutex<Caption>, change: &dyn Fn(&mut Caption)| {
        change(
            &mut caption
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
        );
    };
    let mut feeding = match command.spawn() {
        Ok(child) => Feeding { child, stdin: None },
        Err(error) => {
            show(&caption, &Caption::failed);
            return Err(error).context("Could not start scrawl-helper transcribe-stream");
        }
    };
    let stdout = feeding.child.stdout.take().context("No helper stdout")?;
    let stdin = feeding.stdin.insert(feeding.child.stdin.take().context("No helper stdin")?);
    std::thread::Builder::new()
        .name("scrawl-live-transcribe-out".into())
        .spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                match serde_json::from_str::<Event>(&line) {
                    Ok(Event::Ready { .. }) => show(&caption, &Caption::listening),
                    Ok(Event::Result { segment }) => {
                        show(&caption, &|c: &mut Caption| c.finalized(&segment.text));
                    }
                    Ok(Event::Volatile { volatile }) => {
                        show(&caption, &|c: &mut Caption| c.volatile(&volatile.text));
                    }
                    Ok(Event::Done { .. }) => {}
                    Err(error) => crate::capture::scrawl_log(format!(
                        "Live transcription: unreadable line ({error})"
                    )),
                }
            }
            show(&caption, &Caption::failed);
        })
        .context("Could not spawn the live transcription reader")?;
    let mut fed = 0;
    let mut bytes = Vec::new();
    while !stop.load(Ordering::Acquire) {
        bytes.clear();
        {
            let buffer = samples
                .lock()
                .map_err(|_| anyhow!("Microphone buffer lock poisoned"))?;
            // The recorder empties the buffer when it stops.
            if let Some(fresh) = buffer.get(fed..) {
                bytes.extend(
                    fresh
                        .iter()
                        .flat_map(|&s| crate::audio::pcm16(s).to_le_bytes()),
                );
            }
        }
        if !bytes.is_empty() {
            stdin
                .write_all(&bytes)
                .context("The live transcriber stopped")?;
            fed += bytes.len() / 2;
        }
        std::thread::park_timeout(FEED_EVERY);
    }
    Ok(feeding)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn fake(script: &str) -> Command {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]);
        command
    }

    fn caption() -> Arc<Mutex<Caption>> {
        Arc::new(Mutex::new(Caption::default()))
    }

    fn wait_for(caption: &Mutex<Caption>, done: impl Fn(&Caption) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !done(&caption.lock().unwrap()) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[cfg(unix)]
    const READY: &str = r#"echo '{"ready":true,"locale":"en_US"}'"#;

    #[cfg(unix)]
    #[test]
    fn streams_the_samples_as_the_wav_stores_them() {
        let out = std::env::temp_dir().join(format!("scrawl-live-pcm-{}", std::process::id()));
        let script = format!(r#"{READY}; exec cat > '{}'"#, out.display());
        let samples = [0.5_f32, -0.25, 1.5];
        let buffer = Arc::new(Mutex::new(samples.to_vec()));
        let shown = caption();
        let live = Live::start_with(fake(&script), Arc::clone(&buffer), Arc::clone(&shown)).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while std::fs::metadata(&out).map_or(0, |m| m.len()) < 6 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        drop(live);
        let written = std::fs::read(&out).unwrap();
        let _ = std::fs::remove_file(&out);
        let wav = crate::audio::encode_wav_16k(&samples).unwrap();
        let expected: Vec<u8> = crate::audio::decode_wav_pcm16(&wav)
            .unwrap()
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        assert_eq!(written, expected);
    }

    #[cfg(unix)]
    #[test]
    fn the_caption_shows_guesses_then_finalized_words_and_fails_when_the_helper_ends() {
        let script = format!(
            r#"{READY}; echo '{{"volatile":{{"t0":60,"t1":400,"text":"Okay"}}}}'; echo '{{"volatile":{{"t0":60,"t1":700,"text":"Okay so"}}}}'; echo '{{"segment":{{"t0":60,"t1":900,"text":"Okay, so."}},"words":[{{"t0":60,"t1":900,"text":"Okay, so."}}]}}'; echo '{{"volatile":{{"t0":1000,"t1":1200,"text":"this"}}}}'; cat > /dev/null"#
        );
        let shown = caption();
        let live = Live::start_with(
            fake(&script),
            Arc::new(Mutex::new(vec![0.25_f32; 1_600])),
            Arc::clone(&shown),
        )
        .unwrap();
        wait_for(&shown, |c| c.text() == "Okay, so. this");
        assert_eq!(shown.lock().unwrap().text(), "Okay, so. this");
        assert_eq!(
            shown.lock().unwrap().state,
            crate::live_audio::CaptionState::Listening
        );
        drop(live);
        wait_for(&shown, |c| c.state == crate::live_audio::CaptionState::Failed);
        assert_eq!(
            shown.lock().unwrap().state,
            crate::live_audio::CaptionState::Failed
        );
    }

    #[test]
    fn a_helper_that_cant_start_fails_the_caption() {
        let shown = caption();
        let live = Live::start_with(
            Command::new("/nonexistent/scrawl-helper"),
            Arc::new(Mutex::new(Vec::new())),
            Arc::clone(&shown),
        )
        .unwrap();
        drop(live);
        assert_eq!(
            shown.lock().unwrap().state,
            crate::live_audio::CaptionState::Failed
        );
    }

    /// The words of a real recording showing as it plays, through the real helper (needs macOS
    /// 26 with the speech model installed): `SCRAWL_LIVE_WAV=audio.wav cargo test
    /// live_words_from_the_real_helper -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn live_words_from_the_real_helper() {
        let wav =
            std::fs::read(std::env::var_os("SCRAWL_LIVE_WAV").expect("SCRAWL_LIVE_WAV")).unwrap();
        let mut samples = crate::audio::decode_wav_16k(&wav).unwrap();
        // A microphone goes on sending silence after the words, which lets the last ones settle.
        samples.extend([0.0; 16_000 * 3]);
        let buffer = Arc::new(Mutex::new(Vec::new()));
        let caption = Arc::new(Mutex::new(Caption::default()));
        let live = Live::preview(Arc::clone(&buffer), Arc::clone(&caption)).unwrap();
        let started = Instant::now();
        let mut shown = String::new();
        for (i, chunk) in samples.chunks(160).enumerate() {
            buffer.lock().unwrap().extend_from_slice(chunk);
            let due = Duration::from_millis(10 * (i as u64 + 1));
            if let Some(wait) = due.checked_sub(started.elapsed()) {
                std::thread::sleep(wait);
            }
            let text = caption.lock().unwrap().text();
            if text != shown {
                println!("{:5.2}s  {text}", started.elapsed().as_secs_f32());
                shown = text;
            }
        }
        let caption = caption.lock().unwrap().clone();
        println!("{:?}: {}", caption.state, caption.text());
        assert_eq!(caption.state, crate::live_audio::CaptionState::Listening);
        assert!(!caption.text().is_empty());
        drop(live);
    }

    #[test]
    fn dropping_a_stream_stops_the_helper() {
        let live = Live::start_with(
            fake("sleep 30"),
            Arc::new(Mutex::new(Vec::new())),
            caption(),
        )
        .unwrap();
        let started = Instant::now();
        drop(live);
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    /// The process table's state for `pid` ("Z" for a zombie), or "" once it is reaped.
    #[cfg(unix)]
    fn process_state(pid: &str) -> String {
        let out = Command::new("ps").args(["-o", "stat=", "-p", pid]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    #[test]
    #[cfg(unix)]
    fn a_helper_that_quits_mid_stream_is_reaped() {
        let pid_file = std::env::temp_dir().join(format!(
            "scrawl-live-pid-{}-{:?}",
            std::process::id(),
            Instant::now()
        ));
        let samples = Arc::new(Mutex::new(Vec::new()));
        let shown = caption();
        let live = Live::start_with(
            fake(&format!("echo $$ > '{}'", pid_file.display())),
            Arc::clone(&samples),
            Arc::clone(&shown),
        )
        .unwrap();
        // The helper has exited when its output closes.
        wait_for(&shown, |c| c.state == crate::live_audio::CaptionState::Failed);
        let pid = std::fs::read_to_string(&pid_file).unwrap().trim().to_string();
        let _ = std::fs::remove_file(&pid_file);
        // Words now go to a helper that has quit, so the feeder's write fails and it gives up.
        samples.lock().unwrap().extend([0.1; 1600]);
        let deadline = Instant::now() + Duration::from_secs(5);
        while !live.feeder.as_ref().unwrap().is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(live.feeder.as_ref().unwrap().is_finished());
        assert_eq!(process_state(&pid), "", "the helper was left as a zombie");
        drop(live);
    }
}
