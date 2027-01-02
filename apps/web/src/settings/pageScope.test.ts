import { describe, expect, it } from "vitest";
import { octantSettingsRegistry } from "./octantSettingsRegistry";
import { settingsPageScope } from "./pageScope";
import { settingId, type SettingsScope } from "./registry";

type Row = readonly [label: string, scope: SettingsScope, id?: string, partOf?: string];

const base = octantSettingsRegistry.sections[0];
const page = (scope: SettingsScope, rows: ReadonlyArray<Row>) => {
  if (base === undefined) throw new Error("the registry has no page");
  return settingsPageScope({
    ...base,
    scope,
    settings: rows.map(([label, row, id, partOf], index) => ({
      id: settingId(id ?? `row-${String(index)}`),
      label,
      scope: row,
      keywords: "",
      ...(partOf === undefined ? {} : { partOf: settingId(partOf) }),
    })),
  });
};

describe("settingsPageScope", () => {
  it("says nothing on a page whose rows all apply to one place", () => {
    expect(
      page("app", [
        ["Stream replies", "app"],
        ["In Chat", "mode"],
      ]),
    ).toEqual({ scope: "app" });
    expect(page("host", [["Backup", "host"]])).toEqual({ scope: "host" });
    expect(page("mode", [["In Chat", "mode"]])).toEqual({ scope: "mode" });
  });

  it("names the rows that differ from the rest, once for the whole page", () => {
    expect(
      page("app", [
        ["Name", "app"],
        ["Color", "app"],
        ["Default folder", "host"],
      ]),
    ).toEqual({
      scope: "app",
      line: "Applies to this app, except Default folder, which applies to this computer.",
    });
    expect(
      page("app", [
        ["Export", "host"],
        ["Backup", "host"],
        ["Tool-call records", "host"],
        ["Data folder", "app"],
        ["Theme", "app"],
      ]).line,
    ).toBe("Applies to this computer, except Data folder and Theme, which apply to this app.");
  });

  it("counts the rest when more than three rows differ", () => {
    const five = ["One", "Two", "Three", "Four", "Five"].map((label): Row => [label, "host"]);
    const six = ["a", "b", "c", "d", "e", "f"].map((label): Row => [label, "app"]);
    expect(page("app", [...five, ...six]).line).toBe(
      "Applies to this app, except One, Two and 3 more, which apply to this computer.",
    );
  });

  it("names a section whose rows all differ once, by its heading", () => {
    const orchestration = octantSettingsRegistry.sections.find(
      (entry) => entry.id === "orchestration",
    );
    if (orchestration === undefined) throw new Error("the registry has no orchestration page");
    expect(settingsPageScope(orchestration)).toEqual({
      scope: "host",
      line: "Applies to this computer, except Agents and Coordinator playbooks, which apply to this app.",
    });
    // With one of its rows on the other side the heading would say too much.
    expect(
      page("host", [
        ["Steps per playbook", "app", "playbook-steps"],
        ["Playbooks per Project", "app", "playbook-count"],
        ["Step result size", "host", "playbook-result-bytes"],
        ["Backup", "host"],
        ["Sync", "host"],
      ]).line,
    ).toBe(
      "Applies to this computer, except Steps per playbook and Playbooks per Project, which apply to this app.",
    );
  });

  it("leaves out rows that keep no choice and rows that belong to another row", () => {
    expect(
      page("host", [
        ["Backup", "host"],
        ["Sync", "host", "sync"],
        ["Window size and position", "app", "reset-window-bounds"],
      ]),
    ).toEqual({ scope: "host" });
    expect(
      page("host", [
        ["Sync", "host", "sync"],
        ["Backup", "host"],
        ["Sync folder", "app", "sync-folder", "sync"],
      ]),
    ).toEqual({ scope: "host" });
  });

  it("names no row that a window may not draw", () => {
    const said = (id: string) => {
      const section = octantSettingsRegistry.sections.find((entry) => entry.id === id);
      if (section === undefined) throw new Error(`the registry has no ${id} page`);
      return settingsPageScope(section);
    };
    expect(said("voice")).toEqual({ scope: "app" });
    expect(said("remote-access")).toEqual({ scope: "host" });
    // The list of worktrees that cleanup removed is there only once one was.
    expect(said("worktrees").line).toBe(
      "Applies to this app, except Worktree location, Worktrees kept after archiving and Worktrees on this computer, which apply to this computer.",
    );
  });

  it("names only rows the settings pages have", () => {
    const ids = new Set(
      octantSettingsRegistry.sections.flatMap((section) => section.settings.map(({ id }) => id)),
    );
    for (const id of [
      "reset-window-bounds",
      "providers-computer",
      "harness-computer",
      "browser-computer-address",
      "paired-host-updates-select",
      "cleaned-up-worktrees",
      "desktop-local-environment",
      "image-profile-full-access",
      "placement-enabled",
      "video-profile-full-access",
    ]) {
      expect(ids).toContain(id);
    }
  });
});
