// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { createOfflineMobileDemo } from "../demo/offlineMobileDemo";
import type { BottomSheetProps } from "../ui/BottomSheet";
import { MobileThreadsProvider, useMobileThreads } from "./MobileThreadsContext";
import { AwayRecap } from "./AwayRecap";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: BottomSheetProps) => (props.visible ? props.children : null),
}));
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => session }));

const demo = createOfflineMobileDemo();
let returned = false;
const transports = demo.transports.map(
  ({ hostId, authenticatedFetch }): MobileRemoteTransport => ({
    hostId,
    authenticatedFetch: async (request) => {
      if (request.path === "/api/pending-requests" && !returned)
        return Response.json({ requests: [], asks: [] });
      const response = await authenticatedFetch(request);
      if (request.path !== "/api/work/threads/bootstrap") return response;
      const list = await response.json();
      return Response.json({
        ...list,
        activity: list.threads.map(({ id }: { id: string }) => ({
          threadId: id,
          lastSequence: returned ? 2 : 1,
        })),
      });
    },
  }),
);
const session = { ...demo, transports, environment: { kind: "mock" }, hostsLoaded: true };

it("opens an exact thread on return and lets the person dismiss the recap without reading the result", async () => {
  const onOpenThread = vi.fn();
  function Threads() {
    const { rows } = useMobileThreads();
    return createElement(
      "div",
      null,
      createElement("span", null, rows.filter((row) => row.unread).length),
      createElement(AwayRecap, { onOpenThread }),
    );
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const visibility = vi.spyOn(document, "visibilityState", "get");
  try {
    await act(async () =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(MobileThreadsProvider, { children: createElement(Threads) }),
        ),
      ),
    );
    expect(button("mobile-away-recap")).toBeNull();
    await act(async () => {
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      returned = true;
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(button("mobile-away-recap")?.textContent).toContain("All computers · 2 threads");
    expect(button("mobile-away-recap")?.textContent).toContain("1 decision");
    await act(async () => button("mobile-away-recap")?.click());
    expect(container.textContent).toContain("Needs a decision · 1");
    expect(container.textContent).toContain("Finished · 1");
    const ask = [...container.querySelectorAll<HTMLElement>('[role="button"]')].find((entry) =>
      entry.textContent?.includes("Travel launch checklist"),
    );
    await act(async () => ask?.click());
    expect(onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: transports[0]?.hostId,
        mode: "work",
        title: "Travel launch checklist",
      }),
    );
    expect(container.querySelector("span")?.textContent).toBe("2");
    await act(async () => button("mobile-away-recap-dismiss")?.click());
    expect(button("mobile-away-recap")).toBeNull();
    expect(container.querySelector("span")?.textContent).toBe("2");
  } finally {
    visibility.mockRestore();
    act(() => root.unmount());
  }
});
