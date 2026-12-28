import { afterEach, expect, it, vi } from "vitest";
import {
  createMobileTextThreadWithFirstTurn,
  listAllHostsMobileInbox,
  loadMobileFolderlessThread,
} from "@octant/client-runtime";
import { createOfflineMobileDemo } from "./offlineMobileDemo";
import { runFolderlessEventLoop } from "../inbox/thread/folderlessEventLoop";

vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("keeps sample interactions offline and resets them on a new demo visit", async () => {
  class NativeResponse extends Response {}
  Object.defineProperty(NativeResponse, "json", { value: undefined });
  vi.stubGlobal("Response", NativeResponse);
  const network = vi.fn(() => {
    throw new Error("Demo attempted a network connection");
  });
  vi.stubGlobal("fetch", network);
  const scenario = createOfflineMobileDemo();
  expect(scenario.offlineDemo).toBe(true);
  const transport = scenario.transports[0];
  if (transport === undefined) throw new Error("Expected a sample transport");
  const before = await listAllHostsMobileInbox(scenario.transports);
  expect(before.failures).toEqual([]);
  expect(before.rows.length).toBeGreaterThan(0);
  const row = await createMobileTextThreadWithFirstTurn({
    transport,
    prompt: "Plan a sample task",
  });
  expect((await listAllHostsMobileInbox(scenario.transports)).rows).toHaveLength(
    before.rows.length + 1,
  );
  const thread = await loadMobileFolderlessThread(transport, row.threadId);
  expect(thread.contents).toEqual(
    expect.arrayContaining([expect.objectContaining({ role: "user", body: "Plan a sample task" })]),
  );
  expect((await listAllHostsMobileInbox(createOfflineMobileDemo().transports)).rows).toHaveLength(
    before.rows.length,
  );
  expect(network).not.toHaveBeenCalled();
});

it("places the sample workspace at the device's time", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-01T08:00:00.000Z"));
  const { rows } = await listAllHostsMobileInbox(createOfflineMobileDemo().transports);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    const age = Date.now() - Date.parse(row.freshness);
    expect(age).toBeGreaterThanOrEqual(0);
    expect(age).toBeLessThan(30 * 86_400_000);
  }
});

it("keeps an offline sample thread connected when native responses cannot expose a stream body", async () => {
  class NativeResponse extends Response {
    constructor(body?: BodyInit | null, init?: ResponseInit) {
      super(body, init);
      Object.defineProperty(this, "body", { value: undefined });
    }
  }
  vi.stubGlobal("Response", NativeResponse);
  vi.useFakeTimers();
  const transport = createOfflineMobileDemo().transports[0];
  if (transport === undefined) throw new Error("Expected a sample transport");
  const controller = new AbortController();
  const reconnecting = vi.fn();
  const screen = {
    view: await loadMobileFolderlessThread(transport, "40000000-0000-4000-8000-000000000001"),
  };
  const loop = runFolderlessEventLoop({
    transport,
    threadId: "40000000-0000-4000-8000-000000000001",
    view: () => screen.view,
    reread: () => Promise.resolve(screen.view),
    signal: controller.signal,
    onView: (view) => {
      screen.view = view;
    },
    onReconnecting: reconnecting,
  });
  try {
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reconnecting).not.toHaveBeenCalledWith(true);
  } finally {
    controller.abort();
    await loop;
  }
});
