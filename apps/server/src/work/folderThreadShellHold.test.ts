import { decodeThreadWithFolderGrant, type ThreadWithFolderGrant } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { folderThreadStillHoldsShell } from "./folderThreadShellHold";

const now = "2026-12-08T12:00:00.000Z";
const started: ThreadWithFolderGrant = decodeThreadWithFolderGrant({
  id: "98000000-0000-4000-8000-000000000002",
  projectId: "98000000-0000-4000-8000-000000000003",
  title: "Tidy the notes",
  lifecycle: "active",
  providerInstanceId: "98000000-0000-4000-8000-000000000004",
  modelId: "model-a",
  bindingRevisionId: "98000000-0000-4000-8000-000000000005",
  workingDirectory: ".",
  access: "ask-first",
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const changed = (overrides: Record<string, unknown>): ThreadWithFolderGrant =>
  decodeThreadWithFolderGrant({ ...started, version: 2, ...overrides });

describe("a shell started for a folder thread", () => {
  it("keeps running through a rename or a model switch", () => {
    expect(folderThreadStillHoldsShell(started, changed({ title: "Tidy the old notes" }))).toBe(
      true,
    );
    expect(folderThreadStillHoldsShell(started, changed({ modelId: "model-b" }))).toBe(true);
  });

  it("ends when the thread is archived, deleted, gone or marked Done", () => {
    expect(folderThreadStillHoldsShell(started, changed({ lifecycle: "archived" }))).toBe(false);
    expect(folderThreadStillHoldsShell(started, changed({ lifecycle: "deleting" }))).toBe(false);
    expect(folderThreadStillHoldsShell(started, undefined)).toBe(false);
    expect(folderThreadStillHoldsShell(started, changed({ completionConfirmed: true }))).toBe(
      false,
    );
  });

  it("ends when the thread's level or folder changes", () => {
    expect(folderThreadStillHoldsShell(started, changed({ access: "full-access" }))).toBe(false);
    expect(folderThreadStillHoldsShell(started, changed({ workingDirectory: "notes" }))).toBe(
      false,
    );
    expect(folderThreadStillHoldsShell(started, changed({ strict: true }))).toBe(false);
  });
});
