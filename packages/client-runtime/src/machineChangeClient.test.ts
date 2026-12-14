import { describe, expect, it, vi } from "vitest";
import {
  createMachineChangeClient,
  MachineChangeBusy,
  MachineChangeRefused,
} from "./machineChangeClient";

describe("MachineChangeClient", () => {
  it("reads cursor-ordered invalidations from one shared stream", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          `${JSON.stringify({
            kind: "changed",
            sequence: 5,
            topics: ["work-navigation", "code-navigation"],
          })}\n`,
          { headers: { "content-type": "application/x-ndjson" } },
        ),
    );
    const client = createMachineChangeClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetch as typeof globalThis.fetch,
      windowCapability: "capability",
    });
    const controller = new AbortController();
    const stream = client.subscribe(4, controller.signal);

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", sequence: 5, topics: ["work-navigation", "code-navigation"] },
    });
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:13773/api/machine/changes?afterSequence=4",
      expect.objectContaining({ method: "GET", signal: controller.signal }),
    );
  });

  it("names the cursor's epoch only once a host has reported one", async () => {
    const fetch = vi.fn(
      async (_url: string) =>
        new Response(
          `${JSON.stringify({ kind: "snapshot-required", sequence: 3, epoch: "process-b" })}\n`,
          { headers: { "content-type": "application/x-ndjson" } },
        ),
    );
    const client = createMachineChangeClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetch as typeof globalThis.fetch,
      windowCapability: "capability",
    });

    await client.subscribe(0, new AbortController().signal).next();
    const stream = client.subscribe(7, new AbortController().signal, "process-a");

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "snapshot-required", sequence: 3, epoch: "process-b" },
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "http://127.0.0.1:13773/api/machine/changes?afterSequence=0",
      "http://127.0.0.1:13773/api/machine/changes?afterSequence=7&epoch=process-a",
    ]);
  });

  it("accepts a restart snapshot marker below the previous process cursor", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(`${JSON.stringify({ kind: "snapshot-required", sequence: 0 })}\n`, {
          headers: { "content-type": "application/x-ndjson" },
        }),
    );
    const client = createMachineChangeClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetch as typeof globalThis.fetch,
      windowCapability: "capability",
    });

    const stream = client.subscribe(42, new AbortController().signal);

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "snapshot-required", sequence: 0 },
    });
  });

  it("delivers a coalesced multi-frame chunk larger than 16 KiB when each line is valid", async () => {
    const lines = Array.from({ length: 300 }, (_, index) =>
      JSON.stringify({
        kind: "changed",
        sequence: index + 1,
        topics: ["chat-navigation", "work-navigation", "code-navigation"],
      }),
    );
    const chunk = `${lines.join("\n")}\n`;
    expect(new TextEncoder().encode(chunk).byteLength).toBeGreaterThan(16 * 1024);
    const fetch = vi.fn(
      async () =>
        new Response(chunk, {
          headers: { "content-type": "application/x-ndjson" },
        }),
    );
    const client = createMachineChangeClient({
      baseUrl: "http://127.0.0.1:13773",
      fetch: fetch as typeof globalThis.fetch,
      windowCapability: "capability",
    });
    const received: number[] = [];
    for await (const frame of client.subscribe(0, new AbortController().signal)) {
      if (frame.kind === "changed") received.push(frame.sequence);
    }
    expect(received).toHaveLength(300);
    expect(received.at(-1)).toBe(300);
  });

  it("says a refused feed was refused, and a busy one how long to wait", async () => {
    const answer = (status: number, headers: Record<string, string> = {}) =>
      createMachineChangeClient({
        baseUrl: "https://octant.example",
        fetch: (async () => new Response("{}", { status, headers })) as typeof globalThis.fetch,
        windowCapability: "",
      }).subscribe(0, new AbortController().signal);

    await expect(answer(403).next()).rejects.toBeInstanceOf(MachineChangeRefused);
    await expect(answer(401).next()).rejects.toBeInstanceOf(MachineChangeRefused);
    await expect(answer(503, { "retry-after": "12" }).next()).rejects.toMatchObject({
      name: "MachineChangeBusy",
      retryAfterMs: 12_000,
    });
    const defaulted = answer(503).next();
    await expect(defaulted).rejects.toBeInstanceOf(MachineChangeBusy);
    await expect(defaulted).rejects.toMatchObject({ retryAfterMs: 30_000 });
    await expect(answer(500).next()).rejects.toThrow("Machine change stream is unavailable.");
  });

  it("tells the caller when the stream is open", async () => {
    const opened = vi.fn();
    const client = createMachineChangeClient({
      baseUrl: "https://octant.example",
      fetch: (async () =>
        new Response(
          `${JSON.stringify({ kind: "changed", sequence: 1, topics: ["projects"] })}\n`,
          {
            headers: { "content-type": "application/x-ndjson" },
          },
        )) as typeof globalThis.fetch,
      windowCapability: "",
    });
    const stream = client.subscribe(0, new AbortController().signal, undefined, opened);
    expect(opened).not.toHaveBeenCalled();
    await stream.next();
    expect(opened).toHaveBeenCalledOnce();
  });
});
