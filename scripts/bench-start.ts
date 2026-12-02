import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Config, Console, Data, Effect, FileSystem, Path, Runtime, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

// Times recording start (`recording_start_ms`, main-thread time in `start_recording_with_target`)
// and its stages, through the real picker, Metal overlay, microphone and ScreenCaptureKit.
//   bun scripts/bench-start.ts [--quick-stop]
// `--quick-stop` stops both workers at once, checking clean joins rather than timing. Needs Screen
// Recording and Microphone grants, `ffprobe`, and an awake screen someone is using:
// `perf/screen-guard.sh` refuses on the Studio, so run it on the MacBook Pro under `/tmp/pro-gui.lock`.
// One process: warmup + seven starts, matching repeated captures in the menu-bar app.
// Build separately so compiler/cache state never enters the timing.

/** A failed check. The runner prints the message (when there is one) and exits 1. */
class BenchFailed extends Data.TaggedError("BenchFailed")<{ readonly message: string }> {
  override readonly [Runtime.errorReported] = false;
}

const STAGES = ["picker_prep_ms", "picker_open_ms", "target_discovery_ms", "metal_open_ms", "audio_start_ms", "sck_start_ms", "recording_start_ms"];

// The ffprobe report: the frame count of the first video stream.
const Probe = Schema.fromJsonString(Schema.Struct({
  streams: Schema.optional(Schema.Array(Schema.Struct({ nb_read_frames: Schema.optional(Schema.Union([Schema.String, Schema.Number])) }))),
}));
const decodeProbe = Schema.decodeUnknownOption(Probe);
// One START_RUN line: the benchmark's own JSON for that run, printed back as it came.
const decodeRun = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? Number.NaN;
const summarize = (xs: number[]) => {
  const mid = median(xs);
  return { median: mid, mad: median(xs.map(x => Math.abs(x - mid))), min: Math.min(...xs), max: Math.max(...xs) };
};
const text = <E>(stream: Stream.Stream<Uint8Array, E>) => stream.pipe(Stream.decodeText, Stream.mkString);

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const binary = path.resolve(yield* Config.String("SCRAWL_BIN").pipe(Config.withDefault("target/debug/scrawl")));
  const quickStop = process.argv.includes("--quick-stop");
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "scrawl-start-" });
  // Runs a command to its end and returns its exit code, stdout and stderr.
  const run = (command: string, args: ReadonlyArray<string>, options: ChildProcess.CommandOptions = {}) =>
    Effect.scoped(Effect.gen(function* () {
      const child = yield* spawner.spawn(ChildProcess.make(command, args, options));
      return yield* Effect.all([child.exitCode, text(child.stdout), text(child.stderr)], { concurrency: "unbounded" });
    }));

  // The guard prints its own reason on stderr.
  const guard = yield* Effect.scoped(Effect.flatMap(
    spawner.spawn(ChildProcess.make(path.resolve(import.meta.dir, "../perf/screen-guard.sh"), [], { stdout: "ignore", stderr: "inherit" })),
    (child) => child.exitCode,
  ));
  if (guard !== 0) return yield* new BenchFailed({ message: "" });

  // -i keeps the Mac from idle-sleeping mid-run; never -d/-u, which wake the display. The run is
  // killed after two minutes, which ends it with a non-zero exit code.
  const [code, stdout, stderr] = yield* Effect.scoped(Effect.gen(function* () {
    const child = yield* spawner.spawn(ChildProcess.make("caffeinate", ["-i", binary], {
      env: { SCRAWL_BENCH_START: root, SCRAWL_BENCH_QUICK_STOP: quickStop ? "1" : "0" }, extendEnv: true,
    }));
    yield* Effect.forkScoped(Effect.sleep("120 seconds").pipe(Effect.andThen(child.kill()), Effect.ignore));
    return yield* Effect.all([child.exitCode, text(child.stdout), text(child.stderr)], { concurrency: "unbounded" });
  }));
  if (code !== 0) return yield* new BenchFailed({ message: `benchmark exited ${code}\n${stderr}\n${stdout}` });
  const runs = yield* Effect.forEach(
    stdout.split("\n").filter(line => line.startsWith("START_RUN ")),
    line => decodeRun(line.slice(10)).pipe(Effect.mapError(() => new BenchFailed({ message: `Unreadable run: ${line}` }))),
  );
  if (runs.length !== 8) return yield* new BenchFailed({ message: `Expected 8 runs, got ${runs.length}\n${stderr}\n${stdout}` });
  const stages: Record<string, number[]> = {};
  for (const [, stage, value] of stderr.matchAll(/START_METRIC (\w+)=([\d.]+)/g)) {
    if (stage !== undefined) (stages[stage] ??= []).push(Number(value));
  }
  for (const key of STAGES) {
    if (stages[key]?.length !== 8) return yield* new BenchFailed({ message: `Missing stage ${key}\n${stderr}` });
  }
  // Decode actual MP4s rather than accepting the capture path's synthetic fallback.
  for (const folder of quickStop ? [] : yield* fs.readDirectory(root)) {
    const dir = path.join(root, folder);
    const wav = yield* fs.readFile(path.join(dir, "audio.wav"));
    if (Buffer.from(wav).toString("ascii", 0, 4) !== "RIFF" || wav.length <= 44) return yield* new BenchFailed({ message: "Invalid/empty WAV" });
    const [status, output, errors] = yield* run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "json", path.join(dir, "recording.mp4")]);
    const probe = decodeProbe(output);
    const frames = probe._tag === "Some" ? Number(probe.value.streams?.[0]?.nb_read_frames) : Number.NaN;
    if (status !== 0 || !(frames > 0)) return yield* new BenchFailed({ message: `Invalid MP4: ${errors} ${output}` });
  }
  const summaries = Object.fromEntries(Object.entries(stages).map(([name, values]) => [name, summarize(values.slice(1))]));
  yield* Console.log(JSON.stringify({ binary, quickStop, warmup: runs[0], runs: runs.slice(1), stages: summaries, samples: stages }));
  for (const [name, stats] of Object.entries(summaries)) {
    yield* Console.log(`${name}: median=${stats.median.toFixed(3)} MAD=${stats.mad.toFixed(3)} min=${stats.min.toFixed(3)} max=${stats.max.toFixed(3)}`);
    yield* Console.log(`METRIC ${name}=${stats.median.toFixed(3)}`);
  }
});

// The one runner: a BenchFailed prints its message; anything else gets runMain's report. Both exit 1.
program.pipe(
  Effect.scoped,
  Effect.tapErrorTag("BenchFailed", (error) => (error.message ? Console.error(error.message) : Effect.void)),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain,
);
