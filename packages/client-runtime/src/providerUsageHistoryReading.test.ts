import type { LocalUsageHistoryRequest, LocalUsageHistoryResponse } from "@octant/contracts";
import type { UsageHistoryReading } from "@octant/domain/usage-history-presentation";
import { describe, expect, it } from "vitest";
import { readUsageHistoryToEnd, USAGE_HISTORY_READ_LIMIT } from "./providerUsageHistoryReading";

function answer(tokens: number, change: { last?: boolean; more?: boolean } = {}) {
  return {
    totals: { totalTokens: tokens },
    ...(change.last === true ? { fromLastRead: true } : {}),
    coverage: [{ status: "ready", hasMore: change.more === true }],
  } as unknown as LocalUsageHistoryResponse;
}

function read(
  load: (request: LocalUsageHistoryRequest, call: number) => Promise<LocalUsageHistoryResponse>,
  signal = new AbortController().signal,
  previous?: LocalUsageHistoryResponse,
) {
  const requests: LocalUsageHistoryRequest[] = [];
  const readings: UsageHistoryReading[] = [];
  const done = readUsageHistoryToEnd({
    client: {
      load: (request) => {
        requests.push(request);
        return load(request, requests.length);
      },
    },
    range: "7d",
    timeZone: "Europe/Oslo",
    signal,
    ...(previous === undefined ? {} : { previous }),
    onReading: (reading) => readings.push(reading),
    now: () => Date.parse("2026-12-26T09:00:00.000Z"),
    pause: async () => undefined,
  });
  return { done, requests, readings };
}

describe("reading a usage history to its end", () => {
  it("shows the last reading until the import completes, never its subtotals", async () => {
    const answers = [answer(90, { last: true }), answer(10, { more: true }), answer(100)];
    const { done, requests, readings } = read(async (_request, call) => answers[call - 1]!);
    expect(await done).toBeUndefined();
    expect(requests.map((request) => request.preferLastRead)).toEqual([true, undefined, undefined]);
    expect(requests[0]).toMatchObject({
      from: "2026-12-19T09:00:00.000Z",
      to: "2026-12-26T09:00:00.000Z",
      timeZone: "Europe/Oslo",
    });
    expect(readings.map(({ busy, data }) => [busy, data?.totals.totalTokens])).toEqual([
      [true, undefined],
      [true, 90],
      [true, 90],
      [false, 100],
    ]);
  });

  it("stops asking and says nothing once the page is closed", async () => {
    const abort = new AbortController();
    const { done, requests, readings } = read(async (_request, call) => {
      if (call === 2) abort.abort();
      return answer(call, { more: true });
    }, abort.signal);
    expect(await done).toBeUndefined();
    expect(requests).toHaveLength(2);
    expect(readings).toHaveLength(2);
  });

  it("keeps what it had and hands back the failure", async () => {
    const failure = new Error("gone");
    const { done, readings } = read(async () => Promise.reject(failure), undefined, answer(50));
    expect(await done).toBe(failure);
    expect(readings.at(-1)).toMatchObject({ busy: false, failed: true });
    expect(readings.at(-1)?.data?.totals.totalTokens).toBe(50);
  });

  it("waits for the person when a history never ends", async () => {
    const { done, requests, readings } = read(async () => answer(1, { more: true }));
    await done;
    expect(requests).toHaveLength(USAGE_HISTORY_READ_LIMIT);
    expect(readings.at(-1)).toMatchObject({ busy: false, paused: true });
  });
});
