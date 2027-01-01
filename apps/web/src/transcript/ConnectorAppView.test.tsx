import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ConnectorAppHostOutcome,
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

// The app view is a lazy chunk, and the first test to draw it pays the import.
// Under the full web suite's load that took longer than the default second, and
// the region was missing although the file passed alone.
const APP_LOAD = { timeout: 3_000 } as const;

async function appFrame(): Promise<HTMLIFrameElement> {
  const region = await screen.findByRole("region", { name: "App from Weather" }, APP_LOAD);
  const frame = await waitFor(() => {
    const found = region.querySelector("iframe");
    if (!(found instanceof HTMLIFrameElement)) throw new Error("No frame yet");
    return found;
  });
  // Flush ConnectorAppFrame's passive message-listener effect before callers post bridge events.
  await act(async () => {});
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
    // A long name is cut on its own; the words that say whose it is are not in it.
    const name = within(region).getByText("App from Weather");
    expect(name).toHaveClass("connector-app__name");
    expect(within(region).getByText("· outside content")).not.toBe(name);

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

  it("unloads the app if the running page navigates to another document", async () => {
    render(
      <TurnActivityRows activity={activity} connectorApps={turn(host(kept()))} running={false} />,
    );
    const frame = await appFrame();
    act(() => {
      frame.dispatchEvent(new Event("load"));
    });
    expect(frame.isConnected).toBe(true);
    act(() => {
      frame.dispatchEvent(new Event("load"));
    });
    expect(frame.isConnected).toBe(false);
    expect(screen.getByText(/opened another page/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();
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
    const fold = screen.getByRole("button", { name: /connector call/ });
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
    const region = await screen.findByRole("region", { name: "App from Weather" }, APP_LOAD);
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
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("reopens a saved app after a disconnect without repeating the connector call", async () => {
    const run = host(kept()).mockRejectedValueOnce(new TypeError("offline"));
    const callConnectorAppTool = vi.fn();
    const askConnectorApp = vi.fn();
    render(
      <TurnActivityRows
        activity={activity}
        connectorApps={{
          ...turn(run),
          client: { runConnectorApp: run, callConnectorAppTool, askConnectorApp },
        }}
        running={false}
      />,
    );
    const retry = await screen.findByRole("button", { name: "Retry" }, APP_LOAD);
    expect(run).toHaveBeenCalledTimes(1);
    expect(document.querySelector("iframe")).toBeNull();
    await userEvent.click(retry);
    expect((await appFrame()).getAttribute("src")).toBe(PAGE);
    expect(run.mock.calls.map(([request]) => request.run)).toEqual([false, false, true]);
    expect(callConnectorAppTool).not.toHaveBeenCalled();
    expect(askConnectorApp).not.toHaveBeenCalled();
  });

  it("reads Strict again after losing the ticket request and waits for Run", async () => {
    const run = host(kept({ strict: true }))
      .mockResolvedValueOnce(kept())
      .mockRejectedValueOnce(new TypeError("offline"));
    render(<TurnActivityRows activity={activity} connectorApps={turn(run)} running={false} />);
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }, APP_LOAD));
    expect(run.mock.calls.map(([request]) => request.run)).toEqual([false, true, false]);
    expect(document.querySelector("iframe")).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Run" }));
    expect((await appFrame()).getAttribute("src")).toBe(PAGE);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("waits for Run if Strict turns on while fetching a ticket", async () => {
    const run = host(kept({ strict: true })).mockResolvedValueOnce(kept());
    render(<TurnActivityRows activity={activity} connectorApps={turn(run)} running={false} />);
    expect(await screen.findByRole("button", { name: "Run" }, APP_LOAD)).toBeEnabled();
    expect(run).toHaveBeenCalledTimes(2);
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("never requests a ticket for a retry that arrives after the view closed", async () => {
    const pending = Promise.withResolvers<ConnectorAppRunOutcome>();
    const run = host(kept())
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockReturnValueOnce(pending.promise);
    const { unmount } = render(
      <TurnActivityRows activity={activity} connectorApps={turn(run)} running={false} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }, APP_LOAD));
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByText("Opening app…")).toBeInTheDocument();
    unmount();
    await act(async () => pending.resolve(kept()));
    expect(run.mock.calls.map(([request]) => request.run)).toEqual([false, false]);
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
      const region = await screen.findByRole("region", { name: "App from Weather" }, APP_LOAD);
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

  it("one click in the app opens at most one link", async () => {
    desktop.on = true;
    const opened: Array<Record<string, unknown>> = [];
    const links: Array<string> = [];
    const answers = new Map<number, unknown>();
    let deliver: ((event: unknown) => void) | undefined;
    (window as { octantHost?: unknown }).octantHost = {
      setProviderCredential: () => undefined,
      providerCredentialStatus: () => undefined,
      clearProviderCredential: () => undefined,
      listProviderApiKeys: () => undefined,
      addProviderApiKey: () => undefined,
      prepareCanvasPrototypeSurface: async () => ({ status: "ready" }),
      openCanvasPrototype: async (request: Record<string, unknown>) => {
        opened.push(request);
        return { status: "open" };
      },
      subscribeCanvasPrototypeEvents: (listener: (event: unknown) => void) => {
        deliver = listener;
        return () => undefined;
      },
      resizeCanvasPrototype: async () => undefined,
      closeCanvasPrototype: async () => undefined,
      answerCanvasPrototypeAppCall: async (_surfaceId: string, id: number, payload: string) => {
        answers.set(id, JSON.parse(payload));
      },
      openBrowserExternal: async (url: string) => {
        links.push(url);
      },
    };
    try {
      const run = host(kept());
      render(
        <TurnActivityRows
          activity={activity}
          connectorApps={{
            ...turn(run),
            client: {
              runConnectorApp: run,
              askConnectorApp: async () => ({ kind: "refused", reason: "failed" }),
            },
          }}
          running={false}
        />,
      );
      const region = await screen.findByRole("region", { name: "App from Weather" }, APP_LOAD);
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      const surface = region.querySelector("canvas");
      if (surface === null) throw new Error("No surface");
      const surfaceId = opened[0]?.surfaceId;
      const send = (id: number, url: string) =>
        act(() => {
          deliver?.({
            surfaceId,
            kind: "bridge",
            payload: {
              channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
              type: "app-call",
              id,
              payload: JSON.stringify({ request: { kind: "open-link", url } }),
            },
          });
        });
      const answered = async (id: number) =>
        await vi.waitFor(() => {
          if (!answers.has(id)) throw new Error("Not answered yet");
          return answers.get(id);
        });

      await userEvent.click(surface);
      send(1, "https://example.test/a");
      expect(await answered(1)).toEqual({ result: {}, isError: false });
      send(2, "https://example.test/b");
      expect(await answered(2)).toEqual({ refused: "not-now" });
      expect(links).toEqual(["https://example.test/a"]);

      // A new click grants one more.
      await userEvent.click(surface);
      send(3, "https://example.test/c");
      expect(await answered(3)).toEqual({ result: {}, isError: false });
      expect(links).toEqual(["https://example.test/a", "https://example.test/c"]);
      await userEvent.click(screen.getByRole("button", { name: "Full screen" }));
      expect(answers.get(0)).toEqual({ displayMode: "fullscreen", theme: "light" });
      await userEvent.keyboard("{Escape}");
      expect(answers.get(0)).toEqual({ displayMode: "inline", theme: "light" });
      expect(opened).toHaveLength(1);
    } finally {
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
    const size = async (source: MessageEventSource | null) =>
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "size", height: 1_000_000 },
            origin: "null",
            source,
          }),
        );
      });

    await size(window);
    expect(frame.style.height).toBe(before);

    await size(frame.contentWindow);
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

  describe("the app's other requests", () => {
    /** Draws the app in a frame and posts the page's requests as the frame. */
    async function framedApp(
      askConnectorApp?: (request: unknown) => Promise<ConnectorAppHostOutcome>,
    ) {
      const ask = vi.fn(
        async (request: unknown, _signal: AbortSignal): Promise<ConnectorAppHostOutcome> =>
          askConnectorApp === undefined
            ? { kind: "refused", reason: "failed" }
            : await askConnectorApp(request),
      );
      render(
        <TurnActivityRows
          activity={activity}
          connectorApps={{
            ...turn(host(kept())),
            client: { runConnectorApp: host(kept()), askConnectorApp: ask },
          }}
          running={false}
        />,
      );
      const frame = await appFrame();
      const page = frame.contentWindow;
      const posted = vi.spyOn(page as Window, "postMessage");
      let next = 0;
      const send = (request: unknown) => {
        next += 1;
        const id = next;
        act(() => {
          window.dispatchEvent(
            new MessageEvent("message", {
              data: {
                channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
                type: "app-call",
                id,
                payload: JSON.stringify({ request }),
              },
              origin: "null",
              source: page,
            }),
          );
        });
        return id;
      };
      const answered = async (id: number) =>
        await vi.waitFor(() => {
          const call = posted.mock.calls.find(
            ([message]) => (message as { id?: number }).id === id,
          );
          if (call === undefined) throw new Error("Not answered yet");
          return JSON.parse((call[0] as { payload: string }).payload) as unknown;
        });
      return { frame, send, answered, ask, posted };
    }

    /** A click in the frame: the frame has focus and this window is activated. */
    function clickInApp(frame: HTMLIFrameElement, active = true) {
      frame.focus();
      Object.defineProperty(navigator, "userActivation", {
        configurable: true,
        value: { isActive: active, hasBeenActive: active },
      });
    }

    afterEach(() => {
      Reflect.deleteProperty(navigator, "userActivation");
      document.querySelectorAll(".ask-card").forEach((card) => card.remove());
    });

    it("a link opens only from a click in the app", async () => {
      const opened = vi.spyOn(window, "open").mockReturnValue(null);
      const { frame, send, answered } = await framedApp();

      expect(await answered(send({ kind: "open-link", url: "https://example.test/a" }))).toEqual({
        refused: "not-now",
      });
      clickInApp(frame, false);
      expect(await answered(send({ kind: "open-link", url: "https://example.test/b" }))).toEqual({
        refused: "not-now",
      });
      expect(opened).not.toHaveBeenCalled();

      clickInApp(frame);
      expect(await answered(send({ kind: "open-link", url: "javascript:alert(1)" }))).toEqual({
        refused: "input-invalid",
      });
      expect(await answered(send({ kind: "open-link", url: "https://example.test/c" }))).toEqual({
        result: {},
        isError: false,
      });
      expect(opened).toHaveBeenCalledExactlyOnceWith(
        "https://example.test/c",
        "_blank",
        "noopener,noreferrer",
      );
      opened.mockRestore();
    });

    it("saving asks first and refuses a file over 25 MiB", async () => {
      const created = vi.fn(() => "blob:saved");
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: () => undefined });
      const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      let allow: (outcome: ConnectorAppHostOutcome) => void = () => undefined;
      const { send, answered, ask } = await framedApp(
        () =>
          new Promise<ConnectorAppHostOutcome>((resolve) => {
            allow = resolve;
          }),
      );

      const id = send({ kind: "save-files", files: [{ name: "notes.txt", text: "hi" }] });
      await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
      // The host asks the person; nothing is saved while that ask waits.
      expect(ask.mock.calls[0]?.[0]).toMatchObject({
        toolCallId: "call-app",
        request: { kind: "save-files", files: [{ name: "notes.txt", text: "hi" }] },
      });
      expect(created).not.toHaveBeenCalled();
      await act(async () => {
        allow({
          kind: "files",
          files: [{ name: "notes.txt", mimeType: "text/plain", base64: "aGk=" }],
        });
      });
      expect(await answered(id)).toEqual({ result: {}, isError: false });
      expect(created).toHaveBeenCalledOnce();
      expect(clicked).toHaveBeenCalledOnce();

      const big = send({ kind: "save-files", files: [{ name: "big.bin", uri: "ui://big" }] });
      await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
      await act(async () => {
        allow({
          kind: "files",
          files: [
            {
              name: "big.bin",
              mimeType: "application/octet-stream",
              base64: "A".repeat(Math.ceil(((25 * 1024 * 1024 + 3) * 4) / 3)),
            },
          ],
        });
      });
      expect(await answered(big)).toEqual({ refused: "too-large" });
      expect(created).toHaveBeenCalledOnce();
      clicked.mockRestore();
    });

    it("updates the running app theme without replaying a request waiting for approval", async () => {
      const root = document.documentElement;
      const previous = root.dataset.octantThemeMode;
      root.dataset.octantThemeMode = "light";
      try {
        let approve!: (answer: ConnectorAppHostOutcome) => void;
        const { frame, send, answered, ask } = await framedApp(
          () =>
            new Promise((resolve) => {
              approve = resolve;
            }),
        );
        const id = send({ kind: "message", text: "Check the result" });
        await waitFor(() => expect(ask).toHaveBeenCalledOnce());
        await act(async () => {
          root.dataset.octantThemeMode = "dark";
        });
        expect(await answered(0)).toEqual({ displayMode: "inline", theme: "dark" });
        expect(frame.isConnected).toBe(true);
        expect(ask.mock.calls[0]?.[1].aborted).toBe(false);
        await act(async () => {
          approve({ kind: "refused", reason: "declined" });
        });
        expect(await answered(id)).toEqual({ refused: "declined" });
        expect(ask).toHaveBeenCalledOnce();
      } finally {
        if (previous === undefined) delete root.dataset.octantThemeMode;
        else root.dataset.octantThemeMode = previous;
      }
    });

    it("lets the person expand a running app without restarting it or covering a request", async () => {
      const { frame, posted } = await framedApp();
      const expand = screen.getByRole("button", { name: "Full screen" });
      const ask = document.createElement("div");
      ask.className = "ask-card";
      document.body.append(ask);
      try {
        await userEvent.click(expand);
        expect(screen.getByText(/Answer the pending request/)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Exit full screen" })).toBeNull();
      } finally {
        ask.remove();
      }
      await userEvent.click(expand);
      await userEvent.click(screen.getByRole("button", { name: "Exit full screen" }));
      expect(screen.getByRole("button", { name: "Full screen" })).toHaveFocus();
      expect(frame.isConnected).toBe(true);
      expect(
        posted.mock.calls.map(([message]) => (message as { payload: string }).payload),
      ).toEqual([
        '{"displayMode":"fullscreen","theme":"light"}',
        '{"displayMode":"inline","theme":"light"}',
      ]);
    });

    it("full screen is granted only right after a click and never while an approval waits", async () => {
      const { frame, send, answered } = await framedApp();
      const region = screen.getByRole("region", { name: "App from Weather" });
      const fullScreen = () => send({ kind: "display-mode", mode: "fullscreen" });

      expect(await answered(fullScreen())).toEqual({ result: { mode: "inline" }, isError: false });
      expect(region.className).not.toContain("full-screen");

      clickInApp(frame);
      const card = document.createElement("div");
      card.className = "ask-card";
      document.body.append(card);
      expect(await answered(fullScreen())).toEqual({ result: { mode: "inline" }, isError: false });
      card.remove();

      expect(await answered(fullScreen())).toEqual({
        result: { mode: "fullscreen" },
        isError: false,
      });
      expect(region.className).toContain("connector-app--full-screen");
      // An ask that shows while the app is full screen returns it inline.
      await act(async () => {
        document.body.append(card);
      });
      await vi.waitFor(() => expect(region.className).not.toContain("full-screen"));
      card.remove();

      // Escape returns it inline too.
      clickInApp(frame);
      expect(await answered(fullScreen())).toMatchObject({ result: { mode: "fullscreen" } });
      await userEvent.keyboard("{Escape}");
      expect(region.className).not.toContain("full-screen");
    });

    it("ignores late actions posted or resolved after Stop", async () => {
      const created = vi.fn(() => "blob:late");
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: () => undefined });
      let resolveSave: ((outcome: ConnectorAppHostOutcome) => void) | undefined;
      const { frame, send, ask } = await framedApp(
        () =>
          new Promise<ConnectorAppHostOutcome>((resolve) => {
            resolveSave = resolve;
          }),
      );
      const oldPage = frame.contentWindow;
      send({ kind: "save-files", files: [{ name: "late.txt", text: "stale" }] });
      await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));

      await userEvent.click(screen.getByRole("button", { name: "Stop" }));
      expect(frame.isConnected).toBe(false);
      expect(ask.mock.calls[0]?.[1].aborted).toBe(true);

      // A late resolution from the stopped call must never trigger a download.
      await act(async () => {
        resolveSave?.({
          kind: "files",
          files: [{ name: "late.txt", mimeType: "text/plain", base64: "c3RhbGU=" }],
        });
      });
      expect(created).not.toHaveBeenCalled();

      // A late bridge call posted from the stopped window must be ignored completely.
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: {
              channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
              type: "app-call",
              id: 99,
              payload: JSON.stringify({ request: { kind: "message", text: "Late message" } }),
            },
            origin: "null",
            source: oldPage,
          }),
        );
      });
      expect(ask).toHaveBeenCalledTimes(1);
    });
  });
});
