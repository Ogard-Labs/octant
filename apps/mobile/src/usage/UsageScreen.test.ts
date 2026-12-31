// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { colorsForScheme, lightColors } from "../../design-system/tokens";
import { ThemeProvider } from "../../design-system/theme";
import { UsageScreen } from "./UsageScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const widgetState = vi.hoisted(() => ({
  supported: false,
  on: false,
  calls: [] as Array<string>,
}));

vi.mock("./mobileUsageWidget", () => ({
  mobileUsageWidget: () => ({
    get supported() {
      return widgetState.supported;
    },
    isOn: async () => widgetState.supported && widgetState.on,
    setOn: async (on: boolean) => {
      widgetState.on = on;
      widgetState.calls.push(on ? "on" : "off");
    },
    publish: async () => {
      widgetState.calls.push("publish");
    },
    dropHosts: async () => undefined,
  }),
}));

const sessionState = vi.hoisted(() => ({
  transport: undefined as MobileRemoteTransport | undefined,
  freshness: "ready" as "ready" | "stale",
}));

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    RefreshControl: (props: {
      readonly onRefresh?: () => void;
      readonly children?: React.ReactNode;
    }) =>
      createElement(
        "div",
        null,
        createElement("button", {
          "data-testid": "mock-usage-refresh",
          onClick: props.onRefresh,
        }),
        props.children,
      ),
  };
});
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../ui/ChoicePill", () => ({ ChoicePill: () => null }));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
// The dots are laid out by width, which this DOM does not measure.
vi.mock("../ui/DotMeter", () => ({
  DotMeter: ({ parts }: { readonly parts: ReadonlyArray<{ share: number; color: string }> }) =>
    createElement("i", { "data-meter": parts.map((part) => `${part.share} ${part.color}`).join() }),
}));
vi.mock("../navigation/ScreenHeader", () => ({ ScreenHeader: () => null }));
vi.mock("../navigation/ScreenBody", () => ({
  ScreenBody: (props: { readonly children?: React.ReactNode }) => props.children ?? null,
}));
vi.mock("../ui/NativeChrome", () => ({
  ListSection: (props: {
    readonly title: string;
    readonly testID?: string;
    readonly children?: React.ReactNode;
  }) =>
    createElement(
      "section",
      { "data-testid": props.testID },
      createElement("h3", null, props.title),
      props.children,
    ),
}));
const MOCK_HOSTS = [
  {
    hostId: "hub-1",
    label: "Studio Mac",
    origin: "https://studio.tail1.ts.net",
    keyId: "k1",
    credentialGeneration: 1,
    hostKeyFingerprint: "fp",
  },
] as const;

const transportForHost = () => sessionState.transport;

vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    hosts: MOCK_HOSTS,
    transportForHost,
  }),
}));

describe("UsageScreen hub spoke freshness", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("visibly labels cached hub spoke readings when a spoke transitions from ready to stale", async () => {
    const observedAt = new Date().toISOString();
    const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
    const id = "00000000-0000-4000-8000-000000000301";
    sessionState.freshness = "ready";
    sessionState.transport = {
      hostId: "hub-1",
      authenticatedFetch: async (request) => {
        if (request.path === "/api/provider-usage-limits") {
          return Response.json({
            version: 1,
            entries: [],
            refreshedAt: observedAt,
          });
        }
        if (request.path === "/api/providers") {
          return Response.json({ instances: [] });
        }
        if (request.path === "/api/usage/hub-members") {
          return Response.json({
            members: [
              {
                memberId: "spoke-1",
                name: "Linux Box",
                freshness: sessionState.freshness,
                providers: [{ id, displayName: "Personal", driverKind: "codex" }],
                limits: {
                  version: 1,
                  refreshedAt: observedAt,
                  entries: [
                    {
                      providerInstanceId: id,
                      source: "provider-runtime",
                      observedAt,
                      status: "available",
                      limits: {
                        providerInstanceId: id,
                        scope: "account",
                        requests: { status: "unavailable" },
                        tokens: { status: "unavailable" },
                        concurrency: { status: "unavailable" },
                        retry: { status: "inactive" },
                        quota: "available",
                        source: "runtime-reported",
                        confidence: "high",
                        updatedAt: observedAt,
                        rateLimitWindows: [
                          {
                            window: "five_hour",
                            utilization: 0.42,
                            status: "allowed",
                            observedAt,
                            resetsAt,
                          },
                          {
                            window: "seven_day",
                            utilization: 0.85,
                            status: "warning",
                            observedAt,
                            resetsAt,
                          },
                          {
                            window: "monthly",
                            utilization: 1,
                            status: "exhausted",
                            observedAt,
                            resetsAt,
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            ],
          });
        }
        return Response.json({}, { status: 404 });
      },
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(UsageScreen),
        }),
      );
    });

    expect(container.textContent).toContain("Linux Box · via Studio Mac");
    expect(container.textContent).toContain("Codex · Personal");
    const bar = (window: string) =>
      container.querySelector<HTMLElement>(
        `[data-testid="mobile-usage-bar-spoke-1-${id}-${window}"]`,
      );
    const meter = (window: string) =>
      bar(window)?.querySelector("[data-meter]")?.getAttribute("data-meter");
    // Used room is quiet, whoever the provider is; only a limit that is reached is not.
    expect(meter("five_hour")).toBe(`0.42 ${lightColors.textSecondary}`);
    expect(meter("seven_day")).toBe(`0.85 ${lightColors.textSecondary}`);
    expect(meter("monthly")).toBe(`1 ${lightColors.warning}`);
    expect(
      container.querySelector('[data-testid="mobile-usage-hub-spoke-stale-spoke-1"]'),
    ).toBeNull();

    // Transition spoke to stale and trigger refresh.
    sessionState.freshness = "stale";
    const refreshBtn = container.querySelector<HTMLElement>('[data-testid="mock-usage-refresh"]');
    await act(async () => {
      refreshBtn?.click();
    });

    const staleNote = container.querySelector(
      '[data-testid="mobile-usage-hub-spoke-stale-spoke-1"]',
    );
    expect(staleNote).not.toBeNull();
    expect(staleNote?.textContent).toContain("Cached usage");

    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          accentStyle: "mono",
          children: createElement(UsageScreen),
        }),
      ),
    );
    expect(meter("seven_day")).toBe(`0.85 ${colorsForScheme("light", "mono").textSecondary}`);

    await act(async () => root.unmount());
  });
});

describe("UsageScreen widget switch", () => {
  beforeEach(() => {
    widgetState.calls = [];
  });
  afterEach(() => {
    document.body.innerHTML = "";
    widgetState.supported = false;
    widgetState.on = false;
    widgetState.calls = [];
  });

  function emptyTransport(): MobileRemoteTransport {
    return {
      hostId: "hub-1",
      authenticatedFetch: async (request) =>
        request.path === "/api/provider-usage-limits"
          ? Response.json({ version: 1, entries: [], refreshedAt: new Date().toISOString() })
          : Response.json({}, { status: 404 }),
    };
  }

  async function renderUsage() {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, { preference: "light", children: createElement(UsageScreen) }),
      );
    });
    return { container, root };
  }

  it("offers no switch where the device has no usage widget", async () => {
    sessionState.transport = emptyTransport();
    const { container, root } = await renderUsage();
    expect(container.querySelector('[data-testid="mobile-usage-widget"]')).toBeNull();
    // Reads still happen; the publisher itself writes nothing while unsupported or off.
    expect(widgetState.calls).toEqual(["publish"]);
    await act(async () => root.unmount());
  });

  it("starts off and turns the widget on and off from the switch", async () => {
    widgetState.supported = true;
    sessionState.transport = emptyTransport();
    const { container, root } = await renderUsage();
    const section = container.querySelector('[data-testid="mobile-usage-widget"]');
    expect(section?.textContent).toContain("Show usage in widgets");
    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="mobile-usage-widget-switch"] input, input[data-testid="mobile-usage-widget-switch"]',
    );
    expect(toggle).not.toBeNull();
    expect(toggle?.checked).toBe(false);

    await act(async () => toggle?.click());
    expect(widgetState.calls).toEqual(["publish", "on", "publish"]);

    await act(async () => toggle?.click());
    expect(widgetState.calls.at(-1)).toBe("off");
    await act(async () => root.unmount());
  });
});
