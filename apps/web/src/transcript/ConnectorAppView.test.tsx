import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  ConnectorAppRunOutcome,
  ConnectorAppToolCallOutcome,
} from "@octant/contracts/connector-apps";
import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";
import { RUNNING_DESIGN_MAX_HEIGHT } from "../canvas/blocks/designRunningFrame";
import { TurnActivityRows } from "./TurnActivityRows";
import type { TurnActivity } from "./turnActivity";
import type { ConnectorAppTurn } from "./ConnectorAppView";

const desktop = vi.hoisted(() => ({ on: false }));
vi.mock("../canvas/blocks/designRunningFrame", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../canvas/blocks/designRunningFrame")>()),
  runsInDesktopApp: () => desktop.on,
}));

const PAGE = "http://127.0.0.1:4000/api/canvas/design-page?ticket=abc";

const activity: TurnActivity = {
  reasoning: "",
  rows: [
    {
      kind: "tool",
      id: "call-app",
      toolName: "mcp__weather__forecast",
      state: "completed",
      summary: "Forecast for Oslo.",
      connectorApp: { pageDigest: "a".repeat(64) },
    },
  ],
};

function kept(
  overrides: Partial<Extract<ConnectorAppRunOutcome, { kind: "ready" }>> = {},
): Extract<ConnectorAppRunOutcome, { kind: "ready" }> {
  return {
    kind: "ready",
    serverName: "Weather",
    resourceUri: "ui://weather/forecast",
    pageBytes: 1_024,
    leftOut: [],
    strict: false,
    permissions: [],
    hosts: [],
    frameOrigins: [],
    ...overrides,
  };
}

type RunConnectorApp = NonNullable<NonNullable<ConnectorAppTurn["client"]>["runConnectorApp"]>;

function turn(runConnectorApp: RunConnectorApp): ConnectorAppTurn {
  return {
    client: { runConnectorApp },
    mode: "work",
    threadId: "00000000-0000-4000-8000-000000000001",
    turnId: "request-1",
  };
}

/** A host that keeps one app and hands its page out when asked to run it. */
function host(app: Extract<ConnectorAppRunOutcome, { kind: "ready" }>) {
  return vi.fn<RunConnectorApp>(async (request) => (request.run ? { ...app, page: PAGE } : app));
}

async function appFrame(): Promise<HTMLIFrameElement> {
  const region = await screen.findByRole("region", { name: "App from Weather" });
  const frame = await vi.waitFor(() => {
    const found = region.querySelector("iframe");
    if (!(found instanceof HTMLIFrameElement)) throw new Error("No frame yet");
    return found;
  });
  return frame;
}

describe("a connector call's app in the thread", () => {
  it("the tool row draws the app under its call with Stop outside the frame", async () => {
    const run = host(kept());
    render(<TurnActivityRows activity={activity} connectorApps={turn(run)} running={false} />);

    const frame = await appFrame();
    const region = screen.getByRole("region", { name: "App from Weather" });
    const row = document.querySelector('details[data-kind="tool"]');
    if (row === null) throw new Error("No tool row");
    // The app follows its call's row, outside the row's folded body.
    expect(row.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.contains(region)).toBe(false);
    expect(region).toHaveTextContent("App from Weather · outside content");

    expect(frame.getAttribute("src")).toBe(PAGE);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "work",
        turnId: "request-1",
        toolCallId: "call-app",
        run: true,
        platform: "web",
      }),
    );

    const stop = screen.getByRole("button", { name: "Stop" });
    expect(frame.contains(stop)).toBe(false);
    expect(region.contains(stop)).toBe(true);
    await userEvent.click(stop);
    expect(region.querySelector("iframe")).toBeNull();
    expect(screen.getByRole("button", { name: "Run" })).toBeTruthy();
  });

  it("an app in a closed fold asks for no ticket and starts nothing until the fold opens", async () => {
    const run = host(kept());
    const settled: TurnActivity = {
      reasoning: "",
      rows: [
        { kind: "tool", id: "call-1", toolName: "Bash", state: "completed", summary: "exit 0" },
        ...activity.rows,
      ],
    };
    render(
      <TurnActivityRows activity={settled} connectorApps={turn(run)} running={false} settled />,
    );
    const fold = screen.getByRole("button", { name: /^2 tool calls/ });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    // The tool row stays in the page, so find-in-page still reaches its text.
    expect(screen.getByText("Forecast for Oslo.")).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(run).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();

    await userEvent.click(fold);
    expect((await appFrame()).getAttribute("src")).toBe(PAGE);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ toolCallId: "call-app" }));
  });

  it("the frame allows only the permissions the app declares", async () => {
    const { unmount } = render(
      <TurnActivityRows
        activity={activity}
        connectorApps={turn(host(kept({ permissions: ["camera", "clipboardWrite"] })))}
        running={false}
      />,
    );
    expect((await appFrame()).getAttribute("allow")).toBe("camera; clipboard-write");
    unmount();

    render(
      <TurnActivityRows activity={activity} connectorApps={turn(host(kept()))} running={false} />,
    );
    expect((await appFrame()).hasAttribute("allow")).toBe(false);
  });

  it("an app waits for Run in Strict and runs on open otherwise", async () => {
    const strict = host(kept({ strict: true }));
    const { unmount } = render(
      <TurnActivityRows activity={activity} connectorApps={turn(strict)} running={false} />,
    );
    const region = await screen.findByRole("region", { name: "App from Weather" });
    expect(region).toHaveTextContent("Strict is on");
    expect(region.querySelector("iframe")).toBeNull();
    expect(strict).toHaveBeenCalledTimes(1);
    expect(strict).toHaveBeenCalledWith(expect.objectContaining({ run: false }));

    await userEvent.click(screen.getByRole("button", { name: "Run" }));
    expect((await appFrame()).getAttribute("src")).toBe(PAGE);
    expect(strict).toHaveBeenLastCalledWith(expect.objectContaining({ run: true }));
    unmount();

    const open = host(kept());
    render(<TurnActivityRows activity={activity} connectorApps={turn(open)} running={false} />);
    expect((await appFrame()).getAttribute("src")).toBe(PAGE);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("says which part of the call the app was not given", async () => {
    render(
      <TurnActivityRows
        activity={activity}
        connectorApps={turn(host(kept({ leftOut: ["result"] })))}
        running={false}
      />,
    );
    expect(
      await screen.findByText(
        "The call's result was too large to keep, so the app does not have it.",
      ),
    ).toBeTruthy();
  });

  it("shows why an app the host no longer keeps cannot be drawn", async () => {
    const run = vi.fn<RunConnectorApp>(async () => ({
      kind: "unavailable",
      reason: "That app is not kept in this thread.",
    }));
    render(<TurnActivityRows activity={activity} connectorApps={turn(run)} running={false} />);
    expect(await screen.findByText("That app is not kept in this thread.")).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("on desktop asks for the app as the desktop and draws it in the prototype host, never in a frame", async () => {
    desktop.on = true;
    const prepared: Array<unknown> = [];
    const opened: Array<Record<string, unknown>> = [];
    const closed: Array<string> = [];
    (window as { octantHost?: unknown }).octantHost = {
      setProviderCredential: () => undefined,
      providerCredentialStatus: () => undefined,
      clearProviderCredential: () => undefined,
      listProviderApiKeys: () => undefined,
      addProviderApiKey: () => undefined,
      prepareCanvasPrototypeSurface: async (request?: unknown) => {
        prepared.push(request);
        return { status: "ready" };
      },
      openCanvasPrototype: async (request: Record<string, unknown>) => {
        opened.push(request);
        return { status: "open" };
      },
      subscribeCanvasPrototypeEvents: () => () => undefined,
      resizeCanvasPrototype: async () => undefined,
      closeCanvasPrototype: async (surfaceId: string) => {
        closed.push(surfaceId);
      },
    };
    try {
      const run = host(kept({ hosts: ["api.weather.example"], permissions: ["geolocation"] }));
      render(<TurnActivityRows activity={activity} connectorApps={turn(run)} running={false} />);
      const region = await screen.findByRole("region", { name: "App from Weather" });
      const surface = await vi.waitFor(() => {
        const found = region.querySelector("canvas");
        if (found === null) throw new Error("No surface yet");
        return found;
      });

      expect(region.querySelector("iframe")).toBeNull();
      expect(surface.getAttribute("aria-roledescription")).toBe("running prototype");
      expect(run).toHaveBeenCalledWith(
        expect.objectContaining({ run: false, platform: "desktop" }),
      );
      expect(run).toHaveBeenCalledWith(expect.objectContaining({ run: true, platform: "desktop" }));
      // The host that routes the app's declared hosts is ready before its page is asked for.
      expect(prepared).toEqual([{ connectorAppHosts: ["api.weather.example"] }]);
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      expect(opened[0]).toMatchObject({
        src: PAGE,
        connectorApp: { hosts: ["api.weather.example"], permissions: ["geolocation"] },
      });

      const stop = screen.getByRole("button", { name: "Stop" });
      expect(surface.contains(stop)).toBe(false);
      await userEvent.click(stop);
      expect(region.querySelector("canvas")).toBeNull();
      await vi.waitFor(() => expect(closed).toEqual([opened[0]?.surfaceId]));
    } finally {
      desktop.on = false;
      delete (window as { octantHost?: unknown }).octantHost;
    }
  });

  it("a desktop app opened in a row of another width takes that width once it opens", async () => {
    desktop.on = true;
    const opening = Promise.withResolvers<{ readonly status: "open" }>();
    const opened: Array<Record<string, unknown>> = [];
    const resized: Array<{ readonly width: number; readonly afterOpen: boolean }> = [];
    let open = false;
    (window as { octantHost?: unknown }).octantHost = {
      setProviderCredential: () => undefined,
      providerCredentialStatus: () => undefined,
      clearProviderCredential: () => undefined,
      listProviderApiKeys: () => undefined,
      addProviderApiKey: () => undefined,
      prepareCanvasPrototypeSurface: async () => ({ status: "ready" }),
      openCanvasPrototype: async (request: Record<string, unknown>) => {
        opened.push(request);
        const result = await opening.promise;
        open = true;
        return result;
      },
      subscribeCanvasPrototypeEvents: () => () => undefined,
      // The main process ignores a resize for a prototype it has not finished opening.
      resizeCanvasPrototype: async (_surfaceId: string, width: number) => {
        resized.push({ width, afterOpen: open });
      },
      closeCanvasPrototype: async () => undefined,
    };
    const measured = vi
      .spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 480, 300));
    try {
      render(
        <TurnActivityRows activity={activity} connectorApps={turn(host(kept()))} running={false} />,
      );
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      await act(async () => {
        opening.resolve({ status: "open" });
        await opening.promise;
      });
      await vi.waitFor(() =>
        expect(resized.filter((entry) => entry.afterOpen).at(-1)?.width).toBe(480),
      );
    } finally {
      measured.mockRestore();
      desktop.on = false;
      delete (window as { octantHost?: unknown }).octantHost;
    }
  });

  it("on desktop does not ask for the page when the prototype host cannot be made ready", async () => {
    desktop.on = true;
    (window as { octantHost?: unknown }).octantHost = {
      setProviderCredential: () => undefined,
      providerCredentialStatus: () => undefined,
      clearProviderCredential: () => undefined,
      listProviderApiKeys: () => undefined,
      addProviderApiKey: () => undefined,
      prepareCanvasPrototypeSurface: async () => ({
        status: "unavailable",
        reason: "Octant could not check the app's declared hosts, so it does not run.",
      }),
    };
    try {
      const run = host(kept());
      render(<TurnActivityRows activity={activity} connectorApps={turn(run)} running={false} />);
      expect(
        await screen.findByText(
          "Octant could not check the app's declared hosts, so it does not run.",
        ),
      ).toBeTruthy();
      expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ run: true }));
      expect(screen.getByRole("button", { name: "Run" })).toBeTruthy();
      expect(document.querySelector("canvas, iframe")).toBeNull();
    } finally {
      desktop.on = false;
      delete (window as { octantHost?: unknown }).octantHost;
    }
  });

  it("sizes the frame only from its own page's bridge, within the running bounds", async () => {
    render(
      <TurnActivityRows activity={activity} connectorApps={turn(host(kept()))} running={false} />,
    );
    const frame = await appFrame();
    const before = frame.style.height;
    const size = (source: MessageEventSource | null) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "size", height: 1_000_000 },
            origin: "null",
            source,
          }),
        );
      });

    size(window);
    expect(frame.style.height).toBe(before);

    size(frame.contentWindow);
    expect(frame.style.height).toBe(`${String(RUNNING_DESIGN_MAX_HEIGHT)}px`);
  });

  it("a forged, oversized or non-app page's call message is ignored, and the app's own is asked of the host", async () => {
    let answer: (outcome: ConnectorAppToolCallOutcome) => void = () => undefined;
    const signals: Array<AbortSignal> = [];
    const callConnectorAppTool = vi.fn(
      (_request: unknown, signal: AbortSignal) =>
        new Promise<ConnectorAppToolCallOutcome>((resolve) => {
          signals.push(signal);
          answer = resolve;
        }),
    );
    render(
      <TurnActivityRows
        activity={activity}
        connectorApps={{
          ...turn(host(kept())),
          client: { runConnectorApp: host(kept()), callConnectorAppTool },
        }}
        running={false}
      />,
    );
    const frame = await appFrame();
    const page = frame.contentWindow;
    const posted = vi.spyOn(page as Window, "postMessage");
    const send = (data: unknown, source: MessageEventSource | null, origin = "null") =>
      act(() => {
        window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
      });
    const call = {
      channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
      type: "app-call",
      id: 7,
      payload: '{"name":"save-note","arguments":{"text":"hi"}}',
    };

    send(call, window);
    send(call, page, "http://evil.test");
    send(
      { ...call, payload: JSON.stringify({ name: "x", arguments: { t: "a".repeat(600_000) } }) },
      page,
    );
    expect(callConnectorAppTool).not.toHaveBeenCalled();

    send(call, page);
    expect(callConnectorAppTool).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "work",
        turnId: "request-1",
        toolCallId: "call-app",
        name: "save-note",
        inputJson: '{"text":"hi"}',
      }),
      expect.any(AbortSignal),
    );
    await act(async () => {
      answer({ kind: "result", resultJson: '{"content":[]}', isError: false });
    });
    expect(posted).toHaveBeenCalledWith(
      {
        channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
        type: "app-result",
        id: 7,
        payload: '{"result":{"content":[]},"isError":false}',
      },
      "*",
    );

    // Stop withdraws a call still waiting on its approval.
    send({ ...call, id: 8 }, page);
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(signals[1]?.aborted).toBe(true);
  });
});
