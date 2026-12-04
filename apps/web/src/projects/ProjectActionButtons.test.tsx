import { decodeProjectAction } from "@octant/contracts/projects";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { releasePaneActionsHost, setPaneActionsHost } from "../shell/paneActionsHost";
import { OpenInMenu } from "../environment/OpenInMenu";
import { ProjectActionButtons } from "./ProjectActionButtons";

const action = (name: string) =>
  decodeProjectAction({
    id: crypto.randomUUID(),
    name,
    command: `bun run ${name.toLowerCase()}`,
    directory: ".",
  });

const hosts: HTMLElement[] = [];
const openInHosts: HTMLElement[] = [];

afterEach(() => {
  cleanup();
  for (const host of hosts.splice(0)) releasePaneActionsHost("project-actions", host);
  for (const host of openInHosts.splice(0)) releasePaneActionsHost("open-in", host);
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

  beforeEach(() => {
    widths.clear();
    observers = [];
    observed.clear();
    free = 200;
    truncated = false;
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
    // jsdom lays nothing out: each button is 80px wide, and the header's
    // spare room and its title's truncation are what the test says they are.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const width = this.matches("[data-slot='button']") ? 80 : 0;
        return { width, height: 28, left: 0, right: width, top: 0, bottom: 28 } as DOMRect;
      },
    );
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches(".workspace-pane__title") && truncated ? 300 : 100;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches(".workspace-pane__window-drag-space") ? free : 100;
      },
    });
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
    const openIn = document.createElement("span");
    const host = document.createElement("span");
    const space = document.createElement("span");
    space.className = "workspace-pane__window-drag-space";
    lead.append(title, openIn, host, space);
    document.body.append(lead);
    setPaneActionsHost("open-in", openIn);
    setPaneActionsHost("project-actions", host);
    hosts.push(host);
    openInHosts.push(openIn);
    return host;
  }

  const inline = (host: HTMLElement) =>
    within(host)
      .getAllByRole("button")
      .map((button) => button.textContent);

  it("folds the Project actions into their menu one by one before the title truncates, and never folds Open in", async () => {
    const host = header();
    render(
      <>
        <OpenInMenu
          applications={["finder"]}
          hostBridge={
            {
              listOpenInApplications: async () => [
                { id: "finder", label: "Finder", available: true },
              ],
              openCodeCheckoutInApplication: async () => undefined,
            } as never
          }
          threadId="20000000-0000-4000-8000-000000000001"
        />
        <ProjectActionButtons actions={["Run", "Test", "Dev"].map(action)} onRun={vi.fn()} />
      </>,
    );
    expect(inline(host)).toEqual(["Run", "Test", "Dev"]);
    const openIn = await screen.findByRole("button", {
      name: "Open checkout in an application. Default Finder",
    });

    truncated = true;
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["Run", "Test", "More"]);
    act(() => observers.forEach((notify) => notify()));
    expect(inline(host)).toEqual(["Run", "More"]);
    expect(openIn).toBeVisible();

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
