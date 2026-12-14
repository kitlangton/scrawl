// scrawl-helper browse: a small WebKit browser for "scrawl browse URL". The toolbar has back,
// forward, reload, light or dark, the page's address (editable), Element and Region pickers and Record.
// Record films the page (not the toolbar) with ScreenCaptureKit and the microphone; while it
// runs, clicks and ⇧ ink on the page are reported with the elements under them. Element and
// Region pick an element or an area, numbered on the page, with what lies under it. When a
// recording stops, the helper finds where each element came from in the page's own scripts and
// their source maps (SourceMaps.swift), writes the movie and a timeline, and tells Scrawl, which
// builds the bundle (src/browse.rs).
//
// Events on stdout (one JSON object per line):
//   {"event":"ready"}                                   the window is up
//   {"event":"recording"}                               the movie's first frame
//   {"event":"recorded", "movie": PATH, "timeline": PATH}   a recording to build
//   {"event":"warning"|"error", "message": TEXT}
// Commands on stdin: "built PATH" and "failed MESSAGE" (what became of a recording).

import AVFoundation
import AppKit
import ScreenCaptureKit
import WebKit

func emitBrowse(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]) else { return }
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

/// A line on stderr for diagnosing capture (the terminal that ran scrawl browse shows it).
func trace(_ message: String) {
  FileHandle.standardError.write(Data("scrawl-helper browse: \(message)\n".utf8))
}

func epochMs() -> Int64 { Int64((Date().timeIntervalSince1970 * 1000).rounded()) }

final class Browser: NSObject, NSApplicationDelegate, NSWindowDelegate, NSToolbarDelegate, NSTextFieldDelegate,
  WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler
{
  static func run(arguments: [String]) -> Never {
    guard let address = option("--url", in: arguments) else { fail("browse needs --url URL") }
    guard let outDir = option("--out-dir", in: arguments) else { fail("browse needs --out-dir DIR") }
    guard let scriptPath = option("--script", in: arguments),
      let script = try? String(contentsOfFile: scriptPath, encoding: .utf8)
    else { fail("browse needs --script FILE") }
    // One window per origin: a second scrawl browse for the same site brings the open window
    // forward (and opens the new address there) instead of opening another.
    if option("--render", in: arguments) == nil, let requested = Browser.url(from: address),
      let origin = OpenWindows.origin(requested),
      let pid = OpenWindows.existing(in: URL(filePath: outDir), origin: origin)
    {
      DistributedNotificationCenter.default().postNotificationName(
        OpenWindows.focus, object: String(pid),
        userInfo: ["url": requested.absoluteString, "background": arguments.contains("--background") ? "1" : "0"],
        deliverImmediately: true)
      emitBrowse([
        "event": "focused",
        "message": "A Scrawl Browser window for \(origin) is already open; brought it to the front. Its captures still go to the scrawl browse that opened it (and the clipboard).",
      ])
      exit(0)
    }
    let app = NSApplication.shared
    let browser = Browser(
      address: address, outDir: URL(filePath: outDir), script: script,
      microphone: option("--microphone", in: arguments))
    browser.renderDir = option("--render", in: arguments).map { URL(filePath: $0) }
    browser.iconPath = option("--icon", in: arguments)
    browser.background = arguments.contains("--background")
    // Who was in front (the terminal), to hand focus back to with --background.
    browser.previousApp = NSWorkspace.shared.frontmostApplication
    app.setActivationPolicy(.regular)
    app.delegate = browser
    withExtendedLifetime(browser) { app.run() }
    exit(0)
  }

  let address: String
  let outDir: URL
  let script: String
  let microphone: String?
  var window: NSWindow!
  var webView: WKWebView!
  let urlField = NSTextField()
  let recordButton = NSButton()
  var backItem: NSToolbarItem?
  var forwardItem: NSToolbarItem?
  var reloadItem: NSToolbarItem?
  var themeItem: NSToolbarItem?
  var pickGroup: NSToolbarItemGroup?
  var observations: [NSKeyValueObservation] = []
  let toast = Toast()

  /// "browse", "element" or "region".
  var mode = "browse"
  var picks: [[String: Any]] = []
  var session: RecordingSession? { didSet { registerWindow() } }
  var recorder: PageRecorder?
  var busy = false
  /// Between pressing Record and the movie's first frame.
  var starting = false
  /// Held while this window records: one microphone, one recording at a time across windows.
  var lock: Int32 = -1
  var timer: Timer?
  let sourceMaps = SourceMaps()
  /// --render DIR: snapshot the window, run a scripted Element and Region pick, write PNGs and
  /// the resolved picks there, and quit (for checking the UI without Screen Recording).
  var renderDir: URL?
  var rendered = false
  /// Scrawl's app icon, which the Dock shows with a browser badge.
  var iconPath: String?
  /// --background: open the window without taking focus from the terminal.
  var background = false
  var previousApp: NSRunningApplication?

  init(address: String, outDir: URL, script: String, microphone: String?) {
    self.address = address
    self.outDir = outDir
    self.script = script
    self.microphone = microphone
  }

  // MARK: Window

  func applicationDidFinishLaunching(_: Notification) {
    buildMenu()
    if let icon = Browser.dockIcon(base: iconPath.flatMap { NSImage(contentsOfFile: $0) }) {
      NSApp.applicationIconImage = icon
      if let renderDir, let tiff = icon.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
        let png = rep.representation(using: .png, properties: [:])
      {
        try? FileManager.default.createDirectory(at: renderDir, withIntermediateDirectories: true)
        try? png.write(to: renderDir.appending(path: "icon.png"))
      }
    }
    let configuration = WKWebViewConfiguration()
    configuration.applicationNameForUserAgent = "Version/18.0 Safari/605.1.15"
    configuration.preferences.isElementFullscreenEnabled = true
    let content = configuration.userContentController
    content.add(WeakHandler(self), name: "scrawl")
    content.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    webView = WKWebView(frame: .zero, configuration: configuration)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = true
    webView.allowsMagnification = true
    webView.isInspectable = true

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Scrawl Browser"
    window.titleVisibility = .hidden
    window.toolbarStyle = .unified
    window.minSize = NSSize(width: 720, height: 420)
    window.delegate = self
    window.isReleasedWhenClosed = false
    window.tabbingMode = .disallowed

    let container = NSView()
    webView.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(webView)
    toast.install(in: container)
    NSLayoutConstraint.activate([
      webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      webView.topAnchor.constraint(equalTo: container.topAnchor),
      webView.bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
    window.contentView = container

    let toolbar = NSToolbar(identifier: "ScrawlBrowser")
    toolbar.delegate = self
    toolbar.displayMode = .iconOnly
    toolbar.allowsUserCustomization = false
    window.toolbar = toolbar
    if !window.setFrameUsingName("ScrawlBrowser") { window.center() }
    window.setFrameAutosaveName("ScrawlBrowser")

    observations = [
      webView.observe(\.url, options: [.new]) { [weak self] _, _ in DispatchQueue.main.async { self?.urlChanged() } },
      webView.observe(\.title, options: [.new]) { [weak self] _, _ in DispatchQueue.main.async { self?.titleChanged() } },
      webView.observe(\.canGoBack, options: [.new]) { [weak self] _, _ in DispatchQueue.main.async { self?.refreshNavigation() } },
      webView.observe(\.canGoForward, options: [.new]) { [weak self] _, _ in DispatchQueue.main.async { self?.refreshNavigation() } },
      webView.observe(\.isLoading, options: [.new]) { [weak self] _, _ in DispatchQueue.main.async { self?.refreshNavigation() } },
      webView.observe(\.effectiveAppearance, options: [.new]) { [weak self] _, _ in DispatchQueue.main.async { self?.themeChanged() } },
    ]
    NSEvent.addLocalMonitorForEvents(matching: .flagsChanged) { [weak self] event in
      self?.flagsChanged(event)
      return event
    }
    readCommands()
    requested = Browser.url(from: address)
    registerWindow()
    DistributedNotificationCenter.default().addObserver(
      self, selector: #selector(focusRequested(_:)), name: OpenWindows.focus, object: String(getpid()))
    load(address)
    if background {
      // AppKit activates a newly launched app by itself; give focus back to the terminal.
      window.orderFront(nil)
      for delay in [0.0, 0.3] {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
          guard let self, NSApp.isActive, let previous = self.previousApp, previous != NSRunningApplication.current else { return }
          previous.activate()
        }
      }
    } else {
      bringToFront()
    }
    refreshRecordButton()
    refreshNavigation()
    emitBrowse(["event": "ready"])
  }

  /// A process started from a terminal isn't let in front by a plain activate() (macOS 14's
  /// cooperative activation), so this asks the old way too, and once more after launch.
  func bringToFront() {
    window.makeKeyAndOrderFront(nil)
    window.orderFrontRegardless()
    NSRunningApplication.current.activate(options: [.activateAllWindows])
    NSApp.activate(ignoringOtherApps: true)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
      guard !NSApp.isActive else { return }
      NSApp.activate(ignoringOtherApps: true)
      self.window.makeKeyAndOrderFront(nil)
    }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { true }

  func applicationWillTerminate(_: Notification) {
    OpenWindows.unregister(in: outDir)
  }

  // MARK: One window per origin

  /// The address this window was opened on (or last asked to show), to tell a repeat of the same
  /// scrawl browse from a request for another page.
  var requested: URL?

  func registerWindow() {
    guard renderDir == nil, let origin = OpenWindows.origin(requested) else { return }
    OpenWindows.register(in: outDir, origin: origin, recording: session != nil)
  }

  @objc func focusRequested(_ note: Notification) {
    if let text = note.userInfo?["url"] as? String, text != requested?.absoluteString, let url = URL(string: text) {
      requested = url
      webView.load(URLRequest(url: url))
    }
    if window.isMiniaturized { window.deminiaturize(nil) }
    if note.userInfo?["background"] as? String == "1" { window.orderFront(nil) } else { bringToFront() }
  }

  func windowShouldClose(_: NSWindow) -> Bool {
    guard session != nil else { return true }
    // Finish the recording first, so it isn't lost; the window closes once it's written.
    stopRecording { [weak self] in self?.window.close() }
    return false
  }

  /// Scrawl's icon with a compass badge at its bottom right, like a document badge in Finder,
  /// so the browser is told apart from Scrawl in the Dock and the app switcher.
  static func dockIcon(base: NSImage?) -> NSImage? {
    guard let base else { return nil }
    let size = NSSize(width: 512, height: 512)
    let image = NSImage(size: size)
    image.lockFocus()
    defer { image.unlockFocus() }
    NSGraphicsContext.current?.imageInterpolation = .high
    base.draw(in: NSRect(origin: .zero, size: size), from: .zero, operation: .sourceOver, fraction: 1)
    // The badge: a white disc with a soft shadow, holding a blue compass.
    let diameter: CGFloat = 184
    let disc = NSRect(x: size.width - diameter - 40, y: 40, width: diameter, height: diameter)
    NSGraphicsContext.saveGraphicsState()
    let shadow = NSShadow()
    shadow.shadowColor = NSColor.black.withAlphaComponent(0.35)
    shadow.shadowBlurRadius = 14
    shadow.shadowOffset = NSSize(width: 0, height: -5)
    shadow.set()
    NSColor.white.setFill()
    NSBezierPath(ovalIn: disc).fill()
    NSGraphicsContext.restoreGraphicsState()
    let config = NSImage.SymbolConfiguration(pointSize: diameter * 0.72, weight: .regular)
      .applying(NSImage.SymbolConfiguration(paletteColors: [.white, .systemBlue]))
    if let compass = NSImage(systemSymbolName: "safari.fill", accessibilityDescription: "Browser")?
      .withSymbolConfiguration(config)
    {
      let glyph = compass.size
      let scale = min((diameter - 20) / glyph.width, (diameter - 20) / glyph.height)
      let drawn = NSSize(width: glyph.width * scale, height: glyph.height * scale)
      compass.draw(in: NSRect(
        x: disc.midX - drawn.width / 2, y: disc.midY - drawn.height / 2,
        width: drawn.width, height: drawn.height))
    }
    return image
  }

  func buildMenu() {
    let main = NSMenu()
    func submenu(_ title: String, _ items: [NSMenuItem]) {
      let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      let menu = NSMenu(title: title)
      items.forEach(menu.addItem)
      holder.submenu = menu
      main.addItem(holder)
    }
    func item(_ title: String, _ action: Selector?, _ key: String, _ modifiers: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = modifiers
      return item
    }
    submenu("Scrawl Browser", [
      item("Hide Scrawl Browser", #selector(NSApplication.hide(_:)), "h"),
      .separator(),
      item("Quit Scrawl Browser", #selector(NSApplication.terminate(_:)), "q"),
    ])
    submenu("File", [
      item("Open Location…", #selector(focusAddress), "l"),
      item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
    ])
    submenu("Edit", [
      item("Undo", Selector(("undo:")), "z"),
      item("Redo", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"),
      item("Copy", #selector(NSText.copy(_:)), "c"),
      item("Paste", #selector(NSText.paste(_:)), "v"),
      item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    submenu("View", [
      item("Reload Page", #selector(reload), "r"),
      item("Actual Size", #selector(actualSize), "0"),
      item("Zoom In", #selector(zoomIn), "+"),
      item("Zoom Out", #selector(zoomOut), "-"),
      .separator(),
      item("Light or Dark Page", #selector(toggleTheme), "l", [.command, .shift]),
      item("Follow System Appearance", #selector(followSystemTheme), ""),
    ])
    submenu("History", [
      item("Back", #selector(goBack), "["),
      item("Forward", #selector(goForward), "]"),
    ])
    submenu("Capture", [
      item("Record", #selector(toggleRecording), "r", [.command, .shift]),
      item("Pick Element", #selector(pickElement), "e", [.command, .shift]),
      item("Pick Region", #selector(pickRegion), "d", [.command, .shift]),
    ])
    NSApp.mainMenu = main
  }

  // MARK: Toolbar

  static let backID = NSToolbarItem.Identifier("back")
  static let forwardID = NSToolbarItem.Identifier("forward")
  static let reloadID = NSToolbarItem.Identifier("reload")
  static let themeID = NSToolbarItem.Identifier("theme")
  static let addressID = NSToolbarItem.Identifier("address")
  static let pickID = NSToolbarItem.Identifier("pick")
  static let recordID = NSToolbarItem.Identifier("record")

  func toolbarDefaultItemIdentifiers(_: NSToolbar) -> [NSToolbarItem.Identifier] {
    [Self.backID, Self.forwardID, Self.reloadID, Self.themeID, .flexibleSpace, Self.addressID, .flexibleSpace, Self.pickID, Self.recordID]
  }

  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    toolbarDefaultItemIdentifiers(toolbar)
  }

  func toolbar(_: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar _: Bool) -> NSToolbarItem? {
    func symbol(_ name: String, _ label: String) -> NSImage {
      NSImage(systemSymbolName: name, accessibilityDescription: label) ?? NSImage()
    }
    switch id {
    case Self.backID, Self.forwardID, Self.reloadID:
      let item = NSToolbarItem(itemIdentifier: id)
      let (name, label, action): (String, String, Selector) =
        id == Self.backID ? ("chevron.backward", "Back", #selector(goBack))
        : id == Self.forwardID ? ("chevron.forward", "Forward", #selector(goForward))
        : ("arrow.clockwise", "Reload", #selector(reload))
      item.image = symbol(name, label)
      item.label = label
      item.toolTip = label
      item.target = self
      item.action = action
      item.isBordered = true
      item.isNavigational = id != Self.reloadID
      item.autovalidates = false
      if id == Self.backID { backItem = item } else if id == Self.forwardID { forwardItem = item } else { reloadItem = item }
      return item
    case Self.themeID:
      let item = NSToolbarItem(itemIdentifier: id)
      item.target = self
      item.action = #selector(toggleTheme)
      item.isBordered = true
      item.autovalidates = false
      themeItem = item
      refreshThemeItem()
      return item
    case Self.addressID:
      let item = NSToolbarItem(itemIdentifier: id)
      urlField.placeholderString = "Search or enter address"
      urlField.bezelStyle = .roundedBezel
      urlField.isBordered = true
      urlField.isBezeled = true
      urlField.font = .systemFont(ofSize: 13)
      urlField.lineBreakMode = .byTruncatingTail
      urlField.usesSingleLineMode = true
      urlField.cell?.isScrollable = true
      urlField.delegate = self
      urlField.target = self
      urlField.action = #selector(addressEntered)
      urlField.translatesAutoresizingMaskIntoConstraints = false
      let wide = urlField.widthAnchor.constraint(equalToConstant: 640)
      wide.priority = .defaultLow
      NSLayoutConstraint.activate([
        wide,
        urlField.widthAnchor.constraint(greaterThanOrEqualToConstant: 240),
        urlField.widthAnchor.constraint(lessThanOrEqualToConstant: 900),
      ])
      item.view = urlField
      item.label = "Address"
      item.visibilityPriority = .high
      return item
    case Self.pickID:
      let group = NSToolbarItemGroup(
        itemIdentifier: id,
        images: [symbol("cursorarrow.rays", "Element"), symbol("rectangle.dashed", "Region")],
        selectionMode: .selectAny, labels: ["Element", "Region"], target: self, action: #selector(pickChanged(_:)))
      group.subitems[0].toolTip = "Pick elements: hover to highlight, click to pick (⇧⌘E)"
      group.subitems[1].toolTip = "Pick a region: drag over the page (⇧⌘D)"
      group.controlRepresentation = .expanded
      pickGroup = group
      return group
    case Self.recordID:
      let item = NSToolbarItem(itemIdentifier: id)
      recordButton.bezelStyle = .toolbar
      recordButton.imagePosition = .imageLeading
      recordButton.target = self
      recordButton.action = #selector(toggleRecording)
      recordButton.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium)
      // As wide as its widest title, so the ticking clock never moves the toolbar.
      recordButton.translatesAutoresizingMaskIntoConstraints = false
      recordButton.widthAnchor.constraint(equalToConstant: recordButtonWidth()).isActive = true
      item.view = recordButton
      item.label = "Record"
      item.visibilityPriority = .high
      return item
    default:
      return nil
    }
  }

  func recordButtonWidth() -> CGFloat {
    let probe = NSButton()
    probe.bezelStyle = .toolbar
    probe.imagePosition = .imageLeading
    probe.font = recordButton.font
    probe.image = NSImage(systemSymbolName: "stop.circle.fill", accessibilityDescription: nil)
    return [" 999:99", " Record (99)", " Stopping…", " Saving…"].map { title -> CGFloat in
      probe.title = title
      return probe.fittingSize.width
    }.max().map { ceil($0) + 4 } ?? 120
  }

  func refreshNavigation() {
    guard let webView else { return }
    backItem?.isEnabled = webView.canGoBack
    forwardItem?.isEnabled = webView.canGoForward
    let loading = webView.isLoading
    reloadItem?.image = NSImage(systemSymbolName: loading ? "xmark" : "arrow.clockwise", accessibilityDescription: loading ? "Stop" : "Reload")
    reloadItem?.label = loading ? "Stop" : "Reload"
    reloadItem?.toolTip = loading ? "Stop loading" : "Reload (⌘R)"
  }

  func refreshRecordButton() {
    let symbol: String
    let title: String
    if busy {
      symbol = "hourglass"
      title = starting ? "Starting…" : "Saving…"
    } else if let session {
      symbol = "stop.circle.fill"
      let seconds = max(0, Int(Double(epochMs() - session.started) / 1000))
      title = String(format: "%d:%02d", seconds / 60, seconds % 60)
    } else {
      symbol = "record.circle"
      title = picks.isEmpty ? "Record" : "Record (\(picks.count))"
    }
    recordButton.image = NSImage(systemSymbolName: symbol, accessibilityDescription: title)
    recordButton.title = " " + title
    recordButton.contentTintColor = busy ? .secondaryLabelColor : .systemRed
    recordButton.isEnabled = !busy
    recordButton.toolTip = session != nil ? "Stop recording (⇧⌘R)" : "Record the page and your voice (⇧⌘R). While recording, hold ⇧ to draw."
  }

  // MARK: Navigation

  func load(_ text: String) {
    guard let url = Browser.url(from: text) else { return }
    webView.load(URLRequest(url: url))
  }

  /// What was typed into the address field as a URL: as written when it has a scheme,
  /// http:// for local hosts, https:// for anything that looks like a host, else a search.
  static func url(from raw: String) -> URL? {
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return nil }
    if text.range(of: "^[a-zA-Z][a-zA-Z0-9+.-]*://", options: .regularExpression) != nil || text.hasPrefix("about:") || text.hasPrefix("data:") {
      return URL(string: text)
    }
    if text.hasPrefix("/") || text.hasPrefix("~") {
      return URL(filePath: (text as NSString).expandingTildeInPath)
    }
    let host = text.split(separator: "/").first.map(String.init) ?? text
    let local = host.hasPrefix("localhost") || host.hasPrefix("127.") || host.hasPrefix("0.0.0.0") || host.hasPrefix("[::1]") || host.contains(".localhost")
    if local { return URL(string: "http://" + text) }
    if !text.contains(" ") && host.contains(".") { return URL(string: "https://" + text) }
    var search = URLComponents(string: "https://duckduckgo.com/")!
    search.queryItems = [URLQueryItem(name: "q", value: text)]
    return search.url
  }

  @objc func addressEntered() {
    load(urlField.stringValue)
    window.makeFirstResponder(webView)
  }

  @objc func focusAddress() {
    window.makeFirstResponder(urlField)
    urlField.currentEditor()?.selectAll(nil)
  }

  @objc func goBack() { webView.goBack() }
  @objc func goForward() { webView.goForward() }
  @objc func reload() { if webView.isLoading { webView.stopLoading() } else { webView.reload() } }
  @objc func actualSize() { webView.pageZoom = 1 }

  // MARK: Light or dark

  /// The color scheme the page sees (`prefers-color-scheme`): the web view's appearance, which is
  /// the system's until the theme button sets one. Only the page changes, not the toolbar.
  var pageScheme: String {
    webView.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? "dark" : "light"
  }

  /// The theme button set the scheme instead of following the system.
  var schemeSet: Bool { webView.appearance != nil }

  @objc func toggleTheme() {
    webView.appearance = NSAppearance(named: pageScheme == "dark" ? .aqua : .darkAqua)
    themeChanged()
  }

  @objc func followSystemTheme() {
    webView.appearance = nil
    themeChanged()
  }

  func themeChanged() {
    refreshThemeItem()
    session?.schemed(pageScheme, set: schemeSet)
  }

  func refreshThemeItem() {
    guard let webView else { return }
    let dark = pageScheme == "dark"
    themeItem?.image = NSImage(systemSymbolName: dark ? "moon" : "sun.max", accessibilityDescription: dark ? "Dark" : "Light")
    themeItem?.label = dark ? "Dark" : "Light"
    let now = dark ? "The page is dark" : "The page is light"
    let how = schemeSet ? "" : ", as the system is"
    themeItem?.toolTip = "\(now)\(how). Click for \(dark ? "light" : "dark") (⇧⌘L)."
  }
  @objc func zoomIn() { webView.pageZoom = min(3, webView.pageZoom + 0.1) }
  @objc func zoomOut() { webView.pageZoom = max(0.3, webView.pageZoom - 0.1) }

  var editingAddress: Bool {
    guard let editor = urlField.currentEditor() else { return false }
    return window.firstResponder === editor
  }

  func urlChanged() {
    let text = webView.url?.absoluteString ?? ""
    if !editingAddress { urlField.stringValue = text }
    session?.navigated(url: text, title: webView.title)
  }

  func titleChanged() {
    let title = webView.title ?? ""
    window.title = title.isEmpty ? "Scrawl Browser" : title
    session?.titled(url: webView.url?.absoluteString ?? "", title: title)
  }

  func webView(_ webView: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
    // One window: a link that opens a new one opens here.
    if action.targetFrame == nil, let url = action.request.url { webView.load(URLRequest(url: url)) }
    return nil
  }

  func webView(_: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame _: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
  }

  func webView(_: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(_: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }

  func webView(_: WKWebView, didFinish _: WKNavigation!) {
    if let renderDir, !rendered {
      rendered = true
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.renderTest(renderDir) }
    }
  }

  func webView(_: WKWebView, didFail _: WKNavigation!, withError error: Error) { navigationFailed(error) }
  func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) { navigationFailed(error) }

  func navigationFailed(_ error: Error) {
    let nsError = error as NSError
    if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return }
    if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return }
    toast.show(nsError.localizedDescription, error: true)
  }

  // MARK: Page messages

  func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, let text = message.body as? String, text.utf8.count < 2_000_000,
      let body = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
      let kind = body["kind"] as? String
    else { return }
    switch kind {
    case "ready":
      pushPageState()
    case "pick":
      picked(body)
    case "cancel":
      setMode("browse")
    case "click", "stroke", "error":
      session?.page(kind, body)
    default:
      break
    }
  }

  /// A fresh page knows nothing: tell it the mode, whether it's recorded, and the picks.
  func pushPageState() {
    js("__scrawlBrowse.mode(\(jsString(mode)))")
    js("__scrawlBrowse.recording(\(session != nil))")
    pushMarkers()
  }

  func js(_ code: String) {
    webView.evaluateJavaScript("try { if (window.__scrawlBrowse) { \(code); } } catch (_) {} void 0", completionHandler: nil)
  }

  func jsString(_ value: String) -> String {
    let data = (try? JSONSerialization.data(withJSONObject: [value])) ?? Data("[\"\"]".utf8)
    return String(String(decoding: data, as: UTF8.self).dropFirst().dropLast())
  }

  func pushMarkers() {
    let currentURL = webView.url?.absoluteString
    let markers: [[String: Any]] = picks.compactMap { pick in
      guard pick["url"] as? String == currentURL, let number = pick["n"] as? Int, let target = pick["target"] as? [String: Any] else { return nil }
      if target["kind"] as? String == "region", let rect = target["rect"] as? [String: Any] {
        let scroll = target["scroll"] as? [String: Any] ?? [:]
        let x = (rect["x"] as? Double ?? 0) + (scroll["x"] as? Double ?? 0)
        let y = (rect["y"] as? Double ?? 0) + (scroll["y"] as? Double ?? 0)
        return ["number": number, "rect": ["x": x, "y": y, "width": rect["width"] ?? 0, "height": rect["height"] ?? 0]]
      }
      let element = target["element"] as? [String: Any]
      return ["number": number, "selector": element?["selector"] ?? ""]
    }
    guard let data = try? JSONSerialization.data(withJSONObject: markers) else { return }
    js("__scrawlBrowse.markers(\(String(decoding: data, as: UTF8.self)))")
  }

  func picked(_ body: [String: Any]) {
    guard picks.count < 99 else { return }
    var pick = body
    pick["n"] = picks.count + 1
    pick["url"] = webView.url?.absoluteString ?? ""
    pick["title"] = webView.title ?? ""
    picks.append(pick)
    pushMarkers()
    refreshRecordButton()
    if session == nil && !busy {
      toast.show(picks.count == 1 ? "Picked 1. Press Record to talk it through" : "Picked \(picks.count). Press Record to talk them through")
    }
  }

  // MARK: Modes

  @objc func pickChanged(_ group: NSToolbarItemGroup) {
    // The group allows any selection; only one mode is on at a time.
    let element = group.isSelected(at: 0)
    let region = group.isSelected(at: 1)
    if element && region {
      setMode(mode == "element" ? "region" : "element")
    } else {
      setMode(element ? "element" : region ? "region" : "browse")
    }
  }

  @objc func pickElement() { setMode(mode == "element" ? "browse" : "element") }
  @objc func pickRegion() { setMode(mode == "region" ? "browse" : "region") }

  func setMode(_ next: String) {
    mode = next
    pickGroup?.setSelected(next == "element", at: 0)
    pickGroup?.setSelected(next == "region", at: 1)
    js("__scrawlBrowse.mode(\(jsString(next)))")
    if next != "browse" { window.makeFirstResponder(webView) }
  }

  func flagsChanged(_ event: NSEvent) {
    guard session != nil, event.window === window else { return }
    // The page sees Shift itself when it has the keyboard; otherwise (the address field aside) tell it.
    if let responder = window.firstResponder as? NSView, responder.isDescendant(of: webView) { return }
    if editingAddress { return }
    js("__scrawlBrowse.shift(\(event.modifierFlags.contains(.shift)))")
  }

  // MARK: Recording

  @objc func toggleRecording() {
    if busy { return }
    if session != nil { stopRecording(then: nil) } else { startRecording() }
  }

  func startRecording() {
    guard takeLock() else {
      toast.show("Another Scrawl Browser window is recording. Stop it first", error: true)
      return
    }
    busy = true
    starting = true
    refreshRecordButton()
    AVCaptureDevice.requestAccess(for: .audio) { granted in
      DispatchQueue.main.async {
        if !granted {
          emitBrowse(["event": "warning", "message": "Microphone access denied; recording without narration"])
        }
        self.beginCapture(microphone: granted)
      }
    }
  }

  func beginCapture(microphone: Bool) {
    // The movie is the page: its rectangle in the window, top-left origin, in points.
    let inWindow = webView.convert(webView.bounds, to: nil)
    let frame = window.frame
    // Leave out the toolbar's glass shadow along the top and the window's rounded corners at
    // the bottom; the timeline says which part of the page the movie shows.
    let topInset: CGFloat = 14
    let bottomInset: CGFloat = 16
    let rect = CGRect(
      x: inWindow.minX, y: frame.height - inWindow.maxY + topInset,
      width: inWindow.width, height: max(100, inWindow.height - topInset - bottomInset))
    let video = CGRect(x: 0, y: topInset, width: rect.width, height: rect.height)
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyyMMdd'T'HHmmss"
    try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
    let movie = outDir.appending(path: "browse-\(formatter.string(from: Date())).mp4")
    try? FileManager.default.removeItem(at: movie)
    let recorder = PageRecorder()
    let windowID = CGWindowID(window.windowNumber)
    let scale = window.backingScaleFactor
    let viewport = webView.bounds.size
    let mic: String? = microphone ? (self.microphone ?? "") : nil
    Task { @MainActor in
      do {
        let started = try await recorder.start(windowID: windowID, rect: rect, scale: scale, movie: movie, microphone: mic)
        self.starting = false
        self.recorder = recorder
        recorder.onInterrupted = { [weak self] in
          guard let self, self.session != nil, !self.busy else { return }
          self.toast.show("macOS stopped the recording; saving what was filmed", error: true)
          self.stopRecording(then: nil)
        }
        self.session = RecordingSession(
          started: started, movie: movie, viewport: viewport, video: video,
          url: self.webView.url?.absoluteString ?? "", title: self.webView.title ?? "",
          scheme: self.pageScheme, schemeSet: self.schemeSet)
        self.busy = false
        // The movie's size is fixed once it starts.
        self.window.styleMask.remove(.resizable)
        self.js("__scrawlBrowse.recording(true)")
        if self.mode == "browse" { self.window.makeFirstResponder(self.webView) }
        self.timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
          DispatchQueue.main.async { [weak self] in self?.refreshRecordButton() }
        }
        self.refreshRecordButton()
        emitBrowse(["event": "recording"])
        self.prefetchScripts()
      } catch {
        self.busy = false
        self.starting = false
        self.releaseLock()
        self.refreshRecordButton()
        let message = error.localizedDescription
        emitBrowse(["event": "error", "message": message])
        self.toast.show(message, error: true)
      }
    }
  }

  func stopRecording(then done: (() -> Void)?) {
    guard let session, let recorder else { return }
    busy = true
    timer?.invalidate()
    timer = nil
    js("__scrawlBrowse.recording(false)")
    refreshRecordButton()
    let picks = self.picks
    Task { @MainActor in
      var failure: String?
      do {
        try await recorder.stop(movie: session.movie)
      } catch {
        failure = error.localizedDescription
      }
      let ended = epochMs()
      self.releaseLock()
      self.recorder = nil
      self.session = nil
      self.window.styleMask.insert(.resizable)
      if let failure {
        self.busy = false
        self.refreshRecordButton()
        emitBrowse(["event": "error", "message": failure])
        self.toast.show(failure, error: true)
        done?()
        return
      }
      self.toast.show("Finding the source files…", sticky: true)
      let scripts = await self.scriptURLs()
      let cookies = await self.webView.configuration.websiteDataStore.httpCookieStore.allCookies()
      let timeline = await self.sourceMaps.resolved(
        session.timeline(picks: picks, ended: ended), scripts: scripts, cookies: cookies, deadline: Date().addingTimeInterval(12))
      let timelineURL = session.movie.deletingPathExtension().appendingPathExtension("json")
      if let data = try? JSONSerialization.data(withJSONObject: timeline, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) {
        try? data.write(to: timelineURL)
      }
      self.picks = []
      self.pushMarkers()
      self.toast.show("Building the capture…", sticky: true)
      emitBrowse(["event": "recorded", "movie": session.movie.path, "timeline": timelineURL.path])
      self.refreshRecordButton()
      done?()
    }
  }

  func takeLock() -> Bool {
    try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
    let fd = open(outDir.appending(path: "recording.lock").path, O_CREAT | O_RDWR, 0o600)
    guard fd >= 0 else { return true }
    if flock(fd, LOCK_EX | LOCK_NB) != 0 {
      close(fd)
      return false
    }
    lock = fd
    return true
  }

  func releaseLock() {
    guard lock >= 0 else { return }
    flock(lock, LOCK_UN)
    close(lock)
    lock = -1
  }

  func scriptURLs() async -> [String] {
    await withCheckedContinuation { continuation in
      webView.evaluateJavaScript("window.__scrawlBrowse ? __scrawlBrowse.scripts() : '[]'") { value, _ in
        let text = value as? String ?? "[]"
        let urls = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String] ?? []
        continuation.resume(returning: urls)
      }
    }
  }

  /// Fetches the page's scripts and source maps while recording, so stopping is quick.
  func prefetchScripts() {
    Task { @MainActor in
      let scripts = await self.scriptURLs()
      let cookies = await self.webView.configuration.websiteDataStore.httpCookieStore.allCookies()
      await self.sourceMaps.prefetch(scripts, cookies: cookies)
    }
  }

  // MARK: Render test

  func renderTest(_ dir: URL) {
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    func png(_ rep: NSBitmapImageRep?, _ name: String) {
      if let data = rep?.representation(using: .png, properties: [:]) { try? data.write(to: dir.appending(path: name)) }
    }
    func snapshotPage(_ name: String, then next: @escaping () -> Void) {
      webView.takeSnapshot(with: nil) { image, _ in
        if let image, let tiff = image.tiffRepresentation { png(NSBitmapImageRep(data: tiff), name) }
        next()
      }
    }
    func evaluate(_ code: String, then next: @escaping () -> Void) {
      webView.evaluateJavaScript(code + "; void 0") { _, _ in DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: next) }
    }
    if let frameView = window.contentView?.superview, let rep = frameView.bitmapImageRepForCachingDisplay(in: frameView.bounds) {
      frameView.cacheDisplay(in: frameView.bounds, to: rep)
      png(rep, "window.png")
    }
    let mouse = { (type: String, selector: String, dx: Double, dy: Double) -> String in
      "(function(){var r=document.querySelector(\(self.jsString(selector))).getBoundingClientRect();var x=r.left+r.width*\(dx),y=r.top+r.height*\(dy);var el=document.elementFromPoint(x,y)||document.body;el.dispatchEvent(new MouseEvent(\(self.jsString(type)),{bubbles:true,cancelable:true,clientX:x,clientY:y,button:0}));})()"
    }
    snapshotPage("page.png") {
      self.setMode("element")
      evaluate(mouse("mousemove", "button", 0.5, 0.5)) {
        snapshotPage("page-hover.png") {
          evaluate(mouse("mousedown", "button", 0.5, 0.5) + ";" + mouse("mouseup", "button", 0.5, 0.5)) {
            self.setMode("region")
            evaluate(mouse("mousedown", "#card", 0.02, 0.05) + ";" + mouse("mousemove", "#card", 0.98, 0.95) + ";" + mouse("mouseup", "#card", 0.98, 0.95)) {
              self.setMode("browse")
              snapshotPage("page-picked.png") {
                // The theme button: the page in the other color scheme, the toolbar unchanged.
                self.toggleTheme()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                  if let frameView = self.window.contentView?.superview, let rep = frameView.bitmapImageRepForCachingDisplay(in: frameView.bounds) {
                    frameView.cacheDisplay(in: frameView.bounds, to: rep)
                    png(rep, "window-theme.png")
                  }
                  self.followSystemTheme()
                  Task { @MainActor in
                    let scripts = await self.scriptURLs()
                    let timeline = await self.sourceMaps.resolved(
                      ["picks": self.picks], scripts: scripts, cookies: [], deadline: Date().addingTimeInterval(10))
                    if let data = try? JSONSerialization.data(withJSONObject: timeline, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) {
                      try? data.write(to: dir.appending(path: "picks.json"))
                    }
                    NSApp.terminate(nil)
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // MARK: Commands from Scrawl

  func readCommands() {
    Thread.detachNewThread {
      while let line = readLine() {
        let text = line.trimmingCharacters(in: .whitespaces)
        DispatchQueue.main.async { self.command(text) }
      }
    }
  }

  func command(_ line: String) {
    if line.hasPrefix("built ") {
      busy = false
      refreshRecordButton()
      toast.show("Capture ready and copied. Paste it into your agent")
    } else if line.hasPrefix("failed ") {
      busy = false
      refreshRecordButton()
      toast.show(String(line.dropFirst("failed ".count)), error: true)
    }
  }
}

/// WKUserContentController keeps its handlers strongly; this breaks the cycle.
final class WeakHandler: NSObject, WKScriptMessageHandler {
  weak var target: WKScriptMessageHandler?
  init(_ target: WKScriptMessageHandler) { self.target = target }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    target?.userContentController(controller, didReceive: message)
  }
}

/// A short message floating at the bottom of the page.
final class Toast {
  let view = NSVisualEffectView()
  let label = NSTextField(labelWithString: "")
  var hide: DispatchWorkItem?

  func install(in container: NSView) {
    view.material = .hudWindow
    view.blendingMode = .withinWindow
    view.state = .active
    view.wantsLayer = true
    view.layer?.cornerRadius = 10
    view.layer?.masksToBounds = true
    view.alphaValue = 0
    view.translatesAutoresizingMaskIntoConstraints = false
    label.font = .systemFont(ofSize: 13, weight: .medium)
    label.lineBreakMode = .byTruncatingTail
    label.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(label)
    container.addSubview(view)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 14),
      label.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -14),
      label.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
      label.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -8),
      view.centerXAnchor.constraint(equalTo: container.centerXAnchor),
      view.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -18),
      view.widthAnchor.constraint(lessThanOrEqualTo: container.widthAnchor, constant: -40),
    ])
  }

  func show(_ text: String, error: Bool = false, sticky: Bool = false) {
    label.stringValue = text
    label.textColor = error ? .systemRed : .labelColor
    hide?.cancel()
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.18
      view.animator().alphaValue = 1
    }
    guard !sticky else { return }
    let work = DispatchWorkItem { [weak self] in
      NSAnimationContext.runAnimationGroup { context in
        context.duration = 0.3
        self?.view.animator().alphaValue = 0
      }
    }
    hide = work
    DispatchQueue.main.asyncAfter(deadline: .now() + (error ? 6 : 3.5), execute: work)
  }
}

// MARK: - What a recording saw

/// A recording under way: what the page reported, in epoch ms, turned into the timeline Scrawl
/// reads (browse.rs), in ms from the movie's first frame.
final class RecordingSession {
  let started: Int64
  let movie: URL
  let viewport: CGSize
  /// The part of the page the movie shows, in the page's CSS pixels.
  let video: CGRect
  var pages: [[String: Any]] = []
  var clicks: [[String: Any]] = []
  var strokes: [[String: Any]] = []
  var errors: [[String: Any]] = []
  /// The page's color scheme at the start and each time it changed.
  var schemes: [[String: Any]] = []

  init(started: Int64, movie: URL, viewport: CGSize, video: CGRect, url: String, title: String, scheme: String, schemeSet: Bool) {
    self.started = started
    self.movie = movie
    self.viewport = viewport
    self.video = video
    pages.append(["t": 0, "url": url, "title": title])
    schemes.append(["t": 0, "scheme": scheme, "set": schemeSet])
  }

  func schemed(_ scheme: String, set: Bool) {
    guard schemes.last?["scheme"] as? String != scheme, schemes.count < 100 else { return }
    schemes.append(["t": at(nil), "scheme": scheme, "set": set])
  }

  func at(_ epoch: Any?) -> Int64 {
    let value = (epoch as? NSNumber)?.int64Value ?? epochMs()
    return max(0, value - started)
  }

  func navigated(url: String, title: String?) {
    guard !url.isEmpty, pages.last?["url"] as? String != url, pages.count < 500 else { return }
    pages.append(["t": at(nil), "url": url, "title": title ?? ""])
  }

  func titled(url: String, title: String) {
    guard var last = pages.last, last["url"] as? String == url else { return }
    last["title"] = title
    pages[pages.count - 1] = last
  }

  func page(_ kind: String, _ body: [String: Any]) {
    var event = body
    event.removeValue(forKey: "kind")
    switch kind {
    case "click":
      guard clicks.count < 1000 else { return }
      event["t"] = at(body["t"])
      clicks.append(event)
    case "stroke":
      guard strokes.count < 500 else { return }
      event["t0"] = at(body["t0"])
      event["t1"] = at(body["t1"])
      strokes.append(event)
    case "error":
      guard errors.count < 200 else { return }
      event["t"] = at(body["t"])
      errors.append(event)
    default:
      break
    }
  }

  func timeline(picks: [[String: Any]], ended: Int64) -> [String: Any] {
    let timedPicks: [[String: Any]] = picks.map { pick in
      var out = pick
      out.removeValue(forKey: "kind")
      let epoch = (pick["t"] as? NSNumber)?.int64Value ?? started
      out["t"] = max(0, epoch - started)
      if epoch < started { out["before"] = true }
      return out
    }
    return [
      "version": 1,
      "startedAt": started,
      "durationMs": max(0, ended - started),
      "viewport": ["width": viewport.width, "height": viewport.height],
      "video": ["x": video.minX, "y": video.minY, "width": video.width, "height": video.height],
      "pages": pages,
      "clicks": clicks,
      "strokes": strokes,
      "picks": timedPicks,
      "errors": errors,
      "schemes": schemes,
    ]
  }
}

// MARK: - The movie

/// Films the page's part of the browser window with ScreenCaptureKit and the microphone,
/// straight to an H.264 .mp4 (macOS 15's recording output).
final class PageRecorder: NSObject, SCRecordingOutputDelegate, SCStreamDelegate {
  var stream: SCStream?
  var output: SCRecordingOutput?
  /// Set once the movie started or failed, for a callback that comes before anyone waits.
  var beganAt: Int64?
  var finished = false
  var failure: Error?
  /// macOS stopped the stream on its own (another capture took over, the window server
  /// restarted): the browser saves what was filmed.
  var onInterrupted: (() -> Void)?
  var stopping = false

  /// Starts filming; returns the epoch ms of the movie's first frame.
  @MainActor
  func start(windowID: CGWindowID, rect: CGRect, scale: CGFloat, movie: URL, microphone: String?) async throws -> Int64 {
    let content: SCShareableContent
    do {
      content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    } catch {
      throw HelperError("Screen Recording isn't allowed for this terminal. Allow it in System Settings › Privacy & Security › Screen & System Audio Recording, then run scrawl browse again (\(error.localizedDescription))")
    }
    guard let window = content.windows.first(where: { $0.windowID == windowID }) else {
      throw HelperError("Could not find the browser window to record")
    }
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let config = SCStreamConfiguration()
    config.sourceRect = rect
    let even = { (points: CGFloat) -> Int in max(2, Int((points * scale).rounded()) / 2 * 2) }
    config.width = even(rect.width)
    config.height = even(rect.height)
    config.showsCursor = true
    config.minimumFrameInterval = CMTime(value: 1, timescale: 30)
    config.capturesAudio = false
    if let microphone {
      config.captureMicrophone = true
      if !microphone.isEmpty { config.microphoneCaptureDeviceID = microphone }
    }
    let recording = SCRecordingOutputConfiguration()
    recording.outputURL = movie
    recording.outputFileType = .mp4
    recording.videoCodecType = .h264
    let output = SCRecordingOutput(configuration: recording, delegate: self)
    let stream = SCStream(filter: filter, configuration: config, delegate: self)
    try stream.addRecordingOutput(output)
    self.stream = stream
    self.output = output
    trace("start: starting the stream (microphone \(microphone.map { $0.isEmpty ? "default" : $0 } ?? "off"))")
    // startCapture can wait forever (another app holding the stream or the microphone); give up
    // after a while rather than leave Record spinning.
    var started = false
    var startError: Error?
    stream.startCapture { error in
      DispatchQueue.main.async {
        started = true
        startError = error
      }
    }
    let startDeadline = Date().addingTimeInterval(8)
    while !started && failure == nil && Date() < startDeadline {
      try await Task.sleep(for: .milliseconds(20))
    }
    if let startError { throw startError }
    if !started && failure == nil {
      stream.stopCapture { _ in }
      self.stream = nil
      self.output = nil
      throw HelperError("Recording didn't start within 8 seconds. Is another app recording the screen or the microphone?")
    }
    trace("start: stream started")
    // Clicks and strokes are timed from the movie's first frame; without word from macOS
    // within a few seconds, from now.
    let deadline = Date().addingTimeInterval(5)
    while beganAt == nil && failure == nil && Date() < deadline {
      try await Task.sleep(for: .milliseconds(20))
    }
    if let failure { throw failure }
    return beganAt ?? epochMs()
  }

  /// Stops filming and waits for the movie to be finished. Stopping the stream finishes the
  /// recording output's file (its delegate says so). Removing the output from a running stream
  /// instead breaks the stream on macOS 26 (SCStream -3805, then ReplayKit -5814), and
  /// stopCapture's completion doesn't always come, so nothing waits on it.
  @MainActor
  func stop(movie: URL) async throws {
    stopping = true
    guard let stream, let output else { return }
    _ = output
    trace("stop: stopping the stream")
    stream.stopCapture { error in trace("stop: stopCapture done \(error.map { "\($0)" } ?? "")") }
    self.stream = nil
    self.output = nil
    let deadline = Date().addingTimeInterval(10)
    while !finished && failure == nil && Date() < deadline {
      try await Task.sleep(for: .milliseconds(50))
    }
    trace("stop: finished=\(finished) failure=\(failure.map { "\($0)" } ?? "none")")
    let size = (try? movie.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    if let failure, size == 0 { throw failure }
    if !finished {
      // No word from macOS, or the stream broke; a movie on disk is good enough (Scrawl reads
      // it or says why not).
      if size == 0 { throw HelperError("The recording didn't finish") }
    }
  }

  func stream(_: SCStream, didStopWithError error: Error) {
    trace("stream stopped: \(error)")
    DispatchQueue.main.async {
      if !self.stopping { self.onInterrupted?() }
    }
  }

  func recordingOutputDidStartRecording(_: SCRecordingOutput) {
    trace("recording started")
    let now = epochMs()
    DispatchQueue.main.async { if self.beganAt == nil { self.beganAt = now } }
  }

  func recordingOutputDidFinishRecording(_: SCRecordingOutput) {
    trace("recording finished")
    DispatchQueue.main.async { self.finished = true }
  }

  func recordingOutput(_: SCRecordingOutput, didFailWithError error: Error) {
    trace("recording failed: \(error)")
    DispatchQueue.main.async { self.failure = error }
  }
}

// MARK: - Open windows

/// Each browser window leaves a note in `out-dir/windows/<pid>.json` (its origin, the scrawl browse
/// that started it, whether it records), so a second scrawl browse for the same origin can bring
/// it forward. A window whose scrawl browse is gone (an agent's shell killed it) can no longer
/// deliver captures: it's closed and replaced, unless it is recording.
enum OpenWindows {
  static let focus = Notification.Name("dev.kitlangton.scrawl.browse.focus")

  static func origin(_ url: URL?) -> String? {
    guard let url else { return nil }
    if url.isFileURL { return url.path }
    guard let scheme = url.scheme?.lowercased(), let host = url.host()?.lowercased(), !host.isEmpty else { return nil }
    return "\(scheme)://\(host)\(url.port.map { ":\($0)" } ?? "")"
  }

  static func note(in outDir: URL, pid: Int32) -> URL {
    outDir.appending(path: "windows").appending(path: "\(pid).json")
  }

  static func register(in outDir: URL, origin: String, recording: Bool) {
    let file = note(in: outDir, pid: getpid())
    try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    let body: [String: Any] = ["pid": Int(getpid()), "parent": Int(getppid()), "origin": origin, "recording": recording]
    if let data = try? JSONSerialization.data(withJSONObject: body, options: [.withoutEscapingSlashes]) {
      try? data.write(to: file, options: .atomic)
    }
  }

  static func unregister(in outDir: URL) {
    try? FileManager.default.removeItem(at: note(in: outDir, pid: getpid()))
  }

  /// The window showing `origin` that can still deliver captures, if any.
  static func existing(in outDir: URL, origin: String) -> Int32? {
    let dir = outDir.appending(path: "windows")
    let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
    var found: Int32?
    for file in files where file.pathExtension == "json" {
      guard let data = try? Data(contentsOf: file),
        let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let pid = (body["pid"] as? NSNumber)?.int32Value, pid != getpid()
      else {
        try? FileManager.default.removeItem(at: file)
        continue
      }
      let helper = NSRunningApplication(processIdentifier: pid)?.executableURL?.lastPathComponent == "scrawl-helper"
      guard kill(pid, 0) == 0, helper else {
        try? FileManager.default.removeItem(at: file)
        continue
      }
      guard body["origin"] as? String == origin else { continue }
      let parent = (body["parent"] as? NSNumber)?.int32Value ?? 0
      if parent > 1, kill(parent, 0) == 0 {
        found = found ?? pid
      } else if body["recording"] as? Bool != true {
        kill(pid, SIGTERM)
        try? FileManager.default.removeItem(at: file)
      }
    }
    return found
  }
}
