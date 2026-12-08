import { setImmediate } from "node:timers/promises";
import { win32 } from "node:path";
import {
  loadWindowsHostProfileNative,
  resolveWindowsHostProfile,
} from "../../packages/host-runtime/src/windowsHostProfile";
import { createWindowsHostStartup } from "../../packages/host-runtime/src/windowsHostStartup";

const [binding, profile] = process.argv.slice(2);
if (
  process.platform !== "win32" ||
  !binding ||
  (profile !== "octant" && profile !== "nightly-test-data")
)
  throw Error("Supply the owned publication reader.");
const native = loadWindowsHostProfileNative(win32.resolve(binding));
if (native === undefined) throw Error("Native publication reader unavailable.");
const resolved = resolveWindowsHostProfile({ native, profile, env: {} });
if (resolved.status !== "ready") throw Error("Native publication profile unavailable.");
const startup = createWindowsHostStartup(native, resolved.paths);
if (startup === undefined) throw Error("Native publication ports unavailable.");
let reads = 0;
// The slowest read and the longest gap between reads tell a stalled reader
// apart from a reader that kept reading while its publisher did not finish.
let slowestReadMs = 0;
let longestGapMs = 0;
let lastRead = performance.now();
const readerFacts = () => ({
  completedReads: reads,
  slowestReadMs: Math.ceil(slowestReadMs),
  longestGapMs: Math.ceil(longestGapMs),
  sinceLastReadMs: Math.ceil(performance.now() - lastRead),
});
// No lifetime of its own: a fixed one failed the proof whenever a runner's slow
// disk stretched the publisher past it, though every read stayed complete.
// Ending input, from the publisher or its death, stops this reader, and the
// fixture's outer limit stops a reader that never returns.
let ended = false;
let completed = false;
process.stdin.on("end", () => {
  ended = true;
});
process.stdin.resume();
try {
  console.log("publication-reader-ready");
  while (!ended) {
    const began = performance.now();
    const receipt = await startup.readHostInfo();
    if (receipt?.hostId !== resolved.paths.profileId)
      throw Error("Published snapshot unavailable.");
    const now = performance.now();
    slowestReadMs = Math.max(slowestReadMs, now - began);
    longestGapMs = Math.max(longestGapMs, now - lastRead);
    lastRead = now;
    reads++;
    await setImmediate();
  }
  if (reads === 0) throw Error("No publication reads completed.");
  console.log(JSON.stringify({ publicationReads: reads, ...readerFacts() }));
  completed = true;
} finally {
  if (!completed)
    console.error(JSON.stringify({ publicationReaderStopped: true, ...readerFacts() }));
  native.close();
}
