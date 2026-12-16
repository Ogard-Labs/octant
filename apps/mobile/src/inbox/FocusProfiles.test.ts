// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { MobileThreadViews } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import { FocusProfiles } from "./FocusProfiles";
import { useFocusProfiles } from "./useFocusProfiles";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: ({
    visible,
    children,
    onClose,
  }: {
    visible: boolean;
    children: ReactNode;
    onClose: () => void;
  }) =>
    visible
      ? createElement(
          "div",
          null,
          children,
          createElement("button", { onClick: onClose, "data-testid": "mobile-focus-close" }),
        )
      : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const collection = {
  id: "collection:work",
  name: "Release",
  members: [{ hostId: "mini", filterId: "deploy" }],
};
const views = new Map<string, MobileThreadViews>([
  [
    "mini",
    {
      filters: [{ id: "deploy", name: "Deployment", projectIds: ["work"], mode: "code" }],
      hidden: { activity: [], projects: [] },
    },
  ],
]);
const rows: ReadonlyArray<MobileInboxRow> = ["mini", "studio"].flatMap((hostId) =>
  (["working", "needs-input"] as const).map((live) => ({
    hostId,
    live,
    mode: "code",
    threadId: hostId + live,
    projectId: "work",
    title: "Test",
    status: "active",
    freshness: "2026-12-16T10:00:00Z",
  })),
);
let demo = false;
let available = true;
let focus: ReturnType<typeof useFocusProfiles>;
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    hostsLoaded: true,
    hosts: [{ hostId: "mini", label: "Office Mac" }],
    health: [],
    environment: { kind: demo ? "mock" : "live" },
  }),
}));
vi.mock("../notifications/usePhoneNotificationRotation", () => ({
  usePhoneNotificationRotation: ({ decisionsOnly }: { decisionsOnly: boolean }) => ({
    delivery: decisionsOnly ? ["mini"] : "confirmed",
  }),
}));
vi.mock("./MobileThreadsContext", () => ({ useMobileThreads: () => ({ rows }) }));
vi.mock("./useThreadViews", () => ({
  useThreadViews: () => {
    const collections = available ? [collection] : [];
    focus = useFocusProfiles(collections, views);
    return { focus, collections, byHost: views };
  },
}));

describe("mobile focus", () => {
  it("recalls each profile’s scope and alerts, keeps the demo separate and never widens a missing collection", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const show = (key: string) =>
      act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(FocusProfiles, { key }),
          }),
        ),
      );
    const press = (name: string) =>
      act(async () => {
        const target = container.querySelector<HTMLElement>(`[data-testid="mobile-focus-${name}"]`);
        expect(target, name).toBeTruthy();
        target?.click();
      });
    try {
      await show("first");
      expect(focus.rows).toEqual(rows);
      await press("work");
      await press("edit");
      await press("collection:work");
      await press("decisions");
      await press("close");
      expect(focus.rows).toEqual(rows.slice(0, 2));
      await press("urgent");
      expect(focus.rows).toEqual([rows[1], rows[3]]);
      expect(container.textContent).toContain("Couldn’t confirm alerts on Office Mac");
      await press("personal");
      expect(focus.decisionsOnly).toBe(false);
      expect(focus.rows).toEqual(rows);
      await press("work");
      demo = true;
      await show("demo");
      expect(focus.active).toBe("personal");
      demo = false;
      await show("again");
      expect(focus.active).toBe("work");
      expect(focus.decisionsOnly).toBe(true);
      expect(focus.rows).toEqual(rows.slice(0, 2));
      available = false;
      await show("again");
      expect(focus.rows).toEqual([]);
      expect(container.textContent).toMatch(/unavailable/i);
    } finally {
      await act(async () => root.unmount());
    }
  });
});
