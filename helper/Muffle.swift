import AudioToolbox
import CoreAudio
import Darwin
import Foundation
import Synchronization

// Muffles other apps' audio while recording, the way it sounds through a wall: a Core Audio
// process tap takes the other audio-playing processes and feeds a private aggregate device whose
// IOProc filters them into a low-latency ring buffer, and an ordinary default-output unit plays
// the ring, the path every app's playback takes. (Playing back through the aggregate itself, with
// the output device as a sub-device, went silent on Bluetooth headphones even while the tap read
// audio.) Muting uses a separate `.muted` tap (never `.mutedWhenTapped`, which triggers
// Superwhisper's armed `mutedWhenTapped` tap and silences this helper). Nothing here is recorded:
// the tap's audio only goes to the speakers or headphones. Process taps need macOS 14.2 and the
// System Audio Recording permission; without it the caller lowers the device volume instead.

// TCC is private API, loaded at run time the same way other apps with process taps do it.
enum AudioCapturePermission {
  private static let service = "kTCCServiceAudioCapture" as CFString
  private static let tcc = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW)

  enum Status { case granted, denied, unknown }

  static func status() -> Status {
    typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
    guard let tcc, let symbol = dlsym(tcc, "TCCAccessPreflight") else { return .unknown }
    switch unsafeBitCast(symbol, to: Preflight.self)(service, nil) {
    case 0: return .granted
    case 1: return .denied
    default: return .unknown
    }
  }

  /// Shows the system prompt once; the next recording uses the answer.
  static func request() {
    typealias Request = @convention(c) (CFString, CFDictionary?, @escaping (Bool) -> Void) -> Void
    guard let tcc, let symbol = dlsym(tcc, "TCCAccessRequest") else { return }
    unsafeBitCast(symbol, to: Request.self)(service, nil) { granted in
      FileHandle.standardError.write(Data("System audio recording \(granted ? "allowed" : "refused")\n".utf8))
    }
  }
}

// Shared with the real-time IO thread. Aligned Float writes don't tear on arm64 or x86-64;
// the IO thread only reads `target` and `gain` and writes `mix`.
final class MuffleState {
  var target: Float = 0 // 0 is dry, 1 is fully muffled.
  var mix: Float = 0 // Linear progress toward `target`; the sound follows an eased curve of it.
  var gain: Float = 1 // Level at full muffle.
}

// Zavalishin's topology-preserving state-variable low-pass: unlike a biquad it stays smooth
// while its cutoff moves every few samples, so the sweep has no zipper noise or clicks.
struct SVFLowPass {
  var ic1: Float = 0, ic2: Float = 0
  var a1: Float = 1, a2: Float = 0, a3: Float = 0

  mutating func set(cutoff: Float, sampleRate: Float) {
    let g = tan(Float.pi * min(cutoff, sampleRate * 0.45) / sampleRate)
    let k: Float = 1.4142 // 1/Q, Butterworth.
    a1 = 1 / (1 + g * (g + k))
    a2 = g * a1
    a3 = g * a2
  }

  mutating func process(_ x: Float) -> Float {
    let v3 = x - ic2
    let v1 = a1 * ic1 + a2 * v3
    let v2 = ic2 + a2 * ic1 + a3 * v3
    ic1 = 2 * v1 - ic1
    ic2 = 2 * v2 - ic2
    return v2
  }
}

// The DSP, apart from Core Audio so `--muffle-self-test` can run it on a synthetic tone.
final class MuffleProcessor {
  let state: MuffleState
  let sampleRate: Float
  var filters: [SVFLowPass] // L1, L2, R1, R2.
  let upStep: Float, downStep: Float, declickStep: Float
  var entry: Float = 0 // The declick fade, once at the start.
  var countdown = 0 // Samples until the next control update.
  var level: Float = 1, levelStep: Float = 0
  // Diagnostics, logged when the muffle stops.
  var blocks = 0
  var peakIn: Float = 0, peakOut: Float = 0
  var badInput = 0, filterResets = 0 // Non-finite samples from the tap, and filters reset for them.
  var layout = ""

  init(state: MuffleState, sampleRate: Float) {
    self.state = state
    self.sampleRate = sampleRate
    filters = [SVFLowPass](repeating: SVFLowPass(), count: 4)
    upStep = 1 / (Muffle.fadeIn * sampleRate)
    downStep = 1 / (Muffle.fadeOut * sampleRate)
    declickStep = 1 / (Muffle.declick * sampleRate)
    for f in filters.indices { filters[f].set(cutoff: Muffle.open, sampleRate: sampleRate) }
  }

  func render(input inputs: UnsafeMutableAudioBufferListPointer, output outputs: UnsafeMutableAudioBufferListPointer) {
    for buffer in outputs { if let data = buffer.mData { memset(data, 0, Int(buffer.mDataByteSize)) } }
    blocks += 1
    if blocks == 10 {
      // Once, early: a one-off allocation for the log, not per block.
      let describe = { (list: UnsafeMutableAudioBufferListPointer) in
        list.map { "\($0.mNumberChannels)ch/\($0.mDataByteSize)B" }.joined(separator: ",")
      }
      layout = "in [\(describe(inputs))] out [\(describe(outputs))]"
    }
    // The tap's stream is the last input (an output device with its own inputs lists those
    // first). It's 32-bit float stereo, interleaved or not.
    guard let source = inputs.last, let sourceData = source.mData else { return }
    let sourceChannels = Int(max(1, source.mNumberChannels))
    let frames = Int(source.mDataByteSize) / (MemoryLayout<Float>.size * sourceChannels)
    let samples = sourceData.assumingMemoryBound(to: Float.self)

    // The first two output channels, wherever they live (no allocation on this thread).
    var left: (UnsafeMutablePointer<Float>, Int, Int, Int)? // data, stride, offset, frames
    var right: (UnsafeMutablePointer<Float>, Int, Int, Int)?
    for buffer in outputs {
      guard let data = buffer.mData?.assumingMemoryBound(to: Float.self), buffer.mNumberChannels > 0 else { continue }
      let channels = Int(buffer.mNumberChannels)
      let capacity = Int(buffer.mDataByteSize) / (MemoryLayout<Float>.size * channels)
      for c in 0..<channels {
        if left == nil { left = (data, channels, c, capacity) } else if right == nil { right = (data, channels, c, capacity) }
      }
      if right != nil { break }
    }
    guard let left else { return }

    let target = state.target
    let gainDB = 20 * log10(max(state.gain, 0.0001))
    var mix = state.mix
    for frame in 0..<frames {
      if countdown == 0 {
        // Advance the envelope one control period and aim the filter and level at its end.
        let n = Float(Muffle.control)
        mix = target > mix ? min(target, mix + upStep * n) : max(target, mix - downStep * n)
        let eased = mix * mix * (3 - 2 * mix) // Smoothstep: slow start, slow finish.
        let cutoff = Muffle.open * pow(Muffle.cutoff / Muffle.open, eased)
        for f in filters.indices { filters[f].set(cutoff: cutoff, sampleRate: sampleRate) }
        let next = pow(10, gainDB * eased / 20) // The level moves in decibels.
        levelStep = (next - level) / n
        countdown = Muffle.control
      }
      countdown -= 1
      level += levelStep
      entry = min(1, entry + declickStep)
      let scale = level * entry
      var inL = samples[frame * sourceChannels]
      var inR = samples[frame * sourceChannels + min(1, sourceChannels - 1)]
      // One NaN or infinity would stick in the filters' state and silence the copy for good.
      if !inL.isFinite || !inR.isFinite {
        badInput += 1
        if !inL.isFinite { inL = 0 }
        if !inR.isFinite { inR = 0 }
      }
      var l = filters[1].process(filters[0].process(inL)) * scale
      var r = filters[3].process(filters[2].process(inR)) * scale
      if !l.isFinite || !r.isFinite {
        filterResets += 1
        for f in filters.indices { filters[f].ic1 = 0; filters[f].ic2 = 0 }
        l = 0; r = 0
      }
      peakIn = max(peakIn, abs(inL))
      peakOut = max(peakOut, abs(l))
      if let right {
        if frame < left.3 { left.0[frame * left.1 + left.2] = l }
        if frame < right.3 { right.0[frame * right.1 + right.2] = r }
      } else if frame < left.3 {
        left.0[frame * left.1 + left.2] = (l + r) * 0.5
      }
    }
    state.mix = mix
  }

  var summary: String {
    "\(blocks) blocks at \(Int(sampleRate)) Hz, \(layout), peak in \(peakIn), peak out \(peakOut), non-finite input \(badInput), filter resets \(filterResets)"
  }
}

// Deterministic: a synthetic tone through the real render path, never speakers or a tap.
func testMuffleProcessor() {
  let rate: Float = 44100, frames = 512
  let state = MuffleState()
  let processor = MuffleProcessor(state: state, sampleRate: rate)
  func block(_ list: UnsafeMutablePointer<AudioBufferList>, _ data: UnsafeMutablePointer<Float>) {
    list.pointee.mNumberBuffers = 1
    list.pointee.mBuffers = AudioBuffer(mNumberChannels: 2, mDataByteSize: UInt32(frames * 2 * 4), mData: data)
  }
  let input = UnsafeMutablePointer<Float>.allocate(capacity: frames * 2)
  let output = UnsafeMutablePointer<Float>.allocate(capacity: frames * 2)
  let inList = UnsafeMutablePointer<AudioBufferList>.allocate(capacity: 1)
  let outList = UnsafeMutablePointer<AudioBufferList>.allocate(capacity: 1)
  block(inList, input); block(outList, output)
  var phase: Float = 0, sample = 0
  var maxJump: Float = 0, last: Float = 0
  func run(_ blocks: Int) -> Float { // RMS of the last block's left channel.
    var rms: Float = 0
    for _ in 0..<blocks {
      for f in 0..<frames {
        // 3 kHz: well above the muffled cutoff, so the sweep shows in the level.
        let v = 0.5 * sin(phase)
        phase += 2 * .pi * 3000 / rate
        input[f * 2] = v; input[f * 2 + 1] = v
      }
      processor.render(input: UnsafeMutableAudioBufferListPointer(inList), output: UnsafeMutableAudioBufferListPointer(outList))
      rms = 0
      for f in 0..<frames {
        let o = output[f * 2]
        precondition(o.isFinite, "non-finite output at sample \(sample)")
        if sample > Int(Muffle.declick * rate) * 2 { maxJump = max(maxJump, abs(o - last)) }
        last = o; sample += 1
        rms += o * o
      }
      rms = sqrt(rms / Float(frames))
    }
    return rms
  }
  let dry = run(20)
  precondition(dry > 0.3, "dry output too quiet: \(dry)") // A 0.5 sine is 0.35 RMS.
  state.gain = sqrt(0.2); state.target = 1
  let muffled = run(Int((Muffle.fadeIn + 0.2) * rate) / frames)
  precondition(muffled > 0 && muffled < dry * 0.1, "3 kHz should be mostly gone: \(muffled) vs \(dry)")
  state.target = 0
  let back = run(Int((Muffle.fadeOut + 0.2) * rate) / frames)
  precondition(abs(back - dry) < 0.03 && state.mix == 0, "back to dry: \(back) vs \(dry)")
  // A 3 kHz 0.5 sine moves at most ~0.21 a sample; the sweep must not add steps on top.
  precondition(maxJump < 0.25, "a step in the output: \(maxJump)")
  // The ring: waits for its delay, plays in order, goes quiet when dry, crossfades on skip.
  let ring = MuffleRing(sampleRate: rate, latencyFrames: Int(rate * 0.025))
  ring.presenceTarget = 1; ring.presence = 1
  let chunk = UnsafeMutablePointer<Float>.allocate(capacity: 8192 * 2)
  let out = UnsafeMutablePointer<Float>.allocate(capacity: 8192 * 2)
  var counter: Float = 0
  func feed(_ n: Int) { for f in 0..<n { chunk[f * 2] = counter; chunk[f * 2 + 1] = -counter; counter += 1 }; ring.write(chunk, frames: n) }
  feed(512)
  ring.read(into: out, frames: 512)
  precondition(out[0] == 0 && out[1022] == 0, "plays before its delay is queued")
  feed(1024)
  ring.read(into: out, frames: 512)
  precondition(out[0] == 0 && out[2] == 1 && out[3] == -1, "plays in order from the start")
  ring.read(into: out, frames: 512); ring.read(into: out, frames: 512) // The rest, then empty.
  precondition(out[0] == 1024 && out[1022] == 1535, "plays out what was queued")
  ring.read(into: out, frames: 512)
  precondition(out[0] == 0 && out[1022] == 0, "goes quiet when it runs dry")
  feed(8000)
  ring.read(into: out, frames: 512)
  // After an overflow skip, the tail of the block plays from the new read head.
  precondition(out[511 * 2] == counter - Float(ring.latency) + 511, "skips ahead to the usual delay when far behind")
  // The crossfade: raised-cosine from silent to full over `crossfade` seconds with no jump, and back.
  let fade = MuffleRing(sampleRate: rate)
  let ones = UnsafeMutablePointer<Float>.allocate(capacity: 8192 * 2)
  ones.initialize(repeating: 1, count: 8192 * 2)
  fade.write(ones, frames: 4096)
  fade.read(into: out, frames: 256)
  precondition(out[0] == 0 && out[510] == 0, "the copy starts silent")
  fade.presenceTarget = 1
  var previous: Float = 0, biggest: Float = 0
  let fadeBlocks = Int(Muffle.crossfade * rate) / 256 + 2
  for _ in 0..<fadeBlocks {
    fade.read(into: out, frames: 256)
    for f in 0..<256 { biggest = max(biggest, abs(out[f * 2] - previous)); previous = out[f * 2] }
    fade.write(ones, frames: 256)
  }
  precondition(abs(previous - 1) < 0.0001 && fade.full, "fades in fully within the crossfade")
  precondition(biggest < 1.1 * (.pi / 2) / (Muffle.crossfade * rate), "the fade-in has no jump: \(biggest)")
  fade.presenceTarget = 0
  var biggestOut: Float = 0
  for _ in 0..<fadeBlocks {
    fade.read(into: out, frames: 256)
    for f in 0..<256 { biggestOut = max(biggestOut, abs(out[f * 2] - previous)); previous = out[f * 2] }
    fade.write(ones, frames: 256)
  }
  precondition(fade.silent && out[510] == 0, "fades out to silence")
  precondition(biggestOut < 1.1 * (.pi / 2) / (Muffle.crossfade * rate), "the fade-out has no jump: \(biggestOut)")

  // Clickless underrun and overflow-skip tests on a continuous 440 Hz sine wave.
  let smoothRing = MuffleRing(sampleRate: rate, latencyFrames: 768)
  smoothRing.presenceTarget = 1; smoothRing.presence = 1
  var sPhase: Float = 0
  let sStep = 2 * Float.pi * 440 / rate
  func fillSine(_ buf: UnsafeMutablePointer<Float>, _ n: Int) {
    for f in 0..<n { let v = 0.6 * sin(sPhase); sPhase += sStep; buf[f * 2] = v; buf[f * 2 + 1] = v }
  }
  fillSine(chunk, 1024); smoothRing.write(chunk, frames: 1024)
  smoothRing.read(into: out, frames: 512)
  // Trigger a partial underrun (512 left, ask for 600 -> ramps down cleanly instead of popping).
  var lastS = out[511 * 2]
  var maxUnderrunJump: Float = 0
  smoothRing.read(into: out, frames: 600)
  for f in 0..<600 { maxUnderrunJump = max(maxUnderrunJump, abs(out[f * 2] - lastS)); lastS = out[f * 2] }
  // Refill and recover (ramps back in cleanly).
  fillSine(chunk, 1024); smoothRing.write(chunk, frames: 1024)
  smoothRing.read(into: out, frames: 512)
  for f in 0..<512 { maxUnderrunJump = max(maxUnderrunJump, abs(out[f * 2] - lastS)); lastS = out[f * 2] }
  precondition(smoothRing.underruns == 1, "expected 1 underrun, got \(smoothRing.underruns)")
  precondition(maxUnderrunJump < 0.08, "underrun recovery jumped: \(maxUnderrunJump)")
  // Trigger an overflow skip (crossfades smoothly instead of hard-jumping).
  fillSine(chunk, 6000); smoothRing.write(chunk, frames: 6000)
  var maxSkipJump: Float = 0
  smoothRing.read(into: out, frames: 512)
  for f in 0..<512 { maxSkipJump = max(maxSkipJump, abs(out[f * 2] - lastS)); lastS = out[f * 2] }
  precondition(smoothRing.skips == 1, "expected 1 skip, got \(smoothRing.skips)")
  precondition(maxSkipJump < 0.08, "overflow skip jumped: \(maxSkipJump)")

  // Full handover continuity test: processor + ring + dryPlayed drain + level unity at junction.
  let hState = MuffleState()
  let hProc = MuffleProcessor(state: hState, sampleRate: rate)
  let hRing = MuffleRing(sampleRate: rate, latencyFrames: 768)
  var hPhase: Float = 0
  let hFreqStep = 2 * Float.pi * 1000 / rate // 1 kHz: well below 20 kHz dry cutoff, above 550 Hz muffled cutoff.
  func pumpBlock() -> Float {
    for f in 0..<frames {
      let v = 0.5 * sin(hPhase); hPhase += hFreqStep
      input[f * 2] = v; input[f * 2 + 1] = v
    }
    hProc.render(input: UnsafeMutableAudioBufferListPointer(inList), output: UnsafeMutableAudioBufferListPointer(outList))
    hRing.write(output, frames: frames)
    if hState.target == 0 && hState.mix <= 0.0001 { hRing.markDryIfNeeded() } else { hRing.clearDryMark() }
    hRing.read(into: out, frames: frames)
    var sum: Float = 0
    for f in 0..<frames { sum += out[f * 2] * out[f * 2] }
    return sqrt(sum / Float(frames))
  }
  // Prewarm dry while copy is silent.
  for _ in 0..<4 { _ = pumpBlock() }
  precondition(hRing.primed && hRing.silent, "prewarmed and silent before engage")
  // Engage: fade in dry copy, verify unity RMS (0.5 sine = 0.3535 RMS) with no loudness boost.
  hRing.presenceTarget = 1
  var rmsDryIn: Float = 0
  for _ in 0..<6 { rmsDryIn = pumpBlock() }
  let expectedRMS: Float = 0.5 / sqrt(2)
  precondition(hRing.full && abs(rmsDryIn - expectedRMS) < 0.02, "dry copy level mismatch at engage: \(rmsDryIn) vs \(expectedRMS)")
  // Muffle in, then fade back out to dry.
  hState.gain = sqrt(0.2); hState.target = 1
  let muffleBlocks = Int((Muffle.fadeIn + 0.15) * rate) / frames
  var rmsMuffled: Float = 0
  for _ in 0..<muffleBlocks { rmsMuffled = pumpBlock() }
  precondition(rmsMuffled < expectedRMS * 0.25, "1 kHz should be muffled: \(rmsMuffled)")
  hState.target = 0
  // Pump until processor hits mix == 0, then verify dryPlayed waits until queued samples drain.
  var sawMixZeroBeforeDryPlayed = false
  var rmsDryOut: Float = 0
  for _ in 0..<(Int((Muffle.fadeOut + 0.3) * rate) / frames) {
    rmsDryOut = pumpBlock()
    if hState.mix <= 0.0001 && !hRing.dryPlayed { sawMixZeroBeforeDryPlayed = true }
    if hRing.dryPlayed { break }
  }
  precondition(sawMixZeroBeforeDryPlayed, "dryPlayed should wait for ring latency to drain")
  precondition(hRing.dryPlayed, "dryPlayed eventually becomes true")
  precondition(abs(rmsDryOut - expectedRMS) < 0.02, "dry copy level mismatch at release: \(rmsDryOut) vs \(expectedRMS)")
  // Release: fade copy out cleanly.
  hRing.presenceTarget = 0
  var lastOut = out[(frames - 1) * 2]
  var maxReleaseStep: Float = 0
  for _ in 0..<5 {
    _ = pumpBlock()
    for f in 0..<frames { maxReleaseStep = max(maxReleaseStep, abs(out[f * 2] - lastOut)); lastOut = out[f * 2] }
  }
  precondition(hRing.silent, "release faded out cleanly")
  // 1 kHz 0.5 sine max natural sample step is 0.5 * 2*pi*1000/44100 = 0.071; crossfade must not add a pop.
  precondition(maxReleaseStep < 0.10, "release crossfade added a step: \(maxReleaseStep)")

  input.deallocate(); output.deallocate(); inList.deallocate(); outList.deallocate()
  chunk.deallocate(); out.deallocate(); ones.deallocate()
  print("Muffle tests passed (dry \(dry), muffled \(muffled), back \(back), max step \(maxJump), underrun step \(maxUnderrunJump), skip step \(maxSkipJump), release step \(maxReleaseStep)).")
}

// One writer (the tap's IO thread), one reader (the output unit's render thread).
final class MuffleRing {
  let capacity = 16384 // Frames, a power of two.
  let data: UnsafeMutablePointer<Float> // Interleaved stereo.
  let written = Atomic<Int>(0)
  let read = Atomic<Int>(0)
  // Write index where the processor first reached dry (`mix == 0`), or -1 while muffled/ramping.
  // Lets `release()` wait until every remaining muffled sample in the ring has actually played.
  let dryMark = Atomic<Int>(-1)
  var reads = 0 // Reader-only, for the health check.
  var peakOut: Float = 0 // Reader-only: what the copy actually sent to the speakers.
  // Diagnostics: the copy's peak per quarter second, per-10ms handover windows, and ring health.
  var timeline = [Float](repeating: 0, count: 64)
  var engagePeaks = [Float](repeating: 0, count: 25) // 250 ms at 10 ms/bucket from engage.
  var releasePeaks = [Float](repeating: 0, count: 25) // 250 ms at 10 ms/bucket from release.
  var engageFrames = -1 // Samples elapsed since presenceTarget flipped 0 -> 1.
  var releaseFrames = -1 // Samples elapsed since presenceTarget flipped 1 -> 0.
  var engageMaxStep: Float = 0, releaseMaxStep: Float = 0
  var lastSampleL: Float = 0
  var lastTarget: Float = 0
  var renderedFrames = 0
  var badOutput = 0
  var underruns = 0, skips = 0
  var minAvailable = Int.max, maxAvailable = 0
  var lastReadFrames = 0
  let quarter: Int
  let tenMs: Int
  // The copy's level, applied as it plays so the crossfade lines up with the originals' mute.
  var presenceTarget: Float = 0 // Written by the main thread.
  var presence: Float = 0 // Reader-only.
  let presenceStep: Float
  var primed = false // Reader-only: playing, rather than waiting for `latency` frames.
  var runGain: Float = 1 // Reader-only: clickless ramp around any rare underrun.
  let latency: Int // Frames kept queued: absorbs both threads' block sizes and clock drift.

  init(sampleRate: Float, latencyFrames: Int? = nil) {
    data = .allocate(capacity: capacity * 2)
    data.initialize(repeating: 0, count: capacity * 2)
    latency = latencyFrames ?? Int(sampleRate * 0.016)
    presenceStep = 1 / (Muffle.crossfade * sampleRate)
    quarter = max(1, Int(sampleRate / 4))
    tenMs = max(1, Int(sampleRate / 100))
  }

  /// The copy has faded in completely.
  var full: Bool { presenceTarget == 1 && presence >= 1 }

  /// The copy has faded out completely.
  var silent: Bool { presenceTarget == 0 && presence <= 0 }

  /// Called on the writer thread once `state.target == 0 && state.mix <= 0.0001`.
  func markDryIfNeeded() {
    if dryMark.load(ordering: .relaxed) < 0 {
      dryMark.store(written.load(ordering: .relaxed), ordering: .releasing)
    }
  }

  func clearDryMark() {
    dryMark.store(-1, ordering: .releasing)
  }

  /// True once the output unit has played past the point where the processor became dry.
  var dryPlayed: Bool {
    let mark = dryMark.load(ordering: .acquiring)
    return mark >= 0 && read.load(ordering: .acquiring) >= mark
  }

  deinit { data.deallocate() }

  func write(_ samples: UnsafePointer<Float>, frames: Int) {
    var w = written.load(ordering: .relaxed)
    for f in 0..<frames {
      let slot = (w & (capacity - 1)) * 2
      data[slot] = samples[f * 2]
      data[slot + 1] = samples[f * 2 + 1]
      w += 1
    }
    written.store(w, ordering: .releasing)
  }

  func read(into out: UnsafeMutablePointer<Float>, frames: Int) {
    reads += 1
    lastReadFrames = frames
    let w = written.load(ordering: .acquiring)
    var r = read.load(ordering: .relaxed)
    var available = w - r
    let maxQueued = max(latency * 4, 4096)
    var skipFrom = -1
    var skipCrossfade = 0
    if available > capacity - frames || available > maxQueued {
      // Too far behind (a stall, or the clocks drifted): crossfade ahead to the usual delay.
      if primed && available >= frames {
        skipFrom = r
        skipCrossfade = min(frames, 128)
      }
      r = w - latency
      available = latency
      skips += 1
    }
    if !primed {
      if available >= latency {
        primed = true
      }
    }
    if primed {
      minAvailable = min(minAvailable, available)
      maxAvailable = max(maxAvailable, available)
    }
    let target = presenceTarget
    if target > lastTarget { engageFrames = 0 }
    else if target < lastTarget { releaseFrames = 0 }
    lastTarget = target

    let wasPrimed = primed
    let underrunning = primed && available < frames
    if underrunning { underruns += 1; primed = false }
    let playable = wasPrimed ? min(available, frames) : 0
    let fadeOutSamples = underrunning ? min(playable, 64) : 0
    let fadeOutStart = playable - fadeOutSamples
    let recoverStep: Float = 1.0 / 64.0

    for f in 0..<frames {
      presence += presence < target ? min(presenceStep, target - presence) : -min(presenceStep, presence - target)
      // Raised-cosine S-curve: zero derivative at 0 and 1, no corners or loudness bump.
      let level = 0.5 - 0.5 * cos(presence * .pi)
      var sampleL: Float = 0, sampleR: Float = 0
      if f < playable {
        let slot = (r & (capacity - 1)) * 2
        var rawL = data[slot]
        var rawR = data[slot + 1]
        if skipFrom >= 0 && f < skipCrossfade {
          let oldSlot = ((skipFrom + f) & (capacity - 1)) * 2
          let alpha = 0.5 - 0.5 * cos(Float(f + 1) / Float(skipCrossfade) * .pi)
          rawL = data[oldSlot] * (1 - alpha) + rawL * alpha
          rawR = data[oldSlot + 1] * (1 - alpha) + rawR * alpha
        }
        if underrunning && f >= fadeOutStart {
          let remain = Float(playable - 1 - f) / Float(max(1, fadeOutSamples))
          runGain = min(runGain, remain)
        } else if runGain < 1 {
          runGain = min(1, runGain + recoverStep)
        }
        sampleL = rawL * level * runGain
        sampleR = rawR * level * runGain
        if !sampleL.isFinite || !sampleR.isFinite { badOutput += 1; sampleL = 0; sampleR = 0 }
        r += 1
      } else if underrunning {
        runGain = 0
      }
      out[f * 2] = sampleL
      out[f * 2 + 1] = sampleR
      let absL = abs(sampleL)
      peakOut = max(peakOut, absL)
      let bucket = min(63, renderedFrames / quarter)
      timeline[bucket] = max(timeline[bucket], absL)
      let step = abs(sampleL - lastSampleL)
      lastSampleL = sampleL
      if engageFrames >= 0 {
        let b = engageFrames / tenMs
        if b < engagePeaks.count {
          engagePeaks[b] = max(engagePeaks[b], absL)
          engageMaxStep = max(engageMaxStep, step)
          engageFrames += 1
        } else {
          engageFrames = -1
        }
      }
      if releaseFrames >= 0 {
        let b = releaseFrames / tenMs
        if b < releasePeaks.count {
          releasePeaks[b] = max(releasePeaks[b], absL)
          releaseMaxStep = max(releaseMaxStep, step)
          releaseFrames += 1
        } else {
          releaseFrames = -1
        }
      }
      renderedFrames += 1
    }
    read.store(r, ordering: .releasing)
  }
}

final class Muffle {
  static let cutoff: Float = 550 // Hz at full muffle: voices and music through a wall.
  static let open: Float = 20000 // Hz at no muffle (clamped to 0.45*Fs), transparent when dry.
  static let fadeIn: Float = 0.25 // Seconds to full muffle: quick, like Superwhisper's.
  static let fadeOut: Float = 0.25 // Seconds back to dry (during the release's fade back in).
  static let declick: Float = 0.006 // Seconds the processor's output fades in from its first sample.
  static let releaseOut = 0.15 // Seconds the muffled sound fades away when recording stops.
  static let releaseUnmuffle = 0.3 // Seconds it then fades back in while opening up, to the switch.
  static let releaseSwitchLevel: Float = 0.3 // Fraction of the volume where the originals take over.
  static let crossfade: Float = 0.015 // Seconds the copy fades in or out as the originals' mute starts or ends.
  static let prewarmLimit = 0.5 // Seconds to wait for the copy to flow before giving up.
  static let control = 16 // Samples between filter and level updates.

  let state = MuffleState()
  private var tap = AudioObjectID(kAudioObjectUnknown)
  private var aggregate = AudioObjectID(kAudioObjectUnknown)
  private var proc: AudioDeviceIOProcID?
  private var processor: MuffleProcessor?
  private var ring: MuffleRing?
  private var unit: AudioUnit?
  private var scratch: UnsafeMutablePointer<Float>?
  private var me = AudioObjectID(kAudioObjectUnknown)
  private var targetProcesses: [AudioObjectID] = []
  private var muteTap = AudioObjectID(kAudioObjectUnknown)
  private var muteAggregate = AudioObjectID(kAudioObjectUnknown)
  private var muteProc: AudioDeviceIOProcID?
  private var outputDevice = AudioObjectID(kAudioObjectUnknown) // Where the copy plays; dipped at handovers.
  private let started = ProcessInfo.processInfo.systemUptime
  private var releaseRequestedAt: Double = 0
  private var desired: Float = 0 // The muffle asked for; held at 0 until the copy is heard.
  private var level: Float = 1 // Fraction of the volume kept while muffled (Lower to).
  // The device volume the muffle lowered: where it was, and what was last written, so the
  // release can put it back (and leave it alone if someone changed it).
  private var volume: (output: PlaybackOutput, original: [Float], last: [Float])?

  // prewarming: the tap runs unmuted and the copy plays silently until both flow.
  // playing: the originals are muted and the copy is heard, muffled or ramping.
  // releasing: back to dry; crossfading to the originals, then torn down.
  enum Phase { case prewarming, playing, releasing, done, failed }
  private(set) var phase = Phase.prewarming

  enum Failure: Error, CustomStringConvertible {
    case unsupported, permission, conflict(String), call(String, OSStatus)
    var description: String {
      switch self {
      case .unsupported: return "process taps need macOS 14.2"
      case .permission: return "System Audio Recording isn't allowed"
      case let .conflict(reason): return reason
      case let .call(name, status): return "\(name) failed (\(status))"
      }
    }
  }

  /// Starts dry; `set(level:)` then ramps the muffle in. Throws without changing anything the
  /// user hears when the tap can't be made.
  init() throws {
    guard #available(macOS 14.2, *) else { throw Failure.unsupported }
    let permission = AudioCapturePermission.status()
    FileHandle.standardError.write(Data("System audio recording permission: \(permission)\n".utf8))
    switch permission {
    case .granted: break
    case .denied: throw Failure.permission
    case .unknown:
      // Without the permission a tap reads silence while still muting everything, so never
      // start one before the answer: ask now, and this recording lowers the volume instead.
      AudioCapturePermission.request()
      throw Failure.permission
    }
    do { try build() } catch { teardown(); throw error }
  }

  @available(macOS 14.2, *)
  private func build() throws {
    // Exclude this helper so the muffled copy it plays isn't tapped again.
    var pid = getpid()
    var me = AudioObjectID(kAudioObjectUnknown)
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var bytes = UInt32(MemoryLayout<AudioObjectID>.size)
    var status = AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address,
      UInt32(MemoryLayout<pid_t>.size), &pid, &bytes, &me)
    guard status == noErr, me != kAudioObjectUnknown else { throw Failure.call("own process object", status) }
    self.me = me

    // Check whether another app's global muting tap (such as Superwhisper Muffle's 2–3.5 min
    // post-dictation warm session window) is currently hijacking output and muting this helper.
    // While Superwhisper's aggregate is running, `scrawl.helper` is muted by Superwhisper on all
    // devices; muting Superwhisper causes mutual-mute total silence, and leaving it unmuted lets
    // dry Spotify pass through Superwhisper's tap. Fall back cleanly to device-volume lowering.
    if let reason = Self.activeTapConflict() {
      throw Failure.conflict(reason)
    }

    // Snapshot the active audio-output processes once so the reader tap and mute tap cover the
    // exact same set. Limiting to active output processes (typically 1–4 instead of ~65 idle
    // processes) cuts coreaudiod's AddMuter/RemoveMuter loop from ~230 ms down to ~4–14 ms.
    let active = Self.activeOtherProcesses(excluding: me)
    targetProcesses = active.isEmpty ? Self.otherProcesses(excluding: me) : active
    guard !targetProcesses.isEmpty else { throw Failure.call("no other processes to tap", 0) }
    let names = targetProcesses.count <= 8
      ? " (" + targetProcesses.map { Self.string($0, kAudioProcessPropertyBundleID) ?? "\($0)" }.joined(separator: ", ") + ")"
      : ""
    FileHandle.standardError.write(Data("Muffle: targeting \(targetProcesses.count) \(active.isEmpty ? "all" : "active") processes\(names), not \(me)\n".utf8))

    // The reader is unmuted: the apps keep playing while the copy warms up. Muting is a second
    // tap (`startMuting`), made at the handover, so neither tap is ever reconfigured live.
    (tap, aggregate) = try Self.makeTap(processes: targetProcesses, muted: false, name: "Scrawl Muffle")

    // Match the default output device's sample rate (avoiding unnecessary SRC delay/coloration)
    // and request a smaller tap buffer size if CoreAudio allows it.
    let outputDevice = CorePlaybackOutput.defaultDevice()
    self.outputDevice = outputDevice ?? AudioObjectID(kAudioObjectUnknown)
    let deviceRate = outputDevice.flatMap { Self.nominalSampleRate($0) } ?? 0
    if deviceRate > 0 { Self.trySetSampleRate(aggregate, rate: deviceRate) }
    Self.trySetBufferFrameSize(aggregate, frames: 128)
    let rate = Self.nominalSampleRate(aggregate) ?? 48000
    let sampleRate = Float(rate)
    let tapBlock = Int(Self.bufferFrameSize(aggregate) ?? 512)
    let outputBlock = Int(outputDevice.flatMap { Self.bufferFrameSize($0) } ?? 512)
    let ringLatency = max(Int(sampleRate * 0.016), outputBlock + min(tapBlock, 256))
    FileHandle.standardError.write(Data("Muffle: tap \(Int(rate)) Hz / \(tapBlock)f, output \(Int(deviceRate)) Hz / \(outputBlock)f, ring latency \(ringLatency)f (\(String(format: "%.1f", Float(ringLatency) * 1000 / sampleRate)) ms)\n".utf8))

    let processor = MuffleProcessor(state: self.state, sampleRate: sampleRate)
    self.processor = processor
    let ring = MuffleRing(sampleRate: sampleRate, latencyFrames: ringLatency)
    self.ring = ring
    try startOutput(ring: ring, sampleRate: sampleRate)

    // The tap's IO thread filters into `scratch`, then queues it for the output unit.
    let scratchFrames = 8192
    let scratch = UnsafeMutablePointer<Float>.allocate(capacity: scratchFrames * 2)
    self.scratch = scratch
    var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: 2, mDataByteSize: 0, mData: scratch))
    let state = self.state
    status = AudioDeviceCreateIOProcIDWithBlock(&proc, aggregate, nil) { _, input, _, _, _ in
      let inputs = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
      guard let source = inputs.last, source.mNumberChannels > 0 else { return }
      let frames = min(scratchFrames, Int(source.mDataByteSize) / (MemoryLayout<Float>.size * Int(source.mNumberChannels)))
      list.mBuffers.mDataByteSize = UInt32(frames * 2 * MemoryLayout<Float>.size)
      withUnsafeMutablePointer(to: &list) { pointer in
        processor.render(input: inputs, output: UnsafeMutableAudioBufferListPointer(pointer))
      }
      ring.write(scratch, frames: frames)
      if state.target == 0 && state.mix <= 0.0001 { ring.markDryIfNeeded() } else { ring.clearDryMark() }
    }
    guard status == noErr else { throw Failure.call("AudioDeviceCreateIOProcIDWithBlock", status) }
    status = AudioDeviceStart(aggregate, proc)
    guard status == noErr else { throw Failure.call("AudioDeviceStart", status) }
  }

  private static func nominalSampleRate(_ device: AudioObjectID) -> Float64? {
    var rate = Float64(0)
    var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyNominalSampleRate,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var bytes = UInt32(MemoryLayout<Float64>.size)
    return AudioObjectGetPropertyData(device, &address, 0, nil, &bytes, &rate) == noErr && rate > 0 ? rate : nil
  }

  private static func trySetSampleRate(_ device: AudioObjectID, rate: Float64) {
    var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyNominalSampleRate,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var settable = DarwinBoolean(false)
    guard AudioObjectIsPropertySettable(device, &address, &settable) == noErr, settable.boolValue else { return }
    var value = rate
    _ = AudioObjectSetPropertyData(device, &address, 0, nil, UInt32(MemoryLayout<Float64>.size), &value)
  }

  private static func bufferFrameSize(_ device: AudioObjectID) -> UInt32? {
    var frames: UInt32 = 0
    var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyBufferFrameSize,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var bytes = UInt32(MemoryLayout<UInt32>.size)
    return AudioObjectGetPropertyData(device, &address, 0, nil, &bytes, &frames) == noErr && frames > 0 ? frames : nil
  }

  private static func trySetBufferFrameSize(_ device: AudioObjectID, frames: UInt32) {
    var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyBufferFrameSize,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var settable = DarwinBoolean(false)
    guard AudioObjectIsPropertySettable(device, &address, &settable) == noErr, settable.boolValue else { return }
    var value = frames
    _ = AudioObjectSetPropertyData(device, &address, 0, nil, UInt32(MemoryLayout<UInt32>.size), &value)
  }

  /// Detects when another app's active global muting tap (e.g. Superwhisper Muffle during its
  /// post-dictation warm session window) is already hijacking output and muting this helper.
  static func activeTapConflict() -> String? {
    if let device = CorePlaybackOutput.defaultDevice() {
      for scope in [kAudioDevicePropertyScopeOutput, kAudioObjectPropertyScopeGlobal] {
        var muted: UInt32 = 0
        var size = UInt32(MemoryLayout<UInt32>.size)
        var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyProcessMute,
          mScope: scope, mElement: kAudioObjectPropertyElementMain)
        if AudioObjectHasProperty(device, &address),
           AudioObjectGetPropertyData(device, &address, 0, nil, &size, &muted) == noErr,
           muted != 0 {
          return "this helper is currently muted on output device \(device) (another app's audio tap is active)"
        }
      }
    }
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var bytes: UInt32 = 0
    let system = AudioObjectID(kAudioObjectSystemObject)
    guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &bytes) == noErr, bytes > 0 else { return nil }
    var objects = [AudioObjectID](repeating: 0, count: Int(bytes) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &address, 0, nil, &bytes, &objects) == noErr else { return nil }
    for object in objects {
      guard string(object, kAudioProcessPropertyBundleID) == "com.superduper.superwhisper" else { continue }
      var running: UInt32 = 0
      var size = UInt32(MemoryLayout<UInt32>.size)
      var runningAddress = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyIsRunningOutput,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
      if AudioObjectGetPropertyData(object, &runningAddress, 0, nil, &size, &running) == noErr, running != 0 {
        return "Superwhisper Muffle session is active"
      }
    }
    return nil
  }

  /// Processes currently running output, excluding this helper and Superwhisper.
  static func activeOtherProcesses(excluding me: AudioObjectID) -> [AudioObjectID] {
    otherProcesses(excluding: me).filter { object in
      var running: UInt32 = 0
      var size = UInt32(MemoryLayout<UInt32>.size)
      var runningAddress = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyIsRunningOutput,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
      return AudioObjectGetPropertyData(object, &runningAddress, 0, nil, &size, &running) == noErr && running != 0
    }
  }

  /// Every process object except this helper's and Superwhisper's.
  static func otherProcesses(excluding me: AudioObjectID = AudioObjectID(kAudioObjectUnknown)) -> [AudioObjectID] {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var bytes: UInt32 = 0
    let system = AudioObjectID(kAudioObjectSystemObject)
    guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &bytes) == noErr, bytes > 0 else { return [] }
    var objects = [AudioObjectID](repeating: 0, count: Int(bytes) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &address, 0, nil, &bytes, &objects) == noErr else { return [] }
    let myPid = getpid()
    return objects.filter { object in
      guard object != me else { return false }
      var pid: pid_t = 0
      var size = UInt32(MemoryLayout<pid_t>.size)
      var pidAddress = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyPID,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
      guard AudioObjectGetPropertyData(object, &pidAddress, 0, nil, &size, &pid) == noErr, pid != myPid else { return false }
      return string(object, kAudioProcessPropertyBundleID) != "com.superduper.superwhisper"
    }
  }

  private static func makeTap(processes: [AudioObjectID], muted: Bool, name: String) throws -> (AudioObjectID, AudioObjectID) {
    let (tap, uuid) = try makeTapOnly(processes: processes, muted: muted, name: name)
    do { return (tap, try makeAggregate(tap: uuid, name: name)) } catch {
      AudioHardwareDestroyProcessTap(tap)
      throw error
    }
  }

  /// The mute is `.muted`, not `.mutedWhenTapped`: Superwhisper keeps a `mutedWhenTapped` tap
  /// over every app (this helper included) armed while it runs, and reading a
  /// `mutedWhenTapped` tap of our own set it off too, silencing the copy. A `.muted` tap
  /// doesn't, and activates its muters as soon as it is attached to an aggregate device.
  private static func makeTapOnly(processes: [AudioObjectID], muted: Bool, name: String) throws -> (AudioObjectID, String) {
    guard !processes.isEmpty else { throw Failure.call("no other processes to tap", 0) }
    let description = CATapDescription(stereoMixdownOfProcesses: processes)
    description.name = name
    description.isPrivate = true
    description.muteBehavior = muted ? .muted : .unmuted
    var tap = AudioObjectID(kAudioObjectUnknown)
    let status = AudioHardwareCreateProcessTap(description, &tap)
    guard status == noErr else { throw Failure.call("AudioHardwareCreateProcessTap", status) }
    return (tap, description.uuid.uuidString)
  }

  /// A private aggregate holding only the tap, so an IOProc can read it.
  private static func makeAggregate(tap uuid: String, name: String) throws -> AudioObjectID {
    let aggregateDescription: [String: Any] = [
      kAudioAggregateDeviceNameKey: name,
      kAudioAggregateDeviceUIDKey: "dev.kitlangton.scrawl.muffle.\(UUID().uuidString)",
      kAudioAggregateDeviceIsPrivateKey: true,
      kAudioAggregateDeviceIsStackedKey: false,
      kAudioAggregateDeviceTapAutoStartKey: true,
      kAudioAggregateDeviceTapListKey: [[
        kAudioSubTapDriftCompensationKey: true,
        kAudioSubTapUIDKey: uuid,
      ]],
    ]
    var aggregate = AudioObjectID(kAudioObjectUnknown)
    let status = AudioHardwareCreateAggregateDevice(aggregateDescription as CFDictionary, &aggregate)
    guard status == noErr else { throw Failure.call("AudioHardwareCreateAggregateDevice", status) }
    return aggregate
  }

  /// Creates the `.muted` tap (actual muting begins when `readMuteTap` attaches it to an aggregate).
  private func startMuting() -> Bool {
    do {
      (muteTap, _) = try Self.makeTapOnly(processes: targetProcesses, muted: true, name: "Scrawl Muffle Mute")
      return true
    } catch {
      FileHandle.standardError.write(Data("Muffle: couldn't mute (\(error))\n".utf8))
      stopMuting()
      return false
    }
  }

  /// Attaches the mute tap to a private aggregate (which triggers `HALS_Client::AddMuter`) and
  /// starts an empty IOProc on it. Returns false if attaching the aggregate failed.
  private func readMuteTap() -> Bool {
    guard muteTap != kAudioObjectUnknown else { return false }
    var uid: Unmanaged<CFString>?
    var address = AudioObjectPropertyAddress(mSelector: kAudioTapPropertyUID,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var bytes = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(muteTap, &address, 0, nil, &bytes, &uid) == noErr, let uid else { return false }
    do {
      muteAggregate = try Self.makeAggregate(tap: uid.takeRetainedValue() as String, name: "Scrawl Muffle Mute")
      var status = AudioDeviceCreateIOProcIDWithBlock(&muteProc, muteAggregate, nil) { _, _, _, _, _ in }
      guard status == noErr else { throw Failure.call("mute IOProc", status) }
      status = AudioDeviceStart(muteAggregate, muteProc)
      guard status == noErr else { throw Failure.call("mute AudioDeviceStart", status) }
      return true
    } catch {
      FileHandle.standardError.write(Data("Muffle: couldn't read the mute tap (\(error))\n".utf8))
      stopReadingMuteTap()
      return false
    }
  }

  /// The apps are heard again as soon as nothing reads the mute tap.
  private func stopMuting() {
    stopReadingMuteTap()
    if muteTap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(muteTap) }
    muteTap = AudioObjectID(kAudioObjectUnknown)
  }

  private func stopReadingMuteTap() {
    if muteAggregate != kAudioObjectUnknown {
      if let muteProc {
        AudioDeviceStop(muteAggregate, muteProc)
        AudioDeviceDestroyIOProcID(muteAggregate, muteProc)
      }
      AudioHardwareDestroyAggregateDevice(muteAggregate)
    }
    muteProc = nil
    muteAggregate = AudioObjectID(kAudioObjectUnknown)
  }

  /// A default-output unit (it follows the user's output device) that plays the ring.
  private func startOutput(ring: MuffleRing, sampleRate: Float) throws {
    var description = AudioComponentDescription(componentType: kAudioUnitType_Output,
      componentSubType: kAudioUnitSubType_DefaultOutput, componentManufacturer: kAudioUnitManufacturer_Apple,
      componentFlags: 0, componentFlagsMask: 0)
    guard let component = AudioComponentFindNext(nil, &description) else { throw Failure.call("default output unit", 0) }
    var status = AudioComponentInstanceNew(component, &unit)
    guard status == noErr, let unit else { throw Failure.call("AudioComponentInstanceNew", status) }
    var format = AudioStreamBasicDescription(mSampleRate: Float64(sampleRate), mFormatID: kAudioFormatLinearPCM,
      mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked, mBytesPerPacket: 8, mFramesPerPacket: 1,
      mBytesPerFrame: 8, mChannelsPerFrame: 2, mBitsPerChannel: 32, mReserved: 0)
    status = AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0,
      &format, UInt32(MemoryLayout<AudioStreamBasicDescription>.size))
    guard status == noErr else { throw Failure.call("output stream format", status) }
    var callback = AURenderCallbackStruct(inputProc: { refCon, _, _, _, frames, data in
      let ring = Unmanaged<MuffleRing>.fromOpaque(refCon).takeUnretainedValue()
      guard let buffer = UnsafeMutableAudioBufferListPointer(data)?.first,
            let out = buffer.mData?.assumingMemoryBound(to: Float.self) else { return noErr }
      ring.read(into: out, frames: Int(frames))
      return noErr
    }, inputProcRefCon: Unmanaged.passUnretained(ring).toOpaque())
    status = AudioUnitSetProperty(unit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0,
      &callback, UInt32(MemoryLayout<AURenderCallbackStruct>.size))
    guard status == noErr else { throw Failure.call("output render callback", status) }
    status = AudioUnitInitialize(unit)
    guard status == noErr else { throw Failure.call("AudioUnitInitialize", status) }
    status = AudioOutputUnitStart(unit)
    guard status == noErr else { throw Failure.call("AudioOutputUnitStart", status) }
  }

  /// `level` is the fraction of the loudness kept at full muffle; nil ramps back to dry.
  func set(level: Float?) {
    if let level {
      // The muffle adds to the lowering: the device volume goes down to `level` as `start N`
      // would, and the filter changes only the sound (`engage` falls back to scaling the copy on
      // an output without volume control).
      self.level = max(0, min(1, level))
      state.gain = 1
      desired = 1
      ring?.clearDryMark()
      releaseRequestedAt = 0
      if phase == .releasing { phase = .playing } // Asked again before it finished.
    } else {
      desired = 0
      if releaseRequestedAt == 0 { releaseRequestedAt = ProcessInfo.processInfo.systemUptime }
    }
    // Stopping keeps the muffle: the release fades it out and the originals fade in clean.
    if phase == .playing && desired > 0 { state.target = desired }
  }

  /// True once the processor has reached dry AND the ring has finished playing past that point
  /// (with a safety timeout in case the tap stops delivering blocks).
  var dry: Bool {
    guard state.target == 0 && state.mix <= 0.0001 else { return false }
    if ring?.dryPlayed == true { return true }
    return releaseRequestedAt > 0 && ProcessInfo.processInfo.systemUptime - releaseRequestedAt > Double(Self.fadeOut) + 0.35
  }

  /// Moves the handover along. Returns true while it needs calling again soon (every few ms).
  func tick(now: Double) -> Bool {
    switch phase {
    case .prewarming:
      if desired == 0 {
        // Stopped before the copy was heard: nothing was muted, so just go.
        phase = .done
        teardown()
        return false
      }
      if ready {
        engage()
      } else if now - started > Self.prewarmLimit {
        // Nothing was ever muted, so giving up is silent: the caller lowers the volume.
        FileHandle.standardError.write(Data("Muffle didn't start (\(health))\n".utf8))
        phase = .failed
        teardown()
        return false
      }
      return true
    case .playing:
      if desired == 0 { phase = .releasing }
      return phase == .releasing || !dry && state.mix < state.target
    case .releasing:
      release()
      phase = .done
      return false
    case .done, .failed:
      return false
    }
  }

  /// The tap reads, the output plays, and the tap isn't handed pure zeros while an app plays.
  private var ready: Bool {
    guard let processor, let ring, processor.blocks >= 3, ring.reads >= 3, ring.primed else { return false }
    return processor.peakIn > 0 || !Self.othersPlaying()
  }

  /// Hands over from the originals to the copy. `startMuting` creates the `.muted` tap (no mute
  /// yet); `readMuteTap` attaches it to an aggregate, triggering `AddMuter` for our active process
  /// list (~4–14 ms). Starting the 15 ms copy fade-in right as `readMuteTap` runs aligns the
  /// AUHAL render pipeline (~10–15 ms) with when `AddMuter` lands at the output mixer.
  private func engage() {
    var ok = false
    if let output = dipOutput(), let original = output.read(), original.contains(where: { $0 > 0.001 }) {
      // Dip to silence, switch, and come back up to the lowered volume, muffling.
      let (ramp, hold) = dipTiming()
      let level = self.level
      VolumeDip.around(output, ramp: ramp, hold: hold, upTo: { ok ? level : 1 }) { ok = handOver() }
      if ok { volume = (output, original, output.read() ?? original.map { $0 * level }) }
    } else {
      // No volume to lower: scale the copy instead (the filter takes off loudness too).
      state.gain = sqrt(level)
      ok = handOver()
    }
    if !ok { teardown() }
  }

  /// Puts the device volume back at once (the helper is quitting mid-recording), unless someone
  /// changed it.
  func restoreVolume() {
    guard let volume, let current = volume.output.read(),
          zip(current, volume.last).allSatisfy({ abs($0 - $1) < 0.002 }) else { return }
    _ = volume.output.write(volume.original)
    self.volume = nil
  }

  /// The output to dip during a handover: the device the muffle started on, if it's still the
  /// default and has a writable volume.
  private func dipOutput() -> PlaybackOutput? {
    guard let output = CorePlaybackOutput.current(), output.device == outputDevice else { return nil }
    return output
  }

  /// How long the dip ramps, and how long it holds after the switch so the junction has played
  /// out of the device (its latency and buffer, plus the few ms a mute takes to land).
  private func dipTiming() -> (Double, Double) {
    guard outputDevice != kAudioObjectUnknown else { return (0.04, 0.05) }
    let rate = Self.nominalSampleRate(outputDevice) ?? 48000
    let frames = Double(Self.uint(outputDevice, kAudioDevicePropertyLatency, scope: kAudioDevicePropertyScopeOutput) ?? 0)
      + Double(Self.uint(outputDevice, kAudioDevicePropertySafetyOffset, scope: kAudioDevicePropertyScopeOutput) ?? 0)
      + 2 * Double(Self.bufferFrameSize(outputDevice) ?? 512)
    let transport = Self.uint(outputDevice, kAudioDevicePropertyTransportType, scope: kAudioObjectPropertyScopeGlobal) ?? 0
    let wireless = transport == kAudioDeviceTransportTypeBluetooth || transport == kAudioDeviceTransportTypeBluetoothLE
      || transport == kAudioDeviceTransportTypeAirPlay
    // Wireless outputs apply volume out of step with their ~200 ms audio pipeline.
    let timing = wireless ? (0.08, frames / rate + 0.25) : (0.04, frames / rate + 0.03)
    FileHandle.standardError.write(Data(String(format: "Muffle dip: ramp %.0f ms, hold %.0f ms%@\n",
      timing.0 * 1000, timing.1 * 1000, wireless ? " (wireless)" : "").utf8))
    return timing
  }

  private static func uint(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope) -> UInt32? {
    var value: UInt32 = 0
    var address = AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    var bytes = UInt32(MemoryLayout<UInt32>.size)
    return AudioObjectGetPropertyData(object, &address, 0, nil, &bytes, &value) == noErr ? value : nil
  }

  /// The switch itself, run at silence inside the dip. False if it failed (nothing muted).
  private func handOver() -> Bool {
    guard let ring else { return false }
    let t0 = ProcessInfo.processInfo.systemUptime
    guard startMuting() else {
      // Nothing is muted and the copy is still silent: the caller lowers the volume instead.
      phase = .failed
      return false
    }
    let t1 = ProcessInfo.processInfo.systemUptime
    ring.presenceTarget = 1
    guard readMuteTap() else {
      ring.presenceTarget = 0
      phase = .failed
      return false
    }
    let t2 = ProcessInfo.processInfo.systemUptime
    let deadline = ProcessInfo.processInfo.systemUptime + 0.2
    while !ring.full && ProcessInfo.processInfo.systemUptime < deadline { usleep(2000) }
    let t3 = ProcessInfo.processInfo.systemUptime
    phase = .playing
    state.target = desired
    FileHandle.standardError.write(Data(
      String(format: "Muffle on (tap %.1f ms, muteAgg %.1f ms, fade %.1f ms; %@); %@\n",
        (t1 - t0) * 1000, (t2 - t1) * 1000, (t3 - t2) * 1000, health, routing).utf8))
    return true
  }

  /// The reverse at dry: stop the mute aggregate while the copy is still at full dry presence,
  /// then destroy the mute tap (`RemoveMuter`, ~4–14 ms) in parallel with fading the copy out
  /// over 15 ms so both cross smoothly at the output mixer, then tear down.
  private func release() {
    guard let ring else { teardown(); return }
    let clock = { ProcessInfo.processInfo.systemUptime }
    let switchLevel = Self.releaseSwitchLevel
    // Ease-in to the switch, ease-out after it (half the time that would keep the slope where
    // they meet: the user wanted the rise quicker).
    let riseAfter = 0.5 * Self.releaseUnmuffle * Double((1 - switchLevel) / switchLevel)
    var output = volume?.output
    let original = volume?.original ?? []
    var last = volume?.last ?? original
    let lowered = level
    volume = nil
    // Moves the volume along `shape` (a fraction of the original). False if it failed or
    // someone moved the volume meanwhile, after which it's left alone.
    func glide(_ length: Double, _ shape: (Float) -> Float) -> Bool {
      guard let out = output else { return false }
      guard let current = out.read(), zip(current, last).allSatisfy({ abs($0 - $1) < 0.002 }) else {
        output = nil; return false
      }
      let begin = clock()
      while true {
        let t = Float(min(1, (clock() - begin) / length))
        let values = original.map { $0 * shape(t) }
        guard out.write(values) else { _ = out.write(original); output = nil; return false }
        last = out.read() ?? values
        if t >= 1 { return true }
        usleep(2000)
      }
    }
    // 1. The muffled sound fades away.
    _ = glide(Self.releaseOut) { lowered * (0.5 + 0.5 * cos($0 * .pi)) }
    // 2. It fades back in, still muffled, opening up as it rises.
    state.target = 0
    let t0 = clock()
    _ = glide(Self.releaseUnmuffle) { switchLevel * (1 - cos($0 * .pi / 2)) }
    let deadline = clock() + 0.3
    while !dry && clock() < deadline { usleep(2000) }
    // 3. Clear and still quiet: hand over to the originals, where the jump is too soft to hear.
    let t1 = clock()
    stopReadingMuteTap()
    ring.presenceTarget = 0
    stopMuting()
    let t2 = clock()
    // 4. The originals keep rising to where the volume was.
    if glide(riseAfter, { switchLevel + (1 - switchLevel) * sin($0 * .pi / 2) }) { _ = output?.write(original) }
    let wait = clock() + 0.3
    while !ring.silent && clock() < wait { usleep(2000) }
    usleep(20_000) // Let the output unit's final silent buffer drain.
    FileHandle.standardError.write(Data(
      String(format: "Muffle release (unmuffle %.0f ms, switch %.1f ms, at %.0f%% volume, rise %.0f ms%@)\n",
        (t1 - t0) * 1000, (t2 - t1) * 1000, switchLevel * 100, riseAfter * 1000,
        original.isEmpty ? ", no volume control" : "").utf8))
    teardown()
  }


  /// Where audio is going: the default output, and the device the output unit actually plays to.
  var routing: String {
    func describe(_ device: AudioObjectID) -> String {
      var rate = Float64(0)
      var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyNominalSampleRate,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
      var size = UInt32(MemoryLayout<Float64>.size)
      _ = AudioObjectGetPropertyData(device, &address, 0, nil, &size, &rate)
      return "\(device) \(Self.string(device, kAudioObjectPropertyName) ?? "?") \(Int(rate)) Hz"
    }
    var text = "default output " + (CorePlaybackOutput.defaultDevice().map(describe) ?? "none")
    if let device = CorePlaybackOutput.defaultDevice() {
      var volumes: [String] = []
      for element: UInt32 in [0, 1, 2] {
        var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyVolumeScalar,
          mScope: kAudioDevicePropertyScopeOutput, mElement: element)
        var value: Float = -1
        var size = UInt32(MemoryLayout<Float>.size)
        if AudioObjectGetPropertyData(device, &address, 0, nil, &size, &value) == noErr {
          volumes.append("\(element):\(String(format: "%.2f", value))")
        }
      }
      var muteAddress = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyMute,
        mScope: kAudioDevicePropertyScopeOutput, mElement: kAudioObjectPropertyElementMain)
      var mute: UInt32 = 9
      var size = UInt32(MemoryLayout<UInt32>.size)
      _ = AudioObjectGetPropertyData(device, &muteAddress, 0, nil, &size, &mute)
      text += " volume [\(volumes.joined(separator: " "))] mute \(mute)"
    }
    text += "; playing: " + Self.playingProcesses()
    if let unit {
      var device = AudioObjectID(0)
      var size = UInt32(MemoryLayout<AudioObjectID>.size)
      AudioUnitGetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &device, &size)
      var running: UInt32 = 0
      size = UInt32(MemoryLayout<UInt32>.size)
      AudioUnitGetProperty(unit, kAudioOutputUnitProperty_IsRunning, kAudioUnitScope_Global, 0, &running, &size)
      text += ", output unit on \(describe(device)) running \(running)"
    }
    return text
  }

  /// Processes the HAL says are running output: pid, bundle ID, and whether it's this helper.
  static func playingProcesses() -> String {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var bytes: UInt32 = 0
    let system = AudioObjectID(kAudioObjectSystemObject)
    guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &bytes) == noErr, bytes > 0 else { return "?" }
    var objects = [AudioObjectID](repeating: 0, count: Int(bytes) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &address, 0, nil, &bytes, &objects) == noErr else { return "?" }
    var found: [String] = []
    for object in objects {
      var running: UInt32 = 0
      var size = UInt32(MemoryLayout<UInt32>.size)
      var runningAddress = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyIsRunningOutput,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
      guard AudioObjectGetPropertyData(object, &runningAddress, 0, nil, &size, &running) == noErr, running != 0 else { continue }
      var pid: pid_t = 0
      size = UInt32(MemoryLayout<pid_t>.size)
      var pidAddress = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyPID,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
      _ = AudioObjectGetPropertyData(object, &pidAddress, 0, nil, &size, &pid)
      let bundle = string(object, kAudioProcessPropertyBundleID) ?? "?"
      found.append("\(object)/\(pid)/\(bundle)\(pid == getpid() ? "(me)" : "")")
    }
    return found.isEmpty ? "none" : found.joined(separator: ", ")
  }

  var health: String { "\(processor?.blocks ?? 0) tap blocks, \(ring?.reads ?? 0) output reads, peak in \(processor?.peakIn ?? 0)" }

  static func othersPlaying() -> Bool {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var bytes: UInt32 = 0
    let system = AudioObjectID(kAudioObjectSystemObject)
    guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &bytes) == noErr, bytes > 0 else { return false }
    var objects = [AudioObjectID](repeating: 0, count: Int(bytes) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &address, 0, nil, &bytes, &objects) == noErr else { return false }
    let me = getpid()
    return objects.contains { object in
      var pid: pid_t = 0
      var size = UInt32(MemoryLayout<pid_t>.size)
      var pidAddress = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyPID,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
      guard AudioObjectGetPropertyData(object, &pidAddress, 0, nil, &size, &pid) == noErr, pid != me else { return false }
      var running: UInt32 = 0
      size = UInt32(MemoryLayout<UInt32>.size)
      var runningAddress = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyIsRunningOutput,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
      return AudioObjectGetPropertyData(object, &runningAddress, 0, nil, &size, &running) == noErr && running != 0
    }
  }

  func teardown() {
    stopMuting()
    if aggregate != kAudioObjectUnknown {
      if let processor {
        FileHandle.standardError.write(Data("Muffle: \(processor.summary), \(ring?.reads ?? 0) output reads (last \(ring?.lastReadFrames ?? 0)f), peak played \(ring?.peakOut ?? 0)\n".utf8))
        if let ring {
          let used = min(64, ring.renderedFrames / ring.quarter + 1)
          let peaks = ring.timeline.prefix(used).map { String(format: "%.2f", $0) }.joined(separator: " ")
          let eng = ring.engagePeaks.prefix(12).map { String(format: "%.2f", $0) }.joined(separator: " ")
          let rel = ring.releasePeaks.prefix(12).map { String(format: "%.2f", $0) }.joined(separator: " ")
          let minAvail = ring.minAvailable == Int.max ? -1 : ring.minAvailable
          FileHandle.standardError.write(Data("Muffle ring: avail \(minAvail)..\(ring.maxAvailable)f (target \(ring.latency)f), underruns \(ring.underruns), skips \(ring.skips), engage 10ms [\(eng)] (maxStep \(String(format: "%.3f", ring.engageMaxStep))), release 10ms [\(rel)] (maxStep \(String(format: "%.3f", ring.releaseMaxStep)))\n".utf8))
          FileHandle.standardError.write(Data("Muffle played per 0.25 s: \(peaks); non-finite output \(ring.badOutput); \(routing)\n".utf8))
        }
      }
      if let proc {
        AudioDeviceStop(aggregate, proc)
        AudioDeviceDestroyIOProcID(aggregate, proc)
      }
      AudioHardwareDestroyAggregateDevice(aggregate)
    }
    // After the tap's IO has stopped, so nothing writes the ring the output unit reads.
    if let unit {
      AudioOutputUnitStop(unit)
      AudioUnitUninitialize(unit)
      AudioComponentInstanceDispose(unit)
    }
    unit = nil
    ring = nil
    scratch?.deallocate()
    scratch = nil
    if tap != kAudioObjectUnknown, #available(macOS 14.2, *) { AudioHardwareDestroyProcessTap(tap) }
    proc = nil
    aggregate = AudioObjectID(kAudioObjectUnknown)
    tap = AudioObjectID(kAudioObjectUnknown)
  }

  deinit { teardown() }

  static func string(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
    var address = AudioObjectPropertyAddress(mSelector: selector,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var value: Unmanaged<CFString>?
    var bytes = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(object, &address, 0, nil, &bytes, &value) == noErr,
          let value else { return nil }
    return value.takeRetainedValue() as String
  }
}
