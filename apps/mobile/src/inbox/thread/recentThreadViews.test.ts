import type { ThreadWithCheckout } from "@octant/contracts";
import { expect, it } from "vitest";
import { KEPT_PAGE_MAX_BYTES } from "../keptPages";
import { RecentThreadViews, type RecentThreadView } from "./recentThreadViews";

const studio = { hostId: "studio", hostKeyFingerprint: "key", keyId: "phone" };
const traced = { status: "read", threads: new Set<string>() } as const;
const secret = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH";

function page(id: string, message = "Reply", text = new Map<string, string>()): RecentThreadView {
  return {
    mode: "code",
    thread: { id } as ThreadWithCheckout,
    checkoutKind: "plain-folder",
    conversation: {
      turns: [message, "Newest"].map((reply, index) => ({
        operationId: String(index),
        status: "completed",
        prompt: "Hello",
        reply,
        steps: [],
        stepsTruncated: false,
        routines: [],
        startedAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:05:00.000Z",
      })),
      hasEarlier: true,
      hasLater: false,
      text,
    },
    anchor: undefined,
  };
}

function session() {
  let now = 0;
  const store = new RecentThreadViews(() => now);
  store.setPairings([studio]);
  const read = (threadId = "one") => store.read(studio, { mode: "code", threadId });
  const confirm = () => store.noteUntraced(studio.hostId, traced);
  return { store, read, confirm, expire: () => (now += 60_000) };
}

it("keeps a thread only after the computer confirms eligibility and while its answer is fresh", () => {
  const { store, read, confirm, expire } = session();
  store.keep(studio, "one", page("one"));
  confirm();
  expect(read()).toBeUndefined();
  const view = page("one");
  store.keep(studio, "one", view);
  expect(read()).toBe(view);
  expect(store.read(studio, { mode: "chat", threadId: "one" })).toBeUndefined();
  expire();
  expect(read()).toBeUndefined();
  store.keep(studio, "one", view);
  confirm();
  expect(read()).toBeUndefined();
});

it.each(["refused", "unavailable"] as const)(
  "holds nothing after a %s Leave no trace read",
  (status) => {
    const { store, read, confirm } = session();
    confirm();
    store.keep(studio, "one", page("one"));
    store.noteUntraced(studio.hostId, { status });
    store.keep(studio, "two", page("two"));
    confirm();
    expect(read()).toBeUndefined();
    expect(read("two")).toBeUndefined();
  },
);

it("drops a thread named Leave no trace or missing from a complete list", () => {
  const { store, read, confirm } = session();
  confirm();
  for (const id of ["one", "two", "three"]) store.keep(studio, id, page(id));
  store.noteUntraced(studio.hostId, { status: "read", threads: new Set(["code:one"]) });
  store.keep(studio, "one", page("one"));
  confirm();
  store.forgetThreadsNotListed(studio.hostId, new Set(["code:one", "code:two"]));
  expect(read()).toBeUndefined();
  expect(read("two")).toBeDefined();
  expect(read("three")).toBeUndefined();
});

it("drops the whole entry and any previous copy for secrets in earlier messages or Code text alone", () => {
  const { store, read, confirm } = session();
  confirm();
  const text = new Map([["part", "ordinary"]]);
  for (const sensitive of [
    page("one", secret),
    page("one", "Reply", new Map([["part", secret]])),
    page("one", "Reply", new Map([[secret, "Reply"]])),
  ]) {
    store.keep(studio, "one", page("one"));
    store.keep(studio, "one", sensitive);
    expect(read()).toBeUndefined();
  }
  store.keep(studio, "one", page("one", "Reply", text));
  text.set("part", secret);
  expect(read()).toBeUndefined();
  text.clear();
  expect(read()).toBeUndefined();
});

it("keeps only the ten most recently left threads and counts earlier pages and Code text toward 2 MiB", () => {
  const { store, read, confirm } = session();
  confirm();
  for (let index = 0; index < 10; index++) store.keep(studio, String(index), page(String(index)));
  store.keep(studio, "0", page("0"));
  store.keep(studio, "10", page("10"));
  expect(read("0")).toBeDefined();
  expect(read("1")).toBeUndefined();
  expect(read("10")).toBeDefined();
  const half = "é".repeat(KEPT_PAGE_MAX_BYTES / 4);
  store.keep(studio, "0", page("0", half, new Map([["part", half]])));
  expect(read("0")).toBeUndefined();
  store.keep(studio, "2", page("2", half + half));
  expect(read("2")).toBeUndefined();
});

it("drops a computer's views and privacy answer on removal, rejection or re-pairing", () => {
  for (const pairings of [
    [],
    [{ ...studio, keyId: "other" }],
    [{ ...studio, hostKeyFingerprint: "other" }],
  ]) {
    const { store, read, confirm } = session();
    confirm();
    store.keep(studio, "one", page("one"));
    store.setPairings(pairings);
    store.setPairings([studio]);
    store.keep(studio, "two", page("two"));
    confirm();
    expect(read()).toBeUndefined();
    expect(read("two")).toBeUndefined();
  }
});

it("prunes only complete list answers, including the modes a followed host reread", () => {
  const { store, read, confirm } = session();
  confirm();
  store.keep(studio, "one", page("one"));
  const list = { hostId: studio.hostId, modes: "all", rows: [] } as const;
  store.noteList({ ...list, olderSettled: { count: 1, before: "next" } });
  store.noteList({
    ...list,
    failure: { hostId: studio.hostId, category: "unavailable", message: "Offline" },
  });
  store.noteList({ ...list, modes: new Set(["work"]) });
  expect(read()).toBeDefined();
  store.noteList(list);
  expect(read()).toBeUndefined();
});
