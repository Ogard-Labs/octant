import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PAIRED_DEVICE_CHANGE_COALESCE_MS, type MachineChangeClient } from "@octant/client-runtime";
import {
  ChatNavigation,
  CodeNavigation,
  WorkThreadNavigation,
  decodeHostAnswer,
} from "@octant/contracts";
import type { MachineChangeTopic } from "@octant/contracts/machine-changes";
import { ThreadListPage } from "@octant/contracts/thread-list";
import { expect, it } from "vitest";
import { withScaleHost, type ScaleHost } from "./scaleHarness.test-support";
import { createStatementCounter } from "./statementCounter.test-support";
import { startStreamingTurns } from "./streamingTurns.test-support";

// Evidence only. Run from apps/server with OCTANT_SCALE_BENCHMARK=1 and
// bun run test:evidence --disableConsoleIntercept src/scale/threadRefresh.benchmark.test.ts (Node) or
// bun test src/scale/threadRefresh.benchmark.test.ts (Bun).
// Set OCTANT_SCALE_BENCHMARK_OUT to save thread-refresh-benchmark.json there.
const WINDOW_MS = 200; // useMachineChangeFeed
const INTERVAL_MS = 4 * PAIRED_DEVICE_CHANGE_COALESCE_MS;
const BURST_MS = 100;
const modes = ["chat", "work", "code"] as const;
type Mode = (typeof modes)[number];
const decodeNavigation = {
  chat: decodeHostAnswer(ChatNavigation),
  work: decodeHostAnswer(WorkThreadNavigation),
  code: decodeHostAnswer(CodeNavigation),
};

type Read = { readonly path: string; readonly mode?: Mode };
interface Sample extends Read {
  readonly body: ArrayBuffer;
  readonly cpuMs: number;
  readonly wallMs: number;
}

async function read(host: ScaleHost, request: Read): Promise<Sample> {
  const get = request.mode === undefined ? host.get : host.windowGet;
  const start = performance.now();
  const before = process.threadCpuUsage();
  const response = await get(request.path);
  if (response.status !== 200) throw new Error(`${request.path} answered ${response.status}`);
  const body = await response.arrayBuffer();
  const cpu = process.threadCpuUsage(before);
  return {
    ...request,
    body,
    cpuMs: (cpu.user + cpu.system) / 1000,
    wallMs: performance.now() - start,
  };
}

// Each client forwards the leading change immediately, then the union of
// affected modes once per interval. The paired device reads one combined
// page. The fixture has no older settled pages requiring a full refresh.
function follow(
  client: MachineChangeClient,
  after: number,
  device: "phone" | "window",
  enqueue: (request: Read) => void,
) {
  const stop = new AbortController();
  const ready = Promise.withResolvers<void>();
  const notices = new Map<MachineChangeTopic, number>();
  const pending = new Set<MachineChangeTopic>();
  const phone = device === "phone";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    if (pending.size === 0) return;
    const changed = modes.filter((mode) => pending.has(`${mode}-navigation`));
    if (phone) {
      if (pending.has("tool-approvals")) enqueue({ path: "/api/thread-list" });
      else if (changed.length)
        enqueue({ path: `/api/thread-list?${new URLSearchParams({ modes: changed.join(",") })}` });
    } else {
      for (const mode of changed) enqueue({ mode, path: `/api/${mode}/navigation` });
    }
    pending.clear();
    timer = setTimeout(flush, phone ? PAIRED_DEVICE_CHANGE_COALESCE_MS : WINDOW_MS);
  };
  const consume = async () => {
    for await (const frame of client.subscribe(after, stop.signal, undefined, ready.resolve)) {
      if (stop.signal.aborted) return;
      // A replay gap would replace measured notices with a recovery read.
      if (frame.kind !== "changed") throw new Error(`${device} missed changes`);
      for (const topic of frame.topics) {
        notices.set(topic, (notices.get(topic) ?? 0) + 1);
        if (!phone || topic.endsWith("-navigation") || topic === "tool-approvals")
          pending.add(topic);
      }
      if (!timer) flush();
    }
    if (!stop.signal.aborted) throw new Error(`${device} feed ended`);
  };
  const done = consume();
  void done.catch(ready.reject);
  return {
    ready: ready.promise,
    notices,
    close() {
      stop.abort();
      clearTimeout(timer);
      return done;
    },
  };
}

async function measure(host: ScaleHost) {
  const turns = await startStreamingTurns(host);
  const samples: Sample[] = [];
  // Serialize requests so simultaneous notices never count the same host CPU
  // twice. Keep synthetic writes outside each request's accounting as well.
  let queue = Promise.resolve();
  let failure: unknown;
  const enqueue = (request: Read) => {
    queue = queue
      .then(async () => {
        samples.push(await read(host, request));
      })
      .catch((cause) => {
        failure = cause;
      });
  };
  try {
    for (const mode of ["code", "work"] as const) {
      const { body } = await read(host, { mode, path: `/api/${mode}/navigation` });
      decodeNavigation[mode](await new Response(body).json());
    }
    const page = await read(host, { path: "/api/thread-list" });
    const warm = decodeHostAnswer(ThreadListPage)(await new Response(page.body).json());
    expect(warm.olderSettled).toBeUndefined();
    expect(warm.rows.filter((row) => row.executing && row.turnStartedAt)).toHaveLength(28);
    // Leave turn starts and pairing outside the interval.
    await delay(300);
    const head = turns.feed.head();
    const window = follow(host.windowChanges, head, "window", enqueue);
    const phone = follow(host.phoneChanges, head, "phone", enqueue);
    let bursts = 0;
    let start = 0;
    const loadBefore = loadavg();
    try {
      await Promise.all([window.ready, phone.ready]);
      start = performance.now();
      while (performance.now() - start < INTERVAL_MS) {
        await queue;
        if (failure) throw failure;
        if (performance.now() - start >= INTERVAL_MS) break;
        const round = performance.now();
        turns.burst(bursts++);
        await delay(Math.max(0, BURST_MS - (performance.now() - round)));
      }
    } finally {
      // Do not charge a trailing phone refresh after the observation ends.
      await Promise.all([window.close(), phone.close(), queue]);
    }
    const elapsedMs = performance.now() - start;
    if (failure) throw failure;
    expect(phone.notices).toEqual(window.notices);
    expect(samples.some(({ mode }) => mode === undefined)).toBe(true);
    expect(samples.some(({ mode }) => mode === "code")).toBe(true);
    expect(samples.some(({ mode }) => mode === "work")).toBe(true);
    const byTopic = Object.fromEntries(
      [...window.notices].map(([topic, count]) => [
        topic,
        { count, perSecond: (count * 1000) / elapsedMs },
      ]),
    );
    return {
      runtime: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
      sqlite: host.persistence.connection.prepare("SELECT sqlite_version() AS version").get(),
      loadBefore,
      loadAfter: loadavg(),
      streams: { code: turns.code, work: turns.work },
      burstsPerStream: bursts,
      elapsedMs,
      noticesPerClient: byTopic,
      ...(await summarize(samples, elapsedMs)),
    };
  } finally {
    turns.stop();
  }
}

// Replay each captured body once after the host interval. The two event loops
// run separately in the product. In-process decoding during the interval would
// suppress host notices and charge the client work to the host.
async function summarize(samples: ReadonlyArray<Sample>, elapsedMs: number) {
  const seconds = elapsedMs / 1000;
  const reads = new Map<
    string,
    {
      count: number;
      bytes: number;
      cpuMs: number;
      wallMs: number;
      parseMs: number;
      decodeMs: number;
    }
  >();
  let cpuMs = 0,
    bytes = 0,
    windowParseDecodeMs = 0;
  for (const sample of samples) {
    const row = reads.get(sample.path) ?? {
      count: 0,
      bytes: 0,
      cpuMs: 0,
      wallMs: 0,
      parseMs: 0,
      decodeMs: 0,
    };
    row.count++;
    row.bytes += sample.body.byteLength;
    row.cpuMs += sample.cpuMs;
    row.wallMs += sample.wallMs;
    bytes += sample.body.byteLength;
    cpuMs += sample.cpuMs;
    const response = new Response(sample.body);
    const start = performance.now();
    const json = await response.json();
    const parsed = performance.now();
    if (sample.mode === undefined) decodeHostAnswer(ThreadListPage)(json);
    else decodeNavigation[sample.mode](json);
    const decoded = performance.now();
    row.parseMs += parsed - start;
    row.decodeMs += decoded - parsed;
    if (sample.mode !== undefined) windowParseDecodeMs += decoded - start;
    reads.set(sample.path, row);
  }
  return {
    hostThreadPercent: (100 * cpuMs) / elapsedMs,
    bytesPerSecond: bytes / seconds,
    readsPerSecond: samples.length / seconds,
    windowParseDecodeMsPerSecond: windowParseDecodeMs / seconds,
    reads: Object.fromEntries(
      [...reads].map(([path, row]) => [
        path,
        {
          count: row.count,
          perSecond: row.count / seconds,
          bytesPerSecond: row.bytes / seconds,
          hostThreadPercent: (100 * row.cpuMs) / elapsedMs,
          meanPerResponse: {
            bytes: row.bytes / row.count,
            hostCpuMs: row.cpuMs / row.count,
            hostWallMs: row.wallMs / row.count,
            parseMs: row.parseMs / row.count,
            decodeMs: row.decodeMs / row.count,
          },
        },
      ]),
    ),
  };
}

it.skipIf(process.env.OCTANT_SCALE_BENCHMARK !== "1")(
  "reports a window and a paired phone refreshing lists during 28 streamed turns",
  { timeout: 1_800_000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-thread-refresh-"));
    try {
      const report = await withScaleHost({
        directory,
        counter: createStatementCounter(),
        body: measure,
      });
      const output = JSON.stringify(report, null, 2);
      console.log(output);
      const out = process.env.OCTANT_SCALE_BENCHMARK_OUT;
      if (out) {
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, "thread-refresh-benchmark.json"), output + "\n");
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
