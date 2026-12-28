import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PAIRED_DEVICE_CHANGE_COALESCE_MS, type MachineChangeClient } from "@octant/client-runtime";
import {
  applyListChanges,
  type ListBaseline,
  type ListValue,
} from "@octant/client-runtime/list-changes";
import {
  FolderlessThreadNavigation,
  CheckoutThreadNavigation,
  FolderThreadNavigation,
  decodeHostAnswer,
} from "@octant/contracts";
import { LIST_CHANGES_HEADER, listChangesSchema } from "@octant/contracts/list-changes";
import type { MachineChangeTopic } from "@octant/contracts/machine-changes";
import { THREAD_LIST_PATH, ThreadListPage } from "@octant/contracts/thread-list";
import { expect, it } from "vitest";
import { withScaleHost, type ScaleHost } from "./scaleHarness.test-support";
import { createStatementCounter } from "./statementCounter.test-support";
import { startStreamingTurns } from "./streamingTurns.test-support";

// Evidence only. Run from apps/server with OCTANT_SCALE_BENCHMARK=1 and
// bun run test:evidence --disableConsoleIntercept src/scale/threadRefresh.benchmark.test.ts (Node) or
// bun test src/scale/threadRefresh.benchmark.test.ts (Bun).
// Set OCTANT_SCALE_REFRESH=full to compare ordinary reads with the default incremental run.
// Set OCTANT_SCALE_BENCHMARK_OUT to save thread-refresh-benchmark.json there.
const refresh = process.env.OCTANT_SCALE_REFRESH ?? "incremental";
const WINDOW_MS = 200; // useMachineChangeFeed
const INTERVAL_MS = 4 * PAIRED_DEVICE_CHANGE_COALESCE_MS;
const BURST_MS = 100;
const modes = ["chat", "work", "code"] as const;
type Mode = (typeof modes)[number];
const decodeList = {
  chat: decodeHostAnswer(FolderlessThreadNavigation),
  work: decodeHostAnswer(FolderThreadNavigation),
  code: decodeHostAnswer(CheckoutThreadNavigation),
  phone: decodeHostAnswer(ThreadListPage),
};
const decodeChanges = {
  chat: decodeHostAnswer(listChangesSchema(FolderlessThreadNavigation)),
  work: decodeHostAnswer(listChangesSchema(FolderThreadNavigation)),
  code: decodeHostAnswer(listChangesSchema(CheckoutThreadNavigation)),
  phone: decodeHostAnswer(listChangesSchema(ThreadListPage)),
};

type Read = { readonly path: string; readonly mode?: Mode };
interface Sample extends Read {
  readonly body: ArrayBuffer;
  readonly advertised: boolean;
  readonly cpuMs: number;
  readonly wallMs: number;
}

function phoneList(changed: ReadonlyArray<Mode>): Read {
  return { path: `${THREAD_LIST_PATH}?${new URLSearchParams({ modes: changed.join(",") })}` };
}

async function read(host: ScaleHost, request: Read, changes?: string): Promise<Sample> {
  const get = request.mode === undefined ? host.get : host.windowGet;
  const path =
    changes === undefined
      ? request.path
      : `${request.path}${request.path.includes("?") ? "&" : "?"}${new URLSearchParams({ changes })}`;
  const start = performance.now();
  const before = process.threadCpuUsage();
  const response = await get(path);
  if (response.status !== 200) throw new Error(`${request.path} answered ${response.status}`);
  const body = await response.arrayBuffer();
  const cpu = process.threadCpuUsage(before);
  return {
    ...request,
    body,
    cpuMs: (cpu.user + cpu.system) / 1000,
    wallMs: performance.now() - start,
    advertised: response.headers.get(LIST_CHANGES_HEADER) === "1",
  };
}

async function warm(host: ScaleHost) {
  // Either mode can lead the phone's first notice. Its later coalesced
  // reads have their own scope and cannot share a cursor with that read.
  const requests: Read[] = [
    { mode: "code", path: "/api/code/navigation" },
    { mode: "work", path: "/api/work/navigation" },
    { path: THREAD_LIST_PATH },
    phoneList(["code"]),
    phoneList(["work"]),
    phoneList(["work", "code"]),
  ];
  const baselines = new Map<string, ListBaseline<ListValue>>();
  for (const request of requests) {
    const sample = await read(host, request);
    const list = request.mode ?? "phone";
    const value = decodeList[list](await new Response(sample.body).json());
    if (request.path === THREAD_LIST_PATH && "rows" in value) {
      expect(value.olderSettled).toBeUndefined();
      expect(value.rows.filter((row) => row.executing && row.turnStartedAt)).toHaveLength(28);
    }
    if (refresh === "full") continue;
    expect(sample.advertised, request.path).toBe(true);
    const first = await read(host, request, "start");
    const baseline = decodeChanges[list](await new Response(first.body).json());
    expect(baseline.kind, request.path).toBe("full");
    baselines.set(request.path, {
      cursor: baseline.cursor,
      value: applyListChanges<ListValue>(undefined, baseline),
    });
  }
  return baselines;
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
      if (pending.has("tool-approvals")) enqueue({ path: THREAD_LIST_PATH });
      else if (changed.length) enqueue(phoneList(changed));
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
  const cursors = new Map<string, string>();
  // Serialize requests so simultaneous notices never count the same host CPU
  // twice. Keep synthetic writes outside each request's accounting as well.
  let queue = Promise.resolve();
  let failure: unknown;
  const enqueue = (request: Read) => {
    queue = queue
      .then(async () => {
        const changes = cursors.get(request.path);
        if (refresh === "incremental" && !changes) throw new Error(`Unprimed list ${request.path}`);
        const sample = await read(host, request, changes);
        samples.push(sample);
        if (changes) {
          // Only extract the next cursor here, after host accounting ends.
          // Replay the complete client work from the warm baselines below.
          const { cursor } = await new Response(sample.body).json();
          if (typeof cursor !== "string") throw new Error(`Missing cursor for ${request.path}`);
          cursors.set(request.path, cursor);
        }
      })
      .catch((cause) => {
        failure = cause;
      });
  };
  try {
    const baselines = await warm(host);
    for (const [path, baseline] of baselines) cursors.set(path, baseline.cursor);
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
      refresh,
      runtime: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
      sqlite: host.persistence.connection.prepare("SELECT sqlite_version() AS version").get(),
      loadBefore,
      loadAfter: loadavg(),
      streams: { code: turns.code, work: turns.work },
      burstsPerStream: bursts,
      elapsedMs,
      noticesPerClient: byTopic,
      ...(await summarize(samples, elapsedMs, baselines)),
    };
  } finally {
    turns.stop();
  }
}

// Replay each captured body once after the host interval. The two event loops
// run separately in the product. In-process decoding during the interval would
// suppress host notices and charge the client work to the host.
async function summarize(
  samples: ReadonlyArray<Sample>,
  elapsedMs: number,
  baselines: Map<string, ListBaseline<ListValue>>,
) {
  const seconds = elapsedMs / 1000;
  const reads = new Map<
    string,
    {
      count: number;
      deltas: number;
      bytes: number;
      cpuMs: number;
      wallMs: number;
      parseMs: number;
      decodeMs: number;
      applyMs: number;
    }
  >();
  let cpuMs = 0,
    bytes = 0,
    windowParseDecodeMs = 0,
    windowApplyMs = 0;
  const receivedDeltas = new Set<Mode | "phone">();
  for (const sample of samples) {
    const row = reads.get(sample.path) ?? {
      count: 0,
      deltas: 0,
      bytes: 0,
      cpuMs: 0,
      wallMs: 0,
      parseMs: 0,
      decodeMs: 0,
      applyMs: 0,
    };
    row.count++;
    row.bytes += sample.body.byteLength;
    row.cpuMs += sample.cpuMs;
    row.wallMs += sample.wallMs;
    bytes += sample.body.byteLength;
    cpuMs += sample.cpuMs;
    const response = new Response(sample.body);
    const list = sample.mode ?? "phone";
    const start = performance.now();
    const json = await response.json();
    const parsed = performance.now();
    let decoded: number;
    let applyMs = 0;
    if (refresh === "full") {
      decodeList[list](json);
      decoded = performance.now();
    } else {
      const answer = decodeChanges[list](json);
      decoded = performance.now();
      const value = applyListChanges(baselines.get(sample.path), answer);
      baselines.set(sample.path, { cursor: answer.cursor, value });
      applyMs = performance.now() - decoded;
      if (answer.kind === "delta") {
        row.deltas++;
        receivedDeltas.add(list);
      }
    }
    row.parseMs += parsed - start;
    row.decodeMs += decoded - parsed;
    row.applyMs += applyMs;
    if (sample.mode !== undefined) {
      windowParseDecodeMs += decoded - start;
      windowApplyMs += applyMs;
    }
    reads.set(sample.path, row);
  }
  if (refresh === "incremental") {
    for (const list of ["code", "work", "phone"] as const)
      expect(receivedDeltas.has(list), list).toBe(true);
  }
  return {
    hostThreadPercent: (100 * cpuMs) / elapsedMs,
    bytesPerSecond: bytes / seconds,
    readsPerSecond: samples.length / seconds,
    windowParseDecodeMsPerSecond: windowParseDecodeMs / seconds,
    windowParseDecodeApplyMsPerSecond: (windowParseDecodeMs + windowApplyMs) / seconds,
    reads: Object.fromEntries(
      [...reads].map(([path, row]) => [
        path,
        {
          count: row.count,
          deltas: row.deltas,
          full: row.count - row.deltas,
          perSecond: row.count / seconds,
          bytesPerSecond: row.bytes / seconds,
          hostThreadPercent: (100 * row.cpuMs) / elapsedMs,
          meanPerResponse: {
            bytes: row.bytes / row.count,
            hostCpuMs: row.cpuMs / row.count,
            hostWallMs: row.wallMs / row.count,
            parseMs: row.parseMs / row.count,
            decodeMs: row.decodeMs / row.count,
            applyMs: row.applyMs / row.count,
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
    if (refresh !== "incremental" && refresh !== "full")
      throw new Error("OCTANT_SCALE_REFRESH must be incremental or full");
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
