import { decodeThreadWithFolderGrant, type FolderTurnAuthority } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decideFolderTurnAuthority } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { folderTurnAuthorityFor, staleFolderTurnDeferral } from "./folderTurnAuthority";

const thread = decodeThreadWithFolderGrant({
  id: "84000000-0000-4000-8000-000000000001",
  projectId: "84000000-0000-4000-8000-000000000002",
  title: "Board papers",
  lifecycle: "active",
  providerInstanceId: "84000000-0000-4000-8000-000000000003",
  modelId: "model-a",
  bindingRevisionId: "84000000-0000-4000-8000-000000000004",
  workingFolderId: `folder_${"5".repeat(64)}`,
  workingDirectory: "papers/june",
  version: 1,
  createdAt: "2026-07-21T10:00:00.000Z",
  updatedAt: "2026-07-21T10:00:00.000Z",
});

const decide = (authority: FolderTurnAuthority) =>
  decideFolderTurnAuthority({
    authority,
    expectedHostId: "local",
    project: {
      type: THREAD_ROUTE.folder,
      lifecycle: "active",
      bindingHistory: [{ revisionId: String(thread.bindingRevisionId) }],
      binding: { canonicalRoot: "/papers" },
    },
    thread: {
      projectId: String(thread.projectId),
      lifecycle: thread.lifecycle,
      providerInstanceId: String(thread.providerInstanceId),
      modelId: String(thread.modelId),
      bindingRevisionId: String(thread.bindingRevisionId),
      workingDirectory: thread.workingDirectory,
      ...(thread.workingFolderId === undefined
        ? {}
        : { workingFolderId: String(thread.workingFolderId) }),
    },
  });

describe("the authority of a turn the host starts", () => {
  it("fits a thread that works in a folder of its own", () => {
    expect(decide(folderTurnAuthorityFor(thread) as FolderTurnAuthority)).toEqual({
      kind: "allow",
    });
  });

  it("calls a refusal mid-turn only while the thread is busy or has just changed", () => {
    const refusal = "The working folder changed. Reload and try again.";
    const deferral = (busy: boolean, now: { readonly version: typeof thread.version }) =>
      staleFolderTurnDeferral({ refusal, offeredTo: thread, now, busy });
    expect(deferral(true, thread)).toMatchObject({ parentRunning: true });
    expect(
      deferral(false, { version: (thread.version + 1) as typeof thread.version }),
    ).toMatchObject({ parentRunning: true });
    expect(deferral(false, thread)).toEqual({ kind: "deferred", detail: refusal });
  });
});
