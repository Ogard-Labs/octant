import { THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import { describe, expect, it } from "vitest";
import { resolveGuardrail } from "@octant/domain/guardrail-policy";
import { createTaskAccessFacts } from "./taskAccessFacts";
import {
  decodeThreadWithCheckout,
  decodeContextSubjectRef,
  decodeThreadWithFolderGrant,
  decodeWindowId,
  type Project,
  type FolderThreadAccess,
} from "@octant/contracts";
import { CodeSessionAuthorityStore } from "../checkout/codeSessionAuthorityStore";
import { FolderThreadProjection } from "../folder/folderThreadProjection";
import { createTaskAccessSubjectReader } from "./taskAccessSubject";

const windowId = decodeWindowId("82000000-0000-4000-8000-000000000001");
const now = "2026-11-02T21:00:00.000Z";
const work = decodeThreadWithFolderGrant({
  id: "82000000-0000-4000-8000-000000000002",
  projectId: "82000000-0000-4000-8000-000000000020",
  title: "Draft",
  lifecycle: "active",
  providerInstanceId: "82000000-0000-4000-8000-000000000010",
  modelId: "model",
  access: "full-access",
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const code = decodeThreadWithCheckout({
  id: "82000000-0000-4000-8000-000000000003",
  projectId: work.projectId,
  bindingRevisionId: "82000000-0000-4000-8000-000000000040",
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: "82000000-0000-4000-8000-000000000041",
  title: "Code",
  lifecycle: "active",
  providerInstanceId: work.providerInstanceId,
  modelId: "model",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/read",
    remoteName: "origin",
    proposedBaseRepository: "owner/repo",
    proposedBaseBranch: "main",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const subjectOf = (mode: "work" | "code") =>
  decodeContextSubjectRef({
    aggregateType: THREAD_STREAM_BY_ROUTE[mode],
    aggregateId: mode === "work" ? work.id : code.id,
  });

function fixture() {
  const projection = new FolderThreadProjection();
  projection.apply({ kind: "thread-created", thread: work });
  const session = new CodeSessionAuthorityStore();
  let codeRecord = code;
  let codeDefault: "approval-gated" | "full-access" = "approval-gated";
  let running: FolderThreadAccess | undefined;
  let active = true;
  let allowed = true;
  let plan = false;
  let project: object = { type: "work", defaultPermissionMode: "auto" };
  const read = createTaskAccessSubjectReader({
    code: () => codeRecord,
    work: (id) => projection.read(id),
    project: (id) =>
      id === work.projectId
        ? ({
            id,
            ...project,
            lifecycle: active ? "active" : "archived",
          } as unknown as Project)
        : undefined,
    checkoutSettings: () => ({ defaultExecutionPolicy: codeDefault }),
    folderSettings: () => ({
      defaultAccess: codeDefault === "full-access" ? "full-access" : "ask-first",
    }),
    canAccessCheckoutProject: () => allowed,
    session,
    activeCode: (thread) => (plan ? { ...thread, executionPolicy: "plan" } : thread),
    runningWork: () => running,
    tainted: () => true,
  });
  return {
    read: (mode: "work" | "code") => read(subjectOf(mode), windowId),
    reader: read,
    completeCode: () => {
      codeRecord = decodeThreadWithCheckout({ ...code, completedAt: now });
    },
    projection,
    session,
    setRunning: (value: FolderThreadAccess | undefined) => {
      running = value;
    },
    setProject: (value: object, personDefault: "approval-gated" | "full-access") => {
      project = value;
      codeDefault = personDefault;
    },
    retireProject: () => {
      active = false;
    },
    revokeCode: () => {
      allowed = false;
    },
    plan: () => {
      plan = true;
    },
  };
}

describe("task access reads its owning live sources", () => {
  it("reports actual Code completedAt as Done with no effective executable level", () => {
    const f = fixture();
    f.completeCode();
    const snapshot = createTaskAccessFacts({
      subject: f.reader,
      instance: () => undefined,
      observed: () => undefined,
      reviewer: (_id, access) => ({
        resolution: resolveGuardrail({
          access,
          capabilities: { providerReview: false, providerSandbox: false },
        }),
        modelUnavailable: false,
      }),
      clock: () => now,
    })(subjectOf("code"), windowId);
    expect(snapshot?.standing).toBe("completed");
    expect(snapshot?.effectiveMode).toBeUndefined();
    expect(snapshot?.limitations).toContainEqual(
      expect.objectContaining({
        kind: "unavailable",
        message: expect.stringContaining("marked Done"),
      }),
    );
  });

  it("names the Project as where the default comes from when its highest level holds the person's own", () => {
    const f = fixture();
    for (const type of ["work", "code"] as const) {
      f.setProject({ type, accessLimit: "no-full-access" }, "full-access");
      expect(f.read(type)?.default).toEqual({ mode: "ask-first", scope: "project" });
      f.setProject({ type, accessLimit: "no-full-access" }, "approval-gated");
      expect(f.read(type)?.default).toEqual({ mode: "ask-first", scope: "global" });
    }
  });

  it("reads a real Work projection and running routine/turn ceiling instead of stored Full access", () => {
    const f = fixture();
    f.setRunning("ask-first");
    expect(f.read("work")).toMatchObject({
      selected: { executionPolicy: "full-access" },
      effective: { executionPolicy: "approval-gated", autoApprove: false },
      default: { mode: "auto", scope: "project" },
      standing: "active",
    });
    f.setRunning(undefined);
    expect(f.read("work")?.effective?.executionPolicy).toBe("full-access");
  });
  it("re-reads a moved or inactive folder Project instead of reusing its prior binding", () => {
    const f = fixture();
    expect(f.read("work")).toBeDefined();
    f.retireProject();
    expect(f.read("work")).toBeUndefined();
    const other = fixture();
    other.projection.apply({
      kind: "thread-updated",
      thread: decodeThreadWithFolderGrant({
        ...work,
        projectId: "82000000-0000-4000-8000-000000000021",
        version: 2,
      }),
    });
    expect(other.read("work")).toBeUndefined();
  });
  it("reports Done and archived Work standing from the actual projection", () => {
    const f = fixture();
    f.projection.apply({
      kind: "thread-updated",
      thread: decodeThreadWithFolderGrant({ ...work, completionConfirmed: true, version: 2 }),
    });
    expect(f.read("work")?.standing).toBe("completed");
    f.projection.apply({
      kind: "thread-updated",
      thread: decodeThreadWithFolderGrant({ ...work, lifecycle: "archived", version: 3 }),
    });
    expect(f.read("work")?.standing).toBe("inactive");
  });
  it("uses real Code session authority and then the running Plan overlay; neither is a new grant", () => {
    const f = fixture();
    f.session.grantFullAccess(windowId, code.id);
    expect(f.read("code")?.effective?.executionPolicy).toBe("full-access");
    f.plan();
    expect(f.read("code")?.effective?.executionPolicy).toBe("plan");
    f.session.revokeWindow(windowId);
    expect(f.read("code")?.selected.executionPolicy).toBe("approval-gated");
  });
  it("refuses Code facts when the existing current Project predicate refuses", () => {
    const f = fixture();
    f.revokeCode();
    expect(f.read("code")).toBeUndefined();
  });
});
