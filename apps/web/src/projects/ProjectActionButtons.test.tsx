import { decodeProjectAction } from "@octant/contracts/projects";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { releasePaneActionsHost, setPaneActionsHost } from "../shell/paneActionsHost";
import { ProjectActionButtons } from "./ProjectActionButtons";

const action = (name: string) =>
  decodeProjectAction({
    id: crypto.randomUUID(),
    name,
    command: `bun run ${name.toLowerCase()}`,
    directory: ".",
  });

const hosts: HTMLElement[] = [];

afterEach(() => {
  cleanup();
  for (const host of hosts.splice(0)) releasePaneActionsHost("project-actions", host);
  document.body.replaceChildren();
});

/** The place the active pane's header keeps for the Project actions. */
function slot() {
  const host = document.createElement("span");
  document.body.append(host);
  setPaneActionsHost("project-actions", host);
  hosts.push(host);
  return host;
}

describe("Project action buttons", () => {
  it("runs the action whose button the person presses", async () => {
    const onRun = vi.fn();
    const dev = action("Dev");
    const host = slot();
    render(<ProjectActionButtons actions={[dev, action("Test")]} onRun={onRun} />);

    await userEvent.click(within(host).getByRole("button", { name: "Dev" }));

    expect(onRun).toHaveBeenCalledWith(dev);
  });

  it("moves actions past the third into a menu", () => {
    const host = slot();
    render(
      <ProjectActionButtons actions={["Run", "Test", "Dev", "Lint"].map(action)} onRun={vi.fn()} />,
    );

    expect(within(host).queryByRole("button", { name: "Lint" })).toBeNull();
    expect(within(host).getByRole("button", { name: "More Project actions" })).toBeVisible();
  });

  it("draws nothing where the header has no slot for it", () => {
    const { container } = render(
      <ProjectActionButtons actions={[action("Dev")]} onRun={vi.fn()} />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("group", { name: "Project actions" })).toBeNull();
  });

  it("offers a folder choice only when the Project has an extra folder, and runs there", async () => {
    const onRun = vi.fn();
    const dev = action("Dev");
    const host = slot();
    const { rerender } = render(
      <ProjectActionButtons actions={[dev]} mainFolder="/work/app" onRun={onRun} />,
    );
    expect(within(host).queryByRole("button", { name: "More Project actions" })).toBeNull();

    rerender(
      <ProjectActionButtons
        actions={[dev]}
        extraFolders={["/work/notes"]}
        mainFolder="/work/app"
        onRun={onRun}
      />,
    );
    await userEvent.click(within(host).getByRole("button", { name: "Dev" }));
    expect(onRun).toHaveBeenLastCalledWith(dev);

    await userEvent.click(within(host).getByRole("button", { name: "More Project actions" }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "notes" }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(host).getByRole("button", { name: "Dev" }));
    expect(onRun).toHaveBeenLastCalledWith(dev, "/work/notes");
  });

  it("keeps the title bar to the run buttons: where they run and worktree setup sit in one menu", async () => {
    const onSetup = vi.fn();
    const host = slot();
    const { rerender } = render(
      <ProjectActionButtons
        actions={[]}
        defaultFolderLabel="Active checkout"
        onRun={vi.fn()}
        onSetup={onSetup}
      />,
    );
    // Nothing to run: no control stands at the sheet's corner. Worktree setup
    // is a row of Environment, not a text button there.
    expect(within(host).queryAllByRole("button")).toEqual([]);

    rerender(
      <ProjectActionButtons
        actions={[action("Dev")]}
        defaultFolderLabel="Active checkout"
        onRun={vi.fn()}
        onSetup={onSetup}
      />,
    );
    expect(
      within(host)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Dev", "More"]);
    await userEvent.click(within(host).getByRole("button", { name: "More Project actions" }));
    expect(await screen.findByRole("menuitemradio", { name: "Active checkout" })).toBeVisible();
    await userEvent.click(screen.getByRole("menuitem", { name: "Worktrees…" }));
    expect(onSetup).toHaveBeenCalledTimes(1);
  });
});

describe("Project actions in a narrow header", () => {
  const widths = new Map<string, number>();
  let observers: Array<() => void> = [];
  const observed = new Map<() => void, Element[]>();
  let free = 200;
  let truncated = false;
  let overflowing = false;
  let titleWidth = 100;

  beforeEach(() => {
    widths.clear();
    observers = [];
    observed.clear();
    free = 200;
    truncated = false;
    overflowing = false;
    titleWidth = 100;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        #callback: () => void;
        constructor(callback: () => void) {
          this.#callback = callback;
        }
        // Only the header's own observer: menus keep theirs, and take entries.
        observe(element: Element) {
          if (element.matches(".workspace-pane__lead")) observers.push(this.#callback);
          observed.set(this.#callback, [...(observed.get(this.#callback) ?? []), element]);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    // jsdom lays nothing out: each button and the menu are 80px wide, and the header's
    // spare room and its title's truncation are what the test says they are.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        // The compact menu is the 28px icon button; with its word it is 80px.
        const width = this.matches("[data-project-actions-menu][data-compact]")
          ? 28
          : this.matches("[data-slot='button'], [data-project-actions-menu]")
            ? 80
            : 0;
        return { width, height: 28, left: 0, right: width, top: 0, bottom: 28 } as DOMRect;
      },
    );
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.matches(".workspace-pane__lead") && overflowing) return 140;
        return this.matches(".workspace-pane__title") && truncated ? 300 : 100;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.matches(".workspace-pane__title")) return titleWidth;
        return this.matches(".workspace-pane__window-drag-space") ? free : 100;
      },
    });
    // The title's floor as a browser reports it: the stylesheet's six
    // characters resolved to pixels, beside the handle's own room.
    const computed = globalThis.getComputedStyle.bind(globalThis);
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) =>
      element.matches(".workspace-pane__title")
        ? ({ minWidth: "min(46.8px, 100%)" } as CSSStyleDeclaration)
        : computed(element, pseudo),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // @ts-expect-error The test's own accessors, removed with the prototype's.
    delete HTMLElement.prototype.scrollWidth;
    // @ts-expect-error As above.
    delete HTMLElement.prototype.clientWidth;
  });

  function header() {
    const lead = document.createElement("div");
    lead.className = "workspace-pane__lead";
    const title = document.createElement("span");
    title.className = "workspace-pane__title";
    const host = document.createElement("span");
    const space = document.createElement("span");
    space.className = "workspace-pane__window-drag-space";
    lead.append(title, host, space);
    document.body.append(lead);
    setPaneActionsHost("project-actions", host);
    hosts.push(host);
    return host;
  }

  const inline = (host: HTMLElement) =>
    within(host)
      .getAllByRole("button")
      .map((button) => button.textContent);

  it("folds the Project actions into their menu one by one before the title truncates", async () => {
    const host = header();
    render(<ProjectActionButtons actions={["Run", "Test", "Dev"].map(action)} onRun={vi.fn()} />);
    expect(inline(host)).toEqual(["Run", "Test", "Dev"]);

    truncated = true;
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["Run", "Test", "More"]);
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["Run", "More"]);

    await userEvent.click(within(host).getByRole("button", { name: "More Project actions" }));
    expect(await screen.findByRole("menuitem", { name: "Test" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Dev" })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    // Room for one more button and the gap, but not by a hair: coming back
    // needs a few pixels over, or the title would truncate again at once.
    truncated = false;
    free = 80 + 4;
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["Run", "More"]);
    free = 80 + 4 + 12;
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["Run", "Test", "More"]);
  });

  it("keeps the menu's word while the title only truncates, drops it once the header's controls would cross its edge, and brings the word back first", () => {
    const host = header();
    render(<ProjectActionButtons actions={["Run", "Test", "Dev"].map(action)} onRun={vi.fn()} />);
    truncated = true;
    for (let fold = 0; fold < 3; fold += 1) act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["More"]);
    // The title truncating is the handle giving way: the menu keeps its word.
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["More"]);

    // At 760 wide with the sidebar hidden the window's controls took most of
    // the header and the thread's Environment button was pushed past the
    // pane's edge, clipped but still in the tab order. The menu drops its word
    // and stays, as the header's other 28px icon controls stand.
    overflowing = true;
    act(() => observers.forEach((notify) => notify()));
    const more = within(host).getByRole("button", { name: "More Project actions" });
    expect(more.textContent).toBe("");
    expect(more).toHaveAttribute("data-compact");
    expect(host).toHaveAttribute("data-actions-compact");

    // The word comes back only with room for the difference it makes and the
    // margin, so it never brings back the overflow that took it.
    overflowing = false;
    truncated = false;
    free = 80 - 28 + 8 - 1;
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual([""]);
    free = 80 - 28 + 8;
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["More"]);
    expect(host).not.toHaveAttribute("data-actions-compact");
  });

  it("drops the menu's word before the thread's title is cut under its six characters", () => {
    const host = header();
    render(<ProjectActionButtons actions={["Run", "Test", "Dev"].map(action)} onRun={vi.fn()} />);
    truncated = true;
    for (let fold = 0; fold < 3; fold += 1) act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["More"]);

    // At 900 wide with the sidebar hidden the handle was squeezed to 42px and
    // the title drew 4px of itself beside a menu that still had its word:
    // nothing crossed the pane's edge, so nothing took the word.
    titleWidth = 4;
    act(() => observers.forEach((notify) => notify()));
    const more = within(host).getByRole("button", { name: "More Project actions" });
    expect(more.textContent).toBe("");
    expect(more).toHaveAttribute("data-compact");

    // A title that only fills its floor is not cut under it.
    titleWidth = 100;
    truncated = false;
    free = 80 - 28 + 8;
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["More"]);
  });

  it("keeps where the actions run within reach in a header too narrow for the menu's word", async () => {
    const host = header();
    render(
      <ProjectActionButtons
        actions={["Run", "Test"].map(action)}
        extraFolders={["/work/notes"]}
        mainFolder="/work/app"
        onRun={vi.fn()}
        onSetup={vi.fn()}
      />,
    );
    truncated = true;
    overflowing = true;
    for (let fold = 0; fold < 4; fold += 1) act(() => observers.forEach((notify) => notify()));

    const more = within(host).getByRole("button", { name: "More Project actions" });
    expect(more).toBeInTheDocument();
    await userEvent.click(more);
    expect(await screen.findByText("Run in")).toBeVisible();
    expect(screen.getByRole("menuitemradio", { name: "notes" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Worktrees…" })).toBeVisible();
  });

  it("stops holding the Project's name folded once the last action is gone from a compact menu", () => {
    const host = header();
    const { rerender } = render(
      <ProjectActionButtons actions={["Run"].map(action)} onRun={vi.fn()} />,
    );
    truncated = true;
    overflowing = true;
    for (let fold = 0; fold < 2; fold += 1) act(() => observers.forEach((notify) => notify()));
    expect(host).toHaveAttribute("data-actions-compact");

    // The header stays as narrow as it was: nothing but the list changes.
    rerender(<ProjectActionButtons actions={[]} onRun={vi.fn()} />);
    expect(host).not.toHaveAttribute("data-actions-compact");

    // Actions that come back start with their word, as in any header.
    truncated = false;
    overflowing = false;
    rerender(<ProjectActionButtons actions={["Run"].map(action)} onRun={vi.fn()} />);
    expect(host).not.toHaveAttribute("data-actions-compact");
  });

  it("brings a folded action back when a sibling goes and only the free run grows", () => {
    const host = header();
    render(<ProjectActionButtons actions={["Run", "Test", "Dev"].map(action)} onRun={vi.fn()} />);
    truncated = true;
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["Run", "Test", "More"]);

    // The status chip goes: the lead, the group and the title keep their size,
    // and only the drag space widens, so only it signals.
    truncated = false;
    free = 200;
    act(() => {
      for (const [notify, elements] of observed)
        if (elements.some((element) => element.matches(".workspace-pane__window-drag-space")))
          notify();
    });
    expect(inline(host)).toEqual(["Run", "Test", "Dev"]);
  });
});
