import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { describe, expect, it } from "vitest";
import {
  coordinatorPlaceRows,
  NO_PLACES,
  placesFrom,
  placesSentence,
  samePlaces,
  toggleFolder,
  toggleProject,
} from "./coordinatorPlaces";
import { folderIdOf, projectOf, PROJECT_IDS } from "./coordinatorPlaces.test-support";

const { home, docs, site, api } = PROJECT_IDS;

describe("where a coordinator works", () => {
  it("lists the home Project first, then the other Code Projects by name", () => {
    const rows = coordinatorPlaceRows({
      home,
      places: NO_PLACES,
      projects: [
        projectOf(site, "Site"),
        projectOf(home, "Octant"),
        projectOf(docs, "Docs", { workingFolders: ["Main", "Guides"] }),
        projectOf(api, "Notes", { type: "work" }),
        projectOf("gone" as ProjectId, "Old", { lifecycle: "archived" }),
        projectOf("scratch" as ProjectId, "Scratch", { origin: "scratch" }),
      ],
    });
    expect(rows.map((row) => [row.name, row.home])).toEqual([
      ["Octant", true],
      ["Docs", false],
      ["Site", false],
    ]);
    // The main folder goes with the Project, so only the others are named.
    expect(rows[1]?.folders.map((folder) => folder.label)).toEqual(["Guides"]);
  });

  it("keeps a Project in the list that was chosen and has closed since", () => {
    const rows = coordinatorPlaceRows({
      home,
      places: { projectIds: [docs, site], folders: [] },
      projects: [
        projectOf(home, "Octant"),
        projectOf(docs, "Docs", { lifecycle: "archived" }),
        projectOf(api, "Private", { crossProjectThreadReads: "disabled" }),
      ],
    });
    expect(rows.map((row) => [row.name, row.closed])).toEqual([
      ["Octant", undefined],
      ["Docs", "Archived. No work starts here."],
      ["Private", "Keeps agents in other Projects out."],
      ["A Project this window does not show", "No work starts here while it is closed."],
    ]);
  });

  it("drops the home Project and folders without their Project when the home changes", () => {
    const places = {
      projectIds: [docs, site],
      folders: [
        { projectId: home, folderId: folderIdOf(1) },
        { projectId: docs, folderId: folderIdOf(2) },
      ],
    };
    expect(placesFrom(docs, places)).toEqual({
      projectIds: [site],
      folders: [{ projectId: docs, folderId: folderIdOf(2) }],
    });
  });

  it("takes a Project's folders out with it", () => {
    const folder = { projectId: docs, folderId: folderIdOf(1) };
    const chosen = toggleFolder(toggleProject(NO_PLACES, docs), folder);
    expect(chosen).toEqual({ projectIds: [docs], folders: [folder] });
    expect(toggleFolder(chosen, folder).folders).toEqual([]);
    expect(toggleProject(chosen, docs)).toEqual(NO_PLACES);
    expect(
      samePlaces(
        { projectIds: [docs, site], folders: [] },
        { projectIds: [site, docs], folders: [] },
      ),
    ).toBe(true);
  });

  it("says the outcome in one sentence and counts what does not fit", () => {
    const projects: ReadonlyArray<ProjectSummary> = [
      projectOf(home, "Octant"),
      projectOf(docs, "Docs"),
      projectOf(site, "Site"),
      projectOf(api, "Api"),
    ];
    const say = (projectIds: ReadonlyArray<ProjectId>, folders = 0) => {
      const places = {
        projectIds,
        folders: Array.from({ length: folders }, (_, index) => ({
          projectId: home,
          folderId: folderIdOf(index),
        })),
      };
      return placesSentence(coordinatorPlaceRows({ home, projects, places }), places);
    };
    expect(say([])).toBe("Workers may start in Octant.");
    expect(say([], 1)).toBe("Workers may start in Octant and 1 folder.");
    expect(say([docs, site])).toBe("Workers may start in Octant, Docs and Site.");
    expect(say([docs, site, api], 2)).toBe(
      "Workers may start in Octant, Api, 2 more Projects and 2 folders.",
    );
  });
});
