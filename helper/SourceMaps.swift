// Where a page's elements came from, from the page's own scripts and their source maps. The
// page script (src/browse.js) hands over, per element, any stack frames (script URL, line,
// column) and the text of the component functions that drew it; this finds those functions in
// the scripts the page loaded, maps the positions through each script's source map (the
// sourceMappingURL comment or SourceMap header, inline data: maps too), and searches the maps'
// sourcesContent for the element's literal text. Only what the page itself loaded is fetched:
// its scripts and the maps they name, with the page's cookies. No dev-server endpoints, no
// guessing file paths. Anything that fails is skipped; the element keeps what the page said.

import Foundation

actor SourceMaps {
  struct Segment {
    var column: Int32
    var source: Int32
    var line: Int32
    var sourceColumn: Int32
    var name: Int32
  }

  final class Map {
    var sources: [String] = []
    var contents: [String?] = []
    var names: [String] = []
    var lines: [[Segment]] = []

    func lookup(line: Int, column: Int) -> Segment? {
      guard line >= 0, line < lines.count else { return nil }
      let segments = lines[line]
      var low = 0
      var high = segments.count - 1
      var found: Segment?
      while low <= high {
        let mid = (low + high) / 2
        if Int(segments[mid].column) <= column {
          found = segments[mid]
          low = mid + 1
        } else {
          high = mid - 1
        }
      }
      if found == nil { found = segments.first }
      guard let segment = found, segment.source >= 0, Int(segment.source) < sources.count else { return nil }
      return segment
    }
  }

  final class Script {
    let url: URL
    let text: NSString
    let lineStarts: [Int]
    let map: Map?

    init(url: URL, text: String, map: Map?) {
      self.url = url
      self.text = text as NSString
      var starts = [0]
      var offset = 0
      for unit in text.utf16 {
        offset += 1
        if unit == 10 { starts.append(offset) }
      }
      lineStarts = starts
      self.map = map
    }

    /// A UTF-16 offset as a 0-based line and column.
    func position(of offset: Int) -> (line: Int, column: Int) {
      var low = 0
      var high = lineStarts.count - 1
      while low < high {
        let mid = (low + high + 1) / 2
        if lineStarts[mid] <= offset { low = mid } else { high = mid - 1 }
      }
      return (low, offset - lineStarts[low])
    }
  }

  struct Location {
    let file: String
    let line: Int
    let name: String?
    var vendor: Bool { SourceMaps.vendor(file) }
  }

  static let maxScriptBytes = 20 << 20
  static let maxMapBytes = 80 << 20
  static let maxScripts = 150

  private var scripts: [String: Script] = [:]
  private var failed: Set<String> = []
  private var cookies: [HTTPCookie] = []
  private var located: [String: Location?] = [:]
  private let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 8
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCache = nil
    return URLSession(configuration: configuration)
  }()

  func prefetch(_ urls: [String], cookies: [HTTPCookie]) async {
    self.cookies = cookies
    await load(urls, deadline: Date().addingTimeInterval(30))
  }

  /// The timeline with each element's "sources" filled in, its "code" and "frames" dropped.
  func resolved(_ timeline: [String: Any], scripts urls: [String], cookies: [HTTPCookie], deadline: Date) async -> [String: Any] {
    self.cookies = cookies
    var frameScripts: [String] = []
    var out = timeline
    SourceMaps.eachElement(&out) { element in
      for frame in element["frames"] as? [String] ?? [] {
        if let (url, _, _) = SourceMaps.split(frame: frame), !frameScripts.contains(url) { frameScripts.append(url) }
      }
      return element
    }
    await load(urls + frameScripts, deadline: deadline)
    var budget = 400
    SourceMaps.eachElement(&out) { element in
      budget -= 1
      return budget >= 0 && Date() < deadline ? self.resolve(element) : SourceMaps.stripped(element)
    }
    return out
  }

  // MARK: Elements

  static func stripped(_ element: [String: Any]) -> [String: Any] {
    var element = element
    element.removeValue(forKey: "code")
    element.removeValue(forKey: "frames")
    element.removeValue(forKey: "literal")
    return element
  }

  /// Calls body on every element description in the timeline, in place.
  static func eachElement(_ timeline: inout [String: Any], _ body: ([String: Any]) -> [String: Any]) {
    func map(_ value: Any?) -> Any? {
      guard let element = value as? [String: Any] else { return value }
      return body(element)
    }
    func mapAll(_ value: Any?) -> Any? {
      guard let elements = value as? [[String: Any]] else { return value }
      return elements.map(body)
    }
    if var clicks = timeline["clicks"] as? [[String: Any]] {
      for index in clicks.indices { clicks[index]["element"] = map(clicks[index]["element"]) }
      timeline["clicks"] = clicks
    }
    if var strokes = timeline["strokes"] as? [[String: Any]] {
      for index in strokes.indices { strokes[index]["elements"] = mapAll(strokes[index]["elements"]) }
      timeline["strokes"] = strokes
    }
    if var picks = timeline["picks"] as? [[String: Any]] {
      for index in picks.indices {
        guard var target = picks[index]["target"] as? [String: Any] else { continue }
        target["element"] = map(target["element"])
        target["container"] = map(target["container"])
        target["covers"] = mapAll(target["covers"])
        picks[index]["target"] = target
      }
      timeline["picks"] = picks
    }
  }

  private func resolve(_ input: [String: Any]) -> [String: Any] {
    var element = SourceMaps.stripped(input)
    var sources: [String] = []
    func add(_ text: String) {
      if !sources.contains(text) && sources.count < 6 { sources.append(text) }
    }
    if let source = input["source"] as? String, !source.isEmpty { add(source) }
    var component = input["component"] as? String
    for frame in input["frames"] as? [String] ?? [] {
      guard let (url, line, column) = SourceMaps.split(frame: frame), let script = scripts[url] else { continue }
      if let location = original(script, line: line - 1, column: column - 1), !location.vendor {
        add("\(location.file):\(location.line)")
      }
    }
    var found = 0
    for code in input["code"] as? [[String: Any]] ?? [] {
      guard found < 2, let text = code["fn"] as? String else { continue }
      guard let location = locate(function: text), !location.vendor else { continue }
      let given = (code["name"] as? String).flatMap { $0.count > 2 ? $0 : nil }
      let name = given ?? location.name.flatMap { $0.count > 2 ? $0 : nil }
      add(name.map { "\(location.file):\(location.line) (\($0))" } ?? "\(location.file):\(location.line)")
      if let name, (component ?? "").count <= 2 { component = name }
      found += 1
    }
    if let literal = input["literal"] as? String {
      for hit in find(literal: literal) { add("text “\(literal.prefix(40))” in \(hit.file):\(hit.line)") }
    }
    if let component { element["component"] = component }
    if !sources.isEmpty { element["sources"] = sources }
    return element
  }

  private func original(_ script: Script, line: Int, column: Int) -> Location? {
    if let map = script.map {
      guard let segment = map.lookup(line: line, column: column) else { return nil }
      let name = segment.name >= 0 && Int(segment.name) < map.names.count ? map.names[Int(segment.name)] : nil
      return Location(file: map.sources[Int(segment.source)], line: Int(segment.line) + 1, name: name)
    }
    // No map: the script is its own source, when it isn't minified.
    guard script.lineStarts.count > 20 else { return nil }
    let path = script.url.isFileURL ? script.url.path : String(script.url.path.drop(while: { $0 == "/" }))
    return path.isEmpty ? nil : Location(file: path, line: line + 1, name: nil)
  }

  /// Where a function's text sits in the page's scripts, as an original location.
  private func locate(function text: String) -> Location? {
    if let known = located[text] { return known }
    var result: Location?
    for script in scripts.values {
      let range = script.text.range(of: text, options: .literal)
      guard range.location != NSNotFound else { continue }
      let (line, column) = script.position(of: range.location)
      if let location = original(script, line: line, column: column) {
        result = location
        if !location.vendor { break }
      }
    }
    located[text] = result
    return result
  }

  /// Where the words appear in the original sources the maps carry (not in node_modules).
  private func find(literal: String) -> [Location] {
    let needle = literal.trimmingCharacters(in: .whitespacesAndNewlines)
    guard needle.count >= 3, needle.count <= 100 else { return [] }
    var hits: [Location] = []
    var seen: Set<String> = []
    for script in scripts.values {
      guard let map = script.map else { continue }
      for (index, file) in map.sources.enumerated() where index < map.contents.count && !seen.contains(file) {
        guard !SourceMaps.vendor(file), let content = map.contents[index] else { continue }
        seen.insert(file)
        let text = content as NSString
        let range = text.range(of: needle, options: .literal)
        guard range.location != NSNotFound else { continue }
        let before = text.substring(to: range.location)
        let line = before.reduce(1) { $1 == "\n" ? $0 + 1 : $0 }
        hits.append(Location(file: file, line: line, name: nil))
        if hits.count >= 2 { return hits }
      }
    }
    return hits
  }

  static func split(frame: String) -> (String, Int, Int)? {
    let parts = frame.split(separator: ":", omittingEmptySubsequences: false)
    guard parts.count >= 3, let column = Int(parts[parts.count - 1]), let line = Int(parts[parts.count - 2]) else { return nil }
    return (parts.dropLast(2).joined(separator: ":"), line, column)
  }

  static func vendor(_ file: String) -> Bool {
    file.contains("node_modules/") || file.hasPrefix("webpack/") || file.contains("(webpack)") || file.hasPrefix("\u{0}")
      || file.contains("vite/") && !file.contains("/src/") || file.hasPrefix("[") || file.hasSuffix("commonjsHelpers.js")
  }

  // MARK: Fetching

  private func load(_ urls: [String], deadline: Date) async {
    var wanted: [String] = []
    for url in urls where scripts[url] == nil && !failed.contains(url) && !wanted.contains(url) {
      wanted.append(url)
      if scripts.count + wanted.count >= SourceMaps.maxScripts { break }
    }
    let session = self.session
    let cookies = self.cookies
    var index = 0
    while index < wanted.count && Date() < deadline {
      let batch = Array(wanted[index ..< min(index + 8, wanted.count)])
      index += batch.count
      let loaded = await withTaskGroup(of: (String, Script?).self) { group -> [(String, Script?)] in
        for url in batch {
          group.addTask { (url, await SourceMaps.fetchScript(url, session: session, cookies: cookies, deadline: deadline)) }
        }
        var all: [(String, Script?)] = []
        for await item in group { all.append(item) }
        return all
      }
      for (url, script) in loaded {
        if let script { scripts[url] = script } else { failed.insert(url) }
      }
    }
  }

  static func fetchScript(_ address: String, session: URLSession, cookies: [HTTPCookie], deadline: Date) async -> Script? {
    guard let url = URL(string: address), Date() < deadline,
      let (data, response) = await fetch(url, session: session, cookies: cookies, limit: maxScriptBytes)
    else { return nil }
    let text = String(decoding: data, as: UTF8.self)
    var map: Map?
    let header = response?.value(forHTTPHeaderField: "SourceMap") ?? response?.value(forHTTPHeaderField: "X-SourceMap")
    if let reference = header ?? mapReference(in: text), let mapURL = URL(string: reference, relativeTo: url)?.absoluteURL,
      Date() < deadline, let (mapData, _) = await fetch(mapURL, session: session, cookies: cookies, limit: maxMapBytes)
    {
      map = parse(mapData, at: mapURL)
    }
    return Script(url: url, text: text, map: map)
  }

  /// The script's sourceMappingURL comment, the last one.
  static func mapReference(in text: String) -> String? {
    let ns = text as NSString
    let range = ns.range(of: "sourceMappingURL=", options: [.backwards, .literal])
    guard range.location != NSNotFound, range.location >= 3 else { return nil }
    let lead = ns.substring(with: NSRange(location: max(0, range.location - 4), length: min(4, range.location)))
    guard lead.contains("//#") || lead.contains("//@") || lead.contains("/*#") || lead.contains("/*@") else { return nil }
    let rest = ns.substring(from: range.location + range.length)
    let reference = rest.prefix { !$0.isWhitespace && $0 != "*" && $0 != "\"" && $0 != "'" }
    return reference.isEmpty ? nil : String(reference)
  }

  static func fetch(_ url: URL, session: URLSession, cookies: [HTTPCookie], limit: Int) async -> (Data, HTTPURLResponse?)? {
    switch url.scheme?.lowercased() {
    case "data":
      return decodeData(url.absoluteString).map { ($0, nil) }
    case "file":
      guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= limit,
        let data = try? Data(contentsOf: url)
      else { return nil }
      return (data, nil)
    case "http", "https":
      var request = URLRequest(url: url)
      request.timeoutInterval = 8
      let matching = cookies.filter { matches($0, url) }
      for (field, value) in HTTPCookie.requestHeaderFields(with: matching) { request.setValue(value, forHTTPHeaderField: field) }
      guard let (data, response) = try? await session.data(for: request) else { return nil }
      let http = response as? HTTPURLResponse
      guard (http?.statusCode ?? 200) < 400, data.count <= limit else { return nil }
      return (data, http)
    default:
      return nil
    }
  }

  static func matches(_ cookie: HTTPCookie, _ url: URL) -> Bool {
    guard let host = url.host?.lowercased() else { return false }
    if let expires = cookie.expiresDate, expires < Date() { return false }
    if cookie.isSecure && url.scheme != "https" { return false }
    let domain = cookie.domain.lowercased()
    let bare = domain.hasPrefix(".") ? String(domain.dropFirst()) : domain
    guard host == bare || host.hasSuffix("." + bare) else { return false }
    let path = url.path.isEmpty ? "/" : url.path
    return path.hasPrefix(cookie.path)
  }

  static func decodeData(_ text: String) -> Data? {
    guard let comma = text.firstIndex(of: ",") else { return nil }
    let header = text[text.startIndex ..< comma]
    let body = String(text[text.index(after: comma)...])
    if header.contains(";base64") { return Data(base64Encoded: body.removingPercentEncoding ?? body, options: .ignoreUnknownCharacters) }
    return (body.removingPercentEncoding ?? body).data(using: .utf8)
  }

  // MARK: Source maps

  static func parse(_ data: Data, at url: URL) -> Map? {
    // Some servers prefix maps with )]}' against JSON hijacking.
    var data = data
    if data.starts(with: Array(")]}".utf8)), let newline = data.firstIndex(of: 10) { data = data.subdata(in: data.index(after: newline) ..< data.endIndex) }
    guard let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
    return parse(json, at: url)
  }

  static func parse(_ json: [String: Any], at url: URL) -> Map? {
    let map = Map()
    if let sections = json["sections"] as? [[String: Any]] {
      // An index map: each section's map at an offset in the generated file.
      for section in sections {
        guard let offset = section["offset"] as? [String: Any], let inner = section["map"] as? [String: Any],
          let part = parse(inner, at: url)
        else { continue }
        let lineOffset = (offset["line"] as? Int) ?? 0
        let columnOffset = Int32((offset["column"] as? Int) ?? 0)
        let sourceBase = Int32(map.sources.count)
        let nameBase = Int32(map.names.count)
        map.sources += part.sources
        map.contents += part.contents
        map.names += part.names
        for (index, segments) in part.lines.enumerated() {
          let target = lineOffset + index
          while map.lines.count <= target { map.lines.append([]) }
          map.lines[target] += segments.map { segment in
            var moved = segment
            if index == 0 { moved.column += columnOffset }
            moved.source += sourceBase
            if moved.name >= 0 { moved.name += nameBase }
            return moved
          }
        }
      }
      return map
    }
    guard let mappings = json["mappings"] as? String, let sources = json["sources"] as? [Any] else { return nil }
    let root = json["sourceRoot"] as? String
    map.sources = sources.map { clean(($0 as? String) ?? "", root: root, mapURL: url) }
    map.contents = (json["sourcesContent"] as? [Any])?.map { $0 as? String } ?? []
    map.names = (json["names"] as? [Any])?.map { ($0 as? String) ?? "" } ?? []
    map.lines = decode(mappings)
    return map
  }

  /// A source as a path the agent can find in the repo: bundler prefixes dropped, relative paths
  /// resolved against the map, the site's own paths without their leading slash, absolute file
  /// paths kept.
  static func clean(_ raw: String, root: String?, mapURL: URL) -> String {
    var source = raw
    if let root, !root.isEmpty, !source.hasPrefix("/"), !source.contains("://") {
      source = root.hasSuffix("/") ? root + source : root + "/" + source
    }
    if let query = source.firstIndex(of: "?") { source = String(source[..<query]) }
    for scheme in ["webpack://", "webpack-internal://", "turbopack://", "rsc://", "vite://"] where source.hasPrefix(scheme) {
      var rest = String(source.dropFirst(scheme.count))
      // webpack://app-name/./src/x.tsx
      if !rest.hasPrefix("/"), let slash = rest.firstIndex(of: "/") { rest = String(rest[slash...]) }
      source = rest
      break
    }
    if source.hasPrefix("file://"), let url = URL(string: source) { return url.path }
    if source.hasPrefix("http://") || source.hasPrefix("https://"), let url = URL(string: source) {
      source = url.path
    } else if !source.hasPrefix("/") {
      // Relative to the map.
      if let resolved = URL(string: source.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? source, relativeTo: mapURL)?.absoluteURL {
        if resolved.isFileURL { return resolved.standardizedFileURL.path }
        source = resolved.standardized.path
      }
    } else if source.hasPrefix("/@fs/") {
      return String(source.dropFirst(4))
    } else if FileManager.default.fileExists(atPath: (source as NSString).deletingLastPathComponent) {
      // An absolute path on this Mac.
      return source
    }
    while source.hasPrefix("/") { source.removeFirst() }
    while source.hasPrefix("./") { source.removeFirst(2) }
    if source.hasPrefix("@fs/") { return String(source.dropFirst(3)) }
    return source.removingPercentEncoding ?? source
  }

  static let base64: [Int8] = {
    var table = [Int8](repeating: -1, count: 256)
    for (index, char) in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".utf8.enumerated() {
      table[Int(char)] = Int8(index)
    }
    return table
  }()

  /// The VLQ mappings, per generated line, segments in column order.
  static func decode(_ mappings: String) -> [[Segment]] {
    var lines: [[Segment]] = [[]]
    var fields = [Int](repeating: 0, count: 5)
    var count = 0
    var value = 0
    var shift = 0
    var column = 0
    var source = 0
    var line = 0
    var sourceColumn = 0
    var name = 0
    func finish() {
      if count >= 4 {
        column += fields[0]
        source += fields[1]
        line += fields[2]
        sourceColumn += fields[3]
        var named: Int32 = -1
        if count >= 5 {
          name += fields[4]
          named = Int32(clamping: name)
        }
        lines[lines.count - 1].append(
          Segment(column: Int32(clamping: column), source: Int32(clamping: source), line: Int32(clamping: line), sourceColumn: Int32(clamping: sourceColumn), name: named))
      } else if count >= 1 {
        column += fields[0]
      }
      count = 0
      value = 0
      shift = 0
    }
    for byte in mappings.utf8 {
      switch byte {
      case UInt8(ascii: ";"):
        finish()
        lines.append([])
        column = 0
      case UInt8(ascii: ","):
        finish()
      default:
        let digit = Int(base64[Int(byte)])
        guard digit >= 0 else { continue }
        value += (digit & 31) << shift
        if digit & 32 != 0 {
          shift += 5
          if shift > 60 { shift = 0; value = 0 }
        } else {
          let decoded = value & 1 == 1 ? -(value >> 1) : value >> 1
          if count < 5 { fields[count] = decoded }
          count += 1
          value = 0
          shift = 0
        }
      }
    }
    finish()
    for index in lines.indices where !isSorted(lines[index]) {
      lines[index].sort { $0.column < $1.column }
    }
    return lines
  }

  static func isSorted(_ segments: [Segment]) -> Bool {
    var last: Int32 = -1
    for segment in segments {
      if segment.column < last { return false }
      last = segment.column
    }
    return true
  }
}
