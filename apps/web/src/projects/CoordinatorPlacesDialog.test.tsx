// @vitest-environment jsdom
import type { CoordinatorChangeEffect } from "@octant/contracts";
import type { AggregateId } from "@octant/contracts";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoordinatorPlacesDialog, type CoordinatorPlacesPreview } from "./CoordinatorPlacesDialog";
import { NO_PLACES } from "./coordinatorPlaces";
import { folderIdOf, projectOf, PROJECT_IDS } from "./coordinatorPlaces.test-support";

const { home, docs, site, api } = PROJECT_IDS;
const CONFIRM = { name: "Change where this coordinator works?" };
const DIGEST = "a".repeat(64);
const PROJECTS = [
  projectOf(home, "Octant", { workingFolders: ["Main", "Design"] }),
  projectOf(docs, "Docs", { workingFolders: ["Main", "Guides"], firstFolder: 4 }),
  projectOf(site, "Site"),
  projectOf(api, "Private", { crossProjectThreadReads: "disabled" }),
];
const effect = (
  kind: CoordinatorChangeEffect["kind"],
  end: number,
  title?: string,
): CoordinatorChangeEffect => ({
  kind,
  projectId: docs,
  subjectId: `00000000-0000-4000-8000-0000000009${String(end)}` as AggregateId,
  ...(title === undefined ? {} : { title }),
});

afterEach(cleanup);

function open(over: Partial<Parameters<typeof CoordinatorPlacesDialog>[0]> = {}) {
  const onSave = vi.fn(async (): Promise<string | undefined> => undefined);
  const onClose = vi.fn();
  const preview = vi.fn(async (): Promise<CoordinatorPlacesPreview> => ({
    status: "ready",
    digest: DIGEST,
    effects: [],
  }));
  const view = (changed: typeof over = {}) => (
    <CoordinatorPlacesDialog
      home={home}
      onClose={onClose}
      onSave={onSave}
      places={NO_PLACES}
      preview={preview}
      projects={PROJECTS}
      thread="Backlog"
      {...over}
      {...changed}
    />
  );
  const { rerender, unmount } = render(view());
  return {
    user: userEvent.setup(),
    onSave,
    onClose,
    preview,
    change: (changed: typeof over) => rerender(view(changed)),
    unmount,
  };
}
const manyProjects = (count: number) => [
  projectOf(home, "Octant"),
  ...Array.from({ length: count - 1 }, (_, index) =>
    projectOf(
      `00000000-0000-4000-8000-0000000012${String(index + 1).padStart(2, "0")}` as typeof docs,
      `Part ${String(index + 1)}`,
    ),
  ),
];
const box = (name: RegExp | string) => screen.getByRole("checkbox", { name });

describe("Projects & folders", () => {
  it("starts with the home Project and says where the workers may start as places are ticked", async () => {
    const { user, onSave, onClose, preview } = open();
    expect(screen.getByRole("dialog", { name: "Projects & folders" })).toHaveAccessibleDescription(
      "Where Backlog may start workers.",
    );
    expect(box(/^Octant/)).toBeChecked();
    expect(box(/^Octant/)).toBeDisabled();
    expect(box(/^Private.*Keeps agents in other Projects out/)).toBeDisabled();
    expect(screen.getByText("Workers may start in Octant.")).toBeVisible();

    await user.click(box("Site"));
    await user.click(box("Design"));
    expect(screen.getByText("Workers may start in Octant, Site and 1 folder.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));
    const places = {
      projectIds: [site],
      folders: [{ projectId: home, folderId: folderIdOf(1) }],
    };
    expect(preview).toHaveBeenCalledExactlyOnceWith(places);
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ places, digest: DIGEST });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("lists a Project's folders before it is ticked, so ticking it adds and moves no row", async () => {
    const { user } = open();
    const before = screen.getAllByRole("listitem").length;
    expect(box("Guides")).toBeDisabled();
    await user.click(box("Docs"));
    expect(screen.getAllByRole("listitem")).toHaveLength(before);
    expect(box("Guides")).toBeEnabled();
    await user.click(box("Guides"));
    await user.click(box("Docs"));
    expect(box("Guides")).not.toBeChecked();
    expect(box("Guides")).toBeDisabled();
    expect(screen.getAllByRole("listitem")).toHaveLength(before);
  });

  it("works from the keyboard alone", async () => {
    const { user, onSave, onClose } = open();
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Projects & folders" })).toHaveFocus(),
    );
    await user.tab();
    expect(box("Design")).toHaveFocus();
    await user.tab();
    expect(box("Docs")).toHaveFocus();
    await user.keyboard(" ");
    await user.tab();
    expect(box("Guides")).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      places: { projectIds: [docs], folders: [] },
      digest: DIGEST,
    });
    onClose.mockClear();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes without asking the host when nothing changed", async () => {
    const { user, onSave, onClose, preview } = open({
      places: { projectIds: [docs], folders: [] },
    });
    await user.click(box("Docs"));
    await user.click(box("Docs"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(preview).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows the work a change reaches first, keeps the picks on Back and Escape, and saves what was seen", async () => {
    const preview = vi.fn(async (): Promise<CoordinatorPlacesPreview> => ({
      status: "ready",
      digest: DIGEST,
      effects: [
        effect("worker-goes-on", 11, "Rewrite the setup page"),
        effect("start-cancelled", 12),
        effect("worker-goes-on", 13, "Fix the search page"),
      ],
    }));
    const { user, onSave, onClose } = open({
      places: { projectIds: [docs, site], folders: [] },
      preview,
    });
    await user.click(box("Docs"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const confirm = await screen.findByRole("dialog", CONFIRM);
    // One dialog, with one pair of answers, and the list out of reach under it.
    expect(screen.getAllByRole("dialog")).toEqual([confirm]);
    expect(
      within(confirm)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Back", "Save changes"]);
    expect(box("Docs").closest("[inert]")).not.toBeNull();
    expect(within(confirm).getByRole("heading", { level: 2 })).toHaveFocus();
    expect(
      within(confirm)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Keep working until they finish", "Cancelled before they started"]);
    expect(
      within(confirm)
        .getAllByRole("listitem")
        .filter((item) => item.closest("[inert]") === null)
        .map((item) => item.textContent),
    ).toEqual(["Rewrite the setup page · Docs", "Fix the search page · Docs", "Work in Docs"]);
    expect(onSave).not.toHaveBeenCalled();

    for (const leave of [
      () => user.click(within(confirm).getByRole("button", { name: "Back" })),
      () => user.keyboard("{Escape}"),
    ]) {
      await leave();
      expect(screen.queryByRole("dialog", CONFIRM)).toBeNull();
      expect(screen.getByRole("heading", { name: "Projects & folders" })).toHaveFocus();
      expect(onSave).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(box("Docs")).not.toBeChecked();
      expect(box("Docs").closest("[inert]")).toBeNull();
      expect(box("Site")).toBeChecked();
      await user.click(screen.getByRole("button", { name: "Save" }));
      await screen.findByRole("dialog", CONFIRM);
    }
    await user.click(
      within(await screen.findByRole("dialog", CONFIRM)).getByRole("button", {
        name: "Save changes",
      }),
    );
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      places: { projectIds: [site], folders: [] },
      digest: DIGEST,
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("returns to the list with the picks and the reason when the host refuses", async () => {
    const stale = "What this change affects is different now. Review it again.";
    const preview = vi
      .fn<() => Promise<CoordinatorPlacesPreview>>()
      .mockResolvedValueOnce({ status: "refused", message: "A worker is starting. Try again." })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({
        status: "ready",
        digest: DIGEST,
        effects: [effect("proposal-held", 14, "Check the links")],
      });
    const { user, onClose } = open({ onSave: vi.fn(async () => stale), preview });
    await user.click(box("Docs"));
    const save = screen.getByRole("button", { name: "Save" });
    await user.click(save);
    expect(await screen.findByText("A worker is starting. Try again.")).toBeVisible();
    await user.click(save);
    expect(await screen.findByText(/This computer did not answer/)).toBeVisible();
    await user.click(save);
    await user.click(await screen.findByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(stale)).toBeVisible();
    expect(screen.queryByRole("dialog", CONFIRM)).toBeNull();
    expect(box("Docs")).toBeChecked();
    expect(onClose).not.toHaveBeenCalled();
    // The next save asks again, so nothing is saved on the refused answer.
    expect(preview).toHaveBeenCalledTimes(3);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("dialog", CONFIRM)).toBeVisible();
    expect(preview).toHaveBeenCalledTimes(4);
  });

  it("lets a closed Project be taken out and not put back", async () => {
    const { user } = open({
      places: { projectIds: [api], folders: [] },
    });
    const closed = box(/^Private/);
    expect(closed).toBeEnabled();
    await user.click(closed);
    expect(closed).not.toBeChecked();
    expect(closed).toBeDisabled();
  });

  it("stops at the most Projects one coordinator can have", () => {
    const many = Array.from({ length: 17 }, (_, index) =>
      projectOf(
        `00000000-0000-4000-8000-0000000010${String(index).padStart(2, "0")}` as typeof docs,
        `Part ${String(index).padStart(2, "0")}`,
      ),
    );
    open({
      projects: [projectOf(home, "Octant"), ...many],
      places: { projectIds: many.slice(0, 16).map((project) => project.id), folders: [] },
    });
    expect(box("Part 16")).toBeDisabled();
    expect(box("Part 15")).toBeEnabled();
    expect(screen.getByText(/the most Projects one coordinator can have/)).toBeVisible();
  });

  it("searches a long list by Project and by folder and keeps the home Project in view", async () => {
    const many = Array.from({ length: 9 }, (_, index) =>
      projectOf(
        `00000000-0000-4000-8000-0000000011${String(index).padStart(2, "0")}` as typeof docs,
        `Part ${String(index)}`,
      ),
    );
    const { user } = open({ projects: [...PROJECTS, ...many] });
    const search = screen.getByRole("searchbox", { name: "Search Projects and folders" });
    await user.type(search, "guides");
    expect(
      screen.getAllByRole("checkbox").map((item) => item.closest("label")?.textContent),
    ).toEqual(["OctantHome Project. Always part of it.", "Design", "Docs", "Guides"]);
    await user.clear(search);
    await user.type(search, "nothing here");
    expect(screen.getByRole("status")).toHaveTextContent("No other Project or folder matches.");
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("asks for the workers' level where the thread is about to coordinate", async () => {
    const { user, onSave } = open({ makes: true, preview: undefined as never });
    await user.click(screen.getByRole("combobox", { name: "Workers start at" }));
    await user.click(await screen.findByRole("option", { name: "Full access" }));
    await user.click(box("Site"));
    await user.click(screen.getByRole("button", { name: "Make coordinator" }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      places: { projectIds: [site], folders: [] },
      workerLevel: "full-access",
    });
  });

  it("holds the level still once the role is saved, and saves the places alone", () => {
    open({ makes: true, levelSaved: true });
    expect(screen.getByRole("combobox", { name: "Workers start at" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Make coordinator" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("shows what is saved now and sends nothing when the places changed elsewhere", async () => {
    const opened = { projectIds: [docs], folders: [] };
    const { user, change, onSave, onClose, preview } = open({ places: opened });
    change({ places: { projectIds: [docs, site], folders: [] } });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/The places changed elsewhere/)).toBeVisible();
    expect(box("Site")).toBeChecked();
    expect(preview).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(box("Docs"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      places: { projectIds: [site], folders: [] },
      digest: DIGEST,
    });
  });

  it("shows what is saved now when the places changed while the person read the second step", async () => {
    const { user, change, onSave } = open({
      places: { projectIds: [docs], folders: [] },
      preview: async () => ({
        status: "ready",
        digest: DIGEST,
        effects: [effect("worker-goes-on", 15)],
      }),
    });
    await user.click(box("Docs"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", CONFIRM);
    change({ places: { projectIds: [docs, site], folders: [] } });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(await screen.findByText(/The places changed elsewhere/)).toBeVisible();
    expect(box("Docs")).toBeChecked();
    expect(box("Site")).toBeChecked();
  });

  it("asks once when Save is pressed twice", async () => {
    let reply: (preview: CoordinatorPlacesPreview) => void = () => undefined;
    const preview = vi.fn(
      () => new Promise<CoordinatorPlacesPreview>((resolve) => (reply = resolve)),
    );
    const { user, onSave } = open({ preview });
    await user.click(box("Site"));
    await user.dblClick(screen.getByRole("button", { name: "Save" }));
    reply({ status: "ready", digest: DIGEST, effects: [] });
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(preview).toHaveBeenCalledOnce();
  });

  it("closes on Cancel and Escape while the computer does not answer, and saves nothing after", async () => {
    for (const leave of ["Cancel", "Escape"]) {
      let reply: (preview: CoordinatorPlacesPreview) => void = () => undefined;
      const { user, onSave, onClose, unmount } = open({
        preview: () => new Promise((resolve) => (reply = resolve)),
      });
      await user.click(box("Site"));
      await user.click(screen.getByRole("button", { name: "Save" }));
      if (leave === "Escape") await user.keyboard("{Escape}");
      else await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onClose).toHaveBeenCalledOnce();
      unmount();
      reply({ status: "ready", digest: DIGEST, effects: [] });
      await Promise.resolve();
      await Promise.resolve();
      expect(onSave).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledOnce();
    }
  });

  it("puts the focus back on Save after a refusal", async () => {
    const { user } = open({
      preview: async () => ({ status: "refused", message: "A worker is starting. Try again." }),
    });
    await user.click(box("Site"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("A worker is starting. Try again.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
  });

  it.each([
    [8, false],
    [9, true],
  ])("has a search from nine Projects: %i", (count, searched) => {
    open({ projects: manyProjects(count) });
    expect(screen.queryByRole("searchbox") !== null).toBe(searched);
  });

  it("clears the search on Escape before it closes, and keeps every tick", async () => {
    const { user, onClose } = open({ projects: manyProjects(9) });
    await user.click(box("Part 1"));
    const search = screen.getByRole("searchbox");
    await user.type(search, "Part 2");
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(box("Part 1")).toBeChecked();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("says why no more folders can be chosen", () => {
    const labels = Array.from({ length: 34 }, (_, index) => `Folder ${String(index)}`);
    const project = projectOf(home, "Octant", { workingFolders: labels });
    open({
      projects: [project],
      places: {
        projectIds: [],
        folders: Array.from({ length: 32 }, (_, index) => ({
          projectId: home,
          folderId: folderIdOf(index + 1),
        })),
      },
    });
    expect(box("Folder 33")).toBeDisabled();
    expect(screen.getByText(/That is the most folders one coordinator can have/)).toBeVisible();
  });
});
