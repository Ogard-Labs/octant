// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileInboxRow, MobileThreadRestResult } from "@octant/client-runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSnoozeSeen } from "./useSnoozeSeen";

const phone = vi.hoisted(() => ({
  health: "ready",
  level: "full",
  rows: [] as ReadonlyArray<MobileInboxRow>,
  transport: { hostId: "studio" },
  /** When the computer's list was last read; none while only the kept list is there. */
  listedAt: undefined as number | undefined,
  refresh: vi.fn(async () => undefined),
  command: vi.fn(async (): Promise<MobileThreadRestResult> => ({ status: "done", version: 5 })),
}));
vi.mock("@octant/client-runtime", async (original) => ({
  ...(await original<typeof import("@octant/client-runtime")>()),
  setMobileThreadRest: phone.command,
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({ health: [{ hostId: "studio", kind: phone.health }] }),
}));
vi.mock("./MobileThreadsContext", () => ({
  useMobileThreads: () => ({
    rows: phone.rows,
    refresh: phone.refresh,
    lastStanding: () => ({ actsAsHostPerson: true, accessLevel: phone.level }),
    transportFor: () => phone.transport,
    currentLists: new Map(
      phone.listedAt === undefined ? [] : [[phone.transport, phone.listedAt] as const],
    ),
  }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const at = "2026-12-17T08:00:00.000Z";
const ended = { at, until: "2026-12-17T09:59:00.000Z" };
const row = (fields: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: "studio",
  mode: "code",
  threadId: "t",
  title: "Thread",
  status: "active",
  freshness: at,
  version: 4,
  snooze: ended,
  ...fields,
});
/** What a link or a search hit knows of the thread it opens. */
const named: MobileInboxRow = {
  hostId: "studio",
  mode: "code",
  threadId: "t",
  title: "",
  status: "active",
  freshness: "",
};

let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-17T10:00:00.000Z") });
  phone.health = "ready";
  phone.level = "full";
  phone.rows = [row()];
  phone.listedAt = Date.now() - 4_000;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.clearAllMocks();
  vi.useRealTimers();
});

function Host(props: { readonly open: { readonly row: MobileInboxRow }; readonly on: boolean }) {
  useSnoozeSeen(props.open, props.on);
  return null;
}
const show = (open: { readonly row: MobileInboxRow }, on = true) =>
  act(async () => root.render(createElement(Host, { open, on })));

it("tells the computer once for each time the thread is opened, from the list's own row", async () => {
  const open = { row: named };
  await show(open);
  expect(phone.command).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ row: phone.rows[0], action: { kind: "wake" } }),
  );
  expect(phone.refresh).toHaveBeenCalledOnce();
  // The list is read again while the thread is open.
  phone.rows = [row({ version: 6 })];
  await show(open);
  expect(phone.command).toHaveBeenCalledOnce();
  await show({ row: named });
  expect(phone.command).toHaveBeenCalledTimes(2);
});

it("waits for the thread to be on screen and for its computer to answer", async () => {
  const open = { row: named };
  phone.rows = [];
  phone.health = "connecting";
  await show(open, false);
  await show(open);
  phone.rows = [row()];
  await show(open);
  expect(phone.command).not.toHaveBeenCalled();
  phone.health = "ready";
  await show(open, false);
  expect(phone.command).not.toHaveBeenCalled();
  await show(open);
  expect(phone.command).toHaveBeenCalledOnce();
});

it("leaves a sleeping, a settled and a watch-only thread as they are", async () => {
  const wakes = "2026-12-17T10:05:00.000Z";
  const asleep = { row: named };
  phone.rows = [row({ snooze: { at, until: wakes } })];
  await show(asleep);
  // Its time comes while it is open, which the list has yet to say.
  vi.setSystemTime("2026-12-17T10:06:00.000Z");
  phone.rows = [row({ version: 5, snooze: { at, until: wakes } })];
  await show(asleep);
  phone.rows = [row({ completedAt: at })];
  await show({ row: named });
  phone.level = "read-only";
  phone.rows = [row()];
  await show({ row: named });
  expect(phone.command).not.toHaveBeenCalled();
});

it("does not wake a thread that was asleep as it was opened, whatever its agent then does", async () => {
  const until = "2026-12-18T09:00:00.000Z";
  const listed = (fields: Partial<MobileInboxRow>) => {
    phone.listedAt = Date.now() + 1_000;
    phone.rows = [row(fields)];
  };
  const asleep = { row: named };
  phone.rows = [row({ live: "working", snooze: { at, until, duringTurn: true } })];
  await show(asleep);
  listed({ live: "working", snooze: { at, until, duringTurn: true } });
  await show(asleep);
  listed({ version: 5, live: "needs-input", snooze: { at, until, duringTurn: true } });
  await show(asleep);
  listed({ version: 6, snooze: { at, until, duringTurn: true } });
  await show(asleep);
  expect(phone.command).not.toHaveBeenCalled();
  // Opened again, it is awake and the person has seen why.
  await show({ row: named });
  expect(phone.command).toHaveBeenCalledOnce();
});

it("believes the first list read since a push opened the thread, and never the kept one", async () => {
  const until = "2026-12-18T09:00:00.000Z";
  const pushed = { row: named };
  phone.listedAt = undefined;
  await show(pushed);
  expect(phone.command).not.toHaveBeenCalled();
  phone.listedAt = Date.now() - 60_000;
  phone.rows = [row({ live: "working", snooze: { at, until } })];
  await show(pushed);
  phone.listedAt = Date.now() + 1_000;
  phone.rows = [row({ version: 5, live: "needs-input", snooze: { at, until } })];
  await show(pushed);
  expect(phone.command).toHaveBeenCalledOnce();
});

it("asks once more with the newer row when the thread had moved on", async () => {
  phone.command.mockResolvedValue({ status: "refused", message: "The thread changed." });
  const open = { row: named };
  await show(open);
  await show(open);
  expect(phone.command).toHaveBeenCalledOnce();
  phone.rows = [row({ version: 9 })];
  await show(open);
  expect(phone.command).toHaveBeenLastCalledWith(
    expect.objectContaining({ row: expect.objectContaining({ version: 9 }) }),
  );
  phone.rows = [row({ version: 10 })];
  await show(open);
  expect(phone.command).toHaveBeenCalledTimes(2);
});
