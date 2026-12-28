import { decodeProjectWorkingFolderId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { decodeFolderTurnAuthority } from "@octant/contracts/folder-turns";
import { decideFolderTurnAuthority } from "./folderTurnPolicy";

const ids = {
  project: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  binding: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  otherBinding: "99999999-9999-4999-8999-999999999999",
  provider: "ffffffff-ffff-4fff-8fff-ffffffffffff",
} as const;

const authority = decodeFolderTurnAuthority({
  hostId: "local",
  projectId: ids.project,
  bindingRevisionId: ids.binding,
  workingDirectory: ".",
  confinementPosture: "project-root-confined",
  providerInstanceId: ids.provider,
  modelId: "gpt-5",
});

const project = {
  type: "work",
  lifecycle: "active",
  bindingHistory: [{ revisionId: ids.binding }],
  binding: { canonicalRoot: "/tmp/work-project" },
};

const thread = {
  projectId: ids.project,
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "gpt-5",
  bindingRevisionId: ids.binding,
  workingDirectory: ".",
};

describe("decideFolderTurnAuthority", () => {
  it("allows an exact host, Project, binding, working directory, and confined posture", () => {
    expect(
      decideFolderTurnAuthority({
        authority,
        expectedHostId: "local",
        project,
        thread,
      }),
    ).toEqual({ kind: "allow" });
  });

  it("requires the exact working-folder identity recorded on the task", () => {
    const selected = decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`);
    const other = decodeProjectWorkingFolderId(`folder_${"b".repeat(64)}`);
    expect(
      decideFolderTurnAuthority({
        authority: { ...authority, workingFolderId: selected },
        expectedHostId: "local",
        project,
        thread: { ...thread, workingFolderId: selected },
      }),
    ).toEqual({ kind: "allow" });
    for (const proposed of [undefined, other]) {
      expect(
        decideFolderTurnAuthority({
          authority: {
            ...authority,
            ...(proposed === undefined ? {} : { workingFolderId: proposed }),
          },
          expectedHostId: "local",
          project,
          thread: { ...thread, workingFolderId: selected },
        }),
      ).toMatchObject({ kind: "deny", category: "stale" });
    }
  });
  it("denies a mismatched host", () => {
    expect(
      decideFolderTurnAuthority({
        authority,
        expectedHostId: "other-host",
        project,
        thread,
      }),
    ).toMatchObject({ kind: "deny", category: "unauthorized" });
  });

  it("denies a stale binding revision", () => {
    expect(
      decideFolderTurnAuthority({
        authority,
        expectedHostId: "local",
        project: {
          ...project,
          bindingHistory: [{ revisionId: ids.otherBinding }],
        },
        thread,
      }),
    ).toMatchObject({ kind: "deny", category: "stale" });
  });

  it("denies a checkout Project or inactive thread without granting Code authority", () => {
    expect(
      decideFolderTurnAuthority({
        authority,
        expectedHostId: "local",
        project: { ...project, type: "code" },
        thread,
      }),
    ).toMatchObject({ kind: "deny", category: "unauthorized" });

    expect(
      decideFolderTurnAuthority({
        authority,
        expectedHostId: "local",
        project,
        thread: { ...thread, lifecycle: "archived" },
      }),
    ).toMatchObject({ kind: "deny", category: "invalid" });
  });

  it("denies a provider or working-directory drift on the thread", () => {
    expect(
      decideFolderTurnAuthority({
        authority,
        expectedHostId: "local",
        project,
        thread: { ...thread, modelId: "other-model" },
      }),
    ).toMatchObject({ kind: "deny", category: "stale" });

    expect(
      decideFolderTurnAuthority({
        authority,
        expectedHostId: "local",
        project,
        thread: { ...thread, workingDirectory: "docs" },
      }),
    ).toMatchObject({ kind: "deny", category: "stale" });
  });
});
