import { randomUUID } from "node:crypto";
import { decodePreviewHostId } from "@octant/contracts/previews";
import { WorkFilePreviewRefs } from "../folder/workFilePreviewRefs";
import { expect, it } from "vitest";
import {
  decodeProject,
  decodeProviderInstanceId,
  decodeWorkArtifactMutationFrame,
  type FolderProject,
  type ThreadId,
} from "@octant/contracts";
import {
  OCTANT_HARNESS_OFF_MESSAGE,
  defaultOctantHarnessSettings,
} from "@octant/domain/octant-harness-policy";
import { approvedWorkingFolderChoices } from "../approvedWorkingFolders";
import { WorkArtifactProjection } from "../folder/workArtifactProjection";
import { workArtifactPreviewSource, workerHarnessRefusal } from "./workFiles";

const now = "2026-11-06T12:00:00.000Z";
const actor = { kind: "local-user", actorId: "11111111-1111-4111-8111-111111111111" };
function project(extraRevision: number | null = 1, bindingRevision = 1): FolderProject {
  const root = bindingRevision === 1 ? "/work" : "/relocated";
  const value = decodeProject({
    id: "22222222-2222-4222-8222-222222222222",
    type: "work",
    name: "Notes",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding: { canonicalRoot: root },
    bindingHistory: [
      {
        revisionId:
          bindingRevision === 1
            ? "33333333-3333-4333-8333-333333333333"
            : "44444444-4444-4444-8444-444444444444",
        revision: bindingRevision,
        currentBinding: { canonicalRoot: root },
        actor,
        changedAt: now,
      },
    ],
    extraFolders:
      extraRevision === null
        ? []
        : [
            {
              canonicalRoot: "/approved/notes",
              addedAt: now,
              addedBy: actor,
              addedRevision: extraRevision,
            },
          ],
  });
  if (value.type !== "work") throw new Error("Expected Work Project");
  return value;
}

it("replays an artifact's folder identity and refuses previews after its folder is removed and re-added", () => {
  const current = project();
  const folder = approvedWorkingFolderChoices(current).find((choice) => choice.kind === "extra");
  if (folder === undefined) throw new Error("Expected an approved extra folder");
  const artifactId = "55555555-5555-4555-8555-555555555555";
  const frame = decodeWorkArtifactMutationFrame({
    requestId: "66666666-6666-4666-8666-666666666666",
    projectId: current.id,
    sequence: 1,
    occurredAt: now,
    outcome: {
      kind: "created",
      artifact: {
        artifactId,
        projectId: current.id,
        format: "markdown",
        artifactRef: "opaque-note",
        displayName: "brief.md",
        directory: "drafts",
        workingFolderId: folder.id,
        createdAt: now,
      },
      version: {
        versionId: "77777777-7777-4777-8777-777777777777",
        artifactId,
        projectId: current.id,
        format: "markdown",
        sourceVersion: { contentSha256: "a".repeat(64), byteSize: 1, observedAt: now },
        createdBy: actor,
        createdAt: now,
        sequence: 1,
      },
      previewTarget: {
        targetId: "88888888-8888-4888-8888-888888888888",
        projectId: current.id,
        hostId: "99999999-9999-4999-8999-999999999999",
        kind: "artifact-version",
        opaqueRef: "opaque-note",
        displayName: "brief.md",
      },
    },
  });
  const restored = new WorkArtifactProjection();
  restored.apply(decodeWorkArtifactMutationFrame(JSON.parse(JSON.stringify(frame))));
  if (frame.outcome.kind !== "created") throw new Error("Expected creation frame");
  const entry = restored.lookup(frame.outcome.artifact.artifactId);
  if (entry === undefined) throw new Error("Expected replayed artifact");
  expect(entry.workingFolderId).toBe(folder.id);
  expect(workArtifactPreviewSource(current, entry)).toMatchObject({
    ok: true,
    folder: "/approved/notes",
    relativePath: "drafts/brief.md",
  });
  expect(workArtifactPreviewSource(project(null), entry)).toEqual({
    ok: false,
    code: "not-found",
  });
  expect(workArtifactPreviewSource(project(2), entry)).toEqual({ ok: false, code: "not-found" });
  const main = approvedWorkingFolderChoices(current).find((choice) => choice.kind === "main");
  if (main === undefined) throw new Error("Expected main folder");
  expect(workArtifactPreviewSource(project(1, 2), { ...entry, workingFolderId: main.id })).toEqual({
    ok: false,
    code: "not-found",
  });
  const { workingFolderId: _recorded, ...legacy } = entry;
  expect(workArtifactPreviewSource(current, legacy)).toMatchObject({ ok: true, folder: "/work" });
  expect(workArtifactPreviewSource(current, { ...entry, deleted: true })).toEqual({
    ok: false,
    code: "not-found",
  });
});

it("binds ordinary Work files to the listed folder addition and the complete target", () => {
  const current = project();
  const refs = new WorkFilePreviewRefs({
    hostId: decodePreviewHostId(actor.actorId),
    uuid: randomUUID,
  });
  const mint = (p: FolderProject, path: string) => ({
    ...refs.mint(p.id, path, p),
    kind: "file" as const,
    projectId: p.id,
    hostId: refs.hostId,
    displayName: "brief.docx",
  });
  const main = mint(current, "brief.docx");
  const extra = mint(current, "/approved/notes/brief.docx");
  expect(extra.targetId).not.toBe(main.targetId);
  expect(refs.resolveFile(current, main)).toMatchObject({
    folder: "/work",
    relativePath: "brief.docx",
  });
  expect(refs.resolveFile(current, extra)).toMatchObject({
    folder: "/approved/notes",
    relativePath: "brief.docx",
  });
  expect(refs.resolveFile(project(null), extra)).toBeUndefined();
  expect(refs.resolveFile(project(2), extra)).toBeUndefined();
  expect(refs.resolveFile(project(2), main)).toBeDefined();
  expect(refs.resolveFile(project(1, 2), main)).toBeUndefined();
  expect(refs.resolveFile(current, { ...extra, targetId: main.targetId })).toBeUndefined();
  expect(mint(project(2), "/approved/notes/brief.docx").opaqueRef).not.toBe(extra.opaqueRef);
});

it("refuses a spoken follow-up to a helper that Octant Harness runs, only while the harness is off", () => {
  const endpoint = decodeProviderInstanceId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  const codex = decodeProviderInstanceId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  const onEndpoint = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const onCodex = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const accountOf = (id: ThreadId) =>
    String(id) === onEndpoint
      ? { providerInstanceId: endpoint }
      : String(id) === onCodex
        ? { providerInstanceId: codex }
        : undefined;
  const refusal = (enabled: boolean, mode: "checkout" | "folder", workerId: string) =>
    workerHarnessRefusal(
      {
        readShellSettings: () => ({
          settings: { octantHarness: defaultOctantHarnessSettings(enabled) },
        }),
        // A helper is known only among the threads of its own mode.
        readThreadWithCheckout: (id) => (mode === "checkout" ? accountOf(id) : undefined),
        readProviderInstance: (id) => ({
          driverKind: id === endpoint ? "openai-compatible" : "codex",
        }),
      },
      { read: (id) => (mode === "folder" ? accountOf(id) : undefined) },
      mode,
      workerId,
    );
  for (const mode of ["checkout", "folder"] as const) {
    expect(refusal(false, mode, onEndpoint)).toBe(OCTANT_HARNESS_OFF_MESSAGE);
    expect(refusal(false, mode, onCodex)).toBeUndefined();
    expect(refusal(true, mode, onEndpoint)).toBeUndefined();
  }
});
