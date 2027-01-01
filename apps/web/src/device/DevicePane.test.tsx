import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostPlatformContext } from "../platform";
import { deviceProblemFor, type DeviceChoice, type DeviceView } from "./deviceModel";
import { DevicePane, type DevicePaneProps } from "./DevicePane";

const iphone: DeviceChoice = { id: "sim-1", name: "iPhone 17", os: "iOS 27.0", state: "booted" };
const ipad: DeviceChoice = { id: "sim-2", name: "iPad Air", os: "iOS 27.0", state: "shutdown" };
const pixel: DeviceChoice = { id: "avd-1", name: "Pixel 9", os: "API 36", state: "booted" };

const streaming = (device: DeviceChoice = iphone): DeviceView => ({
  kind: "live",
  device,
  screen: { kind: "stream", size: { width: 1206, height: 2622 }, attach: () => undefined },
  liveView: "streaming",
});

function pane(overrides: Partial<DevicePaneProps> = {}) {
  const onAction = vi.fn();
  const onInput = vi.fn();
  const props: DevicePaneProps = {
    platform: "ios",
    view: streaming(),
    devices: [iphone, ipad],
    busy: false,
    onAction,
    onInput,
    inputAllowed: true,
    needsApproval: false,
    diagnostics: { facts: [{ label: "Live view", value: "Streaming" }], running: [], recent: [] },
    ...overrides,
  };
  const view = render(<DevicePane {...props} />);
  return { ...view, onAction, onInput, props };
}

/** The streamed screen measures taps against the drawn canvas. */
function placeCanvas() {
  const canvas = screen.getByRole("img", { name: "iPhone 17 live screen" });
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 201, height: 437, right: 201, bottom: 437 }) as DOMRect;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("DevicePane", () => {
  it("names the running device and its state in words in one toolbar", () => {
    pane();
    const toolbar = screen.getByRole("toolbar", { name: "iOS Simulator controls" });
    expect(toolbar).toHaveTextContent("iPhone 17");
    expect(toolbar).toHaveTextContent("iOS 27.0 ·");
    expect(toolbar).toHaveTextContent("Running");
    expect(within(toolbar).getByRole("button", { name: "Home" })).toBeEnabled();
    expect(within(toolbar).getByRole("button", { name: "Screenshot" })).toBeEnabled();
    expect(within(toolbar).queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "iPhone 17 screen. Click to tap, drag to swipe, type while focused",
      }),
    ).toBeEnabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("moves between toolbar controls with the arrow keys", () => {
    pane();
    const home = screen.getByRole("button", { name: "Home" });
    home.focus();
    fireEvent.keyDown(home, { key: "ArrowRight" });
    expect(screen.getByRole("button", { name: "Screenshot" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? home, { key: "ArrowLeft" });
    expect(home).toHaveFocus();
  });

  it("says where the keys go while the screen has focus", () => {
    pane();
    const screenControl = screen.getByRole("button", { name: /iPhone 17 screen/ });
    const caption = screen.getByText("Keys go to iPhone 17 · Tab to leave");
    expect(caption).not.toBeVisible();
    fireEvent.focus(screenControl);
    expect(caption).toBeVisible();
    fireEvent.blur(screenControl);
    expect(caption).not.toBeVisible();
  });

  it("shows a setup checklist whose missing row says the one fix", () => {
    const { onAction } = pane({
      view: {
        kind: "setup",
        title: "Set up the iOS Simulator",
        checks: [
          { id: "xcode", label: "Xcode selected", state: "ok", detail: "Xcode 26.0" },
          {
            id: "runtime",
            label: "iOS Simulator runtime",
            state: "missing",
            detail: "None installed.",
            fix: "Add one in Xcode › Settings › Components.",
          },
          { id: "project", label: "Project found", state: "waiting" },
        ],
      },
      devices: [],
    });
    // The card says nothing is set up, so no strip repeats it above.
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.queryByText("Not set up")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Add one in Xcode › Settings › Components.")).toBeVisible();
    // With nothing set up the bar offers none of the device's buttons.
    expect(screen.queryByRole("button", { name: "Home" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(onAction).toHaveBeenCalledWith({ kind: "check-again" });
  });

  it("offers a picker when nothing is running and boots the device chosen", () => {
    const { onAction } = pane({
      view: { kind: "pick" },
      devices: [
        { ...iphone, state: "shutdown" },
        ipad,
        { id: "sim-3", name: "Broken", state: "unavailable" },
      ],
    });
    expect(screen.getByRole("toolbar")).toHaveTextContent("No device running");
    const radios = screen.getAllByRole("radio");
    expect(radios.map((radio) => radio.textContent)).toEqual([
      expect.stringContaining("iPhone 17"),
      expect.stringContaining("iPad Air"),
    ]);
    fireEvent.click(screen.getByRole("radio", { name: /iPad Air/ }));
    expect(screen.getByRole("radio", { name: /iPad Air/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Boot iPad Air" }));
    expect(onAction).toHaveBeenCalledWith({ kind: "boot", deviceId: "sim-2" });
  });

  it("keeps the silhouette while booting and disables the device's buttons", () => {
    pane({ view: { kind: "booting", device: { ...iphone, state: "booting" } } });
    expect(screen.getByRole("toolbar")).toHaveTextContent("Booting");
    expect(screen.getByText("Booting iPhone 17…")).toBeVisible();
    expect(screen.getByRole("button", { name: "Home" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Screenshot" })).toBeDisabled();
  });

  it("asks to allow input in one line and never from a click on the screen", () => {
    const { onAction, onInput } = pane({ inputAllowed: false, needsApproval: true });
    const line = screen.getByRole("status");
    expect(line).toHaveTextContent("Allow input on iPhone 17?");
    const screenControl = screen.getByRole("button", { name: "iPhone 17 screen" });
    expect(screenControl).toBeDisabled();
    fireEvent.pointerDown(screenControl, { button: 0, isPrimary: true, pointerId: 1 });
    fireEvent.pointerUp(screenControl, { button: 0, isPrimary: true, pointerId: 1 });
    expect(onAction).not.toHaveBeenCalled();
    expect(onInput).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Home" })).toBeDisabled();

    fireEvent.click(within(line).getByRole("button", { name: "Allow" }));
    expect(onAction).toHaveBeenCalledWith({ kind: "allow-input" });
  });

  it("leaves the screen view only after Not now, and View only brings the line back", () => {
    pane({ inputAllowed: false, needsApproval: true });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText(/Allow input on/)).not.toBeInTheDocument();
    const viewOnly = screen.getByRole("button", { name: "View only" });
    fireEvent.click(viewOnly);
    expect(screen.getByRole("status")).toHaveTextContent("Allow input on iPhone 17?");
    expect(screen.getByRole("button", { name: "Allow" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "View only" })).not.toBeInTheDocument();
  });

  it("asks again for the next device after Not now on this one", () => {
    const { rerender, props } = pane({ inputAllowed: false, needsApproval: true });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    rerender(
      <DevicePane {...props} view={streaming({ ...iphone, id: "sim-9", name: "iPhone Air" })} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Allow input on iPhone Air?");
  });

  it("sends toolbar Home after the text typed just before it", () => {
    vi.useFakeTimers();
    const { onInput, rerender, props } = pane();
    const screenControl = screen.getByRole("button", { name: /iPhone 17 screen/ });
    screenControl.focus();
    fireEvent.keyDown(screenControl, { key: "h" });
    fireEvent.keyDown(screenControl, { key: "i" });
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(onInput).toHaveBeenNthCalledWith(1, { kind: "type-text", text: "hi" });
    expect(onInput).toHaveBeenCalledTimes(1);
    // The text is running; Home waits for it rather than overtaking.
    rerender(<DevicePane {...props} busy />);
    rerender(<DevicePane {...props} busy={false} />);
    expect(onInput).toHaveBeenNthCalledWith(2, { kind: "key-press", key: "home" });
  });

  it("sends a tap on a landscape picture in the frame's own portrait pixels", () => {
    const { onInput } = pane({
      view: {
        kind: "live",
        device: iphone,
        // The frames stay portrait-sized after the Simulator turns; the pane
        // draws them a quarter turn clockwise, so the canvas is wide.
        screen: {
          kind: "stream",
          size: { width: 1206, height: 2622 },
          attach: () => undefined,
          turned: true,
        },
        liveView: "streaming",
      },
    });
    const canvas = screen.getByRole("img", { name: "iPhone 17 live screen" });
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 437, height: 201, right: 437, bottom: 201 }) as DOMRect;
    const screenControl = screen.getByRole("button", { name: /iPhone 17 screen/ });
    // A fifth of the way across and half way down the picture the person sees.
    fireEvent.pointerDown(screenControl, {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: 87.4,
      clientY: 100.5,
    });
    fireEvent.pointerUp(screenControl, { pointerId: 1, clientX: 87.4, clientY: 100.5 });
    // The frame's top edge is on the right, so across runs up the frame.
    expect(onInput).toHaveBeenCalledWith({ kind: "tap", point: { x: 603, y: 2098 } });
    expect(screenControl.closest(".device-body")).toHaveAttribute("data-orientation", "landscape");
  });

  it("sends a press and release on the screen as one tap in the device's pixels", () => {
    const { onInput } = pane();
    placeCanvas();
    const screenControl = screen.getByRole("button", { name: /iPhone 17 screen/ });
    fireEvent.pointerDown(screenControl, {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: 100,
      clientY: 200,
    });
    fireEvent.pointerUp(screenControl, { pointerId: 1, clientX: 100, clientY: 200 });
    expect(onInput).toHaveBeenCalledWith({ kind: "tap", point: { x: 600, y: 1200 } });
  });

  describe("a press that rests", () => {
    const press = (at: { clientX: number; clientY: number }) => {
      const screenControl = screen.getByRole("button", { name: /iPhone 17 screen/ });
      fireEvent.pointerDown(screenControl, { button: 0, isPrimary: true, pointerId: 1, ...at });
      return screenControl;
    };
    const at = { clientX: 100, clientY: 200 };

    it("is a hold on the device while the finger still rests, and no tap when it lifts", () => {
      vi.useFakeTimers();
      const { onInput } = pane({ canHold: true });
      placeCanvas();
      const screenControl = press(at);
      act(() => void vi.advanceTimersByTime(499));
      expect(onInput).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(1));
      expect(onInput).toHaveBeenCalledWith({
        kind: "long-press",
        point: { x: 600, y: 1200 },
        durationMs: 800,
      });
      fireEvent.pointerUp(screenControl, { pointerId: 1, ...at });
      expect(onInput).toHaveBeenCalledTimes(1);
    });

    it("stays a swipe once it has moved, and a tap when it lifts in time", () => {
      vi.useFakeTimers();
      const { onInput } = pane({ canHold: true });
      placeCanvas();
      const screenControl = press(at);
      fireEvent.pointerMove(screenControl, { pointerId: 1, clientX: 100, clientY: 150 });
      act(() => void vi.advanceTimersByTime(900));
      expect(onInput).not.toHaveBeenCalled();
      fireEvent.pointerUp(screenControl, { pointerId: 1, clientX: 100, clientY: 100 });
      expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "swipe" }));

      press(at);
      fireEvent.pointerUp(screenControl, { pointerId: 1, ...at });
      act(() => void vi.advanceTimersByTime(900));
      expect(onInput.mock.calls.map(([intent]) => intent.kind)).not.toContain("long-press");
    });

    it("stays a tap on a host that holds no finger down, and goes nowhere once the pane has closed", () => {
      vi.useFakeTimers();
      const plain = pane();
      placeCanvas();
      const screenControl = press(at);
      act(() => void vi.advanceTimersByTime(900));
      fireEvent.pointerUp(screenControl, { pointerId: 1, ...at });
      expect(plain.onInput.mock.calls).toEqual([[{ kind: "tap", point: { x: 600, y: 1200 } }]]);
      cleanup();

      const closed = pane({ canHold: true });
      placeCanvas();
      press(at);
      closed.unmount();
      vi.advanceTimersByTime(900);
      expect(closed.onInput).not.toHaveBeenCalled();
    });
  });

  describe("a trackpad pinch", () => {
    const pinch = (deltaY: number) =>
      fireEvent.wheel(screen.getByRole("button", { name: /iPhone 17 screen/ }), {
        ctrlKey: true,
        deltaY,
        clientX: 100,
        clientY: 200,
      });

    it("is one pinch on the device once the fingers rest, and never zooms Octant's own page", () => {
      vi.useFakeTimers();
      const { onInput } = pane({ canPinch: true });
      placeCanvas();
      // `fireEvent` answers whether the browser may still act on the event.
      expect(pinch(-40)).toBe(false);
      pinch(-60);
      act(() => void vi.advanceTimersByTime(159));
      expect(onInput).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(1));
      expect(onInput.mock.calls).toEqual([
        [{ kind: "pinch", center: { x: 600, y: 1200 }, scale: 2.72, durationMs: 400 }],
      ]);
    });

    it("sends no pinch to a host that does not take one", () => {
      vi.useFakeTimers();
      const { onInput } = pane();
      placeCanvas();
      pinch(-100);
      act(() => void vi.advanceTimersByTime(1_000));
      expect(onInput.mock.calls.map(([intent]) => intent.kind)).not.toContain("pinch");
    });
  });

  it("offers the three ways a foldable is held in More, and only for a device with a hinge", async () => {
    const user = userEvent.setup();
    const { onAction, unmount } = pane({ canFold: true });
    for (const [name, degrees] of [
      ["Fold shut", 0],
      ["Fold half open", 130],
      ["Open flat", 180],
    ] as const) {
      await user.click(screen.getByRole("button", { name: "More" }));
      const way = await screen.findByRole("menuitem", { name });
      // Half open has a glyph of its own, since the split means a pane beside another.
      expect(way.querySelector(".octant-icon-fold-half") !== null).toBe(degrees === 130);
      await user.click(way);
      expect(onAction).toHaveBeenLastCalledWith({ kind: "fold", degrees });
    }
    unmount();

    pane();
    await user.click(screen.getByRole("button", { name: "More" }));
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: /Fold|Open flat/ })).not.toBeInTheDocument();
  });

  it("lists only what the host supports in More, and Shut down asks to shut down", async () => {
    const user = userEvent.setup();
    const { onAction } = pane();
    const more = screen.getByRole("button", { name: "More" });
    more.focus();
    await user.keyboard("{Enter}");
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Type text…",
      "Lock",
      "Switch device…",
      "Diagnostics",
      "Stop live view",
      "Shut down iPhone 17",
    ]);
    for (const later of [/Rotate/, /Volume/, /Record/, /Open URL/]) {
      expect(screen.queryByRole("menuitem", { name: later })).not.toBeInTheDocument();
    }
    await user.click(screen.getByRole("menuitem", { name: "Shut down iPhone 17" }));
    expect(onAction).toHaveBeenCalledWith({ kind: "shutdown" });
  });

  it("offers neither typing nor the device's buttons in More until input is allowed", async () => {
    const user = userEvent.setup();
    pane({ inputAllowed: false, needsApproval: true });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: "Type text…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Lock" })).not.toBeInTheDocument();
  });

  it("offers Open URL in More once the host reports it, even before input is allowed", async () => {
    const user = userEvent.setup();
    const { onAction } = pane({ canOpenUrl: true, inputAllowed: false, needsApproval: true });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Open URL…" }));
    const field = await screen.findByRole("textbox", { name: "Address to open on iPhone 17" });
    await user.type(field, "example.com/welcome?from=octant");
    await user.click(screen.getByRole("button", { name: "Open" }));
    // The surface above confirms the whole address before the device opens it.
    expect(onAction).toHaveBeenCalledExactlyOnceWith({
      kind: "open-url",
      url: "https://example.com/welcome?from=octant",
    });
    expect(screen.queryByRole("textbox", { name: /Address to open/ })).not.toBeInTheDocument();
  });

  it("offers Volume up and down in More only once the host reports them, and sends the keys", async () => {
    const user = userEvent.setup();
    const older = pane({ canVolume: false });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: /Volume/ })).not.toBeInTheDocument();
    older.unmount();

    const { onInput } = pane({ canVolume: true });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Volume up" }));
    // The menu leaves the page after its close: reopening early can find the
    // closing menu's "Volume down", whose click sends nothing.
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Volume down" }));
    // No host here goes busy, so Volume down waits out the pane's one second
    // for an unanswered input before it is sent. The default one-second wait
    // ended at about the same moment and, once, under the whole suite's load,
    // before it: only "volume-up" had been sent.
    await waitFor(
      () =>
        expect(onInput.mock.calls.map(([input]) => input)).toEqual([
          { kind: "key-press", key: "volume-up" },
          { kind: "key-press", key: "volume-down" },
        ]),
      { timeout: 3_000 },
    );
  });

  it("says in the line when an address is not one the host opens, and sends nothing", async () => {
    const user = userEvent.setup();
    const { onAction } = pane({ canOpenUrl: true });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Open URL…" }));
    const field = await screen.findByRole("textbox", { name: "Address to open on iPhone 17" });
    for (const refused of ["javascript:alert(1)", "file:///etc/hosts", "myapp://settings"]) {
      await user.clear(field);
      await user.type(field, refused);
      await user.click(screen.getByRole("button", { name: "Open" }));
      expect(screen.getByRole("alert")).toHaveTextContent("Use an http or https address.");
    }
    expect(onAction).not.toHaveBeenCalled();
  });

  it("leaves Open URL out of More on a host that has not reported it", async () => {
    const user = userEvent.setup();
    pane({ canOpenUrl: false });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: /Open URL/ })).not.toBeInTheDocument();
  });

  it("offers Rotate in More once the host reports it, and asks for the orientation not showing", async () => {
    const user = userEvent.setup();
    const { onAction, rerender, props } = pane({ canRotate: true });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Rotate" }));
    // The picture is taller than wide, so the change is to landscape.
    expect(onAction).toHaveBeenLastCalledWith({ kind: "rotate", orientation: "landscape" });

    rerender(
      <DevicePane
        {...props}
        view={{
          kind: "live",
          device: iphone,
          screen: { kind: "stream", size: { width: 2622, height: 1206 }, attach: () => undefined },
          liveView: "streaming",
        }}
      />,
    );
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Rotate" }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: "rotate", orientation: "portrait" });
  });

  it("leaves the orientation to a host that knows which way the device sits", async () => {
    const user = userEvent.setup();
    // A Simulator keeps streaming portrait-sized frames after it turns, so the
    // picture's size must not decide.
    const { onAction } = pane({ canRotate: true, hostTurnsRotation: true });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Rotate" }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: "rotate" });
  });

  it("leaves Rotate out of More on a host that has not reported it", async () => {
    const user = userEvent.setup();
    pane({ canRotate: false });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: /Rotate/ })).not.toBeInTheDocument();
  });

  it("offers Record screen in More once the host reports it, and Stop recording while it records", async () => {
    const user = userEvent.setup();
    const first = pane({ canRecordScreen: true });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Record screen" }));
    expect(first.onAction).toHaveBeenCalledExactlyOnceWith({ kind: "start-recording" });
    cleanup();

    const second = pane({ canRecordScreen: true, recording: true });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("menuitem", { name: "Record screen" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitem", { name: "Stop recording" }));
    expect(second.onAction).toHaveBeenCalledExactlyOnceWith({ kind: "stop-recording" });
  });

  it("leaves Record screen out of More on a host that has not reported it", async () => {
    const user = userEvent.setup();
    pane({ canRecordScreen: false });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: /Record screen|Stop recording/ })).toBeNull();
  });

  it("types text from More through the same queue", async () => {
    const user = userEvent.setup();
    const { onInput } = pane();
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Type text…" }));
    const field = await screen.findByRole("textbox", { name: "Text to type on iPhone 17" });
    await user.type(field, "hello");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onInput).toHaveBeenCalledWith({ kind: "type-text", text: "hello" });
  });

  it("switches device from the toolbar's device menu", async () => {
    const user = userEvent.setup();
    const { onAction } = pane();
    screen.getByRole("button", { name: "iPhone 17, switch device" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitemradio", { name: "iPad Air" }));
    expect(onAction).toHaveBeenCalledWith({ kind: "select", deviceId: "sim-2" });
  });

  it("adds Back for Android and leaves it out for the iOS Simulator", () => {
    const { onInput } = pane({ platform: "android", view: streaming(pixel), devices: [pixel] });
    expect(screen.getByRole("region", { name: "Android emulator" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onInput).toHaveBeenCalledWith({ kind: "key-press", key: "back" });
  });

  it("shows an error as one sentence with exactly one fix", () => {
    const retry = vi.fn();
    const problem = deviceProblemFor(
      {
        kind: "outcome",
        intent: { kind: "tap", simulatorId: "sim-1" },
        outcome: "failed",
      },
      { platform: "ios", deviceName: "iPhone 17", retry },
    );
    pane({ problem });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Input didn't reach iPhone 17.");
    expect(alert).not.toHaveTextContent("Apple tap failed");
    const buttons = within(alert).getAllByRole("button");
    expect(
      buttons.map((button) => button.textContent || button.getAttribute("aria-label")),
    ).toEqual(["Try again", "Dismiss"]);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledWith({ kind: "tap", simulatorId: "sim-1" });
    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says a refusal the host names in one sentence with its one fix", () => {
    const allowInput = vi.fn();
    const retry = vi.fn();
    const intent = { kind: "key-press", simulatorId: "sim-1" };
    const context = { platform: "ios", deviceName: "iPhone 17", retry, allowInput } as const;
    expect(deviceProblemFor({ kind: "refused", intent, reason: "unauthorized" }, context)).toEqual({
      message: "Input on iPhone 17 isn't allowed right now.",
      fix: { label: "Allow input", run: allowInput },
    });
    const unknown = deviceProblemFor({ kind: "refused", intent, reason: "something-new" }, context);
    expect(unknown.message).toBe("iPhone 17 refused that action.");
    unknown.fix?.run();
    expect(retry).toHaveBeenCalledWith(intent);
  });

  it("says Rotate needs the device tool when a build does not have it installed", () => {
    const problem = deviceProblemFor(
      { kind: "refused", intent: { kind: "rotate" }, reason: "rotate-unavailable" },
      { platform: "ios", deviceName: "iPhone 17e", retry: vi.fn() },
    );
    expect(problem.message).toContain("device tool isn't installed");
    expect(problem.fix).toBeUndefined();
  });

  it("keeps a dismissed error hidden until that failure clears and a new one comes", () => {
    const { rerender, props } = pane({ problem: { message: "Input didn't reach iPhone 17." } });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    // The adapters rebuild the problem on every render.
    rerender(<DevicePane {...props} problem={{ message: "Input didn't reach iPhone 17." }} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const { problem: _cleared, ...withoutProblem } = props;
    rerender(<DevicePane {...withoutProblem} />);
    rerender(<DevicePane {...props} problem={{ message: "Input didn't reach iPhone 17." }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Input didn't reach iPhone 17.");
  });

  it("puts an error ahead of the approval line", () => {
    pane({
      inputAllowed: false,
      needsApproval: true,
      problem: { message: "Nothing ran, because it wasn't approved." },
    });
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByText(/Allow input on/)).not.toBeInTheDocument();
  });

  it("offers Resume while live view is off even though input is not allowed yet", () => {
    const { onAction } = pane({
      platform: "android",
      view: { kind: "live", device: pixel, screen: { kind: "none" }, liveView: "stopped" },
      devices: [pixel],
      inputAllowed: false,
      needsApproval: true,
    });
    expect(screen.getByRole("status")).toHaveTextContent("Live view is off.");
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onAction).toHaveBeenCalledWith({ kind: "reconnect" });
  });

  it("offers Reconnect when the live view stops, with the last frame dimmed", () => {
    const { onAction } = pane({
      view: {
        kind: "live",
        device: iphone,
        screen: { kind: "still", url: "https://octant.test/still.png" },
        liveView: "lost",
      },
    });
    expect(screen.getByRole("toolbar")).toHaveTextContent("Live view lost");
    expect(screen.getByText("Last frame")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(onAction).toHaveBeenCalledWith({ kind: "reconnect" });
  });

  it("says a stale screen is from before the restart", () => {
    pane({ view: { kind: "last-screen", device: iphone, reason: "restart" } });
    expect(screen.getByRole("toolbar")).toHaveTextContent("Last screen");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing the last screen from before Octant restarted.",
    );
  });

  it("says a device bound to another thread is unavailable, with nothing to press", () => {
    pane({
      view: { kind: "unavailable", message: "This Simulator belongs to another thread." },
    });
    const line = screen.getByRole("status");
    expect(line).toHaveTextContent("This Simulator belongs to another thread.");
    expect(within(line).queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers no control at all on a surface that may only look", () => {
    render(
      <DevicePane
        busy={false}
        devices={[iphone]}
        diagnostics={{ facts: [], running: [], recent: [] }}
        inputAllowed
        needsApproval={false}
        platform="ios"
        view={streaming()}
      />,
    );
    expect(screen.getByRole("button", { name: "Home" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Screenshot" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "iPhone 17 screen" })).toBeDisabled();
  });

  it("names who asked on each recent line in Diagnostics", async () => {
    const user = userEvent.setup();
    pane({
      diagnostics: {
        facts: [],
        running: [],
        recent: [
          { id: "1", label: "Swipe", outcome: "Succeeded", requestedBy: "Agent" },
          { id: "2", label: "Tap", outcome: "Succeeded", requestedBy: "You" },
        ],
      },
    });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Diagnostics" }));
    const rows = within(screen.getByRole("region", { name: "Diagnostics" })).getAllByRole(
      "listitem",
    );
    expect(rows[0]).toHaveTextContent("SwipeSucceededAgent");
    expect(rows[1]).toHaveTextContent("TapSucceededYou");
  });

  it("opens Diagnostics with the reason behind a line", async () => {
    const user = userEvent.setup();
    pane({
      diagnostics: {
        facts: [{ label: "Last problem", value: "tap: failed" }],
        running: [],
        recent: [{ id: "1", label: "Tap", outcome: "Failed", detail: "helper exited" }],
      },
    });
    screen.getByRole("button", { name: "More" }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Diagnostics" }));
    const card = screen.getByRole("region", { name: "Diagnostics" });
    expect(card).toHaveTextContent("tap: failed");
    expect(card).toHaveTextContent("helper exited");
    // The menu hands focus back to More; Escape inside the card closes it.
    act(() => {
      fireEvent.keyDown(within(card).getByRole("button", { name: "Close diagnostics" }), {
        key: "Escape",
      });
    });
    expect(screen.queryByRole("region", { name: "Diagnostics" })).not.toBeInTheDocument();
  });
});

// Each host is seen from a window on the other platform, so copy that read the
// window's platform instead of the host's would name the wrong computer.
const HOSTS = [
  { hostPlatform: "linux", window: "MacIntel", computer: "this computer", elsewhere: /this Mac/ },
  {
    hostPlatform: "darwin",
    window: "Linux x86_64",
    computer: "this Mac",
    elsewhere: /this computer/,
  },
] as const;

describe.each(HOSTS)("DevicePane on a $hostPlatform host", (host) => {
  beforeEach(() => {
    Object.defineProperty(window.navigator, "platform", { value: host.window, configurable: true });
  });
  afterEach(() => Reflect.deleteProperty(window.navigator, "platform"));

  function paneOnHost(view: DeviceView) {
    render(
      <HostPlatformContext.Provider value={host.hostPlatform}>
        <DevicePane
          busy={false}
          devices={[]}
          diagnostics={{ facts: [], running: [], recent: [] }}
          inputAllowed={false}
          needsApproval={false}
          onAction={vi.fn()}
          onInput={vi.fn()}
          platform="android"
          view={view}
        />
      </HostPlatformContext.Provider>,
    );
  }

  it("names the host's computer while it checks for a device", () => {
    paneOnHost({ kind: "checking" });

    expect(screen.getByText(`Checking ${host.computer}…`)).toBeVisible();
  });

  it("names the host's computer the setup checks run on", () => {
    paneOnHost({
      kind: "setup",
      title: "Set up the Android Emulator",
      checks: [{ id: "sdk", label: "Android SDK found", state: "waiting" }],
    });

    // The explanation is an info tooltip on the pane bar, not a paragraph.
    expect(
      screen.getByRole("button", {
        name: `Octant checks these on ${host.computer}. Nothing is installed for you.`,
      }),
    ).toBeVisible();
  });
});
