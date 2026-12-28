import { describe, expect, it } from "vitest";
import { folderlessImageScopeAllowedForWindow } from "./imageScopeAuthority";

const projectId = "a1000000-0000-4000-8000-000000000001";
const otherProjectId = "a1000000-0000-4000-8000-000000000002";

const admitsOnly =
  (shown: string | null) =>
  (id: string | null): boolean =>
    String(id) === String(shown);

describe("folderlessImageScopeAllowedForWindow", () => {
  it("allows a living text thread that belongs to the window's memory Project", () => {
    expect(
      folderlessImageScopeAllowedForWindow({
        admitsFolderlessThread: admitsOnly(projectId),
        thread: { projectId, lifecycle: "active" },
      }),
    ).toBe(true);
  });

  it("allows an unscoped text thread only when the window Chat context is unscoped", () => {
    expect(
      folderlessImageScopeAllowedForWindow({
        admitsFolderlessThread: admitsOnly(null),
        thread: { lifecycle: "active" },
      }),
    ).toBe(true);
  });

  it("refuses a text thread from another Project", () => {
    expect(
      folderlessImageScopeAllowedForWindow({
        admitsFolderlessThread: admitsOnly(projectId),
        thread: { projectId: otherProjectId, lifecycle: "active" },
      }),
    ).toBe(false);
  });

  it("refuses a deleted text thread even on the matching Project", () => {
    expect(
      folderlessImageScopeAllowedForWindow({
        admitsFolderlessThread: admitsOnly(projectId),
        thread: { projectId, lifecycle: "deleted" },
      }),
    ).toBe(false);
  });

  it("refuses when the window has no Chat workspace context", () => {
    expect(
      folderlessImageScopeAllowedForWindow({
        admitsFolderlessThread: undefined,
        thread: { projectId, lifecycle: "active" },
      }),
    ).toBe(false);
  });
});
