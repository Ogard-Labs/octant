import { decodeProjectId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { windowCanOpenProject } from "./projectOpenAuthority";

const projectId = decodeProjectId("a2000000-0000-4000-8000-000000000001");
const otherProjectId = decodeProjectId("a2000000-0000-4000-8000-000000000002");
const noCodeProject = () => false;

const admitsOnly =
  (shown: string | null) =>
  (id: string): boolean =>
    String(id) === String(shown);

describe("windowCanOpenProject", () => {
  it("opens a memory Project only for a window whose Chat context is that Project", () => {
    const project = { id: projectId, type: "chat", lifecycle: "active" } as const;

    expect(
      windowCanOpenProject({
        project,
        admitsFolderlessThread: admitsOnly(projectId),
        canAccessCheckoutProject: noCodeProject,
      }),
    ).toBe(true);
    expect(
      windowCanOpenProject({
        project,
        admitsFolderlessThread: admitsOnly(otherProjectId),
        canAccessCheckoutProject: noCodeProject,
      }),
    ).toBe(false);
    expect(
      windowCanOpenProject({
        project,
        admitsFolderlessThread: admitsOnly(null),
        canAccessCheckoutProject: noCodeProject,
      }),
    ).toBe(false);
    expect(
      windowCanOpenProject({
        project,
        admitsFolderlessThread: undefined,
        canAccessCheckoutProject: noCodeProject,
      }),
      "a paired device holds no Chat context",
    ).toBe(false);
  });

  it("opens an active folder Project for any window, as its threads are, and no archived one", () => {
    expect(
      windowCanOpenProject({
        project: { id: projectId, type: "work", lifecycle: "active" },
        admitsFolderlessThread: undefined,
        canAccessCheckoutProject: noCodeProject,
      }),
    ).toBe(true);
    expect(
      windowCanOpenProject({
        project: { id: projectId, type: "work", lifecycle: "archived" },
        admitsFolderlessThread: undefined,
        canAccessCheckoutProject: noCodeProject,
      }),
    ).toBe(false);
  });

  it("opens a checkout Project only when the checkout Project access rule admits it", () => {
    const project = { id: projectId, type: "code", lifecycle: "active" } as const;
    const asked: Array<string> = [];

    expect(
      windowCanOpenProject({
        project,
        admitsFolderlessThread: admitsOnly(projectId),
        canAccessCheckoutProject: (id) => {
          asked.push(String(id));
          return false;
        },
      }),
      "a Chat context naming the same id does not open a Code Project",
    ).toBe(false);
    expect(
      windowCanOpenProject({
        project,
        admitsFolderlessThread: undefined,
        canAccessCheckoutProject: () => true,
      }),
    ).toBe(true);
    expect(asked).toEqual([String(projectId)]);
  });

  it("opens no Project the host does not hold", () => {
    expect(
      windowCanOpenProject({
        project: undefined,
        admitsFolderlessThread: admitsOnly(projectId),
        canAccessCheckoutProject: () => true,
      }),
    ).toBe(false);
  });
});
