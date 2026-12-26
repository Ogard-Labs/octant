import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserSurfaceState } from "../shell/hostBridge";
import { BrowserPanel } from "./browserPanelScenes";
import { BROWSER_PANEL_PAGES, browserPanelHostBridge } from "./surfaceFixtures";

const address = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Browser URL" });
const panes = () =>
  [...document.querySelectorAll("[data-dock-tile='browser']")].map((pane) =>
    pane.getAttribute("aria-label"),
  );
const pageTab = (name: RegExp) =>
  within(screen.getByRole("tablist", { name: "Browser pages" })).getByRole("tab", { name });

beforeEach(() => {
  class NoObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal("ResizeObserver", NoObserver);
  vi.stubGlobal("IntersectionObserver", NoObserver);
  // A live page attaches to a pane that has a place on screen.
  const rects: Partial<DOMRectList> = { length: 1 };
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue(rects as DOMRectList);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("two of the Browser's pages side by side", () => {
  it("puts the next page beside this one under one toolbar, and takes it away again", async () => {
    const user = userEvent.setup();
    render(<BrowserPanel open={4} />);
    await waitFor(() => expect(address()).toHaveValue(BROWSER_PANEL_PAGES[0].url));
    await user.click(screen.getByRole("button", { name: "Show two pages side by side" }));
    expect(panes()).toEqual(["Order 1042", "Invoice 1042"]);
    // One address, one row of pages, over both.
    expect(screen.getAllByRole("textbox", { name: "Browser URL" })).toHaveLength(1);
    expect(screen.getAllByRole("tablist", { name: "Browser pages" })).toHaveLength(1);
    expect(address()).toHaveValue(BROWSER_PANEL_PAGES[0].url);
    expect(pageTab(/Invoice 1042, shown beside this page/)).toBeVisible();
    // The toolbar moved, and the button that moved it kept the keyboard.
    const back = screen.getByRole("button", { name: "Show one page" });
    expect(back).toHaveAttribute("aria-pressed", "true");
    expect(back).toHaveFocus();
    await user.click(back);
    expect(panes()).toEqual(["Order 1042"]);
    expect(screen.getByRole("button", { name: "Show two pages side by side" })).toHaveFocus();
  });

  it("gives the toolbar to the page chosen, and a third page the place of the one in front", async () => {
    const user = userEvent.setup();
    render(<BrowserPanel beside open={4} />);
    await waitFor(() => expect(address()).toHaveValue(BROWSER_PANEL_PAGES[0].url));
    await user.click(pageTab(/Invoice 1042/));
    await waitFor(() => expect(address()).toHaveValue(BROWSER_PANEL_PAGES[1].url));
    expect(panes()).toEqual(["Order 1042", "Invoice 1042"]);
    await user.click(pageTab(/Rounding rules/));
    await waitFor(() => expect(address()).toHaveValue(BROWSER_PANEL_PAGES[3].url));
    expect(panes()).toEqual(["Order 1042", "Rounding rules"]);
  });

  it("brings a live page to the front when the desktop says it was clicked", async () => {
    const listeners = new Set<(state: BrowserSurfaceState) => void>();
    const bridge = {
      ...browserPanelHostBridge("none"),
      subscribeBrowserSurfaceState: (listener: (state: BrowserSurfaceState) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    render(<BrowserPanel beside hostBridge={bridge as never} open={2} />);
    await waitFor(() => expect(address()).toHaveValue(BROWSER_PANEL_PAGES[0].url));
    await waitFor(() => expect(listeners.size).toBeGreaterThan(1));
    const say = (page: (typeof BROWSER_PANEL_PAGES)[number], focused: boolean) =>
      act(() => {
        for (const listener of listeners)
          listener({
            contextId: page.contextId,
            url: page.url,
            title: page.title,
            loading: false,
            canGoBack: false,
            canGoForward: false,
            control: "user",
            ...(focused ? { focused: true } : {}),
          });
      });
    say(BROWSER_PANEL_PAGES[1], true);
    await waitFor(() => expect(address()).toHaveValue(BROWSER_PANEL_PAGES[1].url));
    say(BROWSER_PANEL_PAGES[1], false);
    say(BROWSER_PANEL_PAGES[0], true);
    await waitFor(() => expect(address()).toHaveValue(BROWSER_PANEL_PAGES[0].url));
  });
});

describe("a page an agent is using", () => {
  it("is said once, by a line while it is the only page and on its own tab among several", async () => {
    const [first] = BROWSER_PANEL_PAGES;
    const only = render(<BrowserPanel agentOn={first.tabId} open={1} />);
    expect(await screen.findByText("The agent is using this page")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Take over" })).toHaveLength(1);
    only.unmount();
    render(<BrowserPanel agentOn={first.tabId} open={3} />);
    expect(await screen.findByRole("button", { name: "Take over" })).toBeVisible();
    expect(pageTab(/Order 1042, the agent is using it/)).toBeVisible();
    expect(screen.queryByText("The agent is using this page")).toBeNull();
  });
});
