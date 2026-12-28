// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { AppleActionRequest, ProviderExecutionPolicy } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import { SimulatorSurfacePanel } from "./SimulatorSurfacePanel";

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    AppState: {
      currentState: "active",
      addEventListener: () => ({ remove: () => undefined }),
    },
  };
});
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ids = {
  thread: "a1000000-0000-4000-8000-000000000001",
  checkout: "a1000000-0000-4000-8000-000000000002",
  project: "a1000000-0000-4000-8000-000000000003",
  provider: "a1000000-0000-4000-8000-000000000004",
  toolchain: "a1000000-0000-4000-8000-000000000005",
  simulator: "a1000000-0000-4000-8000-000000000006",
  otherSimulator: "a1000000-0000-4000-8000-000000000007",
};
const now = "2026-11-30T10:00:00.000Z";
const toolchain = { toolchainId: ids.toolchain, available: true, sdks: [], discoveredAt: now };
const simulators = [
  {
    simulatorId: ids.simulator,
    name: "iPhone 17",
    platform: "ios",
    runtimeVersion: "26.1",
    state: "booted",
    udid: "UDID-ONE",
  },
  {
    simulatorId: ids.otherSimulator,
    name: "iPad Air",
    platform: "ios",
    runtimeVersion: "26.1",
    state: "shutdown",
    udid: "UDID-TWO",
  },
];
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
});

interface SentAction {
  readonly kind: string;
  readonly simulatorId: string;
  readonly key?: string;
  readonly text?: string;
  readonly approval: { readonly kind: string };
}

function createHost(options?: {
  readonly screenStream?: () => Response;
  /** Which way the stream says the Simulator sat when the view began. */
  readonly streamOrientation?: "portrait" | "landscape";
  readonly inputGrants?: ReadonlyArray<{
    readonly simulatorId: string;
    readonly expiresAt: string;
  }>;
  readonly capabilities?: Readonly<Record<string, unknown>>;
}) {
  const actions: SentAction[] = [];
  const streams: Array<ReadableStreamDefaultController<Uint8Array>> = [];
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: async ({ path, body }) => {
      if (path === "/api/code/files/listing") {
        return Response.json({
          status: "listed",
          listing: {
            kind: "code-file-listing",
            threadId: ids.thread,
            checkoutId: ids.checkout,
            entries: [
              { kind: "directory", path: "App.xcodeproj" },
              { kind: "directory", path: "Sources" },
            ],
            truncated: false,
            observedAt: now,
          },
        });
      }
      if (path === "/api/apple/screen-stream") {
        if (options?.screenStream !== undefined) return options.screenStream();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streams.push(controller);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "application/octet-stream",
            "x-octant-simulator-screen": "1179x2556",
            ...(options?.streamOrientation === undefined
              ? {}
              : { "x-octant-simulator-orientation": options.streamOrientation }),
          },
        });
      }
      if (path !== "/api/apple/toolchain") return Response.json({}, { status: 404 });
      const envelope = JSON.parse(String(body)) as {
        readonly kind: string;
        readonly request?: Record<string, unknown>;
      };
      if (envelope.kind === "apple-discovery-request") {
        const request = envelope.request ?? {};
        return Response.json({
          kind: "apple-discovery-snapshot",
          snapshot: {
            toolchain,
            workspace: {
              actionId: request.actionId,
              correlationId: request.correlationId,
              authority: request.authority,
              projectPath: request.projectPath,
              projectKind: "xcode-project",
              schemes: ["App"],
              configurations: ["Debug"],
              targets: ["App"],
              sourceRevision: "a".repeat(40),
              discoveredAt: now,
            },
            simulators,
          },
        });
      }
      if (envelope.kind === "apple-snapshot-request") {
        return Response.json({
          kind: "apple-runtime-snapshot",
          snapshot: {
            sequence: 1,
            snapshotAt: now,
            toolchain,
            simulators,
            active: [],
            recentEvidence: [],
            ...(options?.inputGrants === undefined ? {} : { inputGrants: options.inputGrants }),
            ...(options?.capabilities === undefined ? {} : { capabilities: options.capabilities }),
          },
        });
      }
      const request = (envelope.request ?? {}) as unknown as SentAction & Record<string, unknown>;
      actions.push(request);
      return Response.json({
        kind: "apple-action-evidence",
        evidence: {
          actionId: request.actionId,
          correlationId: request.correlationId,
          authority: request.authority,
          kind: request.kind,
          outcome: "succeeded",
          simulatorId: request.simulatorId,
          requestedBy: request.requestedBy,
          diagnostics: [],
          artifacts: [],
          cleanup: "not-required",
          durationMs: 4,
          completedAt: now,
        },
      });
    },
  };
  const sendFrame = (size?: { readonly width: number; readonly height: number }) => {
    // A start-of-frame segment is where a JPEG says how large its picture is.
    const header =
      size === undefined
        ? []
        : [
            0xff,
            0xc0,
            0,
            8,
            8,
            size.height >> 8,
            size.height & 0xff,
            size.width >> 8,
            size.width & 0xff,
            0,
          ];
    const jpeg = new Uint8Array([0xff, 0xd8, ...header, 0xff, 0xd9]);
    const framed = new Uint8Array(4 + jpeg.length);
    new DataView(framed.buffer).setUint32(0, jpeg.length);
    framed.set(jpeg, 4);
    streams.at(-1)?.enqueue(framed);
  };
  const endStream = () => streams.at(-1)?.close();
  return { transport, actions, streams, sendFrame, endStream };
}

async function settle() {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(
  transport: MobileRemoteTransport,
  executionPolicy: ProviderExecutionPolicy,
  requestApproval?: (request: AppleActionRequest) => Promise<string | undefined>,
): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(SimulatorSurfacePanel, {
          actsAsHostPerson: true,
          thread: {
            id: ids.thread,
            checkoutId: ids.checkout,
            projectId: ids.project,
            providerInstanceId: ids.provider,
            executionPolicy,
          } as never,
          transport,
          ...(requestApproval === undefined ? {} : { requestApproval }),
        }),
      ),
    );
  });
  await settle();
  return container;
}

function byTestId(container: HTMLElement, id: string): Element | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

async function click(element: Element | null) {
  await act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await settle();
}

describe("a checkout thread's Simulator on the phone", () => {
  it("lists the booted Simulators, shows the live screen, and offers Reconnect when the stream ends", async () => {
    const host = createHost();
    const container = await mount(host.transport, "full-access");

    const list = byTestId(container, "mobile-simulator-surface-list");
    expect(list?.textContent).toContain("iPhone 17 · 26.1");
    // A Simulator that is not booted has no screen to watch.
    expect(list?.textContent).not.toContain("iPad Air");
    expect(host.streams).toHaveLength(1);

    await act(async () => host.sendFrame());
    await settle();
    expect(container.querySelector("img")?.getAttribute("src")).toMatch(
      /^data:image\/jpeg;base64,/,
    );

    await act(async () => host.endStream());
    await settle();
    expect(byTestId(container, "mobile-simulator-surface-stage")?.textContent).toContain(
      "The live view stopped.",
    );

    await click(byTestId(container, "mobile-simulator-surface-reconnect"));
    expect(host.streams).toHaveLength(2);
    expect(byTestId(container, "mobile-simulator-surface-reconnect")).toBeNull();
  });

  it("draws a landscape Simulator's portrait frames turned to sit the way it does", async () => {
    const upright = createHost();
    const uprightView = await mount(upright.transport, "full-access");
    await act(async () => upright.sendFrame());
    await settle();
    expect(byTestId(uprightView, "mobile-simulator-surface-turned")).toBeNull();

    const turned = createHost({ streamOrientation: "landscape" });
    const turnedView = await mount(turned.transport, "full-access");
    await act(async () => turned.sendFrame());
    await settle();
    expect(byTestId(turnedView, "mobile-simulator-surface-turned")).not.toBeNull();
  });

  it("asks for the view again when a fold lights another screen, but not when the same one turns", async () => {
    const host = createHost();
    const container = await mount(host.transport, "full-access");
    await act(async () => host.sendFrame({ width: 394, height: 854 }));
    await act(async () => host.sendFrame({ width: 854, height: 394 }));
    await settle();
    expect(host.streams).toHaveLength(1);
    expect(container.querySelector("img")).not.toBeNull();

    // The inner screen has other proportions, so touches need its own size.
    await act(async () => host.sendFrame({ width: 758, height: 1_070 }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    await settle();
    expect(host.streams).toHaveLength(2);
    await act(async () => host.sendFrame({ width: 758, height: 1_070 }));
    await settle();
    expect(container.querySelector("img")).not.toBeNull();
    expect(host.streams).toHaveLength(2);
  });

  it("sends Home on Ask first with no approval once the host says this phone acts without asking", async () => {
    const host = createHost({ capabilities: { actsWithoutAsking: true } });
    const requestApproval = vi.fn(async () => undefined);
    const container = await mount(host.transport, "approval-gated", requestApproval);

    await click(byTestId(container, "mobile-simulator-surface-home"));
    expect(host.actions).toMatchObject([
      { kind: "key-press", key: "home", approval: { kind: "not-required" } },
    ]);
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it("shows the host's own words when the Mac cannot give a live view", async () => {
    const message =
      "A live Simulator view needs the Octant desktop app on the Mac that owns the destination.";
    const host = createHost({
      screenStream: () =>
        Response.json(
          { kind: "apple-failure", failure: { category: "unavailable", message } },
          { status: 404 },
        ),
    });
    const container = await mount(host.transport, "full-access");

    expect(byTestId(container, "mobile-simulator-surface-stage")?.textContent).toContain(message);
    expect(byTestId(container, "mobile-simulator-surface-reconnect")).not.toBeNull();
  });

  it("sends Home and typed text to the shown Simulator under Full access", async () => {
    const host = createHost();
    const container = await mount(host.transport, "full-access");

    await click(byTestId(container, "mobile-simulator-surface-home"));
    const input = byTestId(container, "mobile-simulator-surface-text-input");
    await act(async () => {
      if (input instanceof HTMLInputElement) {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setValue?.call(input, "hello there");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await click(byTestId(container, "mobile-simulator-surface-text-send"));

    expect(host.actions).toMatchObject([
      {
        kind: "key-press",
        key: "home",
        simulatorId: ids.simulator,
        approval: { kind: "not-required" },
      },
      { kind: "type-text", text: "hello there", simulatorId: ids.simulator },
    ]);
  });

  it("sends nothing without a grant, an approval, or Full access, and says why", async () => {
    const host = createHost();
    const container = await mount(host.transport, "approval-gated");
    await act(async () => host.sendFrame());
    await settle();

    const reason = "Input needs Full access, or an approval on the computer.";
    expect(byTestId(container, "mobile-simulator-surface-note")?.textContent).toBe(reason);
    expect(byTestId(container, "mobile-simulator-surface-allow-input")).toBeNull();
    // Home and typing are not offered, and a touch on the screen is refused here.
    expect(byTestId(container, "mobile-simulator-surface-home")).toBeNull();
    const stage = byTestId(container, "mobile-simulator-surface-stage");
    await act(async () => {
      stage?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 5, clientY: 5 }));
      stage?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 5, clientY: 5 }));
    });
    await settle();

    expect(byTestId(container, "mobile-simulator-surface-message")?.textContent).toBe(reason);
    expect(host.actions).toEqual([]);
  });

  it("runs the very Allow input the person approved, with the approval it was given", async () => {
    const host = createHost();
    const approvalId = "a1000000-0000-4000-8000-0000000000aa";
    const confirmed: AppleActionRequest[] = [];
    const container = await mount(host.transport, "approval-gated", async (request) => {
      confirmed.push(request);
      return approvalId;
    });

    await click(byTestId(container, "mobile-simulator-surface-allow-input"));

    // The approval is bound to the action's ids, so the request that runs is
    // the one confirmed, not a new one.
    expect(confirmed).toHaveLength(1);
    expect(host.actions).toEqual([{ ...confirmed[0], approval: { kind: "approved", approvalId } }]);
  });

  it("lets input ride a live grant the host already opened", async () => {
    const host = createHost({
      inputGrants: [{ simulatorId: ids.simulator, expiresAt: "2999-01-01T00:00:00.000Z" }],
    });
    const container = await mount(host.transport, "approval-gated");

    await click(byTestId(container, "mobile-simulator-surface-home"));

    expect(host.actions).toMatchObject([{ kind: "key-press", key: "home" }]);
  });
});
