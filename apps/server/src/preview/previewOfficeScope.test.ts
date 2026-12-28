import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { decodePreviewTarget, decodePreviewSourceVersion } from "@octant/contracts/previews";
import { decodeThreadWithFolderGrant, type FolderThreadAccess } from "@octant/contracts";
import { decodeWorkArtifactId } from "@octant/contracts/work-artifacts";
import { type WorkArtifactEntry } from "../folder/workArtifactProjection";
import {
  documentTask,
  workspaceFor,
  windowId,
  now,
} from "../documents/cloudDocumentScope.test-support";
import { createOfficeScope } from "./previewOfficeScope";

it("requires the same active local folder thread and refuses Done, Plan, a running Plan turn or a rebound Project", () => {
  const { owner, work, context } = documentTask("work");
  const target = decodePreviewTarget({
    kind: "file",
    hostId: randomUUID(),
    projectId: owner.id,
    targetId: randomUUID(),
    opaqueRef: randomUUID(),
    displayName: "draft.docx",
  });
  const thread = decodeThreadWithFolderGrant({ ...work, access: "ask-first" });
  const readThread = vi.fn(() => thread);
  const runningAccess = vi.fn((): FolderThreadAccess | undefined => undefined);
  const workspace = workspaceFor(context);
  const alias = documentTask("work").owner;
  const artifacts = new Map<WorkArtifactEntry["artifactId"], WorkArtifactEntry>();
  const resolve = createOfficeScope({
    persistence: {
      readProject: (id) => (id === owner.id ? owner : alias),
      readWindowWorkspace: () => ({ workspace, aggregateVersion: workspace.version }),
      readShellSettings: () => undefined,
      readThreadWithCheckout: () => undefined,
    },
    artifacts: { snapshot: () => artifacts },
    readThread,
    effectiveCode: () => undefined,
    runningAccess,
  });
  const read = () => resolve(windowId, target, join(owner.binding.canonicalRoot, "draft.docx"));
  expect(read()).toBeDefined();
  for (const change of [
    { access: "plan" as const },
    { completionConfirmed: true },
    { markedDoneAt: thread.updatedAt },
    { bindingRevisionId: work.id },
    { projectId: randomUUID() },
  ]) {
    readThread.mockReturnValueOnce(decodeThreadWithFolderGrant({ ...thread, ...change }));
    expect(read()).toBeUndefined();
  }
  const artifactId = decodeWorkArtifactId(randomUUID());
  const recorded: WorkArtifactEntry = {
    artifactId,
    projectId: alias.id,
    hostId: target.hostId,
    displayName: target.displayName,
    relativePath: "draft.docx",
    format: "docx",
    artifactRef: "recorded",
    sequence: 1,
    lastMutation: "created",
    deleted: false,
    currentSourceVersion: decodePreviewSourceVersion({
      contentSha256: "0".repeat(64),
      byteSize: 1,
      observedAt: now,
    }),
  };
  artifacts.set(artifactId, recorded);
  expect(read()).toBeUndefined();
  artifacts.set(artifactId, { ...recorded, deleted: true });
  expect(read()).toBeDefined();
  runningAccess.mockReturnValue("plan");
  expect(read()).toBeUndefined();
});
