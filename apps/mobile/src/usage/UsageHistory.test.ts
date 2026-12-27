// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { createMockUsageHistory } from "../dev/mobileMockUsageHistory";
import { UsageHistory } from "./UsageHistory";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/ProviderMark", () => ({ ProviderMark: () => null, hasProviderMark: () => true }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: unknown }) =>
    props.visible ? props.children : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const hosts = [
  { hostId: "studio", label: "Studio Mac" },
  { hostId: "laptop", label: "Laptop" },
];
const session = vi.hoisted(() => ({
  hosts: [] as Array<{ hostId: string; label: string }>,
  health: [],
  placementHostId: undefined,
  transportForHost: (_hostId: string): unknown => undefined,
}));
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => session }));

function computer(
  hostId: string,
  answer: (body: string, signal: AbortSignal | undefined) => Response | Promise<Response>,
): MobileRemoteTransport {
  return {
    hostId,
    authenticatedFetch: async (request) => {
      expect(request.path).toBe("/api/usage/local-history");
      return answer(String(request.body), request.signal);
    },
  };
}

describe("usage history on the phone", () => {
  let root: Root | undefined;
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  async function show(metric: "cost" | "tokens" = "cost") {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () =>
      root?.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(UsageHistory, { metric, refreshes: 0 }),
        }),
      ),
    );
    const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const press = (id: string) =>
      act(async () => {
        const button = find(id);
        expect(button, id).toBeTruthy();
        button?.click();
      });
    return { container, find, press };
  }

  it("reads one computer to the end, then another when asked", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const asked: string[] = [];
    session.hosts = hosts;
    const samples = new Map(
      hosts.map(({ hostId }) => [hostId, createMockUsageHistory(() => "2026-12-26T09:00:00.000Z")]),
    );
    const transports = new Map(
      hosts.map(({ hostId }) => [
        hostId,
        computer(hostId, (body) => {
          asked.push(hostId);
          return Response.json(samples.get(hostId)?.(body));
        }),
      ]),
    );
    session.transportForHost = (hostId) => transports.get(hostId);
    const { container, find, press } = await show();
    expect(find("mobile-usage-history-status")?.textContent).toContain(
      "The last reading is shown.",
    );
    for (let step = 0; step < 6; step += 1) {
      await act(async () => vi.advanceTimersByTimeAsync(300));
    }
    expect(asked.length).toBeGreaterThan(2);
    expect(new Set(asked)).toEqual(new Set(["studio"]));
    expect(find("mobile-usage-history-status")?.textContent).toBe(
      "Some sources are incomplete or unavailable. See source coverage.",
    );
    expect(find("mobile-usage-history-headline")?.textContent).toMatch(/^\$\d/);
    expect(container.textContent).toContain("API-equivalent estimate");
    expect(container.textContent).toContain("not a subscription invoice");
    await press("mobile-usage-history-computer");
    await press("mobile-usage-history-computer-laptop");
    expect(asked.at(-1)).toBe("laptop");
  });

  it("stops reading when the page closes", async () => {
    session.hosts = [hosts[0]!];
    let held: AbortSignal | undefined;
    const transport = computer("studio", (_body, signal) => {
      held = signal;
      return new Promise(() => undefined);
    });
    session.transportForHost = () => transport;
    await show("tokens");
    expect(held?.aborted).toBe(false);
    act(() => root?.unmount());
    root = undefined;
    expect(held?.aborted).toBe(true);
  });

  it.each([
    [403, "a phone its own person paired at Full access", false],
    [404, "needs an update", false],
    [500, "History could not be read.", true],
  ] as const)("says what a %i means", async (status, words, again) => {
    session.hosts = [hosts[0]!];
    const transport = computer("studio", () => Response.json({}, { status }));
    session.transportForHost = () => transport;
    const { container, find } = await show();
    expect(container.textContent).toContain(words);
    expect(find("mobile-usage-history-try-again") !== null).toBe(again);
  });
});
