import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import {
  decodeDesktopLease,
  decodeDesktopMachineId,
  decodeDesktopPlacementId,
  decodeDesktopProviderId,
  decodeDesktopViewId,
  type DesktopInputEvent,
  type DesktopLease,
  type DesktopPaneAnswer,
  type DesktopPaneRequest,
} from "@octant/contracts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { DesktopPane } from "./DesktopPane";

const threadId = "80000000-0000-4000-8000-000000000001";
const leaseId = "80000000-0000-4000-8000-000000000002";
const viewId = decodeDesktopViewId("80000000-0000-4000-8000-000000000003");
const provider = {
  providerId: decodeDesktopProviderId("host-local"),
  displayName: "This host",
  locality: "host-local",
  billed: false,
} as const;

function lease(overrides: Partial<Record<keyof DesktopLease, unknown>> = {}): DesktopLease {
  return decodeDesktopLease({
    leaseId,
    owner: { mode: "code", threadId },
    providerId: "host-local",
    locality: "host-local",
    billed: false,
    state: "ready",
    requestedAt: "2026-10-27T12:00:00.000Z",
    expiresAt: "2026-10-27T12:30:00.000Z",
    maximumExpiresAt: "2026-10-27T16:00:00.000Z",
    idleMinutes: 15,
    updatedAt: "2026-10-27T12:00:05.000Z",
    ...overrides,
  });
}

type Overview = Extract<DesktopPaneAnswer, { status: "overview" }>;

const spaces = {
  providerId: decodeDesktopProviderId("cua"),
  displayName: "Cua Spaces",
  locality: "cloud",
  billed: false,
  daemon: true,
  placements: [
    {
      placementId: decodeDesktopPlacementId("this-machine"),
      displayName: "This computer",
      locality: "host-local",
      billed: false,
    },
    {
      placementId: decodeDesktopPlacementId("other-machine"),
      displayName: "Your other computer",
      locality: "cloud",
      billed: false,
      choosesMachine: true,
    },
  ],
} as const;
const spareMini = { machineId: decodeDesktopMachineId("m-7f3a"), displayName: "spare mini" };

function overviewOf(
  leases: ReadonlyArray<DesktopLease>,
  start: Overview["start"] = { status: "available", provider },
): Overview {
  return { status: "overview", leases, providers: [provider], start };
}

function fakeClient(state: { overview: Overview }) {
  const requests: Array<DesktopPaneRequest> = [];
  const frame = vi.fn<DesktopPaneClient["frame"]>(async () => ({
    status: "frame",
    image: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }),
  }));
  const client: DesktopPaneClient = {
    request: async (request) => {
      requests.push(request);
      switch (request.kind) {
        case "overview":
          return state.overview;
        case "host-display":
          if (request.action === "open") return { status: "viewing", viewId };
          if (request.action === "frame")
            return { status: "host-frame", jpeg: "test", geometry: "main" };
          return { status: "delivered" };
        case "acquire":
          state.overview = overviewOf([lease()]);
          return { status: "acquired", lease: lease() };
        case "open-view":
          return { status: "viewing", viewId };
        case "input":
          return { status: "delivered" };
        case "close-view":
          return { status: "view-closed" };
        case "retry-release":
          return { status: "release-failed", lease: lease({ state: "release-failed" }) };
        default:
          return { status: "refused", reason: "lease-ended" };
      }
    },
    frame,
  };
  return { client, requests, frame };
}

const kinds = (requests: ReadonlyArray<DesktopPaneRequest>) =>
  requests
    .map((request) => request.kind)
    .filter((kind) => kind !== "overview" && kind !== "preview-read");

beforeEach(() => {
  let next = 0;
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: () => `blob:frame-${(next += 1)}`,
      revokeObjectURL: () => undefined,
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Desktop pane", () => {
  it("watches the paired Mac before taking control and stops sending keys after handback", async () => {
    const { client, requests } = fakeClient({ overview: { ...overviewOf([]), hostDisplay: true } });
    render(<DesktopPane client={client} threadId={threadId} />);
    const show = await screen.findByRole("button", { name: "Show Mac desktop" });
    expect(requests.some((r) => r.kind === "host-display")).toBe(false);
    fireEvent.click(show);
    const image = await screen.findByAltText("Mac display");
    const press = () => fireEvent.keyDown(image, { code: "KeyA", key: "a" });
    const inputs = () => requests.filter((r) => r.kind === "host-display" && r.action === "input");
    press();
    expect(inputs()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Take control" }));
    const back = await screen.findByRole("button", { name: "Hand back to agent" });
    press();
    fireEvent.click(back);
    await screen.findByRole("button", { name: "Take control" });
    press();
    expect(inputs()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Close display" }));
    expect(requests.at(-1)).toMatchObject({ kind: "host-display", action: "close", viewId });
  });
  it("forwards only supported Mac gestures and consumes scrolling only during control", async () => {
    const { client, requests } = fakeClient({ overview: { ...overviewOf([]), hostDisplay: true } });
    render(<DesktopPane client={client} threadId={threadId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show Mac desktop" }));
    const image = await screen.findByAltText("Mac display");
    Object.assign(image, { setPointerCapture: vi.fn() });
    image.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    const wheel = (ctrlKey = false) =>
      fireEvent.wheel(image, { clientX: 50, clientY: 25, deltaY: 20, cancelable: true, ctrlKey });
    const gesture = (button: number, endX: number) => {
      fireEvent.pointerDown(image, { button, clientX: 50, clientY: 25, pointerId: 1 });
      fireEvent.pointerUp(image, { button, clientX: endX, clientY: 25, pointerId: 1 });
    };
    expect(wheel()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Take control" }));
    const handBack = await screen.findByRole("button", { name: "Hand back to agent" });
    fireEvent.keyDown(image, { key: "CapsLock", code: "CapsLock" });
    fireEvent.keyDown(image, { key: "Enter", code: "NumpadEnter" });
    gesture(1, 50);
    gesture(2, 80);
    gesture(2, 50);
    gesture(0, 80);
    expect(wheel(true)).toBe(true);
    // Scrolling is read by a listener attached in an effect after control
    // begins, and the "Hand back" button can be on screen before that effect
    // runs: a merge-queue run recorded no scroll. Until the listener is in
    // place a wheel is left alone and sends nothing, so wait for one to be
    // consumed.
    await waitFor(() => expect(wheel()).toBe(false));
    fireEvent.click(handBack);
    await screen.findByRole("button", { name: "Take control" });
    expect(
      requests.flatMap((r) => (r.kind === "host-display" && r.action === "input" ? [r.event] : [])),
    ).toMatchObject([
      { kind: "key", code: "Enter" },
      { kind: "right-click", x: 0.5, y: 0.25 },
      { kind: "drag", x: 0.5, endX: 0.8 },
      { kind: "scroll", x: 0.5, y: 0.25, deltaY: 20 },
    ]);
    expect(wheel()).toBe(true);
  });

  it("says honestly that the Project has no recipe, and offers no Start", async () => {
    const { client, requests } = fakeClient({
      overview: overviewOf([], { status: "refused", reason: "no-provider-configured" }),
    });
    render(<DesktopPane client={client} threadId={threadId} />);
    expect(await screen.findByText("No desktop to start")).toBeTruthy();
    expect(screen.getByText(/no desktop recipe yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start desktop" })).toBeNull();
    expect(kinds(requests)).toEqual([]);
  });

  it("shows a refused window the reason alone, with no toolbar over it", async () => {
    const { client } = fakeClient({ overview: overviewOf([]) });
    const refused: DesktopPaneClient = {
      ...client,
      request: async () => ({ status: "refused", reason: "not-permitted" }),
    };
    render(<DesktopPane client={refused} threadId={threadId} />);
    expect(await screen.findByRole("heading", { name: "Desktop can't open here" })).toBeVisible();
    expect(screen.getByText("This window can't open this thread's desktops.")).toBeVisible();
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.queryByText("Unavailable")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens the Project's settings from a refusal those settings resolve, and nowhere else", async () => {
    const onOpenProjectSettings = vi.fn();
    const { client } = fakeClient({
      overview: overviewOf([], { status: "refused", reason: "no-provider-configured" }),
    });
    render(
      <DesktopPane
        client={client}
        onOpenProjectSettings={onOpenProjectSettings}
        threadId={threadId}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open Project settings" }));
    expect(onOpenProjectSettings).toHaveBeenCalledTimes(1);
    cleanup();

    const plan = fakeClient({
      overview: overviewOf([], { status: "refused", reason: "plan-mode" }),
    });
    render(
      <DesktopPane
        client={plan.client}
        onOpenProjectSettings={onOpenProjectSettings}
        threadId={threadId}
      />,
    );
    expect(await screen.findByText("No desktop to start")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Project settings" })).toBeNull();
  });

  it("says a thread in Plan cannot start a desktop, before and after one ended, and offers no Start", async () => {
    const plan = { status: "refused", reason: "plan-mode" } as const;
    const fake = fakeClient({ overview: overviewOf([], plan) });
    render(<DesktopPane client={fake.client} threadId={threadId} />);
    expect(await screen.findByText("No desktop to start")).toBeTruthy();
    expect(screen.getByText("A thread with Plan access can't start a desktop.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start desktop" })).toBeNull();
    cleanup();

    const ended = fakeClient({
      overview: overviewOf([lease({ state: "released", endReason: "released" })], plan),
    });
    render(<DesktopPane client={ended.client} threadId={threadId} />);
    expect(await screen.findByText("Desktop ended")).toBeTruthy();
    expect(screen.getByText(/A thread with Plan access can't start a desktop\.$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start a new desktop" })).toBeNull();
    expect([...kinds(fake.requests), ...kinds(ended.requests)]).toEqual([]);
  });

  it("starts a desktop, shows it live, and sends the person's click on the screen", async () => {
    const { client, requests, frame } = fakeClient({ overview: overviewOf([]) });
    render(<DesktopPane client={client} threadId={threadId} />);
    // The start card's title is its pane bar, and the explanation is an info tooltip.
    expect(await screen.findByRole("heading", { name: "Start a desktop" })).toBeVisible();
    expect(screen.getByRole("button", { name: /throwaway Linux desktop/ })).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Start desktop" }));
    const picture = await screen.findByRole("img", { name: "Desktop live screen" });
    expect(frame).toHaveBeenCalledWith({ threadId, leaseId, viewId }, expect.anything());
    Object.defineProperty(picture, "naturalWidth", { value: 1280 });
    Object.defineProperty(picture, "naturalHeight", { value: 800 });
    picture.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 640, height: 400, right: 640, bottom: 400 }) as DOMRect;
    fireEvent.load(picture);
    const surface = screen.getByRole("application");
    fireEvent.pointerDown(surface, { clientX: 100, clientY: 50, button: 0, pointerId: 1 });
    await waitFor(() =>
      expect(requests).toContainEqual({
        kind: "input",
        threadId,
        leaseId,
        viewId,
        event: { kind: "pointer", action: "down", button: "left", x: 200, y: 100 },
      }),
    );
    expect(kinds(requests).slice(0, 2)).toEqual(["acquire", "open-view"]);
    expect(screen.getByText(/^Live · /)).toBeTruthy();
  });

  it("asks the person before starting a billed desktop, and names that provider when they agree", async () => {
    const billed = {
      providerId: decodeDesktopProviderId("e2b"),
      displayName: "E2B",
      locality: "cloud",
      billed: true,
    } as const;
    const { client, requests } = fakeClient({
      overview: overviewOf([], { status: "available", provider: billed, asks: "billed" }),
    });
    render(<DesktopPane client={client} threadId={threadId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start desktop" }));
    expect(await screen.findByText("Start a desktop on E2B?")).toBeTruthy();
    expect(kinds(requests)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(kinds(requests)).toEqual([]);

    fireEvent.click(await screen.findByRole("button", { name: "Start desktop" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Start desktop" }));
    await waitFor(() =>
      expect(requests).toContainEqual({
        kind: "acquire",
        threadId,
        confirmedProvider: "e2b",
      }),
    );
  });

  it("starts a billed desktop without asking once the host says the person turned the confirmation off", async () => {
    const billed = {
      providerId: decodeDesktopProviderId("e2b"),
      displayName: "E2B",
      locality: "cloud",
      billed: true,
    } as const;
    const { client, requests } = fakeClient({
      overview: overviewOf([], { status: "available", provider: billed }),
    });
    render(<DesktopPane client={client} threadId={threadId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start desktop" }));
    await waitFor(() => expect(requests).toContainEqual({ kind: "acquire", threadId }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("requires a visible estimate to confirm a billed desktop, even across display changes in an open dialog", async () => {
    const aws = {
      ...spaces,
      placements: [
        {
          placementId: decodeDesktopPlacementId("aws"),
          displayName: "Your AWS account",
          locality: "cloud",
          billed: true,
          billedIfHostStopsMinutes: 480,
        },
      ],
    } as const;
    const { client, requests } = fakeClient({
      overview: overviewOf([], {
        status: "available",
        provider: { ...aws, billed: true },
        asks: "billed",
        placementId: decodeDesktopPlacementId("aws"),
        spend: {
          estimateUsdCents: 320,
          summary: { month: "2026-10", spentUsdCents: 1_250, monthlyCapUsdCents: 5_000 },
        },
      }),
    });
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <DesktopPane client={client} threadId={threadId} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    fireEvent.click(await screen.findByRole("button", { name: "Start desktop" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("Start a desktop on Cua Spaces · Your AWS account?"),
    ).toBeTruthy();
    expect(dialog.textContent).toContain("keep billing for up to 8 hours");
    expect(dialog.textContent).toContain("could cost up to $3.20");
    expect(dialog.textContent).toContain("$12.50 of this month's $50.00 cap");
    const confirm = within(dialog).getByRole("button", { name: "Start desktop" });
    rerender(pane(true));
    expect(dialog).toHaveAccessibleDescription(/keep billing for up to 8 hours/);
    expect(dialog).toHaveAccessibleDescription(/hidden/);
    expect(document.body.innerHTML).not.toMatch(/3\.20|12\.50|50\.00/);
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(kinds(requests)).toEqual([]);

    rerender(pane(false));
    expect(dialog).toHaveAccessibleDescription(/\$3\.20.*\$12\.50.*\$50\.00/);
    expect(confirm).toBeEnabled();
    // The host starts it only at the estimate the person saw.
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(requests).toContainEqual({
        kind: "acquire",
        threadId,
        confirmedProvider: "cua",
        confirmedPlacement: "aws",
        confirmedEstimateUsdCents: 320,
      }),
    );
  });

  it("keeps a late billed offer private and cancellable without starting a desktop", async () => {
    const answer = Promise.withResolvers<Overview>();
    const request = vi.fn<DesktopPaneClient["request"]>(() => answer.promise);
    const client = { request, frame: vi.fn<DesktopPaneClient["frame"]>() };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <DesktopPane client={client} threadId={threadId} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    rerender(pane(true));
    await act(async () => {
      answer.resolve(
        overviewOf([], {
          status: "available",
          provider: { ...spaces, billed: true },
          asks: "billed",
          spend: {
            estimateUsdCents: 8_153,
            summary: { month: "2026-10", spentUsdCents: 3_742, monthlyCapUsdCents: 95_300 },
          },
        }),
      );
    });
    fireEvent.click(await screen.findByRole("button", { name: "Start desktop" }));
    const dialog = await screen.findByRole("dialog");
    expect(document.body.innerHTML).not.toMatch(/81\.53|37\.42|953\.00/);
    expect(within(dialog).getByRole("button", { name: "Start desktop" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(request).toHaveBeenCalledExactlyOnceWith({ kind: "overview", threadId });
  });

  it("says the monthly cap stopped a desktop that bills, and offers no Start", async () => {
    const { client } = fakeClient({
      overview: overviewOf([], { status: "refused", reason: "spend-cap-reached" }),
    });
    render(<DesktopPane client={client} threadId={threadId} />);
    expect(
      await screen.findByText(/past your cap\. Desktops already running keep running/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start desktop" })).toBeNull();
  });

  it("asks the person before starting a desktop off this computer, naming the computer it runs on and what a stopped host leaves behind", async () => {
    const { client, requests } = fakeClient({
      overview: overviewOf([], {
        status: "available",
        provider: spaces,
        asks: "off-machine",
        placementId: decodeDesktopPlacementId("other-machine"),
        machine: spareMini,
      }),
    });
    render(<DesktopPane client={client} threadId={threadId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start desktop" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Start a desktop on spare mini?")).toBeTruthy();
    expect(dialog.textContent).toContain(
      "Cua Spaces runs it on spare mini (Your other computer), not on this computer",
    );
    expect(dialog.textContent).toContain("If this computer stops, Octant cannot end it");
    expect(kinds(requests)).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Start desktop" }));
    await waitFor(() =>
      expect(requests).toContainEqual({
        kind: "acquire",
        threadId,
        confirmedProvider: "cua",
        confirmedPlacement: "other-machine",
        confirmedMachine: "m-7f3a",
      }),
    );
  });

  it("names the computer a running desktop uses", async () => {
    const away = lease({
      providerId: "cua",
      locality: "cloud",
      placementId: "other-machine",
      machine: spareMini,
    });
    const here = lease({ providerId: "cua", placementId: "this-machine" });
    for (const [running, where] of [
      [away, "Cua Spaces · spare mini"],
      [here, "Cua Spaces · This computer"],
    ] as const) {
      const { client } = fakeClient({
        overview: { ...overviewOf([running]), providers: [spaces] },
      });
      render(<DesktopPane client={client} threadId={threadId} />);
      const toolbar = await screen.findByRole("toolbar", { name: "Desktop controls" });
      await waitFor(() => expect(toolbar.textContent).toContain(where));
      cleanup();
    }
  });

  it("says a view is not shown while the connection to the desktop could be read, and tries again only when asked", async () => {
    const fake = fakeClient({ overview: overviewOf([lease()]) });
    let readable = true;
    const client: DesktopPaneClient = {
      ...fake.client,
      request: async (request) =>
        request.kind === "open-view" && readable
          ? (fake.requests.push(request), { status: "refused", reason: "session-readable" })
          : fake.client.request(request),
    };
    render(<DesktopPane client={client} threadId={threadId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show desktop" }));
    expect(await screen.findByText("Not shown: the connection could be read")).toBeTruthy();
    expect(screen.getByText(/still running/)).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Desktop live screen" })).toBeNull();
    expect(fake.frame).not.toHaveBeenCalled();

    readable = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("img", { name: "Desktop live screen" });

    // A route that changes while the view is open stops it the same way.
    fake.frame.mockResolvedValue({ status: "refused", reason: "session-readable" });
    expect(await screen.findByText("Not shown: the connection could be read")).toBeTruthy();
  });

  it("sends a person's moves, scrolls, and presses in the order they made them", async () => {
    const fake = fakeClient({ overview: overviewOf([lease()]) });
    let releaseFirst: () => void = () => undefined;
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const events: Array<DesktopInputEvent> = [];
    const client: DesktopPaneClient = {
      ...fake.client,
      request: async (request) => {
        if (request.kind !== "input") return fake.client.request(request);
        events.push(request.event);
        if (events.length === 1) await firstHeld;
        return { status: "delivered" };
      },
    };
    render(<DesktopPane client={client} threadId={threadId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show desktop" }));
    const picture = await screen.findByRole("img", { name: "Desktop live screen" });
    Object.defineProperty(picture, "naturalWidth", { value: 1280 });
    Object.defineProperty(picture, "naturalHeight", { value: 800 });
    picture.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 640, height: 400, right: 640, bottom: 400 }) as DOMRect;
    fireEvent.load(picture);
    const surface = screen.getByRole("application");
    const at = (x: number) => ({ clientX: x, clientY: 10, button: 0, pointerId: 1 });

    fireEvent.pointerDown(surface, at(1));
    fireEvent.pointerMove(surface, at(2));
    fireEvent.pointerDown(surface, at(3));
    fireEvent.pointerMove(surface, at(4));
    fireEvent.wheel(surface, { ...at(5), deltaY: 120 });
    fireEvent.pointerDown(surface, at(6));
    releaseFirst();

    await waitFor(() => expect(events).toHaveLength(6));
    expect(events.map((event) => [event.kind, "x" in event ? event.x : undefined])).toEqual([
      ["pointer", 2],
      ["pointer", 4],
      ["pointer", 6],
      ["pointer", 8],
      ["scroll", 10],
      ["pointer", 12],
    ]);
  });

  it("does not reconnect to a running desktop when it mounts, until the person shows it", async () => {
    const { client, requests, frame } = fakeClient({ overview: overviewOf([lease()]) });
    render(<DesktopPane client={client} threadId={threadId} />);
    const show = await screen.findByRole("button", { name: "Show desktop" });
    expect(screen.getByText("Desktop not shown here")).toBeTruthy();
    expect(kinds(requests)).toEqual([]);
    expect(frame).not.toHaveBeenCalled();
    fireEvent.click(show);
    await screen.findByRole("img", { name: "Desktop live screen" });
    expect(kinds(requests)).toEqual(["open-view"]);
  });

  it("shows a desktop the host restart ended as ended, and never opens a view of it", async () => {
    const { client, requests } = fakeClient({
      overview: overviewOf([lease({ state: "released", endReason: "host-restart" })]),
    });
    render(<DesktopPane client={client} threadId={threadId} />);
    expect(await screen.findByText("Desktop ended")).toBeTruthy();
    expect(screen.getByText(/never reconnects to a desktop that ended/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start a new desktop" })).toBeTruthy();
    expect(kinds(requests)).toEqual([]);
  });

  it("shows a desktop whose release was not verified as still running, with Retry", async () => {
    const { client, requests } = fakeClient({
      overview: overviewOf([lease({ state: "release-failed", endReason: "released" })]),
    });
    render(<DesktopPane client={client} threadId={threadId} />);
    expect(await screen.findByRole("heading", { name: "Still running" })).toBeTruthy();
    expect(screen.getByText(/could not confirm that This host destroyed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(kinds(requests)).toEqual(["retry-release"]));
  });

  it("shows a view the host ended as interrupted, and reconnects only when asked", async () => {
    const { client, requests, frame } = fakeClient({ overview: overviewOf([lease()]) });
    frame.mockResolvedValue({ status: "refused", reason: "view-ended" });
    render(<DesktopPane client={client} threadId={threadId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show desktop" }));
    const reconnect = await screen.findByRole("button", { name: "Reconnect" });
    expect(screen.getByText("Live view interrupted")).toBeTruthy();
    const opened = kinds(requests).filter((kind) => kind === "open-view").length;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(kinds(requests).filter((kind) => kind === "open-view")).toHaveLength(opened);
    fireEvent.click(reconnect);
    await waitFor(() =>
      expect(kinds(requests).filter((kind) => kind === "open-view")).toHaveLength(opened + 1),
    );
  });

  it("carries mode: 'work' on folder thread desktop requests and frames", async () => {
    const { client, requests, frame } = fakeClient({ overview: overviewOf([lease()]) });
    render(<DesktopPane client={client} mode="work" threadId={threadId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show desktop" }));
    await screen.findByRole("img", { name: "Desktop live screen" });
    expect(requests.some((request) => request.kind === "overview" && request.mode === "work")).toBe(
      true,
    );
    expect(
      requests.some((request) => request.kind === "open-view" && request.mode === "work"),
    ).toBe(true);
    expect(frame).toHaveBeenCalledWith(
      expect.objectContaining({ threadId, mode: "work" }),
      expect.any(AbortSignal),
    );
  });
});
