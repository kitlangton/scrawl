//! What's under a click or a mark, from the Accessibility tree (app state, `handoff::app_state`):
//! the element's role, label, identifier and the document its window shows. Lookups run on one
//! background thread with a short messaging timeout, so a hung app never holds up input. What
//! may be read and kept is `crate::privacy`'s to say: a value only for static text, an input's
//! name and never its value or anything under it, nothing but the role in a password manager,
//! and every string short and without a URL's query.

#[cfg(target_os = "macos")]
use core_foundation::base::{CFType, CFTypeRef, TCFType};
#[cfg(target_os = "macos")]
use core_foundation::string::{CFString, CFStringRef};
use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::model::{Place, PlaceSource};
use crate::privacy::{ReadFailed, Tree};

#[cfg(target_os = "macos")]
pub(crate) type AxElement = *const c_void;

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXUIElementCreateSystemWide() -> AxElement;
    pub(crate) fn AXUIElementCreateApplication(pid: i32) -> AxElement;
    fn AXUIElementCopyElementAtPosition(
        element: AxElement,
        x: f32,
        y: f32,
        out: *mut AxElement,
    ) -> i32;
    pub(crate) fn AXUIElementCopyAttributeValue(
        element: AxElement,
        attribute: CFStringRef,
        out: *mut CFTypeRef,
    ) -> i32;
    pub(crate) fn AXUIElementSetMessagingTimeout(element: AxElement, seconds: f32) -> i32;
    fn AXUIElementGetPid(element: AxElement, pid: *mut i32) -> i32;
    fn AXUIElementGetTypeID() -> usize;
}

/// Longest label, identifier or file name kept.
const MAX_CHARS: usize = 60;

/// Each Accessibility message to an app gives up after this.
#[cfg(target_os = "macos")]
const MESSAGE_TIMEOUT_S: f32 = 0.1;

/// A lookup stops reading more attributes after this, whatever it has by then.
const LOOKUP_BUDGET: Duration = Duration::from_millis(250);

/// How long finishing a capture waits for lookups still running.
const DRAIN_WAIT: Duration = Duration::from_millis(400);

/// A place lookup that ends on a bare web area looks again once after this: right after a page change the tree can lag by about 200 ms.
#[cfg(target_os = "macos")]
const RETRY_WAIT: Duration = Duration::from_millis(120);

/// The most points one mark is probed at.
pub const MAX_PROBES: usize = 3;

/// All of a mark's lookups, retries included, stop reading after this: they end inside
/// `DRAIN_WAIT` (`probe_points`).
const MARK_BUDGET: Duration = Duration::from_millis(300);

/// The element under a point.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Hit {
    /// Human role, as the app describes it (`button`, `text field`, `tab`).
    pub role: String,
    pub label: Option<String>,
    pub identifier: Option<String>,
    /// The file name of the document the element's window shows (`AXDocument`).
    pub document: Option<String>,
    /// What the app names the element by (the `place` experiment).
    pub place: Option<Place>,
}

impl Hit {
    /// `“New Tab” #tab-new in main.rs`: what `Click.label` holds (the role goes in `Click.role`).
    pub fn label_text(&self) -> Option<String> {
        let mut parts = Vec::new();
        if let Some(label) = &self.label {
            parts.push(format!("“{label}”"));
        }
        if let Some(id) = &self.identifier {
            parts.push(format!("#{id}"));
        }
        if let Some(doc) = &self.document {
            parts.push(format!("in {doc}"));
        }
        (!parts.is_empty()).then(|| parts.join(" "))
    }

    /// `button “Area” #area`: what `Stroke.on` holds. `None` when the element has nothing to name
    /// it by but its role.
    pub fn on_text(&self) -> Option<String> {
        self.label_text()
            .map(|text| format!("{} {text}", self.role))
    }
}

/// One line, at most `MAX_CHARS`, URLs in it without their query (`privacy::clip`).
pub fn clip(raw: &str) -> Option<String> {
    crate::privacy::clip(raw, MAX_CHARS)
}

/// How many ancestors a lookup follows to reach the element's window.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
const MAX_ANCESTORS: usize = 64;

/// Roles that are usually a piece of a control (its text or icon), so the control names it.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn is_part(role: &str) -> bool {
    matches!(role, "AXStaticText" | "AXImage" | "AXGroup" | "AXUnknown")
}

#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn is_control(role: &str) -> bool {
    matches!(
        role,
        "AXButton"
            | "AXLink"
            | "AXMenuItem"
            | "AXMenuBarItem"
            | "AXCheckBox"
            | "AXRadioButton"
            | "AXTab"
            | "AXPopUpButton"
            | "AXMenuButton"
            | "AXDisclosureTriangle"
            | "AXCell"
            | "AXRow"
            | "AXSlider"
    )
}

/// Owns a CoreFoundation value returned under the create rule.
#[cfg(target_os = "macos")]
pub(crate) struct Owned(pub(crate) CFTypeRef);

#[cfg(target_os = "macos")]
impl Clone for Owned {
    fn clone(&self) -> Self {
        if !self.0.is_null() {
            unsafe { core_foundation::base::CFRetain(self.0) };
        }
        Self(self.0)
    }
}

#[cfg(target_os = "macos")]
impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { core_foundation::base::CFRelease(self.0) };
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn attribute(element: AxElement, name: &'static str) -> Option<Owned> {
    read_attribute(element, name).ok().flatten()
}

/// `attribute`, with `Err` for any answer but a value, `kAXErrorNoValue` and
/// `kAXErrorAttributeUnsupported` (a timeout is `kAXErrorCannotComplete`).
#[cfg(target_os = "macos")]
fn read_attribute(element: AxElement, name: &'static str) -> Result<Option<Owned>, ReadFailed> {
    let key = CFString::from_static_string(name);
    let mut out: CFTypeRef = std::ptr::null();
    let status =
        unsafe { AXUIElementCopyAttributeValue(element, key.as_concrete_TypeRef(), &raw mut out) };
    match status {
        0 => Ok((!out.is_null()).then_some(Owned(out))),
        -25212 | -25205 => Ok(None),
        _ => Err(ReadFailed),
    }
}

#[cfg(target_os = "macos")]
fn string_attribute(element: AxElement, name: &'static str) -> Result<Option<String>, ReadFailed> {
    Ok(read_attribute(element, name)?.and_then(|value| {
        unsafe { CFType::wrap_under_get_rule(value.0) }
            .downcast::<CFString>()
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty())
    }))
}

#[cfg(target_os = "macos")]
fn element_attribute(element: AxElement, name: &'static str) -> Option<Owned> {
    let value = attribute(element, name)?;
    let is_element =
        unsafe { core_foundation::base::CFGetTypeID(value.0) } == unsafe { AXUIElementGetTypeID() };
    is_element.then_some(value)
}

/// The real Accessibility tree. Every element it hands out gives up on a message after
/// `timeout_s`, so an app that hangs costs one timeout per read, never the caller's thread.
#[cfg(target_os = "macos")]
pub(crate) struct MacTree {
    pub timeout_s: f32,
}

#[cfg(target_os = "macos")]
impl MacTree {
    /// `element` with this tree's timeout set, ready to be asked.
    pub(crate) fn adopt(&self, element: Owned) -> Owned {
        unsafe { AXUIElementSetMessagingTimeout(element.0, self.timeout_s) };
        element
    }
}

#[cfg(target_os = "macos")]
impl Tree for MacTree {
    type Element = Owned;

    fn string(&self, element: &Owned, attribute: &'static str) -> Option<String> {
        string_attribute(element.0, attribute).ok().flatten()
    }

    fn try_string(
        &self,
        element: &Owned,
        attribute: &'static str,
    ) -> Result<Option<String>, ReadFailed> {
        string_attribute(element.0, attribute)
    }

    fn url(&self, element: &Owned, name: &'static str) -> Option<String> {
        use core_foundation::url::CFURL;
        let value = attribute(element.0, name)?;
        let value = unsafe { CFType::wrap_under_get_rule(value.0) };
        if let Some(url) = value.downcast::<CFURL>() {
            return Some(url.get_string().to_string()).filter(|s| !s.trim().is_empty());
        }
        value
            .downcast::<CFString>()
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty())
    }

    fn element(&self, element: &Owned, attribute: &'static str) -> Option<Owned> {
        element_attribute(element.0, attribute).map(|found| self.adopt(found))
    }

    fn boolean(&self, element: &Owned, name: &'static str) -> Option<bool> {
        use core_foundation::boolean::CFBoolean;
        let value = attribute(element.0, name)?;
        unsafe { CFType::wrap_under_get_rule(value.0) }
            .downcast::<CFBoolean>()
            .map(bool::from)
    }

    fn children(&self, element: &Owned) -> Vec<Owned> {
        self.elements(element, "AXChildren")
    }

    fn key(&self, element: &Owned) -> u64 {
        unsafe { core_foundation::base::CFHash(element.0) as u64 }
    }
}

#[cfg(target_os = "macos")]
impl MacTree {
    /// The elements of a list attribute (`AXChildren`, `AXWindows`).
    pub(crate) fn elements(&self, element: &Owned, name: &'static str) -> Vec<Owned> {
        use core_foundation::array::{CFArray, CFArrayRef};
        let Some(value) = attribute(element.0, name) else {
            return Vec::new();
        };
        if unsafe { core_foundation::base::CFGetTypeID(value.0) } != CFArray::<CFType>::type_id() {
            return Vec::new();
        }
        let array: CFArray<CFType> = unsafe { CFArray::wrap_under_get_rule(value.0 as CFArrayRef) };
        let element_type = unsafe { AXUIElementGetTypeID() };
        array
            .iter()
            .filter(|child| child.type_of() == element_type)
            .map(|child| {
                let child = child.as_CFTypeRef();
                unsafe { core_foundation::base::CFRetain(child) };
                self.adopt(Owned(child))
            })
            .collect()
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn pid_of(element: AxElement) -> Option<i32> {
    let mut pid = 0;
    (unsafe { AXUIElementGetPid(element, &raw mut pid) } == 0).then_some(pid)
}

#[cfg(target_os = "macos")]
fn element_at(root: AxElement, x: f64, y: f64) -> Option<Owned> {
    let mut out: AxElement = std::ptr::null();
    let status =
        unsafe { AXUIElementCopyElementAtPosition(root, x as f32, y as f32, &raw mut out) };
    (status == 0 && !out.is_null()).then_some(Owned(out))
}

/// The topmost element at a global top-left point, looking past Scrawl's own windows.
#[cfg(target_os = "macos")]
fn element_under(x: f64, y: f64) -> Option<Owned> {
    let own = std::process::id() as i32;
    let system = Owned(unsafe { AXUIElementCreateSystemWide() });
    unsafe { AXUIElementSetMessagingTimeout(system.0, MESSAGE_TIMEOUT_S) };
    let element = element_at(system.0, x, y)?;
    if pid_of(element.0) != Some(own) {
        return Some(element);
    }
    let pid = objc2::rc::autoreleasepool(|_| crate::windows::raw_windows())
        .into_iter()
        .find(|w| {
            let [wx, wy, ww, wh] = w.bounds;
            w.pid != own && w.alpha > 0.01 && x >= wx && x <= wx + ww && y >= wy && y <= wy + wh
        })?
        .pid;
    let app = Owned(unsafe { AXUIElementCreateApplication(pid) });
    unsafe { AXUIElementSetMessagingTimeout(app.0, MESSAGE_TIMEOUT_S) };
    element_at(app.0, x, y)
}

/// The element at a global top-left point, looking past Scrawl's own windows, and with
/// `places` its place. Stops reading at `deadline`. Blocking; call it off the main thread.
#[cfg(target_os = "macos")]
pub fn hit_test(x: f64, y: f64, places: bool, deadline: Instant) -> Option<Hit> {
    let tree = MacTree {
        timeout_s: MESSAGE_TIMEOUT_S,
    };
    let at = |element: Owned| {
        let pid = pid_of(element.0);
        At {
            element: tree.adopt(element),
            pid,
            bundle_id: pid.and_then(|pid| {
                objc2::rc::autoreleasepool(|_| crate::windows::app_meta_of(pid).bundle_id)
            }),
        }
    };
    let first = at(element_under(x, y)?);
    // The tree as it is: a lookup changes no setting of any app. An Electron app whose tree is
    // not built yet (no app shot woke it) gives no place id.
    lookup_point(
        &tree,
        first,
        &|| element_under(x, y).map(at),
        places,
        &|| Instant::now() > deadline,
        &|| std::thread::sleep(RETRY_WAIT),
    )
}

/// What is under a point: the element, its process and its app's bundle id.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
pub(crate) struct At<E> {
    pub(crate) element: E,
    pub(crate) pid: Option<i32>,
    pub(crate) bundle_id: Option<String>,
}

/// One point lookup (`lookup`). With `places`, a lookup that found no place id and ended on a
/// bare web area waits once (`wait`) and looks under the point again (`again`),
/// inside the same budget. The second result is kept only when it comes from the same process
/// (the window under the point may have changed meanwhile) and found a place id. It is read
/// with every rule, for the app it hit.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
pub(crate) fn lookup_point<T: Tree>(
    tree: &T,
    first: At<T::Element>,
    again: &dyn Fn() -> Option<At<T::Element>>,
    places: bool,
    over: &dyn Fn() -> bool,
    wait: &dyn Fn(),
) -> Option<Hit> {
    let found = |hit: &Hit| hit.place.as_ref().is_some_and(|p| p.id.is_some());
    let At {
        element,
        pid,
        bundle_id,
    } = first;
    let (hit, bare) = look(tree, element, bundle_id.as_deref(), places, over)?;
    let retry = places && bare && !found(&hit);
    if !retry || over() {
        return Some(hit);
    }
    wait();
    if over() {
        return Some(hit);
    }
    let second = again()
        .filter(|at| at.pid.is_some() && at.pid == pid)
        .and_then(|at| look(tree, at.element, at.bundle_id.as_deref(), true, over));
    match second {
        Some((second, _)) if found(&second) => Some(second),
        _ => Some(hit),
    }
}

/// What `element` is, as it may be kept (`crate::privacy`). `bundle_id` is its app's. `over`
/// says the lookup's time is up: it then returns what it has.
///
/// It first reads the roles from the element up to its window. An input on that path is what
/// the point is on, whatever text sits inside it, and its value is never asked for. When the
/// path can't be read to the window in time, or the app is a password manager, only the role
/// is kept.
#[cfg(test)]
pub(crate) fn lookup<T: Tree>(
    tree: &T,
    element: T::Element,
    bundle_id: Option<&str>,
    over: &dyn Fn() -> bool,
) -> Option<Hit> {
    look(tree, element, bundle_id, false, over).map(|(hit, _)| hit)
}

/// `lookup`, and with `places` the place (`place_of`). Also says whether the element under the
/// point is a bare web area (the tree may still be building).
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn look<T: Tree>(
    tree: &T,
    element: T::Element,
    bundle_id: Option<&str>,
    places: bool,
    over: &dyn Fn() -> bool,
) -> Option<(Hit, bool)> {
    let mut chain: Vec<(T::Element, String, String)> = Vec::new();
    let mut complete = false;
    // A failed read may hide a secure field on the path: then no place.
    let mut unsure = false;
    let mut next = Some(element);
    while let Some(at) = next.take() {
        if chain.len() >= MAX_ANCESTORS || (!chain.is_empty() && over()) {
            break;
        }
        let role = tree.try_string(&at, "AXRole");
        let subrole = tree.try_string(&at, "AXSubrole");
        unsure |= crate::privacy::unsure_secure(&role, &subrole);
        let (role, subrole) = (role.ok().flatten(), subrole.ok().flatten());
        let (role, subrole) = (role.unwrap_or_default(), subrole.unwrap_or_default());
        let top = matches!(role.as_str(), "AXWindow" | "AXApplication");
        if !top {
            next = tree.element(&at, "AXParent");
        }
        chain.push((at, role, subrole));
        if top {
            complete = true;
        }
    }
    let role_only = |role: &str| Hit {
        role: crate::appshot::role_name(role),
        ..Hit::default()
    };
    let (_, first_role, _) = chain.first()?;
    let bare = first_role == "AXWebArea";
    if crate::privacy::is_sensitive_app(bundle_id) || !complete {
        return Some((role_only(first_role), bare));
    }
    let roles: Vec<(String, String)> = chain
        .iter()
        .map(|(_, role, subrole)| (role.clone(), subrole.clone()))
        .collect();
    let input = crate::privacy::input_over(&roles);
    let index = match input {
        Some(input) => input,
        // A button's text or icon names the button.
        None if is_part(first_role) => (1..chain.len().min(3))
            .find(|&i| is_control(&chain[i].1))
            .unwrap_or(0),
        None => 0,
    };
    let (element, role, subrole) = &chain[index];
    let Some((node, _)) = crate::privacy::read(tree, element, role, subrole, over) else {
        return Some((role_only(role), bare));
    };
    let mut hit = Hit {
        role: tree
            .string(element, "AXRoleDescription")
            .and_then(|s| clip(&s))
            .unwrap_or_else(|| crate::appshot::role_name(role)),
        ..Hit::default()
    };
    hit.label = node
        .title
        .or(node.description)
        .or(node.value)
        .or_else(|| {
            (!over())
                .then(|| tree.string(element, "AXPlaceholderValue"))
                .flatten()
        })
        .and_then(|s| clip(&s));
    if !over() {
        hit.identifier = node
            .identifier
            .or_else(|| tree.string(element, "AXDOMIdentifier"))
            .and_then(|s| crate::privacy::text(&s));
    }
    if !over() {
        let window = match chain.last() {
            Some((window, role, _)) if role == "AXWindow" => Some(window.clone()),
            _ => tree.element(element, "AXWindow"),
        };
        hit.document = window
            .and_then(|window| tree.url(&window, "AXDocument"))
            .and_then(|url| document_name(&url))
            .and_then(|s| clip(&s));
    }
    // In or under an input the climb reads only place ids (`place_of`); a secure field gives
    // none (`crate::privacy::gives_place`).
    if places && !unsure && crate::privacy::gives_place(&roles) {
        hit.place = place_of(tree, &chain, bundle_id, over);
    }
    Some((hit, bare))
}

/// The kind of an id of the place form `kind:`: a lowercase ASCII letter, then letters, digits
/// and single hyphens between them, then `:`. Ids that UI libraries make up (`:r1:`,
/// `radix-:r1:`) and plain ids (`main`, `comment-body`) have none.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn place_kind(id: &str) -> Option<&str> {
    let (kind, _) = id.split_once(':')?;
    (kind.starts_with(|c: char| c.is_ascii_lowercase())
        && kind.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        }))
    .then_some(kind)
}

/// Whether `id` is an exact place id: it has the `kind:` form (`place_kind`), its value is not
/// empty, it has at most `MAX_CHARS` characters, and the privacy policy changes none of it
/// (`crate::privacy::text` gives it back equal). An exact id is stored as it is, never cut or
/// cleaned, so 2 kept ids are equal only when the ids are.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
pub fn is_place_id(id: &str) -> bool {
    place_kind(id).is_some()
        && id
            .split_once(':')
            .is_some_and(|(_, value)| !value.is_empty())
        && id.chars().count() <= crate::privacy::MAX_CHARS
        && crate::privacy::text(id).as_deref() == Some(id)
}

/// The place of the element first in `chain` (the element, then each parent up to its window):
/// the nearest place id, `block:` id and `doc:` id on each element's `AXIdentifier` or
/// `AXDOMIdentifier`, the address of the outermost web area and whether the id's element is
/// selected. It reads nothing else, so it may climb through an input (a `contenteditable`
/// editor): an id there is a reference the app set, not typed text. The caller made sure no
/// secure field is in `chain`. Stops reading when `over`.
///
/// The rule for each element's raw id: no id goes on to the parent; an id without the `kind:`
/// form (`place_kind`) is not a place id and goes on to the parent too; an id with that form
/// must be exact (`is_place_id`) and is stored as it is. `None` (no place for the whole
/// lookup) when an id read failed or an id with the `kind:` form is not exact: that id may be
/// the nearest, so a parent's would be a guess.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn place_of<T: Tree>(
    tree: &T,
    chain: &[(T::Element, String, String)],
    bundle_id: Option<&str>,
    over: &dyn Fn() -> bool,
) -> Option<Place> {
    let mut place = Place {
        app: bundle_id.and_then(crate::privacy::text),
        ..Place::default()
    };
    let mut holder = None;
    'climb: for (element, _, _) in chain {
        for attribute in ["AXIdentifier", "AXDOMIdentifier"] {
            if place.id.is_some() && place.block.is_some() && place.page.is_some() {
                break 'climb;
            }
            if over() {
                break 'climb;
            }
            let Some(id) = tree.try_string(element, attribute).ok()? else {
                continue;
            };
            let Some(kind) = place_kind(&id) else {
                continue;
            };
            if !is_place_id(&id) {
                return None;
            }
            if place.id.is_none() {
                place.id = Some(id.clone());
                holder = Some(element);
            }
            let slot = match kind {
                "block" => &mut place.block,
                "doc" => &mut place.page,
                _ => continue,
            };
            if slot.is_none() {
                *slot = Some(id);
            }
        }
    }
    // The outermost one: a frame's own web area (`about:srcdoc`) is never the route.
    let web = chain.iter().rev().find(|(_, role, _)| role == "AXWebArea");
    if let Some((web, _, _)) = web.filter(|_| !over()) {
        place.route = tree
            .url(web, "AXURL")
            .filter(|url| !crate::privacy::is_internal_url(url))
            .and_then(|url| crate::privacy::CleanUrl::new(&url));
    }
    if let Some(holder) = holder.filter(|_| !over()) {
        place.selected = crate::privacy::selected(tree, holder);
    }
    place.source = if place.id.is_some() {
        PlaceSource::Accessibility
    } else {
        PlaceSource::None
    };
    Some(place)
}

/// The element at a global point (physical pixels) from UI Automation, looking past Scrawl's own
/// windows. Blocking; call it off the main thread. UI Automation never reads a control's value,
/// and its strings come through `clip` (`crate::privacy`).
#[cfg(target_os = "windows")]
pub fn hit_test(x: f64, y: f64, _places: bool, deadline: Instant) -> Option<Hit> {
    crate::win::uia::hit_test(x, y, deadline.saturating_duration_since(Instant::now()))
}

/// `file:///Users/kit/src/main.rs` → `main.rs`. A URL's query and fragment are dropped first
/// (`page.html?token=…` → `page.html`).
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn document_name(url: &str) -> Option<String> {
    let url = url.split(['?', '#']).next().unwrap_or(url);
    let path = url.strip_prefix("file://").unwrap_or(url);
    let name = path.trim_end_matches('/').rsplit('/').next()?;
    let decoded = percent_decode(name);
    (!decoded.is_empty()).then_some(decoded)
}

pub(crate) fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Some(byte) = std::str::from_utf8(&bytes[i + 1..i + 3])
                .ok()
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
        {
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What a lookup was for, so its result can be put on the right click or stroke at finish.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Target {
    /// The click or drag that began at this capture time.
    Pointer(u64),
    /// The stroke that began at this capture time.
    Stroke(u64),
}

type Job = (u64, Target, Vec<(f64, f64)>);

/// One target's lookups so far.
#[derive(Debug, Default)]
pub struct Found {
    /// The results, in the order they came.
    hits: Vec<Hit>,
    /// Its points not looked up yet (late, failed or with no place read): one of them may name
    /// another block.
    left: usize,
}

/// What the prober keeps for one capture: each target's results. Only the prober's thread adds
/// to it, as each lookup ends.
pub type Hits = HashMap<Target, Found>;

/// Runs lookups for one capture at a time on a background thread and keeps their results until
/// the capture finishes.
pub struct Prober {
    jobs: flume::Sender<Job>,
    session: Arc<AtomicU64>,
    /// Whether this capture's lookups find places (the `place` experiment).
    places: Arc<AtomicBool>,
    pending: Arc<AtomicUsize>,
    hits: Arc<Mutex<Hits>>,
}

impl Prober {
    pub fn shared() -> &'static Prober {
        static PROBER: OnceLock<Prober> = OnceLock::new();
        PROBER.get_or_init(|| Prober::start(hit_test, Instant::now))
    }

    fn start(
        lookup: impl Fn(f64, f64, bool, Instant) -> Option<Hit> + Send + 'static,
        now: impl Fn() -> Instant + Send + 'static,
    ) -> Self {
        let (jobs, queue) = flume::unbounded::<Job>();
        let session = Arc::new(AtomicU64::new(0));
        let places = Arc::new(AtomicBool::new(false));
        let pending = Arc::new(AtomicUsize::new(0));
        let hits: Arc<Mutex<Hits>> = Arc::new(Mutex::new(HashMap::new()));
        let (worker_session, worker_places, worker_pending, worker_hits) = (
            Arc::clone(&session),
            Arc::clone(&places),
            Arc::clone(&pending),
            Arc::clone(&hits),
        );
        let _ = std::thread::Builder::new()
            .name("scrawl-ax".into())
            .spawn(move || {
                for (job_session, target, points) in queue {
                    // The results of the job's capture, or `None`: a capture that began
                    // meanwhile cleared them, and these lookups aren't its.
                    let results = || {
                        let hits = worker_hits
                            .lock()
                            .unwrap_or_else(std::sync::PoisonError::into_inner);
                        (job_session == worker_session.load(Ordering::Acquire)).then_some(hits)
                    };
                    let begun = results()
                        .map(|mut hits| hits.entry(target).or_default().left += points.len());
                    if begun.is_some() {
                        let places = worker_places.load(Ordering::Acquire);
                        probe_points(
                            &points,
                            &now,
                            &|x, y, deadline| lookup(x, y, places, deadline),
                            // Each result is there for `finish` as soon as its lookup ends.
                            // Once `finish` took the results, there is nothing to add to.
                            &mut |hit, in_time| {
                                if let Some(mut hits) = results()
                                    && let Some(found) = hits.get_mut(&target)
                                {
                                    found.hits.extend(hit);
                                    found.left -= usize::from(in_time);
                                }
                            },
                        );
                    }
                    worker_pending.fetch_sub(1, Ordering::AcqRel);
                }
            });
        Self {
            jobs,
            session,
            places,
            pending,
            hits,
        }
    }

    /// Forgets the last capture's results; lookups still queued for it are skipped. With
    /// `places`, this capture's lookups also find places.
    pub fn begin(&self, places: bool) {
        self.session.fetch_add(1, Ordering::AcqRel);
        self.places.store(places, Ordering::Release);
        self.hits
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
    }

    /// Whether this capture's lookups find places.
    pub fn places(&self) -> bool {
        self.places.load(Ordering::Acquire)
    }

    /// Looks up the elements at global top-left points for `target`, in the background, as one
    /// job. Each result lands when its lookup ends.
    pub fn probe(&self, target: Target, points: &[(f64, f64)]) {
        if points.is_empty() {
            return;
        }
        self.pending.fetch_add(1, Ordering::AcqRel);
        if self
            .jobs
            .send((
                self.session.load(Ordering::Acquire),
                target,
                points.to_vec(),
            ))
            .is_err()
        {
            self.pending.fetch_sub(1, Ordering::AcqRel);
        }
    }

    /// Waits briefly for running lookups, then takes this capture's results.
    pub fn finish(&self) -> Hits {
        let deadline = Instant::now() + DRAIN_WAIT;
        while self.pending.load(Ordering::Acquire) > 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        self.take()
    }

    /// This capture's results so far, those of a job still running included.
    fn take(&self) -> Hits {
        std::mem::take(
            &mut *self
                .hits
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
        )
    }
}

/// Puts lookup results on the clicks, drags and strokes they were for. A target's first result
/// names it (`label`, `on`). A stroke's place comes from all of its results (`mark_place`).
pub fn apply(
    hits: &Hits,
    events: &mut [crate::model::InteractionEvent],
    strokes: &mut [crate::model::Stroke],
) {
    use crate::model::InteractionEvent;
    let first = |target| hits.get(&target).and_then(|found| found.hits.first());
    for event in events.iter_mut() {
        match event {
            InteractionEvent::Click {
                t,
                label,
                role,
                place,
                ..
            } => {
                if let Some(hit) = first(Target::Pointer(*t)) {
                    *role = Some(hit.role.clone());
                    *label = hit.label_text().or(label.take());
                    place.clone_from(&hit.place);
                }
            }
            InteractionEvent::Drag { t, label, .. } => {
                if let Some(text) = first(Target::Pointer(*t)).and_then(Hit::on_text) {
                    *label = Some(text);
                }
            }
            _ => {}
        }
    }
    for stroke in strokes.iter_mut().filter(|s| !s.laser) {
        let Some(found) = hits.get(&Target::Stroke(stroke.t0)) else {
            continue;
        };
        if stroke.on.is_none()
            && let Some(text) = found.hits.first().and_then(Hit::on_text)
        {
            stroke.on = Some(text);
        }
        stroke.place = mark_place(found);
    }
}

/// The place of a mark from its results so far. `conflict`, with no id, when they name 2 or
/// more different blocks: no later result can undo that. Else `none`, with the app and route,
/// while a point is still not looked up: it may name another block. Else the first result with
/// the one block they agree on; else the first with an id; else the first.
fn mark_place(found: &Found) -> Option<Place> {
    let places: Vec<&Place> = found
        .hits
        .iter()
        .filter_map(|hit| hit.place.as_ref())
        .collect();
    let first = *places.first()?;
    let mut blocks: Vec<&str> = places.iter().filter_map(|p| p.block.as_deref()).collect();
    blocks.sort_unstable();
    blocks.dedup();
    if blocks.len() > 1 {
        let mut pages = places.iter().filter_map(|p| p.page.as_deref());
        let page = pages
            .next()
            .filter(|page| pages.all(|other| other == *page));
        return Some(Place {
            app: first.app.clone(),
            route: first.route.clone(),
            page: page.map(str::to_owned),
            source: PlaceSource::Conflict,
            ..Place::default()
        });
    }
    if found.left > 0 {
        return Some(Place {
            app: first.app.clone(),
            route: first.route.clone(),
            source: PlaceSource::None,
            ..Place::default()
        });
    }
    let chosen = places
        .iter()
        .find(|p| p.block.is_some())
        .or_else(|| places.iter().find(|p| p.id.is_some()))
        .unwrap_or(&first);
    Some((*chosen).clone())
}

/// Looks at each point in turn (`lookup`, which stops reading at the deadline it is given) and
/// hands each result to `land` as it comes, with whether the point was looked up. One point has
/// `LOOKUP_BUDGET` and always counts. A mark's points share `MARK_BUDGET`: a point looked up
/// late, not at all, or whose lookup failed (no hit, or no place read) is left (`Found::left`).
fn probe_points(
    points: &[(f64, f64)],
    now: &dyn Fn() -> Instant,
    lookup: &dyn Fn(f64, f64, Instant) -> Option<Hit>,
    land: &mut dyn FnMut(Option<Hit>, bool),
) {
    let mark = points.len() > 1;
    let deadline = now() + if mark { MARK_BUDGET } else { LOOKUP_BUDGET };
    for &(x, y) in points {
        if now() > deadline {
            break;
        }
        let hit = lookup(x, y, deadline);
        // A lookup that ran out of time stopped reading: the clock is past the deadline.
        let read = hit.as_ref().is_some_and(|hit| hit.place.is_some());
        land(hit, !mark || (now() <= deadline && read));
    }
}

/// Where to look for what a stroke marks: the middle of its box, or just above a flat stroke
/// (an underline sits under the thing it marks). A box mark always looks at its middle, as it
/// holds what it marks however flat it is. Global top-left points.
pub fn stroke_probe_point(
    stroke: &crate::model::Stroke,
    frame: crate::model::TargetFrame,
) -> Option<(f64, f64)> {
    let points = stroke.normalized_points();
    if points.is_empty() {
        return None;
    }
    let [x0, y0, x1, y1] = crate::sketch::bounds(&points);
    let (w, h) = (
        f64::from(x1 - x0) * frame.width,
        f64::from(y1 - y0) * frame.height,
    );
    let cx = frame.x + f64::from(x0 + x1) / 2.0 * frame.width;
    let top = frame.y + f64::from(y0) * frame.height;
    if !stroke.boxed && h < 24.0 && w > 3.0 * h {
        Some((cx, top - 8.0))
    } else {
        Some((cx, top + h / 2.0))
    }
}

/// Where to look for what a mark is on when it finds places: `stroke_probe_point` first, then
/// the points a quarter and three quarters along its path, each moved halfway to the middle of
/// its box (or, for an underline, to just above it), so a circle's ring stays on what it
/// circles. At most `MAX_PROBES`, no point twice.
pub fn stroke_probe_points(
    stroke: &crate::model::Stroke,
    frame: crate::model::TargetFrame,
) -> Vec<(f64, f64)> {
    let Some(first) = stroke_probe_point(stroke, frame) else {
        return Vec::new();
    };
    let points = stroke.normalized_points();
    let [x0, y0, x1, y1] = crate::sketch::bounds(&points);
    let flat = {
        let (w, h) = (
            f64::from(x1 - x0) * frame.width,
            f64::from(y1 - y0) * frame.height,
        );
        !stroke.boxed && h < 24.0 && w > 3.0 * h
    };
    let (cx, cy) = first;
    let mut out = vec![first];
    for quarter in [1, 3] {
        let [px, py] = points[points.len() * quarter / 4];
        let x = frame.x + f64::from(px) * frame.width;
        let y = frame.y + f64::from(py) * frame.height;
        let point = if flat {
            (x, cy)
        } else {
            ((x + cx) / 2.0, (y + cy) / 2.0)
        };
        let seen = out
            .iter()
            .any(|&(ox, oy): &(f64, f64)| (ox - point.0).abs() < 1.0 && (oy - point.1).abs() < 1.0);
        if !seen && out.len() < MAX_PROBES {
            out.push(point);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::*;
    use crate::privacy::fake::FakeTree;

    #[test]
    fn labels_are_one_short_line_and_name_the_element() {
        assert_eq!(clip("  New\n  Tab "), Some("New Tab".into()));
        assert_eq!(clip("   "), None);
        let long = "x".repeat(200);
        let clipped = clip(&long).unwrap();
        assert_eq!(clipped.chars().count(), MAX_CHARS);
        assert!(clipped.ends_with('…'));

        let hit = Hit {
            role: "button".into(),
            label: Some("New Tab".into()),
            identifier: Some("tab-new".into()),
            document: Some("main.rs".into()),
            place: None,
        };
        assert_eq!(
            hit.label_text().as_deref(),
            Some("“New Tab” #tab-new in main.rs")
        );
        assert_eq!(
            hit.on_text().as_deref(),
            Some("button “New Tab” #tab-new in main.rs")
        );
        let bare = Hit {
            role: "group".into(),
            ..Hit::default()
        };
        assert_eq!(bare.label_text(), None);
        assert_eq!(bare.on_text(), None, "a role alone names nothing");
        assert_eq!(
            document_name("file:///Users/k/My%20Notes.md").as_deref(),
            Some("My Notes.md")
        );
    }

    const MARKER: &str = "SECRET-MARKER";

    /// A browser window on a page whose URL, title and field all hold a marker:
    /// window › web area › (button › its text, text field › its typed text, a paragraph).
    struct Page {
        tree: FakeTree,
        button_text: usize,
        field: usize,
        typed: usize,
        paragraph: usize,
    }

    fn page() -> Page {
        let mut tree = FakeTree::default();
        let window = tree.add(
            None,
            &[
                ("AXRole", "AXWindow"),
                (
                    "AXTitle",
                    "Fixture file:///f/appshot-secret.html?token=SECRET-MARKER-URL",
                ),
                (
                    "AXDocument",
                    "file:///f/appshot-secret.html?token=SECRET-MARKER-URL#SECRET-MARKER-FRAG",
                ),
            ],
        );
        let web = tree.add(Some(window), &[("AXRole", "AXWebArea")]);
        let button = tree.add(
            Some(web),
            &[
                ("AXRole", "AXButton"),
                ("AXRoleDescription", "button"),
                ("AXTitle", "Save"),
                ("AXDOMIdentifier", "save"),
            ],
        );
        let button_text = tree.add(
            Some(button),
            &[("AXRole", "AXStaticText"), ("AXValue", "Save")],
        );
        let field = tree.add(
            Some(web),
            &[
                ("AXRole", "AXTextField"),
                ("AXRoleDescription", "text field"),
                ("AXDescription", "Name"),
                ("AXValue", "SECRET-MARKER-INPUT"),
            ],
        );
        let group = tree.add(Some(field), &[("AXRole", "AXGroup")]);
        let typed = tree.add(
            Some(group),
            &[
                ("AXRole", "AXStaticText"),
                ("AXTitle", "SECRET-MARKER-INPUT"),
                ("AXValue", "SECRET-MARKER-INPUT"),
            ],
        );
        let paragraph = tree.add(
            Some(web),
            &[
                ("AXRole", "AXStaticText"),
                (
                    "AXValue",
                    "Reset at https://a.dev/reset?token=SECRET-MARKER-URL today",
                ),
            ],
        );
        Page {
            tree,
            button_text,
            field,
            typed,
            paragraph,
        }
    }

    fn never() -> bool {
        false
    }

    /// `element` under the point, in process 1 of `bundle_id`.
    fn at(element: usize, bundle_id: Option<&str>) -> At<usize> {
        At {
            element,
            pid: Some(1),
            bundle_id: bundle_id.map(str::to_owned),
        }
    }

    #[test]
    fn privacy_a_lookup_names_the_input_and_never_reads_what_was_typed() {
        let page = page();
        for element in [page.typed, page.field] {
            let hit = lookup(&page.tree, element, Some("com.apple.Safari"), &never).unwrap();
            assert_eq!(hit.role, "text field");
            assert_eq!(hit.label.as_deref(), Some("Name"));
            assert!(!format!("{hit:?}").contains(MARKER), "{hit:?}");
        }
        assert!(!page.tree.was_read(page.field, "AXValue"));
        for attribute in ["AXValue", "AXTitle", "AXDescription", "AXPlaceholderValue"] {
            assert!(
                !page.tree.was_read(page.typed, attribute),
                "{attribute} of the text inside a field is that field's value"
            );
        }
    }

    #[test]
    fn privacy_a_lookup_keeps_no_url_query_in_a_label_or_a_document() {
        let page = page();
        let hit = lookup(&page.tree, page.paragraph, None, &never).unwrap();
        assert_eq!(
            hit.label.as_deref(),
            Some("Reset at https://a.dev/reset today")
        );
        assert_eq!(hit.document.as_deref(), Some("appshot-secret.html"));
        let hit = lookup(&page.tree, page.button_text, None, &never).unwrap();
        assert_eq!(
            hit.on_text().as_deref(),
            Some("button “Save” #save in appshot-secret.html"),
            "a button's text names the button"
        );
        assert!(!format!("{hit:?}").contains(MARKER));
        assert_eq!(
            document_name("https://a.dev/x/page.html?token=SECRET-MARKER-URL#frag").as_deref(),
            Some("page.html")
        );
    }

    #[test]
    fn privacy_a_lookup_in_a_password_manager_keeps_only_the_role() {
        let page = page();
        for id in crate::privacy::SENSITIVE_APPS {
            let hit = lookup(&page.tree, page.paragraph, Some(id), &never).unwrap();
            assert_eq!(
                hit,
                Hit {
                    role: "static text".into(),
                    ..Hit::default()
                }
            );
        }
        assert!(!page.tree.was_read(page.paragraph, "AXValue"));
    }

    #[test]
    fn privacy_a_lookup_that_cannot_reach_the_window_keeps_only_the_role() {
        // The text's ancestors can't be read in time, so an input may be among them.
        let page = page();
        let calls = std::cell::Cell::new(0);
        let over = || {
            calls.set(calls.get() + 1);
            calls.get() > 1
        };
        let hit = lookup(&page.tree, page.typed, None, &over).unwrap();
        assert_eq!(hit.label, None);
        assert!(!format!("{hit:?}").contains(MARKER));
        assert!(!page.tree.was_read(page.typed, "AXValue"));
        // An element with no window above it is the same.
        let mut tree = FakeTree::default();
        let orphan = tree.add(
            None,
            &[
                ("AXRole", "AXStaticText"),
                ("AXValue", "SECRET-MARKER-INPUT"),
            ],
        );
        let hit = lookup(&tree, orphan, None, &never).unwrap();
        assert_eq!(hit.label, None);
        assert!(!tree.was_read(orphan, "AXValue"));
    }

    #[test]
    fn privacy_a_click_and_a_mark_on_typed_text_store_no_typed_text() {
        let page = page();
        let mut hits = HashMap::new();
        for target in [Target::Pointer(100), Target::Stroke(500)] {
            hits.insert(
                target,
                found(vec![lookup(&page.tree, page.typed, None, &never).unwrap()]),
            );
        }
        let mut events = vec![InteractionEvent::Click {
            t: 100,
            x: 0.1,
            y: 0.1,
            button: None,
            label: None,
            role: None,
            place: None,
        }];
        let mut strokes = vec![Stroke {
            t0: 500,
            t1: 510,
            fw: 100,
            fh: 100,
            on: None,
            pin: None,
            laser: false,
            boxed: false,
            place: None,
            pts: vec![0, 0, 0],
        }];
        apply(&hits, &mut events, &mut strokes);
        let stored = format!(
            "{} {}",
            serde_json::to_string(&events).unwrap(),
            serde_json::to_string(&strokes).unwrap()
        );
        assert!(!stored.contains(MARKER), "{stored}");
        assert!(stored.contains("text field"), "{stored}");
        assert_eq!(
            strokes[0].on.as_deref(),
            Some("text field “Name” in appshot-secret.html")
        );
    }

    /// The results of a target whose points were all looked up in time.
    fn found(hits: Vec<Hit>) -> Found {
        Found { hits, left: 0 }
    }

    #[test]
    fn results_land_on_the_click_or_stroke_they_were_for() {
        let mut hits = HashMap::new();
        hits.insert(
            Target::Pointer(100),
            found(vec![Hit {
                role: "button".into(),
                label: Some("Area".into()),
                ..Hit::default()
            }]),
        );
        hits.insert(
            Target::Stroke(500),
            found(vec![Hit {
                role: "tab".into(),
                label: Some("Window".into()),
                ..Hit::default()
            }]),
        );
        let mut events = vec![
            InteractionEvent::Click {
                t: 100,
                x: 0.1,
                y: 0.1,
                button: None,
                label: None,
                role: None,
                place: None,
            },
            InteractionEvent::Click {
                t: 200,
                x: 0.1,
                y: 0.1,
                button: None,
                label: None,
                role: None,
                place: None,
            },
        ];
        let stroke = |t0| Stroke {
            t0,
            t1: t0 + 10,
            fw: 100,
            fh: 100,
            on: None,
            pin: None,
            laser: false,
            boxed: false,
            place: None,
            pts: vec![0, 0, 0],
        };
        let mut strokes = vec![stroke(500), stroke(600)];
        apply(&hits, &mut events, &mut strokes);
        assert!(
            matches!(&events[0], InteractionEvent::Click { label: Some(l), role: Some(r), .. } if l == "“Area”" && r == "button")
        );
        assert!(matches!(
            &events[1],
            InteractionEvent::Click {
                label: None,
                role: None,
                ..
            }
        ));
        assert_eq!(strokes[0].on.as_deref(), Some("tab “Window”"));
        assert_eq!(strokes[1].on, None);
    }

    #[test]
    fn the_prober_keeps_only_this_captures_results() {
        fn fake(x: f64, _y: f64, _places: bool, _deadline: Instant) -> Option<Hit> {
            (x > 0.0).then(|| Hit {
                role: "button".into(),
                label: Some(format!("{x}")),
                ..Hit::default()
            })
        }
        let prober = Prober::start(fake, Instant::now);
        prober.begin(false);
        prober.probe(Target::Pointer(1), &[(5.0, 0.0)]);
        prober.probe(Target::Pointer(2), &[(-1.0, 0.0)]);
        let hits = prober.finish();
        assert_eq!(
            hits[&Target::Pointer(1)].hits[0].label.as_deref(),
            Some("5")
        );
        assert!(hits[&Target::Pointer(2)].hits.is_empty());
        prober.begin(false);
        assert!(prober.finish().is_empty());
    }

    #[test]
    fn underlines_are_probed_just_above() {
        let frame = TargetFrame {
            x: 100.0,
            y: 50.0,
            width: 1000.0,
            height: 1000.0,
            scale: 2.0,
        };
        let flat = Stroke {
            t0: 0,
            t1: 10,
            fw: 1000,
            fh: 1000,
            on: None,
            pin: None,
            laser: false,
            boxed: false,
            place: None,
            pts: vec![1000, 5000, 0, 3000, 5050, 5],
        };
        let (x, y) = stroke_probe_point(&flat, frame).unwrap();
        assert!(
            (x - 300.0).abs() < 0.5 && (y - 542.0).abs() < 0.5,
            "{x} {y}"
        );
        let circle = Stroke {
            pts: vec![1000, 1000, 0, 3000, 3000, 5],
            ..flat.clone()
        };
        let (x, y) = stroke_probe_point(&circle, frame).unwrap();
        assert!(
            (x - 300.0).abs() < 0.5 && (y - 250.0).abs() < 0.5,
            "{x} {y}"
        );
        // A box as flat as the underline holds what it marks: every probe is inside it.
        let boxed = Stroke {
            boxed: true,
            ..flat
        };
        let points = stroke_probe_points(&boxed, frame);
        assert_eq!(points.len(), 3);
        for (x, y) in points {
            assert!(
                (200.0..=400.0).contains(&x) && (550.0..=555.0).contains(&y),
                "{x} {y}"
            );
        }
    }

    #[test]
    fn privacy_an_identifier_keeps_200_characters_and_a_label_its_old_limit() {
        let id: String = (0..103).map(|i| b"aB3-xQ9_k"[i % 9] as char).collect();
        let label = "word ".repeat(30);
        let mut tree = FakeTree::default();
        let window = tree.add(None, &[("AXRole", "AXWindow")]);
        let button = tree.add(
            Some(window),
            &[
                ("AXRole", "AXButton"),
                ("AXTitle", &label),
                ("AXDOMIdentifier", &id),
            ],
        );
        let hit = lookup(&tree, button, None, &never).unwrap();
        assert_eq!(hit.identifier.as_deref(), Some(id.as_str()));
        assert_eq!(hit.label.unwrap().chars().count(), MAX_CHARS);
    }

    /// A docs page in an Electron window:
    /// window › web area (the page) › main › doc:p1 › block:outer › block:intro › text, and in
    /// doc:p1 also block:html › frame web area (`about:srcdoc`) › options opt:a and opt:b.
    struct Docs {
        tree: FakeTree,
        text: usize,
        web: usize,
        option_a: usize,
        option_b: usize,
        library: usize,
    }

    fn docs() -> Docs {
        let mut tree = FakeTree::default();
        let window = tree.add(None, &[("AXRole", "AXWindow")]);
        let web = tree.add(
            Some(window),
            &[
                ("AXRole", "AXWebArea"),
                (
                    "AXURL",
                    "https://docs.dev/docs/page-1?token=SECRET-MARKER-URL#part",
                ),
            ],
        );
        let main = tree.add(
            Some(web),
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "host")],
        );
        let doc = tree.add(
            Some(main),
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "doc:p1")],
        );
        let outer = tree.add(
            Some(doc),
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "block:outer")],
        );
        let intro = tree.add(
            Some(outer),
            &[
                ("AXRole", "AXGroup"),
                ("AXDOMIdentifier", "block:intro"),
                ("AXSelected", "false"),
            ],
        );
        let text = tree.add(
            Some(intro),
            &[("AXRole", "AXStaticText"), ("AXValue", "Intro text")],
        );
        let html = tree.add(
            Some(doc),
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "block:html")],
        );
        let frame = tree.add(
            Some(html),
            &[("AXRole", "AXWebArea"), ("AXURL", "about:srcdoc")],
        );
        let option = |tree: &mut FakeTree, id, selected| {
            tree.add(
                Some(frame),
                &[
                    ("AXRole", "AXStaticText"),
                    ("AXDOMIdentifier", id),
                    ("AXSelected", selected),
                    ("AXValue", "Choice"),
                ],
            )
        };
        let option_a = option(&mut tree, "opt:a", "true");
        let option_b = option(&mut tree, "opt:b", "false");
        let library = tree.add(
            Some(intro),
            &[("AXRole", "AXButton"), ("AXDOMIdentifier", ":r1:")],
        );
        Docs {
            tree,
            text,
            web,
            option_a,
            option_b,
            library,
        }
    }

    const APP: &str = "com.example.docs";

    /// A lookup with places on, no retry.
    fn place_at(tree: &FakeTree, element: usize, bundle_id: Option<&str>) -> Option<Place> {
        lookup_point(tree, at(element, bundle_id), &|| None, true, &never, &|| {})
            .and_then(|hit| hit.place)
    }

    #[test]
    fn place_the_climb_finds_id_block_page_and_route() {
        let docs = docs();
        let place = place_at(&docs.tree, docs.text, Some(APP)).unwrap();
        assert_eq!(
            place,
            Place {
                app: Some(APP.into()),
                route: Some("https://docs.dev/docs/page-1".into()),
                page: Some("doc:p1".into()),
                id: Some("block:intro".into()),
                block: Some("block:intro".into()),
                selected: Some(false),
                source: PlaceSource::Accessibility,
            }
        );
        assert!(!format!("{place:?}").contains(MARKER));
    }

    #[test]
    fn place_ids_have_the_kind_value_shape_and_library_ids_do_not() {
        for id in ["block:intro", "doc:p1", "opt:a", "my-kind2:x y", "tab:a:b"] {
            assert!(is_place_id(id), "{id}");
        }
        for id in [
            ":r1:",
            "radix-:r1:",
            "host",
            "block:",
            "Block:x",
            "1x:y",
            "a--b:c",
            "-a:b",
        ] {
            assert!(!is_place_id(id), "{id}");
        }
        // A library id on the button is skipped: its block names it.
        let docs = docs();
        let place = place_at(&docs.tree, docs.library, Some(APP)).unwrap();
        assert_eq!(place.id.as_deref(), Some("block:intro"));
    }

    #[test]
    fn place_the_nearest_block_wins_over_an_outer_one() {
        let docs = docs();
        let place = place_at(&docs.tree, docs.text, Some(APP)).unwrap();
        assert_eq!(place.block.as_deref(), Some("block:intro"));
        assert!(
            !docs.tree.was_read(docs.web, "AXDOMIdentifier"),
            "the climb stops once it has id, block and page"
        );
    }

    #[test]
    fn place_an_option_in_a_block_names_the_option_its_block_and_its_state() {
        let docs = docs();
        for (option, selected) in [(docs.option_a, true), (docs.option_b, false)] {
            let place = place_at(&docs.tree, option, Some(APP)).unwrap();
            let id = if selected { "opt:a" } else { "opt:b" };
            assert_eq!(place.id.as_deref(), Some(id));
            assert_eq!(place.block.as_deref(), Some("block:html"));
            assert_eq!(place.page.as_deref(), Some("doc:p1"));
            assert_eq!(place.selected, Some(selected));
            assert_eq!(
                place.route.as_deref(),
                Some("https://docs.dev/docs/page-1"),
                "the outermost web area, never the frame's about:srcdoc"
            );
        }
        // A missing AXSelected stays absent.
        let mut tree = FakeTree::default();
        let window = tree.add(None, &[("AXRole", "AXWindow")]);
        let tab = tree.add(
            Some(window),
            &[("AXRole", "AXGroup"), ("AXIdentifier", "tab:files")],
        );
        let place = place_at(&tree, tab, None).unwrap();
        assert_eq!(
            (place.id.as_deref(), place.selected),
            (Some("tab:files"), None)
        );
        assert_eq!((place.route, place.app), (None, None));
    }

    #[test]
    fn privacy_a_place_reads_selected_as_a_boolean_and_no_text_for_it() {
        let docs = docs();
        let off = lookup(&docs.tree, docs.option_a, Some(APP), &never).unwrap();
        let before: Vec<(usize, &str)> = docs.tree.reads.borrow_mut().drain(..).collect();
        let on = place_at(&docs.tree, docs.option_a, Some(APP)).unwrap();
        let after: Vec<(usize, &str)> = docs.tree.reads.borrow().clone();
        assert_eq!(on.selected, Some(true));
        assert!(docs.tree.was_read(docs.option_a, "bool:AXSelected"));
        assert!(
            !docs.tree.was_read(docs.option_a, "AXSelected"),
            "AXSelected is never read as text"
        );
        // The place adds only id and address reads to what the lookup reads anyway.
        for read in after.iter().filter(|read| !before.contains(read)) {
            assert!(
                matches!(
                    read.1,
                    "AXIdentifier" | "AXDOMIdentifier" | "AXURL" | "bool:AXSelected"
                ),
                "{read:?}"
            );
        }
        assert_eq!(
            after.iter().filter(|r| r.1 == "bool:AXSelected").count(),
            1,
            "only the element that carries the id"
        );
        assert_eq!(off.place, None, "no place unless asked");
    }

    #[test]
    fn privacy_a_sensitive_app_gives_no_place() {
        let (docs, editor) = (docs(), editor());
        for id in crate::privacy::SENSITIVE_APPS {
            assert_eq!(place_at(&docs.tree, docs.text, Some(id)), None);
            assert_eq!(place_at(&editor.tree, editor.text, Some(id)), None);
        }
        for read in docs
            .tree
            .reads
            .borrow()
            .iter()
            .chain(editor.tree.reads.borrow().iter())
        {
            assert!(
                matches!(read.1, "AXRole" | "AXSubrole" | "AXParent"),
                "{read:?}"
            );
        }
    }

    /// A docs page whose editor is `contenteditable` (Accessibility reads it as a text area):
    /// window › web area › doc:p1 › editor (text area) › block:intro › text, and in the editor
    /// also comment-body › text and block:html › frame web area › option opt:a; beside the
    /// editor, block:login › password field › text.
    struct Editor {
        tree: FakeTree,
        editor: usize,
        text: usize,
        option: usize,
        comment: usize,
        secure: usize,
        under_secure: usize,
    }

    fn editor() -> Editor {
        let mut tree = FakeTree::default();
        let window = tree.add(None, &[("AXRole", "AXWindow")]);
        let web = tree.add(
            Some(window),
            &[
                ("AXRole", "AXWebArea"),
                (
                    "AXURL",
                    "https://docs.dev/docs/page-1?token=SECRET-MARKER-URL",
                ),
            ],
        );
        let page = tree.add(
            Some(web),
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "doc:p1")],
        );
        let editor = tree.add(
            Some(page),
            &[
                ("AXRole", "AXTextArea"),
                ("AXDescription", "Page editor"),
                ("AXDOMIdentifier", "editor-root"),
                ("AXValue", "SECRET-MARKER-TYPED"),
            ],
        );
        // Whatever an element in the editor holds is what the user typed.
        let typed = [
            ("AXTitle", "SECRET-MARKER-TITLE"),
            ("AXDescription", "SECRET-MARKER-DESCRIPTION"),
            ("AXValue", "SECRET-MARKER-TYPED"),
            ("AXPlaceholderValue", "SECRET-MARKER-PLACEHOLDER"),
            ("AXRoleDescription", "SECRET-MARKER-ROLE"),
        ];
        let add = |tree: &mut FakeTree, parent, own: &[(&'static str, &str)]| {
            let all: Vec<(&'static str, &str)> = own.iter().chain(&typed).copied().collect();
            tree.add(Some(parent), &all)
        };
        let block = add(
            &mut tree,
            editor,
            &[
                ("AXRole", "AXGroup"),
                ("AXDOMIdentifier", "block:intro"),
                ("AXSelected", "false"),
            ],
        );
        let text = add(&mut tree, block, &[("AXRole", "AXStaticText")]);
        let comment_body = add(
            &mut tree,
            editor,
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "comment-body")],
        );
        let comment = add(
            &mut tree,
            comment_body,
            &[("AXRole", "AXStaticText"), ("AXIdentifier", "comment-text")],
        );
        let html = add(
            &mut tree,
            editor,
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "block:html")],
        );
        let frame = add(
            &mut tree,
            html,
            &[("AXRole", "AXWebArea"), ("AXURL", "about:srcdoc")],
        );
        let option = add(
            &mut tree,
            frame,
            &[
                ("AXRole", "AXStaticText"),
                ("AXDOMIdentifier", "opt:a"),
                ("AXSelected", "true"),
            ],
        );
        let login = tree.add(
            Some(page),
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "block:login")],
        );
        let secure = tree.add(
            Some(login),
            &[
                ("AXRole", "AXTextField"),
                ("AXSubrole", "AXSecureTextField"),
                ("AXDOMIdentifier", "field:password"),
            ],
        );
        let under_secure = add(
            &mut tree,
            secure,
            &[
                ("AXRole", "AXStaticText"),
                ("AXDOMIdentifier", "block:typed"),
            ],
        );
        Editor {
            tree,
            editor,
            text,
            option,
            comment,
            secure,
            under_secure,
        }
    }

    /// Asserts that `element` and each of its parents up to `editor` were asked only for their
    /// role, parent, ids and `AXSelected` as a boolean.
    fn only_ids_read_under(tree: &FakeTree, editor: usize, element: usize) {
        let mut at = Some(element);
        while let Some(e) = at.filter(|&e| e != editor) {
            for read in tree.reads.borrow().iter().filter(|read| read.0 == e) {
                assert!(
                    matches!(
                        read.1,
                        "AXRole"
                            | "AXSubrole"
                            | "AXParent"
                            | "AXIdentifier"
                            | "AXDOMIdentifier"
                            | "bool:AXSelected"
                    ),
                    "{read:?}"
                );
            }
            at = crate::privacy::Tree::element(tree, &e, "AXParent");
        }
    }

    #[test]
    fn privacy_in_or_under_an_input_a_place_reads_only_place_ids_and_the_hit_stays_the_inputs() {
        let e = editor();
        for element in [e.text, e.option, e.comment, e.editor] {
            let off = lookup(&e.tree, element, Some(APP), &never).unwrap();
            let on = lookup_point(
                &e.tree,
                at(element, Some(APP)),
                &|| None,
                true,
                &never,
                &|| {},
            )
            .unwrap();
            assert!(on.place.is_some(), "an editor gives a place");
            assert_eq!(
                Hit {
                    place: None,
                    ..on.clone()
                },
                off,
                "label and on stay the input's"
            );
            assert_eq!(on.label.as_deref(), Some("Page editor"));
            assert!(!format!("{on:?}").contains(MARKER), "{on:?}");
            only_ids_read_under(&e.tree, e.editor, element);
        }
    }

    #[test]
    fn privacy_a_block_inside_an_editor_gives_block_page_id_and_route() {
        let e = editor();
        assert_eq!(
            place_at(&e.tree, e.text, Some(APP)),
            Some(Place {
                app: Some(APP.into()),
                route: Some("https://docs.dev/docs/page-1".into()),
                page: Some("doc:p1".into()),
                id: Some("block:intro".into()),
                block: Some("block:intro".into()),
                selected: Some(false),
                source: PlaceSource::Accessibility,
            })
        );
    }

    #[test]
    fn privacy_an_option_in_an_html_block_inside_an_editor_gives_id_block_and_selected() {
        let e = editor();
        let place = place_at(&e.tree, e.option, Some(APP)).unwrap();
        assert_eq!(
            (
                place.id.as_deref(),
                place.block.as_deref(),
                place.selected,
                place.route.as_deref()
            ),
            (
                Some("opt:a"),
                Some("block:html"),
                Some(true),
                Some("https://docs.dev/docs/page-1")
            )
        );
    }

    #[test]
    fn privacy_an_id_inside_an_editor_that_is_not_a_place_id_is_not_kept() {
        let e = editor();
        let hit = lookup_point(
            &e.tree,
            at(e.comment, Some(APP)),
            &|| None,
            true,
            &never,
            &|| {},
        )
        .unwrap();
        let place = hit.place.clone().unwrap();
        assert_eq!(
            (place.id.as_deref(), place.block.as_deref()),
            (Some("doc:p1"), None)
        );
        for id in ["comment-text", "comment-body", "editor-root"] {
            assert!(!format!("{place:?}").contains(id), "{id}");
        }
        assert!(!format!("{hit:?}").contains("comment-"));
    }

    #[test]
    fn privacy_an_element_in_or_under_a_secure_field_gives_no_place() {
        let e = editor();
        for element in [e.under_secure, e.secure] {
            let hit = lookup_point(
                &e.tree,
                at(element, Some(APP)),
                &|| None,
                true,
                &never,
                &|| {},
            )
            .unwrap();
            assert_eq!(hit.place, None);
            assert!(!format!("{hit:?}").contains("block:"), "{hit:?}");
        }
        for attribute in [
            "AXIdentifier",
            "AXDOMIdentifier",
            "bool:AXSelected",
            "AXValue",
        ] {
            assert!(!e.tree.was_read(e.under_secure, attribute), "{attribute}");
        }
    }

    #[test]
    fn place_a_bare_web_area_is_looked_up_once_more() {
        let docs = docs();
        let waits = std::cell::Cell::new(0);
        let wait = || waits.set(waits.get() + 1);
        // Just after a page change only the web area answers; a moment later the block does.
        let hit = lookup_point(
            &docs.tree,
            at(docs.web, Some(APP)),
            &|| Some(at(docs.text, Some(APP))),
            true,
            &never,
            &wait,
        )
        .unwrap();
        assert_eq!(waits.get(), 1);
        assert_eq!(hit.place.unwrap().id.as_deref(), Some("block:intro"));
        // A lookup that found an id, or with places off, never waits.
        for places in [true, false] {
            lookup_point(
                &docs.tree,
                at(docs.text, Some(APP)),
                &|| None,
                places,
                &never,
                &wait,
            );
        }
        lookup_point(
            &docs.tree,
            at(docs.web, None),
            &|| Some(at(docs.text, None)),
            false,
            &never,
            &wait,
        );
        assert_eq!(waits.get(), 1);
        // The retry keeps the first result when the second finds nothing more.
        let hit = lookup_point(
            &docs.tree,
            at(docs.web, Some(APP)),
            &|| Some(at(docs.web, Some(APP))),
            true,
            &never,
            &wait,
        )
        .unwrap();
        assert_eq!(waits.get(), 2);
        assert_eq!(hit.place.unwrap().source, PlaceSource::None);
    }

    #[test]
    fn place_an_app_whose_tree_is_not_awake_gives_source_none_and_no_id() {
        // An Electron window that no app shot woke: no web content under it. The lookup
        // reads the tree as it is, and the point lands on the window.
        let mut tree = FakeTree::default();
        let window = tree.add(None, &[("AXRole", "AXWindow")]);
        let place = lookup_point(
            &tree,
            at(window, Some(APP)),
            &|| Some(at(window, Some(APP))),
            true,
            &never,
            &|| {},
        )
        .unwrap()
        .place
        .unwrap();
        assert_eq!(place.source, PlaceSource::None);
        assert_eq!((place.id, place.block, place.page), (None, None, None));
    }

    #[test]
    fn place_a_retry_that_hits_another_process_is_dropped() {
        let docs = docs();
        // The bare web area of process 1; by the retry another window is under the point.
        let hit = lookup_point(
            &docs.tree,
            at(docs.web, Some(APP)),
            &|| {
                Some(At {
                    pid: Some(2),
                    ..at(docs.text, Some(APP))
                })
            },
            true,
            &never,
            &|| {},
        )
        .unwrap();
        assert_eq!(hit.place.unwrap().source, PlaceSource::None);
        assert!(!docs.tree.was_read(docs.text, "AXRole"), "never read");
    }

    #[test]
    fn privacy_a_retry_that_hits_a_password_manager_gives_nothing() {
        let docs = docs();
        let manager = Some(crate::privacy::SENSITIVE_APPS[0]);
        // The retry reads what is under the point now, with the rules of the app it hit.
        let hit = lookup_point(
            &docs.tree,
            at(docs.web, Some(APP)),
            &|| Some(at(docs.text, manager)),
            true,
            &never,
            &|| {},
        )
        .unwrap();
        assert_eq!(hit.place.unwrap().source, PlaceSource::None);
        for attribute in ["AXIdentifier", "AXDOMIdentifier", "AXValue", "AXTitle"] {
            assert!(!docs.tree.was_read(docs.text, attribute), "{attribute}");
        }
    }

    fn placed(block: Option<&str>, id: Option<&str>) -> Hit {
        Hit {
            role: "group".into(),
            place: Some(Place {
                app: Some(APP.into()),
                route: Some("https://docs.dev/docs/page-1".into()),
                page: Some("doc:p1".into()),
                id: id.or(block).map(str::to_owned),
                block: block.map(str::to_owned),
                selected: None,
                source: if id.or(block).is_some() {
                    PlaceSource::Accessibility
                } else {
                    PlaceSource::None
                },
            }),
            ..Hit::default()
        }
    }

    fn pin_and_mark() -> Vec<Stroke> {
        let stroke = |t0, pin| Stroke {
            t0,
            t1: t0 + 10,
            fw: 100,
            fh: 100,
            on: None,
            pin,
            laser: false,
            boxed: false,
            place: None,
            pts: vec![0, 0, 0],
        };
        vec![stroke(500, Some(1)), stroke(600, None), stroke(700, None)]
    }

    #[test]
    fn place_a_pin_and_a_click_get_a_place() {
        let mut hits = Hits::new();
        hits.insert(
            Target::Stroke(500),
            found(vec![placed(Some("block:intro"), None)]),
        );
        hits.insert(
            Target::Pointer(100),
            found(vec![placed(Some("block:html"), Some("opt:a"))]),
        );
        let mut events = vec![InteractionEvent::Click {
            t: 100,
            x: 0.1,
            y: 0.1,
            button: None,
            label: None,
            role: None,
            place: None,
        }];
        let mut strokes = pin_and_mark();
        apply(&hits, &mut events, &mut strokes);
        assert_eq!(
            strokes[0].place.as_ref().unwrap().block.as_deref(),
            Some("block:intro")
        );
        assert!(
            matches!(&events[0], InteractionEvent::Click { place: Some(p), .. }
            if p.id.as_deref() == Some("opt:a"))
        );
    }

    #[test]
    fn place_a_stroke_over_2_blocks_is_a_conflict_and_over_1_block_and_space_is_that_block() {
        let mut hits = Hits::new();
        hits.insert(
            Target::Stroke(600),
            found(vec![
                placed(Some("block:a"), None),
                placed(None, None),
                placed(Some("block:b"), None),
            ]),
        );
        hits.insert(
            Target::Stroke(700),
            found(vec![
                placed(None, None),
                placed(Some("block:a"), Some("opt:x")),
                placed(None, None),
                placed(Some("block:a"), None),
            ]),
        );
        let mut strokes = pin_and_mark();
        apply(&hits, &mut Vec::new(), &mut strokes);
        assert_eq!(
            strokes[1].place,
            Some(Place {
                app: Some(APP.into()),
                route: Some("https://docs.dev/docs/page-1".into()),
                page: Some("doc:p1".into()),
                source: PlaceSource::Conflict,
                ..Place::default()
            })
        );
        let place = strokes[2].place.as_ref().unwrap();
        assert_eq!(place.source, PlaceSource::Accessibility);
        assert_eq!(
            (place.id.as_deref(), place.block.as_deref()),
            (Some("opt:x"), Some("block:a"))
        );
    }

    #[test]
    fn place_a_mark_whose_lookups_ran_out_of_time_claims_no_block() {
        use std::cell::Cell;
        // A fake clock: each lookup takes `step`. A mark has `MARK_BUDGET` (300 ms).
        assert!(
            MARK_BUDGET < DRAIN_WAIT,
            "a mark's lookups end before finish stops waiting"
        );
        let start = Instant::now();
        let (ticks, step) = (Cell::new(0_u32), Cell::new(Duration::ZERO));
        let probe = |blocks: [Option<&str>; 3], ms: u64| {
            ticks.set(0);
            step.set(Duration::from_millis(ms));
            let mut found = Found {
                hits: Vec::new(),
                left: 3,
            };
            probe_points(
                &[(0.0, 0.0), (1.0, 0.0), (2.0, 0.0)],
                &|| start + step.get() * ticks.get(),
                &|x, _, _| {
                    ticks.set(ticks.get() + 1);
                    Some(placed(blocks[x as usize], None))
                },
                &mut |hit, in_time| {
                    found.hits.extend(hit);
                    found.left -= usize::from(in_time);
                },
            );
            (ticks.get(), mark_place(&found).unwrap())
        };
        // All 3 in time (180 ms): the block they agree on.
        let (read, place) = probe([Some("block:a"), None, Some("block:a")], 60);
        assert_eq!((read, place.block.as_deref()), (3, Some("block:a")));
        // 2 lookups take the whole budget (320 ms): the 3rd point, never read, may be another
        // block.
        let cut = |blocks| {
            let (read, place) = probe(blocks, 160);
            assert_eq!(read, 2, "the 3rd point is never read");
            place
        };
        let place = cut([Some("block:a"), Some("block:a"), Some("block:b")]);
        assert_eq!(
            place,
            Place {
                app: Some(APP.into()),
                route: Some("https://docs.dev/docs/page-1".into()),
                source: PlaceSource::None,
                ..Place::default()
            }
        );
        // 2 different blocks seen before the cut are a conflict all the same.
        let place = cut([Some("block:a"), Some("block:b"), None]);
        assert_eq!(place.source, PlaceSource::Conflict);
        assert_eq!(place.block, None);
    }

    #[test]
    fn the_prober_keeps_a_marks_results_in_order() {
        fn fake(x: f64, _y: f64, places: bool, _deadline: Instant) -> Option<Hit> {
            Some(Hit {
                role: "group".into(),
                label: Some(format!("{x}")),
                place: places.then(Place::default),
                ..Hit::default()
            })
        }
        let prober = Prober::start(fake, Instant::now);
        prober.begin(true);
        assert!(prober.places());
        prober.probe(Target::Stroke(9), &[(1.0, 0.0), (2.0, 0.0), (3.0, 0.0)]);
        let hits = prober.finish();
        let labels: Vec<&str> = hits[&Target::Stroke(9)]
            .hits
            .iter()
            .filter_map(|hit| hit.label.as_deref())
            .collect();
        assert_eq!(labels, ["1", "2", "3"]);
        assert!(hits[&Target::Stroke(9)].hits[0].place.is_some());
        prober.begin(false);
        assert!(!prober.places());
    }

    #[test]
    fn place_a_marks_results_count_as_they_arrive_while_a_lookup_never_answers() {
        // The point at x 1 is in block a, at 2 in block b, at 0 in none. The lookup at x 9
        // says it began and then never answers, until the test lets it go. The clock stands
        // still: every lookup that answers is in time, and no test waits for one.
        let at = Instant::now();
        let (there, began) = flume::bounded(1);
        let (go, gate) = flume::bounded::<()>(1);
        let prober = Prober::start(
            move |x, _, _, _| {
                if x == 9.0 {
                    let _ = there.send(());
                    let _ = gate.recv();
                    return None;
                }
                let block = [None, Some("block:a"), Some("block:b")][x as usize];
                Some(placed(block, None))
            },
            move || at,
        );
        // The mark's place as the capture's end reads it once the lookup at x 9 began: the
        // mark's own, or a later click's when all of the mark's lookups answer.
        let read = |mark: [f64; 3]| {
            prober.begin(true);
            prober.probe(Target::Stroke(600), &mark.map(|x| (x, 0.0)));
            if !mark.contains(&9.0) {
                prober.probe(Target::Pointer(1), &[(9.0, 0.0)]);
            }
            began.recv().unwrap();
            let hits = prober.take();
            go.send(()).unwrap();
            let mut strokes = pin_and_mark();
            apply(&hits, &mut Vec::new(), &mut strokes);
            strokes[1].place.clone().unwrap()
        };
        let no_block = |source| Place {
            app: Some(APP.into()),
            route: Some("https://docs.dev/docs/page-1".into()),
            source,
            ..Place::default()
        };
        // 2 different blocks are seen and the third lookup never answers: a conflict.
        assert_eq!(
            read([1.0, 2.0, 9.0]),
            Place {
                page: Some("doc:p1".into()),
                ..no_block(PlaceSource::Conflict)
            }
        );
        // 1 block is seen and a lookup never answers: its point may be in another block.
        assert_eq!(read([1.0, 9.0, 1.0]), no_block(PlaceSource::None));
        // All 3 lookups answer and agree: that block.
        let place = read([1.0, 0.0, 1.0]);
        assert_eq!(place.source, PlaceSource::Accessibility);
        assert_eq!(place.block.as_deref(), Some("block:a"));
    }

    #[test]
    fn a_mark_is_probed_at_up_to_3_points_inside_what_it_marks() {
        let frame = TargetFrame {
            x: 0.0,
            y: 0.0,
            width: 1000.0,
            height: 1000.0,
            scale: 2.0,
        };
        // A circle from (100, 100) to (300, 300), drawn as 8 points on its ring.
        let ring = [
            (200, 100),
            (270, 130),
            (300, 200),
            (270, 270),
            (200, 300),
            (130, 270),
            (100, 200),
            (130, 130),
        ];
        let circle = Stroke {
            t0: 0,
            t1: 10,
            fw: 1000,
            fh: 1000,
            on: None,
            pin: None,
            laser: false,
            boxed: false,
            place: None,
            pts: ring
                .iter()
                .flat_map(|&(x, y)| [x * 10, y * 10, 0])
                .collect(),
        };
        let points = stroke_probe_points(&circle, frame);
        assert_eq!(points.len(), MAX_PROBES);
        assert_eq!(points[0], stroke_probe_point(&circle, frame).unwrap());
        for (x, y) in &points {
            assert!(
                (140.0..=260.0).contains(x) && (140.0..=260.0).contains(y),
                "{x} {y}"
            );
        }
        let pin = Stroke {
            pts: vec![5000, 5000, 0],
            ..circle.clone()
        };
        assert_eq!(stroke_probe_points(&pin, frame), [(500.0, 500.0)]);
        let underline = Stroke {
            pts: vec![1000, 5000, 0, 2000, 5010, 5, 3000, 5000, 9],
            ..circle
        };
        for (_, y) in stroke_probe_points(&underline, frame) {
            assert!((y - 492.0).abs() < 0.5, "{y}");
        }
    }

    #[test]
    fn with_places_off_a_lookup_and_the_stored_bundle_are_as_before() {
        let docs = docs();
        let hit = lookup_point(
            &docs.tree,
            at(docs.web, Some(APP)),
            &|| Some(at(docs.text, Some(APP))),
            false,
            &never,
            &|| panic!("no retry with places off"),
        )
        .unwrap();
        assert_eq!(hit.place, None);
        let mut hits = Hits::new();
        hits.insert(Target::Pointer(100), found(vec![hit]));
        hits.insert(
            Target::Stroke(600),
            found(vec![lookup(&docs.tree, docs.text, None, &never).unwrap()]),
        );
        let mut events = vec![InteractionEvent::Click {
            t: 100,
            x: 0.1,
            y: 0.1,
            button: None,
            label: None,
            role: None,
            place: None,
        }];
        let mut strokes = pin_and_mark();
        apply(&hits, &mut events, &mut strokes);
        // Exactly the keys a capture stored before places.
        let web = crate::appshot::role_name("AXWebArea");
        assert_eq!(
            serde_json::to_value(&events[0]).unwrap(),
            serde_json::json!({"kind": "click", "t": 100, "x": 0.1_f32, "y": 0.1_f32, "role": web})
        );
        assert_eq!(
            serde_json::to_value(&strokes[1]).unwrap(),
            serde_json::json!({
                "t0": 600, "t1": 610, "fw": 100, "fh": 100,
                "on": "static text “Intro text”", "pts": [0, 0, 0]
            })
        );
        // And a stored bundle from before places still loads, with none.
        let old: Stroke = serde_json::from_value(serde_json::json!({
            "t0": 1, "t1": 2, "fw": 1, "fh": 1, "pts": [0, 0, 0]
        }))
        .unwrap();
        assert_eq!(old.place, None);
    }

    /// window › block:login › a text field with `subrole` (`fails`: its subrole read fails).
    fn field_hit(subrole: Option<&'static str>, fails: bool) -> Hit {
        let mut tree = FakeTree::default();
        let window = tree.add(None, &[("AXRole", "AXWindow")]);
        let block = tree.add(
            Some(window),
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "block:login")],
        );
        let mut attributes = vec![
            ("AXRole", "AXTextField"),
            ("AXDescription", "Password"),
            ("AXDOMIdentifier", "field:password"),
        ];
        attributes.extend(subrole.map(|subrole| ("AXSubrole", subrole)));
        let field = tree.add(Some(block), &attributes);
        if fails {
            tree.fail(field, "AXSubrole");
        }
        lookup_point(&tree, at(field, Some(APP)), &|| None, true, &never, &|| {}).unwrap()
    }

    #[test]
    fn privacy_a_text_field_whose_subrole_cannot_be_read_gives_no_place() {
        // A secure field may say so only in its subrole: a failed read may hide one.
        let failed = field_hit(None, true);
        assert_eq!(failed.place, None);
        // The hit names the field as before.
        assert_eq!(
            (failed.role.as_str(), failed.label.as_deref()),
            ("text field", Some("Password"))
        );
        // Read, and the field has no subrole: a plain text field gives its place.
        let plain = field_hit(None, false);
        assert_eq!(plain.label, failed.label);
        let place = plain.place.unwrap();
        assert_eq!(place.id.as_deref(), Some("field:password"));
        assert_eq!(place.block.as_deref(), Some("block:login"));
        assert_eq!(field_hit(Some("AXSecureTextField"), false).place, None);
    }

    #[test]
    fn place_a_failed_read_of_a_role_or_an_id_gives_no_place_never_an_outer_one() {
        let failed = |element: fn(&Docs) -> usize, attribute| {
            let mut docs = docs();
            let at = element(&docs);
            docs.tree.fail(at, attribute);
            place_at(&docs.tree, docs.text, Some(APP))
        };
        let intro = |d: &Docs| crate::privacy::Tree::element(&d.tree, &d.text, "AXParent").unwrap();
        // The text's block id can't be read: `block:outer` would be a guess.
        assert_eq!(failed(intro, "AXDOMIdentifier"), None);
        assert_eq!(failed(|d| d.text, "AXRole"), None);
        // A group's subrole that can't be read changes nothing: a group is no input.
        let place = failed(intro, "AXSubrole").unwrap();
        assert_eq!(place.block.as_deref(), Some("block:intro"));
    }

    /// One mark's results over 3 points, each lookup in time on a clock that stands still.
    fn mark_over(results: [Option<Hit>; 3]) -> Place {
        let start = Instant::now();
        let mut found = Found {
            hits: Vec::new(),
            left: 3,
        };
        probe_points(
            &[(0.0, 0.0), (1.0, 0.0), (2.0, 0.0)],
            &|| start,
            &|x, _, _| results[x as usize].clone(),
            &mut |hit, done| {
                found.hits.extend(hit);
                found.left -= usize::from(done);
            },
        );
        mark_place(&found).unwrap()
    }

    #[test]
    fn place_a_mark_point_whose_lookup_failed_is_not_finished() {
        let role_only = || {
            Some(Hit {
                role: "group".into(),
                ..Hit::default()
            })
        };
        let block = |id| Some(placed(Some(id), None));
        let space = || Some(placed(None, None));
        // A lookup that failed (no hit, or a hit with no place read) may be on another block.
        for failed in [None, role_only()] {
            let place = mark_over([failed.clone(), block("block:a"), space()]);
            assert_eq!(place.source, PlaceSource::None);
            assert_eq!((place.id, place.block), (None, None));
            // 2 different blocks are a conflict all the same.
            let place = mark_over([block("block:a"), failed, block("block:b")]);
            assert_eq!(place.source, PlaceSource::Conflict);
        }
        // 3 points read, 1 on a block and 2 on empty space: that block.
        let place = mark_over([space(), block("block:a"), space()]);
        assert_eq!(place.source, PlaceSource::Accessibility);
        assert_eq!(place.block.as_deref(), Some("block:a"));
    }

    #[test]
    fn place_an_id_of_more_than_200_characters_is_not_a_place_id_and_is_never_cut() {
        let id = |chars: usize, end: &str| format!("block:{}{end}", "x".repeat(chars - 7));
        let (exact, long) = (id(200, "e"), id(201, "e"));
        assert_eq!((exact.chars().count(), long.chars().count()), (200, 201));
        assert!(is_place_id(&exact));
        assert!(!is_place_id(&long));
        // window › web area › doc:p1 › block:outer › 2 long blocks › text in each, and a block
        // of exactly 200 characters › text.
        let mut tree = FakeTree::default();
        let window = tree.add(None, &[("AXRole", "AXWindow")]);
        let web = tree.add(
            Some(window),
            &[("AXRole", "AXWebArea"), ("AXURL", "https://docs.dev/p")],
        );
        let page = tree.add(
            Some(web),
            &[("AXRole", "AXGroup"), ("AXDOMIdentifier", "doc:p1")],
        );
        let text_in = |tree: &mut FakeTree, block: &str| {
            let group = tree.add(
                Some(page),
                &[("AXRole", "AXGroup"), ("AXDOMIdentifier", block)],
            );
            tree.add(Some(group), &[("AXRole", "AXStaticText")])
        };
        let (a, b) = (
            text_in(&mut tree, &id(201, "a")),
            text_in(&mut tree, &id(201, "b")),
        );
        let whole = text_in(&mut tree, &exact);
        let place = |element| place_at(&tree, element, Some(APP));
        assert_eq!(place(whole).unwrap().block.as_deref(), Some(exact.as_str()));
        // A long block id gives no place, never its parent's id.
        assert_eq!((place(a), place(b)), (None, None));
    }

    #[test]
    fn place_an_id_is_stored_exact_or_the_lookup_gives_no_place() {
        // A key shape, built from parts: the policy masks it.
        let token = format!("block:{}{}", ["gh", "p_"].concat(), "A1".repeat(18));
        let long = |chars: usize| format!("block:{}", "x".repeat(chars - 6));
        let (long200, long201) = (long(200), long(201));
        // window › web area › each id of `chain`, the inner one first; gives the inner element.
        let inner = |tree: &mut FakeTree, chain: &[&str]| {
            let window = tree.add(None, &[("AXRole", "AXWindow")]);
            let web = [("AXRole", "AXWebArea"), ("AXURL", "https://docs.dev/p")];
            let mut parent = tree.add(Some(window), &web);
            for id in chain.iter().rev() {
                let group = [("AXRole", "AXGroup"), ("AXDOMIdentifier", *id)];
                parent = tree.add(Some(parent), &group);
            }
            parent
        };
        // (chain, then the id, block and page stored, or `None` for no place).
        let some = |id, block, page| Some((Some(id), block, page));
        let rows: [(&[&str], _); 11] = [
            (
                &["block:b1", "doc:p1"],
                some("block:b1", Some("block:b1"), Some("doc:p1")),
            ),
            (&[&long201, "block:outer", "doc:p1"], None),
            (&[&long200], some(&long200, Some(&long200), None)),
            (&["block:?token=1", "block:outer"], None),
            (&["block:", "block:outer"], None),
            (&[&token, "block:outer"], None),
            // `privacy::text` trims the end, and keeps one inner space as it is.
            (&["block:b1 ", "block:outer"], None),
            (
                &["block: b1", "block:outer"],
                some("block: b1", Some("block: b1"), None),
            ),
            (
                &[":r1:", "block:b1"],
                some("block:b1", Some("block:b1"), None),
            ),
            (
                &["comment-body", "block:b1"],
                some("block:b1", Some("block:b1"), None),
            ),
            (&["opt:a", &long201, "doc:p1"], None),
        ];
        for (chain, expected) in rows {
            let mut tree = FakeTree::default();
            let element = inner(&mut tree, chain);
            let place = place_at(&tree, element, Some(APP));
            let got = place
                .as_ref()
                .map(|p| (p.id.as_deref(), p.block.as_deref(), p.page.as_deref()));
            assert_eq!(got, expected, "{chain:?}");
        }
        // A mark: points 1 and 3 read block:b1, point 2 hits a long id and is not finished.
        let mut tree = FakeTree::default();
        let points = [&["block:b1"][..], &[&long201, "block:b1"], &["block:b1"]]
            .map(|chain| inner(&mut tree, chain));
        let hits = points.map(|element| {
            lookup_point(
                &tree,
                at(element, Some(APP)),
                &|| None,
                true,
                &never,
                &|| {},
            )
        });
        assert_eq!(hits[1].as_ref().map(|hit| hit.place.is_none()), Some(true));
        let place = mark_over(hits);
        assert_eq!(place.source, PlaceSource::None);
        assert_eq!((place.id, place.block), (None, None));
    }
}
