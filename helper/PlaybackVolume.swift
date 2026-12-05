import CoreAudio
import Foundation
import Darwin

// All channels are read before the first write, and verified as one group. Never
// snapshot or restore a channel independently: driver writes can affect its peers.
protocol PlaybackOutput: AnyObject {
  func read() -> [Float]?
  func write(_ values: [Float]) -> Bool
}

final class CorePlaybackOutput: PlaybackOutput {
  let device: AudioDeviceID
  let elements: [UInt32]

  static func defaultDevice() -> AudioDeviceID? {
    var device = AudioDeviceID(0)
    var bytes = UInt32(MemoryLayout<AudioDeviceID>.size)
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultOutputDevice,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: 0)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &bytes, &device) == noErr,
          device != 0 else { return nil }
    return device
  }

  static func current() -> CorePlaybackOutput? {
    guard let device = defaultDevice() else { return nil }
    var bytes: UInt32 = 0
    var streams = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreamConfiguration,
      mScope: kAudioDevicePropertyScopeOutput, mElement: 0)
    bytes = 0
    guard AudioObjectGetPropertyDataSize(device, &streams, 0, nil, &bytes) == noErr, bytes > 0 else { return nil }
    let storage = UnsafeMutableRawPointer.allocate(byteCount: Int(bytes), alignment: MemoryLayout<AudioBufferList>.alignment)
    defer { storage.deallocate() }
    guard AudioObjectGetPropertyData(device, &streams, 0, nil, &bytes, storage) == noErr else { return nil }
    let buffers = UnsafeMutableAudioBufferListPointer(storage.assumingMemoryBound(to: AudioBufferList.self))
    let count = buffers.reduce(UInt32(0)) { $0 + $1.mNumberChannels }
    let channels = count > 0 ? Array(1...count) : []
    let separate = CorePlaybackOutput(device: device, elements: channels)
    if !channels.isEmpty, separate.canWrite(), separate.read() != nil { return separate }
    // Do not use master volume if it could overwrite an observable channel balance
    // that cannot be restored individually.
    if channels.contains(where: { CorePlaybackOutput(device: device, elements: [$0]).read() != nil }) { return nil }
    let master = CorePlaybackOutput(device: device, elements: [0])
    return master.canWrite() && master.read() != nil ? master : nil
  }

  init(device: AudioDeviceID, elements: [UInt32]) {
    self.device = device
    self.elements = elements
  }

  func property(_ element: UInt32) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyVolumeScalar,
      mScope: kAudioDevicePropertyScopeOutput, mElement: element)
  }

  func canWrite() -> Bool {
    elements.allSatisfy {
      var address = property($0)
      var settable = DarwinBoolean(false)
      return AudioObjectIsPropertySettable(device, &address, &settable) == noErr && settable.boolValue
    }
  }

  func read() -> [Float]? {
    var values: [Float] = []
    for element in elements {
      var address = property(element)
      var value: Float = 0
      var bytes = UInt32(MemoryLayout<Float>.size)
      guard AudioObjectGetPropertyData(device, &address, 0, nil, &bytes, &value) == noErr,
            value.isFinite, (0...1).contains(value) else { return nil }
      values.append(value)
    }
    return values
  }

  func write(_ values: [Float]) -> Bool {
    guard values.count == elements.count else { return false }
    var success = true
    for (element, value) in zip(elements, values) {
      var address = property(element)
      var scalar = value
      if AudioObjectSetPropertyData(device, &address, 0, nil, UInt32(MemoryLayout<Float>.size), &scalar) != noErr {
        success = false
      }
    }
    return success
  }
}

final class PlaybackRamp {
  let output: PlaybackOutput
  let original: [Float]
  var accepted: [Float]
  var from: [Float]
  var target: [Float]
  var started: Double
  var restoring = false
  var finished = false
  var settled = false
  let duration: Double // Seconds per ramp: quick, like Superwhisper's.

  init?(output: PlaybackOutput, now: Double, duration: Double = 0.25) {
    guard let values = output.read(), !values.isEmpty else { return nil }
    self.output = output
    self.duration = duration
    original = values
    accepted = values
    from = values
    target = values
    started = now
  }

  func owned() -> Bool {
    guard let current = output.read(), current.count == accepted.count else { return false }
    return zip(current, accepted).allSatisfy { abs($0 - $1) < 0.002 }
  }

  func retarget(_ factor: Float?, now: Double) {
    // During a ramp Bluetooth may still report an earlier channel write. Only
    // infer manual changes after the target has settled, never mid-transition.
    guard !finished, !settled || owned() else { finished = true; return }
    from = output.read() ?? accepted
    target = factor.map { factor in original.map { $0 * factor } } ?? original
    restoring = factor == nil
    settled = false
    started = now
  }

  func tick(now: Double) {
    if settled { return }
    guard !finished else { return }
    let t = Float(min(1, max(0, (now - started) / duration)))
    let eased = t * t * (3 - 2 * t)
    let values = zip(from, target).map { $0 + ($1 - $0) * eased }
    if !output.write(values) {
      // Roll back the entire snapshot, including peers of a failed channel.
      _ = output.write(original)
      finished = true
      return
    }
    guard let actual = output.read() else {
      _ = output.write(original)
      finished = true
      return
    }
    accepted = actual // Hardware is allowed to quantize its scalar values.
    if t >= 1 {
      // Keep the final command in flight until every channel acknowledges it.
      // An immediate read can contain one old and one new Bluetooth value.
      let acknowledged = zip(actual, target).allSatisfy { abs($0 - $1) < 0.002 }
      if acknowledged || now - started >= duration + 0.5 {
        settled = true
        if restoring { finished = true }
      }
    }
  }
}

// Written to from signal handlers, which can't capture anything: wakes the loop below.
private var signalPipe: [Int32] = [-1, -1]

func runPlaybackVolume(arguments: [String]) {
  if arguments.first == "--self-test" { testPlaybackRamp(); testVolumeDip(); testMuffleProcessor(); return }
  if arguments.first == "--muffle-test" {
    // Muffles for the given seconds (default 6), then ramps back: listen while music plays.
    let seconds = arguments.dropFirst().first.flatMap(Double.init) ?? 6
    do {
      let muffle = try Muffle()
      muffle.set(level: 0.2)
      let end = ProcessInfo.processInfo.systemUptime + seconds
      while ProcessInfo.processInfo.systemUptime < end {
        _ = muffle.tick(now: ProcessInfo.processInfo.systemUptime)
        Thread.sleep(forTimeInterval: 0.005)
      }
      muffle.set(level: nil)
      while muffle.tick(now: ProcessInfo.processInfo.systemUptime) { Thread.sleep(forTimeInterval: 0.005) }
      emit(["muffled": muffle.phase == .done])
    } catch { emit(["muffled": false, "error": "\(error)"]) }
    return
  }
  if arguments.first == "--inspect" {
    if let output = CorePlaybackOutput.current(), let values = output.read() {
      emit(["device": output.device, "elements": output.elements, "volumes": values])
    } else { emit(["supported": false]) }
    return
  }
  var cachedOutput = CorePlaybackOutput.current()
  var ramp: PlaybackRamp?
  var muffle: Muffle?
  var muffleBusy = false // The handover needs ticking.
  var muffleLevel: Float = 20
  var disconnected = false
  var pending = ""
  func now() -> Double { ProcessInfo.processInfo.systemUptime }
  func start(_ percent: Float) {
    if ramp == nil || ramp!.finished {
      if cachedOutput?.device != CorePlaybackOutput.defaultDevice() {
        cachedOutput = CorePlaybackOutput.current()
      }
      ramp = cachedOutput.flatMap { PlaybackRamp(output: $0, now: now()) }
    }
    ramp?.retarget(percent / 100, now: now())
  }
  // `muffle N`: filter and quieten other apps' audio instead of turning the device down, or
  // lower the volume as `start N` does when the tap can't be made.
  func startMuffle(_ percent: Float) {
    if muffle == nil {
      do {
        muffle = try Muffle()
      } catch {
        FileHandle.standardError.write(Data("Muffle unavailable (\(error)); lowering the volume instead\n".utf8))
        start(percent)
        return
      }
    }
    muffleLevel = percent
    muffle?.set(level: percent / 100)
    muffleBusy = true
  }
  func stop() {
    ramp?.retarget(nil, now: now())
    if muffle != nil { muffle?.set(level: nil); muffleBusy = true }
  }
  if let raw = arguments.first, let percent = Float(raw), (0...100).contains(percent) { start(percent) }
  // Terminated (`pkill`, an installer, logout) rather than told to stop: put the volume back at
  // once, without a ramp, unless someone changed it since.
  _ = pipe(&signalPipe)
  for sig in [SIGTERM, SIGINT, SIGHUP] {
    signal(sig) { _ in
      var byte: UInt8 = 1
      _ = Darwin.write(signalPipe[1], &byte, 1)
    }
  }
  func terminate() -> Never {
    if let ramp, !ramp.finished, !ramp.settled || ramp.owned() { _ = ramp.output.write(ramp.original) }
    muffle?.restoreVolume()
    muffle?.teardown()
    exit(0)
  }
  if arguments.first == "--server" { emit(["event": "ready"]) }
  // A warm helper waits on the pipe. The first volume step runs within one 16 ms
  // tick of a start command, independently of screen/microphone initialization.
  while true {
    var descriptors = [
      pollfd(fd: disconnected ? -1 : STDIN_FILENO, events: Int16(POLLIN | POLLHUP), revents: 0),
      pollfd(fd: signalPipe[0], events: Int16(POLLIN), revents: 0),
    ]
    let idle = (ramp == nil || ramp?.settled == true) && !muffleBusy
    let timeout: Int32 = !disconnected && idle ? -1 : (muffleBusy ? 5 : 16)
    let ready = poll(&descriptors, 2, timeout)
    if descriptors[1].revents != 0 { terminate() }
    if !disconnected {
      if ready > 0 && descriptors[0].revents != 0 {
        var buffer = [UInt8](repeating: 0, count: 1024)
        let count = Darwin.read(STDIN_FILENO, &buffer, buffer.count)
        if count <= 0 {
          disconnected = true
          stop()
        } else {
          pending += String(decoding: buffer.prefix(count), as: UTF8.self)
          while let newline = pending.firstIndex(of: "\n") {
            let line = String(pending[..<newline])
            pending.removeSubrange(...newline)
            if line == "stop" { stop() }
            else if line.hasPrefix("start "), let percent = Float(line.dropFirst(6)), (0...100).contains(percent) { start(percent) }
            else if line.hasPrefix("muffle "), let percent = Float(line.dropFirst(7)), (0...100).contains(percent) { startMuffle(percent) }
          }
        }
      }
    }
    ramp?.tick(now: now())
    if ramp?.finished == true { ramp = nil }
    if muffleBusy, let current = muffle {
      muffleBusy = current.tick(now: now())
      switch current.phase {
      case .failed:
        muffle = nil
        start(muffleLevel) // Nothing was muted; lower the volume instead.
      case .done:
        muffle = nil
      default: break
      }
    }
    if disconnected && ramp == nil && muffle == nil { break }
  }
}

// Deterministic tests use synthetic controls, never speaker playback or a mic.
func testPlaybackRamp() {
  final class Fake: PlaybackOutput {
    var values: [Float]
    var failNext = false
    init(_ values: [Float]) { self.values = values }
    func read() -> [Float]? { values }
    func write(_ incoming: [Float]) -> Bool {
      if failNext { failNext = false; values[0] = incoming[0]; return false }
      values = incoming.map { ($0 * 1000).rounded() / 1000 }
      return true
    }
  }
  func close(_ values: [Float], _ expected: [Float]) -> Bool {
    zip(values, expected).allSatisfy { abs($0 - $1) < 0.002 }
  }
  for original: [Float] in [[0.3, 0.8], [0, 0.8], [0.5, 0.5], [0.4]] {
    let output = Fake(original)
    let ramp = PlaybackRamp(output: output, now: 0, duration: 1)!
    ramp.retarget(0, now: 0)
    ramp.tick(now: 0.5)
    precondition(close(output.values, original.map { $0 / 2 }))
    ramp.tick(now: 1)
    precondition(close(output.values, original.map { _ in 0 }))
    ramp.retarget(nil, now: 2)
    ramp.tick(now: 2.5)
    precondition(close(output.values, original.map { $0 / 2 }))
    ramp.tick(now: 3)
    precondition(close(output.values, original) && ramp.finished)
  }
  let output = Fake([0.3, 0.8])
  let ramp = PlaybackRamp(output: output, now: 0, duration: 1)!
  ramp.retarget(0.2, now: 0)
  ramp.tick(now: 0.5)
  let partial = output.values
  ramp.retarget(nil, now: 0.5)
  ramp.tick(now: 0.5)
  precondition(close(output.values, partial)) // Early stop has no jump.
  ramp.tick(now: 1)
  let returning = output.values
  ramp.retarget(0, now: 1)
  ramp.tick(now: 1)
  precondition(close(output.values, returning)) // Restart reverses smoothly.
  ramp.tick(now: 2)
  ramp.retarget(nil, now: 2)
  ramp.tick(now: 3)
  precondition(close(output.values, [0.3, 0.8]))
  let manual = Fake([0.3, 0.8])
  let changed = PlaybackRamp(output: manual, now: 0)!
  changed.retarget(0.2, now: 0)
  changed.tick(now: 1)
  manual.values = [0.5, 0.5]
  changed.retarget(nil, now: 2)
  changed.tick(now: 3)
  precondition(manual.values == [0.5, 0.5])
  let failed = Fake([0.3, 0.8])
  let recovery = PlaybackRamp(output: failed, now: 0)!
  recovery.retarget(0.2, now: 0)
  failed.failNext = true
  recovery.tick(now: 0.5)
  precondition(close(failed.values, [0.3, 0.8]) && recovery.finished)
  final class Delayed: PlaybackOutput {
    var values: [Float] = [0.3, 0.8]
    var pending: [Float] = [0.3, 0.8]
    var next = 0
    func read() -> [Float]? {
      // Each query acknowledges only one channel of a previous write.
      values[next] = pending[next]
      next = 1 - next
      return values
    }
    func write(_ values: [Float]) -> Bool { pending = values; return true }
  }
  let delayed = Delayed()
  let asynchronous = PlaybackRamp(output: delayed, now: 0)!
  asynchronous.retarget(0, now: 0)
  for step in 0...130 { asynchronous.tick(now: Double(step) / 100) }
  precondition(asynchronous.settled && !asynchronous.finished)
  asynchronous.retarget(nil, now: 2)
  for step in 200...330 { asynchronous.tick(now: Double(step) / 100) }
  precondition(asynchronous.finished && close(delayed.read()!, [0.3, 0.8]))
  print("Playback ramp tests passed (stereo, mute, restore, reversal, manual override, partial failure, delayed channel feedback).")
}

/// Hides an instant change in what plays (the originals' mute starting or ending) under a brief,
/// smooth dip of the device volume: down to silence over `ramp`, run `body`, hold for `hold`
/// (until the junction has played out of the device), then back up over `ramp`. Process mutes
/// are all-or-nothing and land a few ms off, so no in-stream crossfade can line up with them;
/// silence can. Does nothing extra on fixed-volume outputs, and leaves the volume alone if
/// someone changes it during the dip.
enum VolumeDip {
  static func around(_ output: PlaybackOutput?, ramp: Double, rampUp: Double? = nil, hold: Double,
                     upTo: () -> Float = { 1 },
                     clock: () -> Double = { ProcessInfo.processInfo.systemUptime },
                     sleep: (Double) -> Void = { usleep(UInt32(max(0, $0) * 1_000_000)) },
                     _ body: () -> Void) {
    guard let output, let original = output.read(), original.contains(where: { $0 > 0.001 }) else {
      body(); return
    }
    var last = original
    func step(_ length: Double, _ shape: (Float) -> Float) -> Bool {
      let start = clock()
      while true {
        let t = Float(min(1, (clock() - start) / length))
        let values = original.map { $0 * shape(t) }
        guard output.write(values) else { _ = output.write(original); return false }
        last = output.read() ?? values
        if t >= 1 { return true }
        sleep(0.002)
      }
    }
    let down = step(ramp) { 0.5 + 0.5 * cos($0 * .pi) }
    body()
    guard down else { return }
    sleep(hold)
    // Someone moved the volume during the dip: theirs stands.
    guard let current = output.read(), zip(current, last).allSatisfy({ abs($0 - $1) < 0.002 }) else { return }
    // Back up to `upTo` of where it was (asked after `body`, which may change it).
    let top = max(0, min(1, upTo()))
    _ = step(rampUp ?? ramp) { top * (0.5 - 0.5 * cos($0 * .pi)) }
    _ = output.write(original.map { $0 * top })
  }
}

func testVolumeDip() {
  final class Fake: PlaybackOutput {
    var values: [Float]
    var history: [[Float]] = []
    init(_ values: [Float]) { self.values = values }
    func read() -> [Float]? { values }
    func write(_ incoming: [Float]) -> Bool { values = incoming; history.append(incoming); return true }
  }
  var time = 0.0
  let output = Fake([0.3, 0.8])
  var bodyLevel: [Float] = []
  VolumeDip.around(output, ramp: 0.04, hold: 0.03, clock: { time }, sleep: { time += $0 }) {
    bodyLevel = output.values
  }
  precondition(bodyLevel.allSatisfy { $0 < 0.0001 }, "the handover runs at silence")
  precondition(output.values == [0.3, 0.8], "the volume comes back exactly")
  let left = output.history.map { $0[0] }
  let biggest = zip(left, left.dropFirst()).map { abs($1 - $0) }.max() ?? 0
  precondition(biggest < 0.3 * 0.2, "the dip is smooth: \(biggest)")
  // A user change during the hold is kept.
  time = 0
  let moved = Fake([0.5])
  VolumeDip.around(moved, ramp: 0.04, hold: 0.03, clock: { time }, sleep: { time += $0 }) { moved.values = [0.7] }
  precondition(moved.values == [0.7], "a manual change during the dip stands")
  // Coming back up to a lowered level (the muffle's Lower to).
  time = 0
  let lowered = Fake([0.4, 0.8])
  VolumeDip.around(lowered, ramp: 0.04, hold: 0.03, upTo: { 0.25 }, clock: { time }, sleep: { time += $0 }) {}
  precondition(lowered.values == [0.1, 0.2], "comes back up to the lowered level: \(lowered.values)")
  print("Volume dip tests passed (max step \(biggest)).")
}
