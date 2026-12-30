import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeProjectId } from "@octant/contracts/projects";
import {
  NewThreadProjectList,
  shortFolderPath,
  type NewThreadProjectChoice,
} from "./NewThreadProjectList";

afterEach(cleanup);

const project = (id: string, name: string, folder: string): NewThreadProjectChoice => ({
  id: decodeProjectId(id),
  name,
  location: "Local",
  folder,
});

const PROJECTS = [
  project("00000000-0000-4000-8000-000000000001", "site", "/Users/ada/Code/site"),
  project("00000000-0000-4000-8000-000000000002", "octant", "/Users/ada/Code/octant"),
  project("00000000-0000-4000-8000-000000000003", "notes", "/Users/ada/Documents/notes"),
];

function renderList(overrides: Partial<Parameters<typeof NewThreadProjectList>[0]> = {}) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(
    <NewThreadProjectList
      currentProjectId={decodeProjectId("00000000-0000-4000-8000-000000000002")}
      offersNoProject
      onClose={onClose}
      onPick={onPick}
      projects={PROJECTS}
      {...overrides}
    />,
  );
  return { onPick, onClose };
}

function optionNames(): ReadonlyArray<string> {
  return within(screen.getByRole("listbox", { name: "Projects" }))
    .getAllByRole("option")
    .map((option) => option.querySelector(".new-thread-projects__name")?.textContent ?? "");
}

describe("NewThreadProjectList", () => {
  it("puts No Project first when no Project is current and keeps the first folder on Mod+1", () => {
    const { onPick } = renderList({ currentProjectId: undefined });
    expect(optionNames()).toEqual(["No Project", "site", "octant", "notes"]);
    // The folder a thread with no Project has in the sidebar and the composer.
    expect(
      screen.getByRole("option", { name: /No Project/ }).querySelector('[data-neutral="true"]'),
    ).not.toBeNull();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "1", metaKey: true, ctrlKey: true });
    expect(onPick).toHaveBeenCalledWith(PROJECTS[0]?.id);
  });
  it("lists the current Project first, then No Project, then the rest, each with its computer and folder", async () => {
    renderList();
    expect(optionNames()).toEqual(["octant", "No Project", "site", "notes"]);
    const current = screen.getByRole("option", { name: /octant/ });
    // A folder named as its Project is not said a second time.
    expect(current).toHaveTextContent("Current · Local");
    expect(current).not.toHaveTextContent("· octant");
    expect(current).toHaveAttribute("title", "/Users/ada/Code/octant");
    expect(current).not.toHaveTextContent("Enter");
    expect(screen.getByText("Select")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Search Projects" })).toHaveFocus(),
    );
  });

  it("picks the active Project with Enter and narrows the list as the person types", async () => {
    const user = userEvent.setup();
    const { onPick } = renderList();
    await user.type(screen.getByRole("combobox", { name: "Search Projects" }), "note");
    expect(optionNames()).toEqual(["notes"]);
    await user.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledWith(decodeProjectId("00000000-0000-4000-8000-000000000003"));
  });

  it("puts a name that starts with the typed letters above one that only holds them", async () => {
    const user = userEvent.setup();
    const { onPick } = renderList({
      currentProjectId: decodeProjectId("00000000-0000-4000-8000-000000000001"),
      projects: [
        project("00000000-0000-4000-8000-000000000001", "harbor", "/Users/ada/Code/harbor"),
        project("00000000-0000-4000-8000-000000000002", "My books", "/Users/ada/Code/books"),
        project("00000000-0000-4000-8000-000000000003", "Board papers", "/Users/ada/Board"),
      ],
    });
    await user.type(screen.getByRole("combobox", { name: "Search Projects" }), "bo");
    expect(optionNames()).toEqual(["Board papers", "My books", "harbor"]);
    await user.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledWith(decodeProjectId("00000000-0000-4000-8000-000000000003"));
  });

  it("picks one of the first nine Projects with its number", () => {
    const { onPick } = renderList();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search Projects" }), {
      key: "3",
      metaKey: true,
      ctrlKey: true,
    });
    expect(onPick).toHaveBeenCalledWith(decodeProjectId("00000000-0000-4000-8000-000000000003"));
  });

  it("keeps Mod+1 for its first Project, and Mod+9 from the thread jumps behind it, even with no ninth Project", () => {
    const { onPick } = renderList();
    const box = screen.getByRole("combobox", { name: "Search Projects" });

    // fireEvent answers false when the press was prevented, which is what the
    // window-level thread jumps read before they act.
    expect(fireEvent.keyDown(box, { key: "1", metaKey: true, ctrlKey: true })).toBe(false);
    expect(onPick).toHaveBeenLastCalledWith(
      decodeProjectId("00000000-0000-4000-8000-000000000002"),
    );
    onPick.mockClear();
    expect(fireEvent.keyDown(box, { key: "9", metaKey: true, ctrlKey: true })).toBe(false);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("starts a thread with no folder from No Project or Alt+Mod+N", async () => {
    const user = userEvent.setup();
    const { onPick } = renderList();
    await user.click(screen.getByRole("option", { name: /No Project/ }));
    expect(onPick).toHaveBeenCalledWith(undefined);
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search Projects" }), {
      key: "n",
      altKey: true,
      metaKey: true,
      ctrlKey: true,
    });
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenLastCalledWith(undefined);
  });

  it("names a folder only when it differs from its Project's name", () => {
    renderList({
      projects: [project("00000000-0000-4000-8000-000000000004", "Site", "/Users/ada/Code/web")],
      currentProjectId: undefined,
    });
    expect(screen.getByRole("option", { name: /Site/ })).toHaveTextContent("Local · web");
  });

  it("draws each row's shortcut as the palette's keycap", () => {
    renderList();
    const shortcut = screen
      .getByRole("option", { name: /octant/ })
      .querySelector(".command-palette__shortcut");
    expect(shortcut).toHaveTextContent(/1$/);
    expect(shortcut).toHaveAttribute("data-form", "cap");
  });

  it("says no Project matched where the rows were, offers to clear the search and drops Select", async () => {
    const user = userEvent.setup();
    renderList();
    const box = screen.getByRole("combobox", { name: "Search Projects" });
    await user.type(box, "zzzz");

    expect(screen.queryByRole("listbox", { name: "Projects" })).not.toBeInTheDocument();
    expect(screen.getByText(/^No Projects match\./)).toBeVisible();
    expect(screen.queryByText("Select")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(box).toHaveValue("");
    expect(box).toHaveFocus();
    expect(optionNames()).toEqual(["octant", "No Project", "site", "notes"]);
    expect(screen.getByText("Select")).toBeVisible();
  });

  it("offers Add project at the bottom when a handler is supplied", async () => {
    const user = userEvent.setup();
    const onAddProject = vi.fn();
    renderList({ onAddProject });
    expect(optionNames()).toEqual(["octant", "No Project", "site", "notes", "Add Project…"]);
    await user.click(screen.getByRole("option", { name: /Add Project/ }));
    expect(onAddProject).toHaveBeenCalledTimes(1);
  });

  it("offers no No Project row where the mode needs a Project", () => {
    renderList({ offersNoProject: false });
    expect(optionNames()).toEqual(["octant", "site", "notes"]);
  });

  it("closes on Escape and picks nothing", async () => {
    const user = userEvent.setup();
    const { onPick, onClose } = renderList();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("shortFolderPath", () => {
  it("folds a long folder's middle at a folder boundary and keeps a short one whole", () => {
    expect(shortFolderPath("/Users/ada/Dev/Repos/octant")).toBe("~/Dev/Repos/octant");
    expect(shortFolderPath("/Users/ada/Dev/Repos/clients/northwind/octant")).toBe("~/…/octant");
    expect(shortFolderPath("/Volumes/Data/Builds/run-1/qa/repository")).toBe(
      "/Volumes/…/repository",
    );
  });
});
