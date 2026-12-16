// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileInboxRow } from "@octant/client-runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAwayRecap } from "./useAwayRecap";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const studio = { hostId: "studio", hostKeyFingerprint: "key-a", keyId: "phone" };
const laptop = { ...studio, hostId: "laptop", hostKeyFingerprint: "key-b" };
const paired = () => ({
  environment: { kind: "mock" },
  hostsLoaded: true,
  hosts: [studio, laptop],
  health: [studio, laptop].map(({ hostId }) => ({ hostId, kind: "ready" })),
  transports: [studio, laptop].map(({ hostId }) => ({ hostId })),
});
let session: ReturnType<typeof paired>;
beforeEach(() => {
  session = paired();
  localStorage.removeItem("octant.mobile.threads.recap.v1");
});
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => session }));

const row = (threadId: string, extra: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: studio.hostId,
  mode: "work",
  threadId,
  title: threadId,
  status: "active",
  freshness: "",
  ...extra,
});

function visit() {
  const root = createRoot(document.createElement("div"));
  let current: ReturnType<typeof useAwayRecap>;
  function Reader() {
    current = useAwayRecap();
    return null;
  }
  const show = () => act(() => root.render(createElement(Reader)));
  show();
  return {
    show,
    recap: () => current,
    read: (rows: ReadonlyArray<MobileInboxRow>, hostId = studio.hostId) =>
      act(() => current.note({ hostId, rows, modes: "all" })),
    items: () => current.items.map(({ kind, row }) => [row.hostId, row.threadId, kind]),
    close: () => act(() => root.unmount()),
  };
}

describe("Since you were away", () => {
  it("counts new threads once across computers and modes, independent of read marks", () => {
    const phone = visit();
    const ask = row("question", { waitingAsk: { label: "Question", question: true } });
    const old = row("old", { lastSequence: 80, latestTurnFailed: true });
    phone.read([ask, old, row("chat", { mode: "chat", lastSequence: 2 })]);
    phone.read([row("same", { hostId: "laptop", lastSequence: 6 })], "laptop");
    expect(phone.items()).toEqual([]);
    expect(phone.recap().briefing.compared.size).toBe(0);
    phone.read([ask, old, row("now", { lastSequence: 81 })]);
    expect(phone.items()).toEqual([]);
    act(() => phone.recap().beginVisit());
    const result = row("chat", { mode: "chat", lastSequence: 3, unread: true });
    const rows = [
      ask,
      old,
      result,
      row("now", { lastSequence: 81, unread: true }),
      row("same", { waitingAsk: { label: "Approval" }, latestTurnFailed: true }),
      row("running", { lastSequence: 82, live: "working" }),
      row("limited", { lastSequence: 83, limited: {} }),
      row("waiting", { lastSequence: 84, waitingSince: "2026-12-10T03:00:00Z" }),
      row("settled", { lastSequence: 85, completedAt: "2026-12-10T03:00:00Z" }),
      row("unknown"),
    ];
    phone.read(rows);
    phone.read(
      [row("same", { hostId: "laptop", lastSequence: 7, latestTurnFailed: true })],
      "laptop",
    );
    expect(phone.items().sort()).toEqual([
      ["laptop", "same", "failed"],
      ["studio", "chat", "finished"],
      ["studio", "same", "decision"],
    ]);
    // A feed update resolves the ask and starts another one while the app is open.
    act(() =>
      phone.recap().note({
        hostId: "studio",
        modes: new Set(["work"]),
        rows: [row("other", { live: "needs-input" })],
      }),
    );
    expect(phone.items().sort()).toEqual([
      ["laptop", "same", "failed"],
      ["studio", "chat", "finished"],
    ]);
    act(() => phone.recap().dismiss());
    phone.read(rows);
    expect(phone.items()).toEqual([]);
    expect([...phone.recap().briefing.compared]).toEqual(["studio", "laptop"]);
    expect(phone.recap().briefing.items.map(({ row }) => row.threadId)).toEqual(["chat", "same"]);
    phone.close();
  });

  it("resumes after a cold start using only this pairing's positions and clears them on removal", () => {
    session.environment.kind = "live";
    const key = "octant.mobile.threads.recap.v1";
    localStorage.setItem(
      key,
      JSON.stringify({
        "studio:key-a:phone:work": { sequence: 17, attention: { ask: "decision" } },
      }),
    );
    const phone = visit();
    phone.read([
      row("ask", { waitingAsk: { label: "Private approval" } }),
      row("done", { lastSequence: 18, title: "Private thread" }),
      row("changes", { reviewState: "changes-requested", lastSequence: 19 }),
    ]);
    expect(phone.items()).toEqual([
      ["studio", "done", "finished"],
      ["studio", "changes", "decision"],
    ]);
    expect(localStorage.getItem(key)).toContain('"sequence":19');
    expect(localStorage.getItem(key)).not.toContain("Private");
    session.hosts = [];
    phone.show();
    expect(localStorage.getItem(key)).toBe("{}");
    phone.close();
  });

  it("uses a fresh answer after a vault lock and drops stale, rejected and replaced pairings", () => {
    session.environment.kind = "live";
    const before = visit();
    before.read([row("a", { lastSequence: 1 })]);
    before.close();
    const phone = visit();
    expect(phone.items()).toEqual([]);
    const decision = row("a", { live: "needs-input", lastSequence: 1 });
    phone.read([decision]);
    expect(phone.items()).toEqual([["studio", "a", "decision"]]);
    session.health = [{ hostId: "studio", kind: "stale" }];
    phone.show();
    expect(phone.items()).toEqual([]);
    session.health = [{ hostId: "studio", kind: "ready" }];
    phone.show();
    act(() => phone.recap().note({ hostId: "studio", category: "rejected" }));
    act(() => phone.recap().beginVisit());
    phone.read([row("new", { lastSequence: 9, latestTurnFailed: true })]);
    expect(phone.items()).toEqual([]);
    act(() => phone.recap().beginVisit());
    const late = phone.recap().note;
    session.hosts = [{ ...studio, keyId: "new phone" }];
    phone.show();
    act(() => late({ hostId: "studio", modes: "all", rows: [decision] }));
    phone.read([row("new", { lastSequence: 10, latestTurnFailed: true })]);
    expect(phone.items()).toEqual([]);
    phone.close();
  });
});
