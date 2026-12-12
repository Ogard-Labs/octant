// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { UsageScreen } from "./UsageScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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
    const resetAt = new Date(Date.now() + 3_600_000).toISOString();
    sessionState.freshness = "ready";
    sessionState.transport = {
      hostId: "hub-1",
      authenticatedFetch: async (request) => {
        if (request.path === "/api/provider-usage-limits") {
          return Response.json({
            accounts: [],
            updatedAt: new Date().toISOString(),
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
                providers: [{ id: "p-1", displayName: "Codex", driverKind: "codex" }],
                limits: {
                  accounts: [
                    {
                      providerInstanceId: "p-1",
                      driverKind: "codex",
                      status: "available",
                      windows: [
                        {
                          id: "five-hour",
                          label: "5h limit",
                          usedPercent: 42,
                          resetsAt: resetAt,
                          status: "ok",
                        },
                      ],
                    },
                  ],
                  updatedAt: new Date().toISOString(),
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

    await act(async () => root.unmount());
  });
});
