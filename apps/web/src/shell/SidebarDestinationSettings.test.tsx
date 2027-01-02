import type {
  SidebarDestinationCustomization,
  SidebarDestinationId,
} from "@octant/contracts/shell";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SidebarDestinationSettings } from "./SidebarDestinationSettings";
import { sidebarDestinationWait } from "./sidebarDestinationArranging";

const untouched: SidebarDestinationCustomization = { order: [], visibility: [] };

/** The page as Settings holds it: a change is saved and drawn again. */
function Editor(props: {
  readonly start?: SidebarDestinationCustomization;
  readonly moreEnabled?: boolean;
  readonly onChange?: (next: SidebarDestinationCustomization) => void;
  readonly waitOf?: (id: SidebarDestinationId) => string | undefined;
}) {
  const [customization, setCustomization] = useState(props.start ?? untouched);
  return (
    <SidebarDestinationSettings
      customization={customization}
      moreEnabled={props.moreEnabled !== false}
      {...(props.waitOf === undefined ? {} : { waitOf: props.waitOf })}
      onChange={(next) => {
        props.onChange?.(next);
        setCustomization(next);
      }}
    />
  );
}

const zone = (name: string) => screen.getByRole("region", { name });
const names = (name: string) =>
  within(zone(name))
    .queryAllByRole("listitem")
    .map((row) => row.querySelector(".sidebar-destinations__name")?.textContent);
const row = (label: string) => {
  const found = screen.getByText(label).closest("li");
  if (found === null) throw new Error(`Missing the ${label} row`);
  return found;
};
const choose = async (user: ReturnType<typeof userEvent.setup>, label: string, item: string) => {
  await user.click(screen.getByRole("button", { name: `Where ${label} goes` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
};
function drag(label: string, target: Element) {
  const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  const handle = row(label).querySelector(".sidebar-destinations__grip");
  if (handle === null) throw new Error("Missing the handle");
  fireEvent.dragStart(handle, { dataTransfer });
  const taken = !fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
  return taken;
}

describe("SidebarDestinationSettings", () => {
  it("lists every destination in the place it has: shown, under More or hidden", () => {
    render(
      <Editor start={{ order: [], visibility: [{ id: "linear-issues", visibility: "hidden" }] }} />,
    );
    expect(names("Shown")).toEqual(["New thread", "Inbox", "Issues", "Pull requests", "Projects"]);
    expect(names("Under More")).toEqual([
      "Notebook",
      "Board",
      "Agents",
      "Automations",
      "Artifacts",
    ]);
    expect(names("Hidden")).toEqual(["Linear"]);
  });

  it("says on a row what the sidebar waits for, and nothing once the row is hidden", async () => {
    const user = userEvent.setup();
    render(
      <Editor
        waitOf={(id) =>
          sidebarDestinationWait(id, {
            plugins: new Map([["board", false]]),
            githubIssues: false,
            linearIssues: false,
          })
        }
      />,
    );
    expect(row("Issues")).toHaveTextContent("Appears once GitHub is connected");
    expect(row("Linear")).toHaveTextContent(
      "Appears with general threads once Linear is connected",
    );
    expect(row("Board")).toHaveTextContent("Appears once Thread board is turned on");
    expect(row("Pull requests")).not.toHaveTextContent("Appears");
    await choose(user, "Issues", "Hide");
    expect(row("Issues")).not.toHaveTextContent("Appears");
  });

  it("names the account menu as the second place while the sidebar has no More row", () => {
    render(<Editor moreEnabled={false} />);
    expect(names("In the account menu")).toEqual([
      "Notebook",
      "Board",
      "Agents",
      "Automations",
      "Artifacts",
    ]);
    expect(screen.queryByRole("region", { name: "Under More" })).toBeNull();
    expect(zone("Hidden")).toHaveTextContent("Nothing is hidden.");
  });

  it("lists neither Decisions, Plugins nor the Image generator, and moves a row past their stored places", async () => {
    const user = userEvent.setup();
    render(
      <Editor start={{ order: ["new-thread", "decisions", "plugins", "inbox"], visibility: [] }} />,
    );
    for (const label of ["Decisions", "Plugins", "Image generator"]) {
      expect(screen.queryByText(label)).toBeNull();
    }
    await user.click(screen.getByRole("button", { name: "Move Inbox up" }));
    expect(names("Shown").slice(0, 2)).toEqual(["Inbox", "New thread"]);
  });

  it("hides the optional Board even from More, keeps the focus on it and clears back to the default", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Editor onChange={onChange} />);

    await choose(user, "Board", "Hide");
    expect(onChange).toHaveBeenLastCalledWith({
      order: [],
      visibility: [{ id: "board", visibility: "hidden" }],
    });
    expect(names("Hidden")).toEqual(["Board"]);
    expect(screen.getByText("Board moved to Hidden, position 1 of 1.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Where Board goes" })).toHaveFocus(),
    );

    await choose(user, "Board", "Put under More");
    expect(onChange).toHaveBeenLastCalledWith(untouched);
  });

  it("offers no way to hide Inbox, says it is always shown, and still moves it", async () => {
    const user = userEvent.setup();
    render(<Editor start={{ order: [], visibility: [{ id: "inbox", visibility: "hidden" }] }} />);

    expect(names("Shown")).toContain("Inbox");
    expect(screen.queryByRole("button", { name: "Where Inbox goes" })).toBeNull();
    expect(row("Inbox")).toHaveTextContent("Always shown");
    // Hidden takes no Inbox: the drop is refused and nothing moves.
    expect(drag("Inbox", zone("Hidden"))).toBe(false);
    expect(names("Hidden")).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Move Inbox down" }));
    expect(names("Shown").slice(0, 3)).toEqual(["New thread", "Issues", "Inbox"]);
  });

  it("promotes a destination from under More and puts it back", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Editor onChange={onChange} />);

    await choose(user, "Agents", "Show in the sidebar");
    expect(onChange).toHaveBeenLastCalledWith({
      order: [],
      visibility: [{ id: "agents", visibility: "shown" }],
    });
    await choose(user, "Agents", "Put under More");
    expect(onChange).toHaveBeenLastCalledWith(untouched);
  });

  it("offers a primary destination no place under More, where the sidebar would not draw it", async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(screen.getByRole("button", { name: "Where Projects goes" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Hide",
    ]);
    await user.keyboard("{Escape}");
    expect(drag("Projects", zone("Under More"))).toBe(false);
    expect(names("Shown")).toContain("Projects");
  });

  it("moves a destination within its place with the arrows, which stop at the ends", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Editor onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "Move Inbox down" }));
    expect(onChange).toHaveBeenLastCalledWith({
      order: ["new-thread", "todos", "board", "github-issues", "inbox"],
      visibility: [],
    });
    expect(screen.getByText("Inbox moved to position 3 of 6.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move New thread up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Projects down" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Notebook up" })).toBeDisabled();
  });

  it("moves a destination dragged by its handle onto a row's place, in its own list or another", () => {
    render(<Editor />);
    expect(drag("Artifacts", row("Agents"))).toBe(true);
    expect(names("Under More")).toEqual([
      "Notebook",
      "Board",
      "Artifacts",
      "Agents",
      "Automations",
    ]);
    expect(screen.getByText("Artifacts moved to position 3 of 5.")).toBeInTheDocument();

    expect(drag("Agents", row("New thread"))).toBe(true);
    expect(names("Shown")[0]).toBe("Agents");
    expect(screen.getByText("Agents moved to Shown, position 1 of 7.")).toBeInTheDocument();
  });

  it("takes a row dropped on a place that holds none", () => {
    render(<Editor />);
    expect(drag("Linear", zone("Hidden"))).toBe(true);
    expect(names("Hidden")).toEqual(["Linear"]);
  });

  it("returns the sidebar to the untouched shell", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Editor
        onChange={onChange}
        start={{ order: ["inbox"], visibility: [{ id: "agents", visibility: "shown" }] }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Reset sidebar destinations" }));
    expect(onChange).toHaveBeenLastCalledWith(untouched);
  });
});
