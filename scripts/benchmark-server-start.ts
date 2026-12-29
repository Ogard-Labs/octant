import { execFileSync, spawn } from "node:child_process";
import { chmod, cp, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { arch, cpus, loadavg, release, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Time from spawning the built host to /health answering with ready storage,
// with Node's compile cache cold (a new data folder each run) and cached (one
// shared folder primed twice). Every run stops with SIGTERM and waits for the
// exit, so no run starts beside a stale owner left by the one before.
//
// With `--data-folder <folder>` every run starts on its own copy of that store
// instead (a start migrates and rewrites the store, so a shared copy would
// measure the second start of everything), so a boot cost that grows with the
// database shows. Cold and cached then both mean "first start of this copy".
// Adding `--primed` copies the store once, starts it twice to prime it, and
// then times every later start of that same copy: the second and later starts
// a person sees after the first start of a new build.
// --idle observes the last measured host after startup. No health checks or
// other traffic during the sample. With --primed, follow that early window
// with two uninterrupted minutes to separate launch catch-up from idle work.
const idle = process.argv.includes("--idle");
const flagIndex = process.argv.indexOf("--data-folder");
const seededFolder = flagIndex === -1 ? undefined : process.argv[flagIndex + 1];
const primed = process.argv.includes("--primed");
const positional = process.argv
  .slice(2)
  .filter(
    (argument, index) =>
      argument !== "--primed" &&
      argument !== "--idle" &&
      (flagIndex === -1 || (index + 2 !== flagIndex && index + 2 !== flagIndex + 1)),
  );
const count = Number(positional[0] ?? "15");
const dist = resolve(positional[1] ?? "apps/server/dist");
// Resolved once here: the host's own environment below carries no PATH to it.
const node = execFileSync(positional[2] ?? "node", ["-p", "process.execPath"], {
  encoding: "utf8",
}).trim();
if (
  !Number.isInteger(count) ||
  count < 1 ||
  count > 30 ||
  (flagIndex !== -1 && !seededFolder) ||
  (primed && seededFolder === undefined)
) {
  throw new Error(
    "Usage: bun scripts/benchmark-server-start.ts [count 1-30] [dist] [node] [--data-folder folder [--primed]] [--idle]",
  );
}
if (seededFolder !== undefined) {
  // A copy of the store is written and started once per run, so the folder
  // must be a store this script is allowed to read, not any directory.
  const stored = await stat(join(seededFolder, "octant.sqlite3")).catch(() => undefined);
  if (stored === undefined || !stored.isFile()) {
    throw new Error(`--data-folder must hold an octant.sqlite3 store: ${seededFolder}`);
  }
}
const controller = new AbortController();
const stop = () => controller.abort();
const root = await mkdtemp(join(tmpdir(), "octant-server-start."));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
try {
  console.log(
    JSON.stringify({
      machine: {
        uname: release(),
        cpu: cpus()[0]?.model,
        logicalCpus: cpus().length,
        arch: arch(),
        memoryMiB: totalmem() / 1024 ** 2,
      },
      node: execFileSync(node, ["--version"], { encoding: "utf8" }).trim(),
      count,
      dist,
    }),
  );
  if (seededFolder !== undefined && primed) {
    const copy = join(root, "seeded-primed");
    await cp(seededFolder, copy, { recursive: true });
    await chmod(copy, 0o700);
    await start(copy);
    await start(copy);
    const later: Sample[] = [];
    for (let index = 0; index < count; index += 1) {
      const loadAverage = loadavg()[0];
      const sample = await start(copy, idle && index === count - 1);
      later.push(sample);
      console.log(JSON.stringify({ index: index + 1, loadAverage, ...sample }));
    }
    console.log(JSON.stringify({ summary: { seededLaterStart: summarize(later) } }));
  } else if (seededFolder !== undefined) {
    const seeded: Sample[] = [];
    for (let index = 0; index < count; index += 1) {
      const copy = join(root, `seeded-${index}`);
      await cp(seededFolder, copy, { recursive: true });
      // The copy keeps the seeded folder's mode, usually 0755, and the host
      // refuses a data folder other users can reach ("unsafe-mode").
      await chmod(copy, 0o700);
      seeded.push(await start(copy, idle && index === count - 1));
      await rm(copy, { recursive: true, force: true });
    }
    console.log(JSON.stringify({ summary: { seededFirstStart: summarize(seeded) } }));
  } else {
    const cachedDirectory = join(root, "cached");
    await start(cachedDirectory);
    await start(cachedDirectory);
    const cold: Sample[] = [];
    const cached: Sample[] = [];
    for (let index = 0; index < count; index += 1) {
      const coldDirectory = join(root, `cold-${index}`);
      cold.push(await start(coldDirectory));
      await rm(coldDirectory, { recursive: true, force: true });
      cached.push(await start(cachedDirectory, idle && index === count - 1));
    }
    console.log(JSON.stringify({ summary: { cold: summarize(cold), cached: summarize(cached) } }));
  }
} finally {
  try {
    await rm(root, { recursive: true, force: true });
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

interface Sample {
  readonly readyMs: number;
  readonly rssMiB: number;
}

function residentMiB(pid: number) {
  const rss = Number(
    execFileSync("/bin/ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim(),
  );
  if (!(rss > 0)) throw new Error("Host resident memory unavailable");
  return rss / 1024;
}

async function observeIdle(pid: number, durationMs: number) {
  const ticks =
    process.platform === "linux"
      ? Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }))
      : undefined;
  // Linux ps rounds down to whole seconds. Read user and system ticks (fields
  // 14 and 15) after the parenthesized process name. macOS ps has hundredths.
  async function cpuMs() {
    if (ticks !== undefined) {
      const stat = await readFile(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return ((Number(fields[11]) + Number(fields[12])) * 1000) / ticks;
    }
    const time = execFileSync("/bin/ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" });
    return (
      time
        .trim()
        .split(":")
        .reduce((seconds, part) => seconds * 60 + Number(part), 0) * 1000
    );
  }
  const startMiB = residentMiB(pid);
  let peakMiB = startMiB;
  let rssSamples = 1;
  const before = await cpuMs();
  const start = performance.now();
  const deadline = start + durationMs;
  const sampleIntervalMs = 2_000;
  for (;;) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    await delay(Math.min(sampleIntervalMs, remaining), undefined, { signal: controller.signal });
    const currentMiB = residentMiB(pid);
    rssSamples += 1;
    if (currentMiB > peakMiB) peakMiB = currentMiB;
  }
  const usedMs = (await cpuMs()) - before;
  const elapsedMs = performance.now() - start;
  const endMiB = residentMiB(pid);
  if (endMiB > peakMiB) peakMiB = endMiB;
  if (!Number.isFinite(usedMs) || usedMs < 0) throw new Error("Invalid host CPU sample");
  return {
    pid,
    processRole: "octant-host",
    elapsedMs,
    cpuMs: usedMs,
    percentOfCore: (100 * usedMs) / elapsedMs,
    startMiB,
    peakMiB,
    endMiB,
    rssSamples,
  };
}

async function start(dataDirectory: string, measureIdle = false): Promise<Sample> {
  const port = await freePort();
  controller.signal.throwIfAborted();
  const started = performance.now();
  const child = spawn(node, [join(dist, "main.mjs")], {
    env: {
      ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
      ...(process.env.TMPDIR === undefined ? {} : { TMPDIR: process.env.TMPDIR }),
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      OCTANT_DATA_DIR: dataDirectory,
      OCTANT_SERVER_PORT: String(port),
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let output = "";
  child.stderr.on("data", (chunk: Buffer) => {
    output = (output + chunk.toString("utf8")).slice(-4_000);
  });
  child.on("error", (error) => {
    output = error.message;
  });
  const exited = new Promise<void>((done) => child.once("close", () => done()));
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
  try {
    for (;;) {
      signal.throwIfAborted();
      if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`The host did not become ready.\n${output}`);
      }
      const body = await fetch(`http://127.0.0.1:${port}/health`, { signal })
        .then((response) => (response.ok ? response.json() : undefined))
        .catch(() => undefined);
      if (
        typeof body === "object" &&
        body !== null &&
        "storage" in body &&
        body.storage === "ready"
      ) {
        break;
      }
      await delay(5);
    }
    const readyMs = performance.now() - started;
    const rssMiB = residentMiB(child.pid);
    if (measureIdle) {
      // Keep the early sample comparable with prior runs. The first background
      // sweeps start ten seconds after binding, during this window.
      await delay(5_000, undefined, { signal: controller.signal });
      const idleHost = await observeIdle(child.pid, 30_000);
      const sustainedIdleHost = primed ? await observeIdle(child.pid, 120_000) : undefined;
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error("Host exited during idle measurement");
      console.log(JSON.stringify({ idleHost, sustainedIdleHost }));
    }
    return { readyMs, rssMiB };
  } finally {
    const forceStop = setTimeout(() => child.kill("SIGKILL"), 3_000);
    try {
      child.kill("SIGTERM");
      await exited;
    } finally {
      clearTimeout(forceStop);
    }
  }
}

function summarize(samples: ReadonlyArray<Sample>) {
  const stat = (values: number[]) => {
    values.sort((a, b) => a - b);
    return {
      p50: values[Math.ceil(0.5 * values.length) - 1],
      p95: values[Math.ceil(0.95 * values.length) - 1],
    };
  };
  return {
    samples: samples.length,
    readyMs: stat(samples.map((sample) => sample.readyMs)),
    rssMiB: stat(samples.map((sample) => sample.rssMiB)),
  };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  await new Promise<void>((done) => server.close(() => done()));
  if (address === null || typeof address === "string") throw new Error("No free port.");
  return address.port;
}
