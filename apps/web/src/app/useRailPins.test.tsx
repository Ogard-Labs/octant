import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useRailPins } from "./useRailPins";

const project = (id: string, type: ProjectSummary["type"], lifecycle = "active") =>
  ({ id, name: id, type, lifecycle }) as unknown as ProjectSummary;

describe("useRailPins", () => {
  it("offers a pin only to Projects the rail can draw, and draws the pins in their own order", () => {
    const { result } = renderHook(() =>
      useRailPins({
        settings: {
          textThreadsEnabled: true,
          folderThreadsEnabled: false,
          sidebarPinnedProjects: ["chat", "work", "gone", "code"] as unknown as ProjectId[],
        },
        allProjects: [
          project("code", "code"),
          project("chat", "chat"),
          project("work", "work"),
          project("old", "code", "archived"),
        ],
        projectStatus: "ready",
        save: vi.fn(),
      }),
    );
    expect(result.current.projects.map((entry) => entry.id)).toEqual(["chat", "code"]);
    expect([...result.current.pinnedIds]).toEqual(["chat", "code"]);
    expect([...result.current.pinnableIds]).toEqual(["code", "chat"]);
  });
});
