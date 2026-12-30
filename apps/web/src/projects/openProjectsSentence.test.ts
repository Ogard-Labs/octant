import type { ProjectId } from "@octant/contracts/projects";
import { describe, expect, it } from "vitest";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { openProjectsSentence } from "./openProjectsSentence";

const project = (id: string, name: string, type: "code" | "work", lifecycle = "active") =>
  ({ id: id as ProjectId, name, type, lifecycle }) as Parameters<
    typeof openProjectsSentence
  >[1][number];

const harbor = project("00000000-0000-4000-8000-000000000001", "harbor", "code");
const papers = project("00000000-0000-4000-8000-000000000002", "Board papers", "work");
const old = project("00000000-0000-4000-8000-000000000003", "Old", "code", "archived");

function reach(open: ReadonlyArray<typeof harbor>) {
  const workspace = defaultWindowWorkspace("00000000-0000-4000-8000-0000000000ff" as never);
  const contextByMode = { ...workspace.contextByMode };
  for (const { id, type } of open) contextByMode[type] = { ...contextByMode[type], projectId: id };
  return { ...workspace, contextByMode };
}

const COUNTED = "Turns, runs and questions in replies";

describe("openProjectsSentence", () => {
  it("says nothing when the window has every active Project open", () => {
    expect(
      openProjectsSentence(COUNTED, [harbor, papers, old], reach([harbor, papers])),
    ).toBeUndefined();
  });

  it("names the Projects the numbers cover when others are left out", () => {
    expect(openProjectsSentence(COUNTED, [harbor, papers], reach([harbor]))).toBe(
      "Turns, runs and questions in replies are counted for harbor only, open in this window.",
    );
  });

  it("neither names nor counts the folder of a thread with No Project", () => {
    const scratch = {
      ...project("00000000-0000-4000-8000-000000000004", "Look up the tide tables", "work"),
      origin: "scratch" as const,
    };
    expect(openProjectsSentence(COUNTED, [harbor, scratch], reach([harbor]))).toBeUndefined();
    expect(openProjectsSentence(COUNTED, [harbor, papers, scratch], reach([harbor, scratch]))).toBe(
      "Turns, runs and questions in replies are counted for harbor only, open in this window.",
    );
  });

  it("says that nothing is counted in a window with no Project open", () => {
    expect(openProjectsSentence(COUNTED, [harbor, papers], reach([]))).toMatch(
      /has no Project open/,
    );
  });
});
