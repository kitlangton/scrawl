//! `scrawl browse URL`: a WebKit window (`scrawl-helper browse`, helper/Browser.swift) whose
//! Record button films the page with the microphone, and whose Element and Region buttons pick
//! parts of it. The page script (`browse.js`) reports clicks, ⇧ ink and picks with the elements
//! under them (selector, text, component), and the helper adds each element's source files from
//! the page's own source maps. Each recording becomes a bundle here: clicks with their elements,
//! strokes drawn over them, picks and console errors as app events, the pages visited as
//! screens, and the whole timeline as `page.json` beside `summary.md`.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use anyhow::{Context, Result};
use serde::Deserialize;

use crate::helper;
use crate::model::{
    CaptureMode, DeviceInfo, InteractionEvent, ScrawlBundle, ScreenSpan, Stroke, TargetFrame,
    TargetInfo,
};

const SCRIPT: &str = include_str!("browse.js");
/// Scrawl's icon, which the helper badges with a compass for the Dock.
const ICON: &[u8] = include_bytes!("../assets/app-icon.png");
/// What the summary calls the recorded "device".
const NAME: &str = "Scrawl Browser";
const MAX_LABEL: usize = 420;
const MAX_SELECTOR: usize = 140;
const MAX_TEXT: usize = 80;
/// How long after a pick its keyframe is cut, so the pin has appeared.
const PICK_FRAME_DELAY_MS: u64 = 400;
/// How long after the page's color scheme changes its keyframe is cut, so the page has repainted.
const SCHEME_FRAME_DELAY_MS: u64 = 300;

#[derive(Clone, Copy, Debug, Default, Deserialize)]
pub struct Size {
    #[serde(default)]
    pub width: f64,
    #[serde(default)]
    pub height: f64,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
pub struct Rect {
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub width: f64,
    #[serde(default)]
    pub height: f64,
}

/// An element as the page described it, with the source files the helper found.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Element {
    pub tag: String,
    pub selector: String,
    pub text: Option<String>,
    pub id: Option<String>,
    pub cls: Option<String>,
    pub role: Option<String>,
    pub href: Option<String>,
    pub component: Option<String>,
    pub source: Option<String>,
    pub sources: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Page {
    pub t: f64,
    pub url: String,
    pub title: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Click {
    pub t: f64,
    pub x: f64,
    pub y: f64,
    pub viewport: Option<Size>,
    pub element: Option<Element>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct PageStroke {
    pub t0: f64,
    pub t1: f64,
    /// `[x, y, ms since t0]` in the page's CSS pixels.
    pub points: Vec<[f64; 3]>,
    pub viewport: Option<Size>,
    pub elements: Vec<Element>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct PickTarget {
    /// `element` or `region`.
    pub kind: String,
    pub element: Option<Element>,
    pub rect: Option<Rect>,
    pub container: Option<Element>,
    pub covers: Vec<Element>,
    pub text: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Pick {
    pub n: u32,
    pub t: f64,
    /// Picked before the recording started (`t` is then 0).
    pub before: bool,
    pub url: String,
    pub target: PickTarget,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct PageError {
    pub t: f64,
    pub message: String,
    pub source: Option<String>,
}

/// The page's color scheme (`prefers-color-scheme`) from `t` on.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Scheme {
    pub t: f64,
    /// `light` or `dark`.
    pub scheme: String,
    /// Set with the browser's theme button rather than the system's appearance.
    pub set: bool,
}

/// The timeline the helper writes beside each movie: ms from the movie's first frame, points in
/// the page's CSS pixels.
#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Timeline {
    pub duration_ms: f64,
    pub viewport: Size,
    /// The part of the page the movie shows (the window's corners and the toolbar's shadow are
    /// left out), in CSS pixels; the whole view when absent.
    pub video: Option<Rect>,
    pub pages: Vec<Page>,
    pub clicks: Vec<Click>,
    pub strokes: Vec<PageStroke>,
    pub picks: Vec<Pick>,
    pub errors: Vec<PageError>,
    /// The scheme at the start, then each change.
    pub schemes: Vec<Scheme>,
}

fn ms(t: f64) -> u64 {
    if t.is_finite() && t > 0.0 {
        t.round() as u64
    } else {
        0
    }
}

fn cut(text: &str, max: usize) -> String {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.chars().count() <= max {
        compact
    } else {
        let short: String = compact.chars().take(max.saturating_sub(1)).collect();
        format!("{}…", short.trim_end())
    }
}

/// `<button#save.primary> “Save” in Toolbar (src/Toolbar.tsx:42) · css body > div > button`: what the
/// element is, what drew it and where, and a selector that finds it again.
pub fn label(element: &Element) -> String {
    let tag = if element.tag.is_empty() {
        "element"
    } else {
        &element.tag
    };
    let mut head = format!("<{}", cut(tag, 20));
    if let Some(id) = element.id.as_deref().filter(|s| !s.is_empty()) {
        head.push_str(&format!("#{}", cut(id, 40)));
    }
    if let Some(cls) = element.cls.as_deref().filter(|s| !s.is_empty()) {
        head.push_str(&format!(".{}", cut(cls, 60)));
    }
    head.push('>');
    let mut parts = vec![head];
    if let Some(text) = element.text.as_deref().filter(|s| !s.trim().is_empty()) {
        parts.push(format!("“{}”", cut(text, MAX_TEXT)));
    }
    if let Some(href) = element.href.as_deref().filter(|s| !s.is_empty()) {
        parts.push(format!("→ {}", cut(href, 80)));
    }
    let component = element.component.as_deref().filter(|c| c.len() > 2);
    // "src/Toolbar.tsx:2 (Toolbar)" inside "in Toolbar (…)" says Toolbar twice.
    let own = component.map(|c| format!(" ({c})"));
    let mut sources: Vec<String> = element
        .sources
        .iter()
        .map(|s| match &own {
            Some(own) => s.strip_suffix(own.as_str()).unwrap_or(s),
            None => s,
        })
        .map(|s| cut(s, 120))
        .collect();
    if sources.is_empty()
        && let Some(source) = element.source.as_deref().filter(|s| !s.is_empty())
    {
        sources.push(cut(source, 120));
    }
    sources.truncate(4);
    match (component, sources.is_empty()) {
        (Some(c), false) => parts.push(format!("in {} ({})", cut(c, 60), sources.join("; "))),
        (Some(c), true) => parts.push(format!("in {}", cut(c, 60))),
        (None, false) => parts.push(format!("({})", sources.join("; "))),
        (None, true) => {}
    }
    if !element.selector.is_empty() {
        parts.push(format!("· css {}", cut(&element.selector, MAX_SELECTOR)));
    }
    cut(&parts.join(" "), MAX_LABEL)
}

fn norm(value: f64, size: f64) -> f32 {
    if size > 0.0 {
        (value / size).clamp(0.0, 1.0) as f32
    } else {
        0.0
    }
}

/// What a bundle is built from, out of the timeline.
#[derive(Debug, Default)]
pub struct Parts {
    pub events: Vec<InteractionEvent>,
    pub strokes: Vec<Stroke>,
    pub flags: Vec<u64>,
    pub screens: Vec<(u64, Option<String>)>,
}

/// Turns the page's timeline into a bundle's events and strokes, for a movie `fw`×`fh` pixels.
pub fn parts(timeline: &Timeline, fw: u32, fh: u32) -> Parts {
    let page = timeline.viewport;
    // The part of the page the movie shows: the recorded video rect, else the whole view.
    let size = |own: Option<Size>| -> Rect {
        if let Some(video) = timeline.video.filter(|v| v.width > 0.0 && v.height > 0.0) {
            return video;
        }
        let s = match own {
            Some(s) if s.width > 0.0 && s.height > 0.0 => s,
            _ => page,
        };
        Rect {
            x: 0.0,
            y: 0.0,
            width: s.width,
            height: s.height,
        }
    };
    let mut out = Parts::default();
    for click in &timeline.clicks {
        let view = size(click.viewport);
        out.events.push(InteractionEvent::Click {
            t: ms(click.t),
            x: norm(click.x - view.x, view.width),
            y: norm(click.y - view.y, view.height),
            button: Some("left".into()),
            label: click.element.as_ref().map(label),
            role: None,
        });
    }
    for stroke in &timeline.strokes {
        let view = size(stroke.viewport);
        let t0 = ms(stroke.t0);
        let t1 = ms(stroke.t1).max(t0);
        let scale = f64::from(crate::model::SCALE);
        let mut pts = Vec::with_capacity(stroke.points.len() * 3);
        for &[x, y, dt] in &stroke.points {
            pts.push((f64::from(norm(x - view.x, view.width)) * scale).round() as i32);
            pts.push((f64::from(norm(y - view.y, view.height)) * scale).round() as i32);
            pts.push(ms(dt).min(t1 - t0) as i32);
        }
        if pts.is_empty() {
            continue;
        }
        let under: Vec<String> = stroke.elements.iter().take(3).map(label).collect();
        out.strokes.push(Stroke {
            t0,
            t1,
            fw,
            fh,
            on: under.first().cloned(),
            pin: None,
            laser: false,
            pts,
        });
        // The summary names a mark by its words, not by what it's over; this says that.
        if !under.is_empty() {
            out.events.push(InteractionEvent::AppEvent {
                t: t1,
                label: format!("ink over {}", under.join("; ")),
            });
        }
    }
    for pick in &timeline.picks {
        let t = ms(pick.t);
        let when = if pick.before {
            " (before recording)"
        } else {
            ""
        };
        let text = match pick.target.kind.as_str() {
            "region" => {
                let mut text = format!("picked region {}{when}", pick.n);
                if let Some(r) = pick.target.rect {
                    text.push_str(&format!(
                        " at x {:.0}, y {:.0}, {:.0}×{:.0} px",
                        r.x, r.y, r.width, r.height
                    ));
                }
                if let Some(container) = pick
                    .target
                    .container
                    .as_ref()
                    .filter(|c| !matches!(c.tag.as_str(), "body" | "html" | ""))
                    .filter(|c| pick.target.covers.iter().all(|e| e.selector != c.selector))
                {
                    text.push_str(&format!(" inside {}", label(container)));
                }
                let covers: Vec<String> = pick.target.covers.iter().take(4).map(label).collect();
                if !covers.is_empty() {
                    text.push_str(&format!(": {}", covers.join("; ")));
                }
                // The covered elements carry their own text; say it only when they don't.
                let quoted = pick.target.covers.iter().any(|e| e.text.is_some());
                if let Some(words) = pick
                    .target
                    .text
                    .as_deref()
                    .filter(|s| !s.trim().is_empty() && !quoted)
                {
                    text.push_str(&format!("; text “{}”", cut(words, 160)));
                }
                text
            }
            _ => match &pick.target.element {
                Some(element) => format!("picked element {}{when}: {}", pick.n, label(element)),
                None => format!("picked element {}{when}", pick.n),
            },
        };
        out.events
            .push(InteractionEvent::AppEvent { t, label: text });
        // The keyframe a moment later shows the numbered pin, not the picker mid-drag.
        out.flags.push(t + PICK_FRAME_DELAY_MS);
    }
    for error in &timeline.errors {
        let mut text = format!("console error: {}", cut(&error.message, 200));
        if let Some(source) = error.source.as_deref().filter(|s| !s.is_empty()) {
            text.push_str(&format!(" ({})", cut(source, 120)));
        }
        out.events.push(InteractionEvent::AppEvent {
            t: ms(error.t),
            label: text,
        });
    }
    for (i, scheme) in timeline.schemes.iter().enumerate() {
        let name = scheme.scheme.trim();
        if name.is_empty() {
            continue;
        }
        let how = if scheme.set {
            "set in the browser"
        } else {
            "the system's"
        };
        let t = ms(scheme.t);
        let label = if i == 0 {
            format!("page in {name} mode (prefers-color-scheme: {name}, {how})")
        } else {
            out.flags.push(t + SCHEME_FRAME_DELAY_MS);
            format!("page switched to {name} mode ({how})")
        };
        out.events.push(InteractionEvent::AppEvent { t, label });
    }
    out.events.sort_by_key(InteractionEvent::timestamp_ms);
    out.flags.sort_unstable();
    out.flags.dedup();
    out.screens = timeline
        .pages
        .iter()
        .map(|page| {
            let url = cut(&page.url, 200);
            let name = if page.title.trim().is_empty() {
                url
            } else {
                format!("{} · {url}", cut(&page.title, 60))
            };
            (ms(page.t), Some(name))
        })
        .collect();
    out
}

fn host(url: &str) -> Option<String> {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    let host = rest.split(['/', '?', '#']).next()?.rsplit('@').next()?;
    (!host.is_empty()).then(|| host.to_owned())
}

/// Builds a bundle in `bundle_dir` from a recording's movie and timeline (both moved in).
pub fn build(
    movie: &Path,
    timeline_path: &Path,
    bundle_dir: &Path,
) -> Result<(PathBuf, ScrawlBundle, String)> {
    let timeline: Timeline = serde_json::from_slice(&std::fs::read(timeline_path)?)
        .with_context(|| format!("Invalid browser timeline {}", timeline_path.display()))?;
    std::fs::create_dir_all(bundle_dir)?;
    let copied = bundle_dir.join("recording.mp4");
    if std::fs::rename(movie, &copied).is_err() {
        std::fs::copy(movie, &copied).context("Could not copy the recording")?;
        let _ = std::fs::remove_file(movie);
    }
    let page_json = bundle_dir.join("page.json");
    if std::fs::rename(timeline_path, &page_json).is_err() {
        std::fs::copy(timeline_path, &page_json)?;
        let _ = std::fs::remove_file(timeline_path);
    }
    let probe = helper::probe(&copied)?;
    let parts = parts(&timeline, probe.width, probe.height);
    let shown = timeline.video.map_or(timeline.viewport, |v| Size {
        width: v.width,
        height: v.height,
    });
    let first = timeline.pages.first();
    let url = first.map(|p| p.url.clone()).unwrap_or_default();
    let title = first
        .map(|p| p.title.clone())
        .filter(|t| !t.trim().is_empty());
    let mut context = BTreeMap::new();
    context.insert(
        "Elements".to_owned(),
        "page.json (selectors, HTML, source files)".to_owned(),
    );
    let device = DeviceInfo {
        name: NAME.into(),
        capture: "browser".into(),
        width: probe.width,
        height: probe.height,
        screen: Some([shown.width, shown.height, 1.0]),
        app: host(&url),
        ..Default::default()
    };
    let target = TargetInfo {
        mode: CaptureMode::Window,
        app: Some(NAME.into()),
        bundle_id: None,
        window_title: title,
        window_id: None,
        display_id: 0,
        frame: TargetFrame {
            x: 0.0,
            y: 0.0,
            width: f64::from(probe.width),
            height: f64::from(probe.height),
            scale: 1.0,
        },
    };
    crate::phone::build_movie_bundle(
        bundle_dir,
        crate::phone::MovieCapture {
            movie: copied,
            target,
            device,
            events: parts.events,
            strokes: parts.strokes,
            flags: parts.flags,
            note: None,
            context,
            context_changes: Vec::new(),
            screens: ScreenSpan::from_changes(&parts.screens, probe.duration_ms),
        },
    )
}

#[derive(Deserialize)]
struct HelperEvent {
    event: String,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    movie: Option<PathBuf>,
    #[serde(default)]
    timeline: Option<PathBuf>,
}

/// Opens the browser on `url` and builds a bundle from each recording until the window closes.
pub fn run(url: &str, clipboard: bool, background: bool) -> Result<()> {
    let captures = crate::handoff::default_captures_dir();
    let work = captures.with_file_name("browse");
    std::fs::create_dir_all(&work)?;
    let script = work.join("browse.js");
    std::fs::write(&script, SCRIPT)?;
    let icon = work.join("icon.png");
    std::fs::write(&icon, ICON)?;
    let mut command = Command::new(helper::path()?);
    command
        .arg("browse")
        .arg("--url")
        .arg(url)
        .arg("--out-dir")
        .arg(&work)
        .arg("--script")
        .arg(&script)
        .arg("--icon")
        .arg(&icon);
    if background {
        command.arg("--background");
    }
    if let Some(choice) = crate::mic::choice() {
        command.args(["--microphone", &choice.id]);
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .context("Could not open the browser")?;
    let mut stdin = child.stdin.take();
    let stdout = child.stdout.take().context("No browser output")?;
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        let Ok(event) = serde_json::from_str::<HelperEvent>(&line) else {
            continue;
        };
        match event.event.as_str() {
            "ready" => eprintln!(
                "Browsing {url}. Press Record (⇧⌘R) and talk; hold ⇧ to draw. Element and Region pick parts of the page. Close the window when done."
            ),
            "recording" => eprintln!("Recording…"),
            "warning" | "error" | "focused" => {
                eprintln!("{}", event.message.unwrap_or_default());
            }
            "recorded" => {
                let (Some(movie), Some(timeline)) = (event.movie, event.timeline) else {
                    continue;
                };
                eprintln!("Building the capture…");
                let bundle_dir = captures.join(format!("{}.scrawl", crate::make_bundle_id()));
                let reply = match build(&movie, &timeline, &bundle_dir) {
                    Ok((dir, _, summary)) => {
                        if clipboard
                            && let Err(error) = crate::handoff::copy_bundle_to_clipboard(&dir)
                        {
                            eprintln!("Could not copy the capture: {error:#}");
                        }
                        println!("{summary}");
                        format!("built {}", dir.display())
                    }
                    Err(error) => {
                        eprintln!("Could not build the capture: {error:#}");
                        format!("failed Could not build the capture: {error}")
                    }
                };
                if let Some(pipe) = stdin.as_mut() {
                    let _ = writeln!(pipe, "{}", reply.replace('\n', " "));
                }
            }
            _ => {}
        }
    }
    drop(stdin);
    let status = child.wait()?;
    anyhow::ensure!(status.success(), "The browser quit unexpectedly ({status})");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r##"{
      "version": 1, "startedAt": 1700000000000, "durationMs": 9000,
      "viewport": {"width": 1000, "height": 500},
      "pages": [{"t": 0, "url": "http://localhost:5173/", "title": "App"},
                {"t": 4000, "url": "http://localhost:5173/settings", "title": ""}],
      "clicks": [{"t": 1200, "x": 500, "y": 50, "viewport": {"width": 1000, "height": 500},
        "element": {"tag": "button", "id": "save", "cls": "primary", "text": "Save",
          "selector": "#save", "component": "Toolbar",
          "sources": ["src/Toolbar.tsx:42 (Toolbar)", "text “Save” in src/Toolbar.tsx:57"]}}],
      "strokes": [{"t0": 2000, "t1": 2600, "points": [[100, 100, 0], [200, 150, 300], [300, 100, 600]],
        "elements": [{"tag": "h1", "text": "Welcome", "selector": "body > main:nth-of-type(1) > h1:nth-of-type(1)"},
                     {"tag": "p", "selector": "body > p:nth-of-type(1)"}]}],
      "picks": [{"n": 1, "t": 0, "before": true, "url": "http://localhost:5173/",
                 "target": {"kind": "element", "element": {"tag": "nav", "selector": "#nav", "source": "src/Nav.tsx:3"}}},
                {"n": 2, "t": 5000, "target": {"kind": "region", "rect": {"x": 10, "y": 20, "width": 300, "height": 120},
                 "container": {"tag": "section", "selector": "body > section:nth-of-type(2)"},
                 "covers": [{"tag": "img", "selector": "body > section:nth-of-type(2) > img:nth-of-type(1)"}],
                 "text": "Pricing | Plans"}}],
      "errors": [{"t": 3000, "message": "TypeError: x is undefined", "source": "src/App.tsx:9"}],
      "schemes": [{"t": 0, "scheme": "light", "set": false}, {"t": 6000, "scheme": "dark", "set": true}]
    }"##;

    #[test]
    fn label_names_the_element_its_sources_and_a_selector() {
        let element = Element {
            tag: "button".into(),
            id: Some("save".into()),
            cls: Some("primary".into()),
            text: Some("Save".into()),
            selector: "#save".into(),
            component: Some("Toolbar".into()),
            sources: vec!["src/Toolbar.tsx:42 (Toolbar)".into()],
            ..Default::default()
        };
        assert_eq!(
            label(&element),
            "<button#save.primary> “Save” in Toolbar (src/Toolbar.tsx:42) · css #save"
        );
        // A minified component name says nothing; the source still does.
        let minified = Element {
            tag: "div".into(),
            component: Some("Xe".into()),
            source: Some("src/Card.tsx:7".into()),
            selector: "body > div:nth-of-type(1)".into(),
            ..Default::default()
        };
        assert_eq!(
            label(&minified),
            "<div> (src/Card.tsx:7) · css body > div:nth-of-type(1)"
        );
    }

    #[test]
    fn parts_turn_the_page_timeline_into_events_strokes_and_screens() {
        let timeline: Timeline = serde_json::from_str(SAMPLE).unwrap();
        let parts = parts(&timeline, 2000, 1000);
        let Some(InteractionEvent::Click { t, x, y, label, .. }) = parts
            .events
            .iter()
            .find(|e| matches!(e, InteractionEvent::Click { .. }))
        else {
            panic!("no click in {:?}", parts.events);
        };
        assert_eq!((*t, *x, *y), (1200, 0.5, 0.1));
        assert!(label.as_deref().unwrap().contains("src/Toolbar.tsx:42"));
        assert_eq!(parts.strokes.len(), 1);
        let stroke = &parts.strokes[0];
        assert_eq!((stroke.t0, stroke.t1, stroke.fw), (2000, 2600, 2000));
        assert_eq!(&stroke.pts[..3], &[1000, 2000, 0]);
        assert!(stroke.on.as_deref().unwrap().starts_with("<h1> “Welcome”"));
        let texts: Vec<String> = parts
            .events
            .iter()
            .filter_map(|e| match e {
                InteractionEvent::AppEvent { label, .. } => Some(label.clone()),
                _ => None,
            })
            .collect();
        assert!(
            texts
                .iter()
                .any(|t| t.starts_with("ink over <h1> “Welcome”") && t.contains("; <p>"))
        );
        assert!(
            texts
                .iter()
                .any(|t| t
                    == "picked element 1 (before recording): <nav> (src/Nav.tsx:3) · css #nav")
        );
        assert!(texts.iter().any(|t| {
            t.starts_with("picked region 2 at x 10, y 20, 300×120 px inside <section>")
                && t.contains(": <img>")
                && t.ends_with("text “Pricing | Plans”")
        }));
        assert!(
            texts
                .iter()
                .any(|t| t == "console error: TypeError: x is undefined (src/App.tsx:9)")
        );
        assert!(
            texts
                .iter()
                .any(|t| t == "page in light mode (prefers-color-scheme: light, the system's)")
        );
        assert!(
            texts
                .iter()
                .any(|t| t == "page switched to dark mode (set in the browser)")
        );
        assert_eq!(parts.flags, vec![400, 5400, 6300]);
        assert_eq!(
            parts.screens,
            vec![
                (0, Some("App · http://localhost:5173/".into())),
                (4000, Some("http://localhost:5173/settings".into()))
            ]
        );
    }

    #[test]
    fn points_are_placed_in_the_part_of_the_page_the_movie_shows() {
        let timeline: Timeline = serde_json::from_str(
            r#"{"viewport": {"width": 1000, "height": 500},
                "video": {"x": 0, "y": 20, "width": 1000, "height": 460},
                "clicks": [{"t": 10, "x": 500, "y": 250, "viewport": {"width": 1000, "height": 500}}]}"#,
        )
        .unwrap();
        let parts = parts(&timeline, 2000, 920);
        let InteractionEvent::Click { x, y, .. } = &parts.events[0] else {
            panic!("{:?}", parts.events)
        };
        assert_eq!((*x, *y), (0.5, 0.5));
    }

    #[test]
    fn host_reads_the_page_origin() {
        assert_eq!(
            host("http://localhost:5173/x?y").as_deref(),
            Some("localhost:5173")
        );
        assert_eq!(
            host("https://user@example.com").as_deref(),
            Some("example.com")
        );
        assert_eq!(host(""), None);
    }
}
