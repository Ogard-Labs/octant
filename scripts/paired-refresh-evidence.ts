import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { decodeCodeOperationId, decodeThreadId } from "@octant/contracts";
import { pairedComputerNavigation } from "../apps/web/src/host/pairedComputerNavigation";
import {
  pairedComputerRefreshOwner,
  PAIRED_SIDEBAR_REFRESH_MS,
  PAIRED_TODO_REFRESH_MS,
} from "../apps/web/src/host/pairedComputerRefresh";
import type { PairedClientTrafficSummary, ProcessIdleSample } from "./benchmark-workspace-evidence";

class FixtureDocument extends EventTarget {
  visibilityState: "visible" | "hidden" = "visible";
  #focused = true;
  hasFocus() {
    return this.#focused;
  }
  show(state: "visible" | "hidden", focused: boolean) {
    const changed = this.visibilityState !== state;
    this.visibilityState = state;
    this.#focused = focused;
    if (changed) this.dispatchEvent(new Event("visibilitychange"));
  }
}

function counter(client: number) {
  return {
    client,
    requests: 0,
    bytes: 0,
    navigation: 0,
    pending: 0,
    projects: 0,
    optional: 0,
    thread: 0,
    live: 0,
  };
}

export const PAIRED_TRAFFIC_PHASES = [
  "visible",
  "covered",
  "hidden",
  "restored",
  "switching",
  "streaming",
  "reconnect",
] as const;

export interface PairedTrafficPhase {
  readonly phase: (typeof PAIRED_TRAFFIC_PHASES)[number];
  readonly sidebarRefreshes: number;
  readonly todoRefreshes: number;
  readonly clients: readonly Readonly<ReturnType<typeof counter>>[];
  readonly process: ProcessIdleSample;
}

const now = "2026-06-01T00:00:00.000Z";
const operationId = decodeCodeOperationId("70000000-0000-4000-8000-000000000001");
const checkout = {
  id: "40000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  kind: "plain-folder",
  availability: "available",
  head: { kind: "none" },
  observedAt: now,
};
const threads = [1, 2].map((number) => ({
  id: decodeThreadId(`10000000-0000-4000-8000-00000000000${number}`),
  projectId: "20000000-0000-4000-8000-000000000001",
  bindingRevisionId: "30000000-0000-4000-8000-000000000001",
  repositoryId: checkout.repositoryId,
  checkoutId: checkout.id,
  title: `Paired thread ${number}`,
  lifecycle: "active",
  providerInstanceId: "50000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "main",
    remoteName: "origin",
    proposedBaseRepository: "example/project",
    proposedBaseBranch: "main",
    outcomeKind: "local-implementation",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
}));
const threadId = threads[0]!.id;
const eventPath = `/api/code/threads/${threadId}/operations/${operationId}/events`;

function fixtureResponse(url: URL, client: ReturnType<typeof counter>) {
  if (url.pathname === "/api/code/navigation") {
    client.navigation++;
    const cursor = `00000000-0000-4000-8000-00000000000${client.client}`;
    const changes = url.searchParams.get("changes");
    const value = { threads, runtime: [] };
    if (changes === null) return value;
    if (changes === "start") return { kind: "full", cursor, value };
    if (changes === cursor)
      return {
        kind: "delta",
        base: cursor,
        cursor,
        value: { threads: [], runtime: [] },
        order: {},
        removed: {},
      };
  }
  if (url.pathname === "/api/pending-requests") {
    client.pending++;
    return { requests: [], truncated: false };
  }
  const thread = threads.find((row) => url.pathname === `/api/code/threads/${row.id}`);
  if (thread) {
    client.thread++;
    return { thread, checkout, lastSequence: 3 };
  }
  if (url.pathname === eventPath) {
    client.live++;
    return {
      threadId,
      operationId,
      cursor: Number(url.searchParams.get("afterCursor")) + 1,
      occurredAt: now,
      event: {
        kind: "provider-content",
        channel: "message",
        content: {
          contentId: "60000000-0000-4000-8000-000000000001",
          digest: "a".repeat(64),
          byteLength: 4,
        },
      },
      displayText: "step",
    };
  }
  if (url.pathname === "/api/projects/bootstrap") {
    client.projects++;
    return { active: [], archived: [], availability: [], memory: [] };
  }
  client.optional++;
  return undefined;
}

// Report process-wide figures only once. The simulated computers share one
// runtime and HTTP server. A per-computer split of CPU or RSS would be false.
async function sampleProcess(body: () => Promise<void>): Promise<ProcessIdleSample> {
  const started = performance.now();
  const initial = process.cpuUsage();
  const rss = () => process.memoryUsage.rss() / 1048576;
  const startMiB = rss();
  let peakMiB = startMiB;
  let rssSamples = 1;
  const sample = setInterval(() => {
    peakMiB = Math.max(peakMiB, rss());
    rssSamples++;
  }, 250);
  try {
    await body();
  } finally {
    clearInterval(sample);
  }
  const elapsedMs = performance.now() - started;
  const { user, system } = process.cpuUsage(initial);
  const cpuMs = (user + system) / 1000;
  const endMiB = rss();
  return {
    pid: process.pid,
    processRole: "paired-clients-and-loopback-server",
    elapsedMs,
    cpuMs,
    percentOfCore: (100 * cpuMs) / elapsedMs,
    startMiB,
    peakMiB: Math.max(peakMiB, endMiB),
    endMiB,
    rssSamples: rssSamples + 1,
  };
}

export async function capturePairedClientTraffic(options?: {
  readonly windowDurationMs?: number;
  readonly pollIntervalMs?: number;
}): Promise<ReadonlyArray<PairedClientTrafficSummary>> {
  const sidebarMs = options?.pollIntervalMs ?? PAIRED_SIDEBAR_REFRESH_MS;
  const todoMs = (sidebarMs * PAIRED_TODO_REFRESH_MS) / PAIRED_SIDEBAR_REFRESH_MS;
  const windowDurationMs = options?.windowDurationMs ?? PAIRED_TODO_REFRESH_MS + 1000;
  const document = new FixtureDocument();
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  try {
    return [await measureFleet(1), await measureFleet(3)];
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }

  async function measureFleet(computerCount: 1 | 3): Promise<PairedClientTrafficSummary> {
    const counters = () => Array.from({ length: computerCount }, (_, index) => counter(index + 1));
    let clients = counters();
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const client = clients[Number(req.headers["x-fixture-client"]) - 1];
      const response = client && fixtureResponse(url, client);
      if (!client || response === undefined) {
        res.writeHead(404).end();
        return;
      }
      const event = url.pathname === eventPath;
      const body = JSON.stringify(response) + (event ? "\n" : "");
      client.requests++;
      client.bytes += Buffer.byteLength(body);
      res.writeHead(200, {
        "content-type": event ? "application/x-ndjson" : "application/json",
        ...(url.pathname === "/api/code/navigation" ? { "x-octant-list-changes": "1" } : {}),
      });
      res.end(body);
    });
    await new Promise<void>((accept, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", accept);
    });
    const subscriptions: Array<{ unsubscribe: () => void }> = [];
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing loopback port");
      const base = `http://127.0.0.1:${address.port}`;
      // Only the transport is simulated. The production clients own cursor
      // negotiation, request decoding, caching and sharing across consumers.
      let connected = true;
      const slots = clients.map(({ client }) => {
        const session = {};
        const connection = {
          session: () => (connected ? session : undefined),
          renewIfSpent: async () => undefined,
          authenticatedFetch: ({ path, query = "" }: { path: string; query?: string }) =>
            fetch(base + path + query, { headers: { "x-fixture-client": String(client) } }),
        };
        const bridge = { connection: () => connection } as unknown as Parameters<
          typeof pairedComputerNavigation
        >[0];
        return {
          kind: "remote",
          hostId: String(client),
          bridge,
          get state() {
            return { kind: connected ? "ready" : "unavailable" };
          },
        };
      });
      const listeners = new Set<() => void>();
      const owner = pairedComputerRefreshOwner({
        list: () => slots,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      } as unknown as Parameters<typeof pairedComputerRefreshOwner>[0]);
      const readers = () => slots.map(({ bridge }) => pairedComputerNavigation(bridge));
      let failure: unknown;
      let sidebarRefreshes = 0;
      let todoRefreshes = 0;
      const pending = new Set<Promise<void>>();
      const drain = async () => {
        while (pending.size > 0) await Promise.all(pending);
        if (failure !== undefined) throw failure;
      };
      for (const [order, intervalMs] of [sidebarMs, todoMs].entries()) {
        subscriptions.push(
          owner.subscribe(
            {
              order,
              intervalMs,
              sync() {
                if (!connected) return;
                if (order === 0) sidebarRefreshes++;
                else todoRefreshes++;
                for (const reader of readers()) {
                  const read = async () => {
                    if (order === 1) {
                      await Promise.all([reader.forTodos(), reader.listProjects()]);
                    } else if ((await reader.forSidebar()).requestStatus !== "ready") {
                      throw new Error("Simulated Inbox could not be read");
                    }
                  };
                  const work = read()
                    .catch((error: unknown) => {
                      failure = error;
                    })
                    .finally(() => pending.delete(work));
                  pending.add(work);
                }
              },
            },
            { initialTick: order === 0 },
          ),
        );
      }
      await drain(); // Exclude the initial load.
      const phases: PairedTrafficPhase[] = [];
      const measure = async (phase: PairedTrafficPhase["phase"], body: () => Promise<void>) => {
        clients = counters();
        sidebarRefreshes = 0;
        todoRefreshes = 0;
        const usage = await sampleProcess(async () => {
          await body();
          await drain();
        });
        phases.push({ phase, clients, sidebarRefreshes, todoRefreshes, process: usage });
        return clients.reduce(
          (sum, client) => ({
            requests: sum.requests + client.requests,
            bytes: sum.bytes + client.bytes,
            projects: sum.projects + client.projects,
            optional: sum.optional + client.optional,
          }),
          { requests: 0, bytes: 0, projects: 0, optional: 0 },
        );
      };
      const visible = await measure("visible", () => wait(windowDurationMs));
      document.show("visible", false);
      const covered = await measure("covered", () => wait(windowDurationMs));
      document.show("hidden", false);
      const hidden = await measure("hidden", () => wait(windowDurationMs));
      const restored = await measure("restored", async () => document.show("visible", true));
      await measure("switching", async () => {
        for (let round = 0; round < 3; round++) {
          for (const thread of threads) {
            await Promise.all(
              readers().map(async (reader) => {
                const [opened] = await Promise.all([
                  reader.code.thread(thread.id),
                  reader.refresh(),
                ]);
                if (opened.thread.id !== thread.id) throw new Error("Stale paired switch");
              }),
            );
          }
        }
      });
      const stream = async (cursor: number) => {
        await Promise.all(
          readers().map(async (reader) => {
            const frames = reader.code.subscribeOperation(
              threadId,
              operationId,
              cursor,
              new AbortController().signal,
            );
            let received = 0;
            for await (const frame of frames) {
              if (frame.cursor !== cursor + 1) throw new Error("Stale operation frame");
              received++;
            }
            if (received !== 1) throw new Error("Missing simulated operation frame");
          }),
        );
      };
      let cursor = 0;
      await measure("streaming", async () => {
        const end = performance.now() + windowDurationMs;
        do {
          await stream(cursor++);
          await wait(Math.min(sidebarMs / 15, Math.max(0, end - performance.now())));
          // One frame can outlast a short window on a busy machine. One is no stream.
        } while (cursor < 2 || performance.now() < end);
      });
      // Drop and resume the same session. The owner must discard the old
      // navigation reader and the two subscribers must join a single fresh read.
      const reconnect = await measure("reconnect", async () => {
        for (const ready of [false, true]) {
          connected = ready;
          for (const listener of listeners) listener();
          await drain();
        }
        await stream(cursor); // Replay continues across the interruption.
      });
      return {
        transport: "loopback-shared-paired-refresh",
        computerCount,
        windowDurationMs,
        phases,
        visibleIdleRequests: visible.requests,
        visibleIdleBytes: visible.bytes,
        optionalReadsDuringIdle: visible.projects + visible.optional,
        coveredIdleRequests: covered.requests,
        coveredIdleBytes: covered.bytes,
        coveredOptionalReadsDuringIdle: covered.projects + covered.optional,
        coveredFocusState: "unfocused-visible",
        hiddenIdleRequests: hidden.requests,
        hiddenIdleBytes: hidden.bytes,
        restoredAndReconnectRequests: restored.requests + reconnect.requests,
        restoredAndReconnectBytes: restored.bytes + reconnect.bytes,
      };
    } finally {
      for (const subscriber of subscriptions) subscriber.unsubscribe();
      await new Promise<void>((done) => server.close(() => done()));
    }
  }
}
