import type { ProjectId } from "@octant/contracts/projects";
import { describe, expect, it } from "vitest";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { homeScopeSentence } from "./homeScope";

const project = (id: string, name: string, type: "code" | "work", lifecycle = "active") =>
  ({ id: id as ProjectId, name, type, lifecycle }) as Parameters<
    typeof homeScopeSentence
  >[0][number];

const harbor = project("00000000-0000-4000-8000-000000000001", "harbor", "code");
const papers = project("00000000-0000-4000-8000-000000000002", "Board papers", "work");
const old = project("00000000-0000-4000-8000-000000000003", "Old", "code", "archived");

function reach(open: ReadonlyArray<typeof harbor>) {
  const workspace = defaultWindowWorkspace("00000000-0000-4000-8000-0000000000ff" as never);
  const contextByMode = { ...workspace.contextByMode };
  for (const { id, type } of open) contextByMode[type] = { ...contextByMode[type], projectId: id };
  return { ...workspace, contextByMode };
}

describe("homeScopeSentence", () => {
  it("says nothing when the window has every active Project open", () => {
    expect(homeScopeSentence([harbor, papers, old], reach([harbor, papers]))).toBeUndefined();
  });

  it("names the Projects the numbers cover when others are left out", () => {
    expect(homeScopeSentence([harbor, papers], reach([harbor]))).toBe(
      "Turns, runs and questions in replies are counted for harbor only, open in this window.",
    );
  });

  it("says that nothing is counted in a window with no Project open", () => {
    expect(homeScopeSentence([harbor, papers], reach([]))).toMatch(/has no Project open/);
  });
});
