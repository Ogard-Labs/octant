// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useLastContact } from "../hosts/useLastContact";
import type { MobileHostHealthKind } from "../session/MobileHostSessionHub";
import { useOverviewThreads } from "./useOverviewThreads";

const laptop = { hostId: "laptop", label: "Travel MacBook", origin: "https://laptop.example.test" };
const studio = { hostId: "studio", label: "Studio", origin: "https://studio.example.test" };
const transport = { hostId: laptop.hostId };
const reads = new Map([[transport, Date.now()]]);
const resumeHost = vi.fn();
const actions = { onOpenSettings: vi.fn(), onScanToPair: vi.fn() };
let status: MobileHostHealthKind = "ready";
let filter = "all";
let live = true;
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    hosts: [studio, laptop],
    health: [{ hostId: laptop.hostId, kind: status }],
    environment: { kind: live ? "live" : "mock" },
    transports: status === "ready" ? [transport] : [],
    inboxHostFilter: filter,
    resumeHost,
  }),
}));
vi.mock("./useThreadViews", () => ({
  useThreadViews: () => ({
    focus: { rows: [{ hostId: studio.hostId }, { hostId: laptop.hostId }] },
  }),
}));
vi.mock("./MobileThreadsContext", () => ({
  useMobileThreads: () => ({ currentLists: reads }),
}));

it("scopes counts, last contact and recovery to the chosen computer until Show all", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let overview: ReturnType<typeof useOverviewThreads>;
  let contact = "";
  function Probe() {
    overview = useOverviewThreads(actions);
    contact = useLastContact(overview.selected?.hostId ?? "all");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = async (kind: MobileHostHealthKind) => {
    status = kind;
    await act(async () => root.render(createElement(Probe)));
    return overview;
  };
  try {
    expect((await show("ready")).rows).toHaveLength(2);
    filter = "laptop";
    const away = await show("stale");
    expect(away.selected?.label).toBe("Travel MacBook");
    expect(away.rows).toEqual([{ hostId: "laptop" }]);
    expect(contact).toMatch(/^Last contact /);
    expect(contact).not.toContain("unknown");
    away.recovery?.onPress();
    expect(resumeHost).toHaveBeenCalledWith(laptop.origin);
    expect((await show("connecting")).recovery).toBeUndefined();
    (await show("incompatible")).recovery?.onPress();
    expect(actions.onOpenSettings).toHaveBeenCalledOnce();
    (await show("unauthorized")).recovery?.onPress();
    expect(actions.onScanToPair).toHaveBeenCalledOnce();
    expect(contact).toBe("Last contact unknown");
    live = false;
    expect((await show("unavailable")).recovery).toBeUndefined();
    expect(resumeHost).toHaveBeenCalledOnce();
    filter = "all";
    expect((await show("unavailable")).rows).toHaveLength(2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
