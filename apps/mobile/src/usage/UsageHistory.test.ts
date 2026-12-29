// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { createMockUsageHistory, sampleUsageHistory } from "../dev/mobileMockUsageHistory";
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
    const key = find("mobile-usage-history-key");
    expect(key?.textContent).toContain("days reported");
    expect(key?.textContent).toContain("Codex");
    expect(key?.textContent).toContain("No report");
    expect(key?.compareDocumentPosition(find("mobile-usage-history-plot")!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(container.textContent).toContain("Touch a day for its figures.");
    expect(find("mobile-usage-history-totals")?.textContent).toContain("Totals · Whole period");
    expect(find("mobile-usage-history-breakdown")?.textContent).toContain(
      "Breakdown · Whole period",
    );
    expect(container.textContent).toContain("API-equivalent estimate");
    expect(container.textContent).toContain("not a subscription invoice");
    await press("mobile-usage-history-computer");
    await press("mobile-usage-history-computer-laptop");
    expect(asked.at(-1)).toBe("laptop");
  });

  it.each([true, false])(
    "distinguishes an empty readable source from missing reports (readable %s)",
    async (readable) => {
      session.hosts = [hosts[0]!];
      const transport = computer("studio", (body) => {
        const response = sampleUsageHistory(JSON.parse(body), {
          fromLastRead: false,
          hasMore: false,
          at: "2026-12-28T12:00:00.000Z",
        }) as import("@octant/contracts").LocalUsageHistoryResponse;
        return Response.json({
          ...response,
          totals: { ...response.totals, requestCount: 0 },
          coverage: readable ? response.coverage.filter((row) => row.status === "ready") : [],
        });
      });
      session.transportForHost = () => transport;
      const { find } = await show("tokens");
      expect(find("mobile-usage-history-empty")?.textContent).toContain(
        readable ? "No usage in this period." : "No usage reports for this period.",
      );
    },
  );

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
