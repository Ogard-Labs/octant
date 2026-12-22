import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { Schema } from "effect";
import {
  decodeWorkArtifactId,
  decodeWorkMutationRequestId,
  type WorkMutationRequest,
} from "@octant/contracts/work-artifacts";
import { EventActor } from "@octant/contracts/events";
import { decodeProjectId, decodeProjectWorkingFolderId } from "@octant/contracts";
import { decodeContentSha256, decodePreviewHostId } from "@octant/contracts/previews";
import { WorkResolutionService, type WorkRootBinding } from "./workResolutionService";
import { WorkArtifactProjection } from "./workArtifactProjection";
import { WorkMutationService, type WorkMutationEventStorePort } from "./workMutationService";
import { liveWorkFilesystem, type WorkFilesystemPort } from "./workFilesystemPort";
import { workFilesystemFixture, type WorkFilesystemFixture } from "./workFilesystemFixture";
import { MAX_WORK_INPUT_BYTES } from "./workBudget";
import { getWorkFormatAdapter } from "./workFormatAdapter";
import { readWorkZip, writeWorkZip } from "./workZipPort";

const ids = {
  artifact: decodeWorkArtifactId("11111111-1111-4111-8111-111111111111"),
  request: decodeWorkMutationRequestId("33333333-3333-4333-8333-333333333333"),
  project: decodeProjectId("44444444-4444-4444-8444-444444444444"),
  host: decodePreviewHostId("55555555-5555-4555-8555-555555555555"),
  actor: "66666666-6666-4666-8666-666666666666",
} as const;

const actor = Schema.decodeUnknownSync(EventActor)({ kind: "local-user", actorId: ids.actor });

const availableBinding: WorkRootBinding = {
  canonicalRoot: "/work",
  knownCanonicalRoot: "/work",
  availability: "available",
  bindingSuperseded: false,
};

function createService(
  filesystem: WorkFilesystemPort = workFilesystemFixture(),
  options: {
    readonly append?: WorkMutationEventStorePort["append"];
  } = {},
) {
  const resolution = new WorkResolutionService(filesystem);
  const projection = new WorkArtifactProjection();
  let counter = 0;
  const uuid = () => {
    counter += 1;
    const suffix = counter.toString(16).padStart(12, "0");
    return `aaaaaaaa-aaaa-4aaa-8aaa-${suffix}`;
  };
  const clock = () => "2026-07-22T08:00:00.000Z";
  const eventStore: WorkMutationEventStorePort = {
    append: options.append ?? ((input) => input.frame),
    replay: () => ({ status: "ok" as const, frames: [], nextCursor: 0 }),
  };
  const service = new WorkMutationService({
    filesystem,
    resolution,
    projection,
    eventStore,
    uuid,
    clock,
    actor,
    hostId: ids.host,
  });
  return { service, projection };
}

const fullContext = {
  binding: availableBinding,
  posture: "full" as const,
  approved: true,
};

describe("WorkMutationService", () => {
  it.each([
    {
      format: "docx",
      content: "Annual report",
      part: "word/document.xml",
      plain: "Annual report",
      rich: "Annual </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>report",
    },
    {
      format: "xlsx",
      content: "Total,42",
      part: "xl/worksheets/sheet1.xml",
      plain: '<c r="B1" t="inlineStr"><is><t>42</t></is></c>',
      rich: '<c r="B1"><f>SUM(19,23)</f><v>42</v></c>',
    },
    {
      format: "pptx",
      content: "# Results\n- Sales",
      part: "ppt/slides/slide1.xml",
      plain: "</p:sld>",
      rich: '<p:transition spd="slow"><p:fade/></p:transition></p:sld>',
    },
  ] as const)(
    "refuses a rich $format revision before writing but keeps lossless operations",
    async ({ format, content, part, plain, rich }) => {
      const root = await realpath(await mkdtemp(join(tmpdir(), "octant-work-office-")));
      onTestFinished(() => rm(root, { recursive: true, force: true }));
      const context = {
        ...fullContext,
        binding: { ...availableBinding, canonicalRoot: root, knownCanonicalRoot: root },
      };
      const append = vi.fn<WorkMutationEventStorePort["append"]>(({ frame }) => frame);
      const openWriteFile = vi.fn(liveWorkFilesystem.openWriteFile);
      const { service, projection } = createService(
        { ...liveWorkFilesystem, openWriteFile },
        { append },
      );
      const displayName = `report.${format}`;
      const path = join(root, displayName);
      const request = { requestId: ids.request, projectId: ids.project };
      const { outcome } = await service.mutate(
        { kind: "create-artifact", ...request, format, displayName, content },
        context,
      );
      if (outcome.kind !== "created") throw new Error("create failed");
      const entries = readWorkZip(await readFile(path));
      const xml = new TextDecoder().decode(entries.get(part));
      expect(xml).toContain(plain);
      entries.set(part, new TextEncoder().encode(xml.replace(plain, rich)));
      const original = writeWorkZip(Array.from(entries, ([name, data]) => ({ name, data })));
      expect(getWorkFormatAdapter(format)?.decode(original)).toBe(content);
      await writeFile(path, original);

      const { artifactId } = outcome.artifact;
      const current = { ...request, artifactId, expectedArtifactVersion: 1 };
      const revision = {
        kind: "revise-artifact",
        ...current,
        content: "Revised",
        confirmed: true,
      } as const;
      append.mockClear();
      expect((await service.mutate(revision, context)).outcome.kind).toBe("stale");

      // Replay the rich package as the known version so a fresh revision
      // reaches the preservation check with the right hash.
      const { observedAt } = outcome.version.sourceVersion;
      const sourceVersion = {
        observedAt,
        byteSize: original.byteLength,
        contentSha256: decodeContentSha256(createHash("sha256").update(original).digest("hex")),
      };
      projection.apply({
        ...request,
        sequence: 1,
        occurredAt: observedAt,
        outcome: { ...outcome, version: { ...outcome.version, sourceVersion } },
      });
      const revised = await service.mutate(revision, context);
      expect(revised.outcome).toEqual({
        kind: "unsupported",
        artifactId,
        format,
        canOpenExternally: true,
      });
      expect(openWriteFile).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
      expect(projection.lookup(artifactId)?.sequence).toBe(1);
      expect((await readFile(path)).equals(original)).toBe(true);

      const newName = `renamed.${format}`;
      const renamed = await service.mutate(
        { kind: "rename-artifact", ...current, displayName: newName },
        context,
      );
      expect(renamed.outcome.kind).toBe("revised");
      const renamedPath = join(root, newName);
      expect((await readFile(renamedPath)).equals(original)).toBe(true);
      // PPTX offers a byte-preserving export, but no same-format transform.
      const next = { ...current, expectedArtifactVersion: 2 };
      const identity: WorkMutationRequest =
        format === "pptx"
          ? { kind: "export-artifact", ...next, exportFormat: format }
          : { kind: "transform-artifact", ...next, targetFormat: format };
      append.mockImplementationOnce(() => {
        throw new Error("Journal unavailable");
      });
      expect((await service.mutate(identity, context)).outcome.kind).toBe("failed");
      expect(openWriteFile).not.toHaveBeenCalled();
      const copy = await service.mutate(identity, context);
      expect(copy.outcome.kind).toBe(format === "pptx" ? "exported" : "revised");
      expect((await readFile(renamedPath)).equals(original)).toBe(true);
      expect(openWriteFile).not.toHaveBeenCalled();
    },
  );

  it.each([
    { format: "docx", content: "Invalid XML character \u0000" },
    { format: "xlsx", content: "Invalid XML character \u000b" },
    { format: "pptx", content: "# Slide\n---\n".repeat(1_000) },
  ] as const)(
    "keeps the original $format when a proposed package cannot be read safely",
    async ({ format, content }) => {
      const filesystem = workFilesystemFixture();
      const { service } = createService(filesystem);
      const displayName = `report.${format}`;
      const request = { requestId: ids.request, projectId: ids.project };
      const { outcome } = await service.mutate(
        { kind: "create-artifact", ...request, format, displayName, content: "Original" },
        fullContext,
      );
      if (outcome.kind !== "created") throw new Error("create failed");
      const path = `/work/${displayName}`;
      const original = await filesystem.readFile(path);
      const revised = await service.mutate(
        {
          kind: "revise-artifact",
          ...request,
          artifactId: outcome.artifact.artifactId,
          content,
          expectedArtifactVersion: 1,
        },
        fullContext,
      );
      expect(revised.outcome.kind).toBe("unsupported");
      expect(await filesystem.readFile(path)).toEqual(original);
    },
  );

  it("creates a markdown artifact and returns a created reply with a preview target", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("created");
    if (reply.outcome.kind !== "created") return;
    expect(reply.outcome.artifact.displayName).toBe("notes.md");
    expect(reply.outcome.previewTarget.kind).toBe("artifact-version");
    expect(reply.outcome.previewTarget.projectId).toBe(ids.project);
    expect(reply.outcome.version.sequence).toBe(1);
  });

  it("records the folder identity and refuses a re-added folder with the same path", async () => {
    const filesystem = workFilesystemFixture("/approved/notes");
    const { service, projection } = createService(filesystem);
    const original = decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`);
    const replacement = decodeProjectWorkingFolderId(`folder_${"b".repeat(64)}`);
    const context = {
      ...fullContext,
      binding: {
        ...availableBinding,
        canonicalRoot: "/approved/notes",
        knownCanonicalRoot: "/approved/notes",
      },
      workingFolderId: original,
    };
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "brief.md",
        content: "# Original",
      },
      context,
    );
    if (created.outcome.kind !== "created") throw new Error("Expected an artifact");
    expect(created.outcome.artifact.workingFolderId).toBe(original);
    expect(projection.lookup(created.outcome.artifact.artifactId)?.workingFolderId).toBe(original);
    const reply = await service.mutate(
      {
        kind: "revise-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        expectedArtifactVersion: 1,
        content: "# Replacement",
      },
      { ...context, workingFolderId: replacement },
    );
    expect(reply.outcome.kind).toBe("unauthorized");
    expect(new TextDecoder().decode(filesystem.readBytes("/approved/notes/brief.md"))).toBe(
      "# Original",
    );
  });

  it("refuses a folder revoked while its path is being resolved before creating bytes", async () => {
    const filesystem = workFilesystemFixture();
    let current = true;
    const { service } = createService({
      ...filesystem,
      realpath: async (path) => {
        const root = await filesystem.realpath(path);
        current = false;
        return root;
      },
    });
    const result = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "brief.md",
        content: "# Kept private",
      },
      { ...fullContext, isCurrent: () => current },
    );
    expect(result.outcome.kind).toBe("unauthorized");
    expect(filesystem.readBytes("/work/brief.md")).toBeUndefined();
  });

  it("creates an artifact in the folder the host names, and in the root when none is named", async () => {
    const filesystem = workFilesystemFixture();
    const { service } = createService(filesystem);
    const request = (displayName: string) =>
      ({
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName,
        content: "# Hello",
      }) satisfies WorkMutationRequest;

    const placed = await service.mutate(request("brief.md"), {
      ...fullContext,
      directory: "research/brief",
    });
    const rooted = await service.mutate(request("root.md"), fullContext);

    expect(placed.outcome.kind).toBe("created");
    expect(filesystem.readBytes("/work/research/brief/brief.md")).toBeDefined();
    expect(rooted.outcome.kind).toBe("created");
    expect(filesystem.readBytes("/work/root.md")).toBeDefined();
  });

  it("keeps revising, renaming and exporting an artifact in the folder it was created in", async () => {
    const filesystem = workFilesystemFixture();
    const { service, projection } = createService(filesystem);
    const workingFolderId = decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`);
    const context = { ...fullContext, workingFolderId };
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "docx",
        displayName: "brief.docx",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      { ...context, directory: "research/brief" },
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    const artifactId = created.outcome.artifact.artifactId;

    const revised = await service.mutate(
      {
        kind: "revise-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId,
        content: "# Updated",
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      context,
    );
    expect(revised.outcome.kind).toBe("revised");
    expect(filesystem.readBytes("/work/research/brief/brief.docx")).toBeDefined();
    expect(filesystem.readBytes("/work/brief.docx")).toBeUndefined();

    const renamed = await service.mutate(
      {
        kind: "rename-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId,
        displayName: "final.docx",
        expectedArtifactVersion: 2,
      } satisfies WorkMutationRequest,
      context,
    );
    expect(renamed.outcome.kind).toBe("revised");
    expect(filesystem.readBytes("/work/research/brief/final.docx")).toBeDefined();
    expect(filesystem.readBytes("/work/final.docx")).toBeUndefined();
    const transformed = await service.mutate(
      {
        kind: "transform-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId,
        targetFormat: "markdown",
        expectedArtifactVersion: 3,
      },
      context,
    );
    expect(transformed.outcome.kind).toBe("revised");
    if (transformed.outcome.kind !== "revised") throw new Error("Expected converted artifact");
    expect(transformed.outcome.artifact.workingFolderId).toBe(workingFolderId);
    expect(
      new TextDecoder().decode(filesystem.readBytes("/work/research/brief/final.md")),
    ).toContain("Updated");
    const exported = await service.mutate(
      {
        kind: "export-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId,
        exportFormat: "markdown",
        expectedArtifactVersion: 4,
      },
      context,
    );
    expect(exported.outcome.kind).toBe("exported");
    expect(projection.lookup(artifactId)?.workingFolderId).toBe(workingFolderId);
  });

  it("uses production-registered format adapters for document creation", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "docx",
        displayName: "report.docx",
        content: "binary",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("created");
    if (reply.outcome.kind !== "created") return;
    expect(reply.outcome.artifact.format).toBe("docx");
  });

  it("revises an existing artifact and increments the version sequence", async () => {
    const { service } = createService();
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    const reply = await service.mutate(
      {
        kind: "revise-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        content: "# Updated",
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("revised");
    if (reply.outcome.kind !== "revised") return;
    expect(reply.outcome.version.sequence).toBe(2);
  });

  it("fails closed as stale on an optimistic concurrency mismatch", async () => {
    const { service } = createService();
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    const reply = await service.mutate(
      {
        kind: "revise-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        content: "# Stale",
        expectedArtifactVersion: 99,
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("stale");
  });

  it("fails closed as unauthorized when the root has been revoked", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      { ...fullContext, binding: { ...availableBinding, availability: "unavailable" } },
    );
    expect(reply.outcome.kind).toBe("unauthorized");
  });

  it("fails closed as unauthorized when the root has moved", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      { ...fullContext, binding: { ...availableBinding, canonicalRoot: "/work-moved" } },
    );
    expect(reply.outcome.kind).toBe("unauthorized");
  });

  it("fails closed as unauthorized on a traversal display name", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "../secret.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("unauthorized");
  });

  it("fails closed as oversize when the input content exceeds the budget", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "big.md",
        content: "x".repeat(20 * 1024 * 1024),
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("failed");
    if (reply.outcome.kind !== "failed") return;
    expect(reply.outcome.reason).toBe("oversize");
  });

  it("does not leave an unjournaled file when the artifact event cannot append", async () => {
    const filesystem = workFilesystemFixture();
    const { service, projection } = createService(filesystem, {
      append: () => {
        throw new Error("Work mutation journal is unavailable.");
      },
    });
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("failed");
    if (reply.outcome.kind !== "failed") return;
    expect(reply.outcome.reason).toBe("write-failed");
    expect(filesystem.readBytes("/work/notes.md")).toBeUndefined();
    expect(projection.snapshot().size).toBe(0);
  });

  it("does not leave unjournaled revision bytes when the artifact event cannot append", async () => {
    const filesystem = workFilesystemFixture();
    let failAppend = false;
    const { service } = createService(filesystem, {
      append: (input) => {
        if (failAppend) throw new Error("Work mutation journal is unavailable.");
        return input.frame;
      },
    });
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    failAppend = true;
    const reply = await service.mutate(
      {
        kind: "revise-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        content: "# Revised",
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("failed");
    if (reply.outcome.kind !== "failed") return;
    expect(reply.outcome.reason).toBe("write-failed");
    expect(new TextDecoder().decode(filesystem.readBytes("/work/notes.md"))).toBe("# Hello");
  });

  it("requires approval for a destructive delete and fails closed when not approved", async () => {
    const { service } = createService();
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    const reply = await service.mutate(
      {
        kind: "delete-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      { ...fullContext, approved: false },
    );
    expect(reply.outcome.kind).toBe("unauthorized");
  });

  it("deletes an artifact when the destructive change is approved", async () => {
    const { service } = createService();
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    const reply = await service.mutate(
      {
        kind: "delete-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      { ...fullContext, approved: true },
    );
    expect(reply.outcome.kind).toBe("deleted");
    if (reply.outcome.kind !== "deleted") return;
    expect(reply.outcome.artifactId).toBe(created.outcome.artifact.artifactId);
  });

  it("returns interrupted when the abort signal is already aborted", async () => {
    const { service } = createService();
    const controller = new AbortController();
    controller.abort();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      { ...fullContext, signal: controller.signal },
    );
    expect(reply.outcome.kind).toBe("interrupted");
  });

  it("never leaks a host path into the reply outcome", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    const serialized = JSON.stringify(reply);
    expect(serialized).not.toContain("/work");
    expect(serialized).not.toContain("/Users");
  });

  it("renames an artifact and updates the display name", async () => {
    const { service } = createService();
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    const reply = await service.mutate(
      {
        kind: "rename-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        displayName: "renamed.md",
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("revised");
    if (reply.outcome.kind !== "revised") return;
    expect(reply.outcome.artifact.displayName).toBe("renamed.md");
    expect(reply.outcome.version.sequence).toBe(2);
  });

  it("versions an artifact as a snapshot revision", async () => {
    const { service } = createService();
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    const reply = await service.mutate(
      {
        kind: "version-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("revised");
    if (reply.outcome.kind !== "revised") return;
    expect(reply.outcome.version.sequence).toBe(2);
  });

  it("exports an artifact as an in-app-version handoff for the same format", async () => {
    const { service } = createService();
    const created = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      fullContext,
    );
    if (created.outcome.kind !== "created") throw new Error("create failed");
    const reply = await service.mutate(
      {
        kind: "export-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: created.outcome.artifact.artifactId,
        exportFormat: "markdown",
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("exported");
    if (reply.outcome.kind !== "exported") return;
    expect(reply.outcome.handoff.handoffKind).toBe("in-app-version");
  });

  it("fails closed as unauthorized for an unknown artifact id on revise", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "revise-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: ids.artifact,
        content: "# Hello",
        expectedArtifactVersion: 1,
      } satisfies WorkMutationRequest,
      fullContext,
    );
    expect(reply.outcome.kind).toBe("unauthorized");
  });

  it("requires approval for every side effect in approval-gated posture", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      { ...fullContext, posture: "approval-gated", approved: false },
    );
    expect(reply.outcome.kind).toBe("unauthorized");
  });

  it("creates an artifact in approval-gated posture when approved", async () => {
    const { service } = createService();
    const reply = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "# Hello",
      } satisfies WorkMutationRequest,
      { ...fullContext, posture: "approval-gated", approved: true },
    );
    expect(reply.outcome.kind).toBe("created");
  });

  describe("a source swapped while the mutation was deciding whether it may run", () => {
    /**
     * A mutation resolves the artifact, evaluates authority, and only then
     * reads. That evaluation is the window: a process inside the Project can
     * change what the resolved name means while it runs. The race is armed on
     * the second `openFile` because resolution's own read is the first.
     */
    function racingFixture(swap: (fixture: WorkFilesystemFixture) => void) {
      const fixture = workFilesystemFixture();
      let opens = 0;
      const racing: WorkFilesystemPort = {
        ...fixture,
        openFile: async (path) => {
          opens += 1;
          if (opens === 2) swap(fixture);
          return fixture.openFile(path);
        },
      };
      return { fixture, racing };
    }

    async function createdNotes(service: ReturnType<typeof createService>["service"]) {
      const created = await service.mutate(
        {
          kind: "create-artifact",
          requestId: ids.request,
          projectId: ids.project,
          format: "markdown",
          displayName: "notes.md",
          content: "# Hello",
        } satisfies WorkMutationRequest,
        fullContext,
      );
      if (created.outcome.kind !== "created") throw new Error("create failed");
      return created.outcome.artifact.artifactId;
    }

    it("refuses to version an artifact swapped for an escaping symlink", async () => {
      const { fixture, racing } = racingFixture((fs) => {
        fs.putFile("/outside/secret.md", new TextEncoder().encode("host credentials"));
        fs.putSymlink("/work/notes.md", "/outside/secret.md");
      });
      const { service } = createService(racing);
      const artifactId = await createdNotes(service);

      const reply = await service.mutate(
        {
          kind: "version-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId,
          expectedArtifactVersion: 1,
        } satisfies WorkMutationRequest,
        fullContext,
      );

      expect(reply.outcome.kind).toBe("failed");
      if (reply.outcome.kind !== "failed") return;
      expect(reply.outcome.reason).toBe("read-failed");
      // The recorded version must never describe bytes from outside the root.
      expect(fixture.readBytes("/outside/secret.md")).toBeDefined();
    });

    it("refuses to version an artifact swapped for a different object", async () => {
      // Same length as the artifact it replaces, so only its identity betrays it.
      const { racing } = racingFixture((fs) => {
        fs.putFile("/work/notes.md", new TextEncoder().encode("# Hello"));
      });
      const { service } = createService(racing);
      const artifactId = await createdNotes(service);

      const reply = await service.mutate(
        {
          kind: "version-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId,
          expectedArtifactVersion: 1,
        } satisfies WorkMutationRequest,
        fullContext,
      );

      expect(reply.outcome.kind).toBe("failed");
      if (reply.outcome.kind !== "failed") return;
      expect(reply.outcome.reason).toBe("read-failed");
    });

    it("refuses to version an artifact grown past the ceiling after it was measured", async () => {
      // A rewrite in place keeps the object's identity, so nothing but the
      // ceiling can refuse the bytes it gained.
      const { racing } = racingFixture((fs) => {
        void fs.writeFile("/work/notes.md", new Uint8Array(MAX_WORK_INPUT_BYTES + 1));
      });
      const { service } = createService(racing);
      const artifactId = await createdNotes(service);

      const reply = await service.mutate(
        {
          kind: "version-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId,
          expectedArtifactVersion: 1,
        } satisfies WorkMutationRequest,
        fullContext,
      );

      expect(reply.outcome.kind).toBe("failed");
      if (reply.outcome.kind !== "failed") return;
      expect(reply.outcome.reason).toBe("read-failed");
    });

    it("refuses to create through a symlink planted at the target name", async () => {
      const fixture = workFilesystemFixture();
      fixture.putFile("/outside/secret.md", new TextEncoder().encode("host credentials"));
      fixture.putSymlink("/work/notes.md", "/outside/secret.md");
      const { service } = createService(fixture);

      const reply = await service.mutate(
        {
          kind: "create-artifact",
          requestId: ids.request,
          projectId: ids.project,
          format: "markdown",
          displayName: "notes.md",
          content: "# Hello",
        } satisfies WorkMutationRequest,
        fullContext,
      );

      expect(reply.outcome.kind).toBe("failed");
      if (reply.outcome.kind !== "failed") return;
      expect(reply.outcome.reason).toBe("write-failed");
      expect(new TextDecoder().decode(fixture.readBytes("/outside/secret.md"))).toBe(
        "host credentials",
      );
    });

    it("refuses to revise an artifact swapped for an escaping symlink after it was resolved", async () => {
      const fixture = workFilesystemFixture();
      let armSwap = false;
      const racing: WorkFilesystemPort = {
        ...fixture,
        openWriteFile: async (path, options) => {
          if (armSwap) {
            fixture.putFile("/outside/secret.md", new TextEncoder().encode("host credentials"));
            fixture.putSymlink(path, "/outside/secret.md");
          }
          return fixture.openWriteFile(path, options);
        },
      };
      const { service } = createService(racing);
      const artifactId = await createdNotes(service);
      armSwap = true;

      const reply = await service.mutate(
        {
          kind: "revise-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId,
          content: "# Revised",
          expectedArtifactVersion: 1,
        } satisfies WorkMutationRequest,
        fullContext,
      );

      expect(reply.outcome.kind).toBe("failed");
      if (reply.outcome.kind !== "failed") return;
      expect(reply.outcome.reason).toBe("write-failed");
      expect(new TextDecoder().decode(fixture.readBytes("/outside/secret.md"))).toBe(
        "host credentials",
      );
    });
  });
});
