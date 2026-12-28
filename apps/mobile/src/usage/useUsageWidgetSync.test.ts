// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { UsageWidgetPublisher } from "./usageWidget";
import { useUsageWidgetSync } from "./useUsageWidgetSync";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const appState = vi.hoisted(() => ({
  currentState: "background" as string,
  listeners: new Set<(next: string) => void>(),
}));

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return appState.currentState;
    },
    addEventListener: (_event: string, listener: (next: string) => void) => {
      appState.listeners.add(listener);
      return { remove: () => appState.listeners.delete(listener) };
    },
  },
}));

function recordingPublisher() {
  const calls: Array<
    | { readonly kind: "publish"; readonly hostIds: ReadonlyArray<string> }
    | { readonly kind: "drop"; readonly hostIds: ReadonlyArray<string> }
  > = [];
  const publisher: UsageWidgetPublisher = {
    supported: true,
    isOn: async () => true,
    setOn: async () => undefined,
    publish: async (input) => {
      calls.push({ kind: "publish", hostIds: input.hostIds });
    },
    dropHosts: async (hostIds) => {
      calls.push({ kind: "drop", hostIds });
    },
  };
  return { publisher, calls };
}

type Props = Parameters<typeof useUsageWidgetSync>[0];

function Harness(props: Props) {
  useUsageWidgetSync(props);
  return null;
}

const HOSTS = [
  { hostId: "h1", label: "Studio Mac", keyId: "first", hostKeyFingerprint: "studio" },
  { hostId: "h2", label: "Linux Box", keyId: "second", hostKeyFingerprint: "linux" },
];

describe("useUsageWidgetSync", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    appState.listeners.clear();
    appState.currentState = "background";
  });

  async function mount(props: Props) {
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Harness, props)));
    return {
      rerender: (next: Props) => act(async () => root.render(createElement(Harness, next))),
      unmount: () => act(async () => root.unmount()),
    };
  }

  it("drops the rows of a computer that revokes this phone", async () => {
    const { publisher, calls } = recordingPublisher();
    const base: Props = {
      enabled: true,
      hosts: HOSTS,
      hostsLoaded: true,
      health: [],
      transportForHost: () => undefined,
      publisher,
    };
    const view = await mount(base);
    await view.rerender({ ...base, health: [{ hostId: "h1", kind: "unauthorized" }] });
    expect(calls).toEqual([{ kind: "drop", hostIds: ["h1"] }]);
    await view.unmount();
  });

  it("forgets the previous pairing even if the new computer has the same name and id", async () => {
    const { publisher, calls } = recordingPublisher();
    const base: Props = {
      enabled: true,
      hosts: HOSTS,
      hostsLoaded: true,
      health: [],
      transportForHost: () => undefined,
      publisher,
    };
    const view = await mount(base);
    await view.rerender({
      ...base,
      hosts: HOSTS.map((host) => (host.hostId === "h1" ? { ...host, keyId: "replacement" } : host)),
    });
    expect(calls).toEqual([{ kind: "drop", hostIds: ["h1"] }]);
    await view.unmount();
  });

  it("discards a widget refresh that outlives the unlocked session", async () => {
    const { publisher, calls } = recordingPublisher();
    let resolve: ((enabled: boolean) => void) | undefined;
    const isOn = () =>
      new Promise<boolean>((done) => {
        resolve = done;
      });
    const view = await mount({
      enabled: true,
      hosts: HOSTS,
      hostsLoaded: true,
      health: [],
      transportForHost: () => undefined,
      publisher: { ...publisher, isOn },
    });
    await act(async () => {
      for (const listener of appState.listeners) listener("active");
    });
    expect(resolve).toBeDefined();
    await view.unmount();
    await act(async () => resolve?.(true));
    expect(calls).toEqual([]);
  });

  it("keeps a computer removed while the foreground read was out of the write", async () => {
    const { publisher, calls } = recordingPublisher();
    let answer: (() => void) | undefined;
    const transport: MobileRemoteTransport = {
      hostId: "h1",
      authenticatedFetch: (request) =>
        new Promise((resolve) => {
          const reply = () =>
            resolve(
              request.path === "/api/provider-usage-limits"
                ? Response.json({
                    version: 1,
                    refreshedAt: "2026-12-14T12:00:00.000Z",
                    entries: [],
                  })
                : Response.json({}, { status: 404 }),
            );
          if (request.path === "/api/provider-usage-limits") answer = reply;
          else reply();
        }),
    };
    const base: Props = {
      enabled: true,
      hosts: HOSTS,
      hostsLoaded: true,
      health: [],
      transportForHost: (hostId) => (hostId === "h1" ? transport : undefined),
      publisher,
    };
    const view = await mount(base);

    await act(async () => {
      for (const listener of appState.listeners) listener("active");
    });
    // The person removes Studio Mac while its read is still out.
    await view.rerender({ ...base, hosts: HOSTS.slice(1) });
    await act(async () => {
      answer?.();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(calls).toEqual([
      { kind: "drop", hostIds: ["h1"] },
      { kind: "publish", hostIds: ["h2"] },
    ]);
    await view.unmount();
  });

  it("reads once after an unlock mounts it in the foreground, when the computers have connected", async () => {
    // The vault mounts the bridge again after unlock, with the app already active.
    appState.currentState = "active";
    const { publisher, calls } = recordingPublisher();
    const transport: MobileRemoteTransport = {
      hostId: "h1",
      authenticatedFetch: async (request) =>
        request.path === "/api/provider-usage-limits"
          ? Response.json({ version: 1, refreshedAt: "2026-12-14T12:00:00.000Z", entries: [] })
          : Response.json({}, { status: 404 }),
    };
    const connecting: Props = {
      enabled: true,
      hosts: HOSTS,
      hostsLoaded: true,
      health: [
        { hostId: "h1", kind: "connecting" },
        { hostId: "h2", kind: "connecting" },
      ],
      transportForHost: () => undefined,
      publisher,
    };
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const view = await mount(connecting);
    await settle();
    expect(calls).toEqual([]);

    const connected: Props = {
      ...connecting,
      health: [
        { hostId: "h1", kind: "ready" },
        { hostId: "h2", kind: "unavailable" },
      ],
      transportForHost: (hostId) => (hostId === "h1" ? transport : undefined),
    };
    await view.rerender(connected);
    await vi.waitFor(() => expect(calls).toEqual([{ kind: "publish", hostIds: ["h1", "h2"] }]));

    // Linux Box connecting later in the same unlock reads nothing more.
    await view.rerender({
      ...connected,
      health: [
        { hostId: "h1", kind: "ready" },
        { hostId: "h2", kind: "ready" },
      ],
    });
    await settle();
    expect(calls).toHaveLength(1);
    await view.unmount();
  });
});
