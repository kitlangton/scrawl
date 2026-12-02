import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Config, Console, Data, Effect, FileSystem, Option, Path, Runtime, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

// Times bundle processing: one warmup and seven `scrawl demo` runs (synthetic frames, no recording,
// transcription or clipboard), plus the per-stage `BENCH` timings `SCRAWL_BENCH=1` prints.
//   CARGO_TARGET_DIR=<target> nice -n 10 bun scripts/bench-processing.ts
// Build separately: timing must never include cargo or depend on its cache state. `SCRAWL_BIN`
// picks a saved control binary to compare against.

/** A `scrawl demo` run that exited non-zero. The runner prints the message and exits 1. */
class DemoFailed extends Data.TaggedError("DemoFailed")<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  override readonly [Runtime.errorReported] = false;
  override get message() {
    return `demo exited ${this.code}\n${this.stderr}\n${this.stdout}`;
  }
}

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
  const scrawlBin = yield* Config.option(Config.String("SCRAWL_BIN"));
  const targetDir = yield* Config.String("CARGO_TARGET_DIR").pipe(Config.withDefault("target"));
  const binary = path.resolve(Option.getOrElse(scrawlBin, () => path.join(targetDir, "debug/scrawl")));
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "scrawl-processing-" });
  const samples: number[] = [];
  const stages: Record<string, number[]> = {};
  let pngBytes = 0;
  for (let run = 0; run < 8; run++) {
    const out = path.join(root, `${run}.scrawl`);
    const start = performance.now();
    const [code, stdout, stderr] = yield* Effect.scoped(Effect.gen(function* () {
      const child = yield* spawner.spawn(ChildProcess.make(binary, ["demo", "--out", out], { env: { SCRAWL_BENCH: "1" }, extendEnv: true }));
      return yield* Effect.all([child.exitCode, text(child.stdout), text(child.stderr)], { concurrency: "unbounded" });
    }));
    const ms = performance.now() - start;
    if (code !== 0) return yield* new DemoFailed({ code, stdout, stderr });
    yield* Console.log(`${run === 0 ? "warmup" : `run ${run}`}: ${ms.toFixed(3)} ms`);
    if (run > 0) {
      samples.push(ms);
      for (const [, stage, value] of stderr.matchAll(/BENCH (\w+)=([\d.]+)/g)) {
        if (stage !== undefined) (stages[stage] ??= []).push(Number(value));
      }
    }
    if (run === 7) {
      const frames = (yield* fs.readDirectory(path.join(out, "frames"))).map(name => path.join(out, "frames", name));
      for (const file of [path.join(out, "contact-sheet.png"), ...frames]) {
        pngBytes += Number((yield* fs.stat(file)).size);
      }
    }
  }
  const stats = summarize(samples);
  yield* Console.log(JSON.stringify({ binary, samples, ...stats, stages: Object.fromEntries(Object.entries(stages).map(([key, xs]) => [key, summarize(xs)])), pngBytes }));
  yield* Console.log(`METRIC bundle_processing_ms=${stats.median.toFixed(3)}`);
});

// The one runner: a DemoFailed prints its message; anything else gets runMain's report. Both exit 1.
program.pipe(
  Effect.scoped,
  Effect.tapErrorTag("DemoFailed", (error) => Console.error(error.message)),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain,
);
