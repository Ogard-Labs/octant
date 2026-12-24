import { createHash } from "node:crypto";
import {
  link,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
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
import { parseWorkbook } from "../preview/previewWorkbookChunker";
import { WorkResolutionService, type WorkRootBinding } from "./workResolutionService";
import { WorkArtifactProjection } from "./workArtifactProjection";
import {
  WorkMutationService,
  type WorkMutationContext,
  type WorkMutationEventStorePort,
} from "./workMutationService";
import { WorkMutationEventStoreError } from "./workMutationEventStore";
import { liveWorkFilesystem, type WorkFilesystemPort } from "./workFilesystemPort";
import { workFilesystemFixture, type WorkFilesystemFixture } from "./workFilesystemFixture";
import { MAX_WORK_INPUT_BYTES } from "./workBudget";
import { getWorkFormatAdapter } from "./workFormatAdapter";
import {
  type OfficeFormat,
  wordParts,
  nestedWordParts,
  workbookParts,
  sharedWorkbookParts,
  tableParts,
  presentationParts,
  packageBytes,
  substitute,
} from "./workOfficeRevisionFixtures";
import { MAX_OFFICE_XML_NODES, parseOfficeXml } from "./workOfficeXml";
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
  describe("local Office saves", () => {
    const create = {
      kind: "create-artifact",
      requestId: ids.request,
      projectId: ids.project,
      format: "docx",
      displayName: "report.docx",
      content: "Original",
    } as const;
    const path = "/work/report.docx";
    const competing = new TextEncoder().encode("Another writer");

    async function original(service: WorkMutationService) {
      const { outcome } = await service.mutate(create, fullContext);
      if (outcome.kind !== "created") throw new Error("create failed");
      return {
        kind: "revise-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: outcome.artifact.artifactId,
        expectedArtifactVersion: 1,
        content: "Edited",
      } as const;
    }

    it.each(["edit", "replace", "revoke", "abort", "stage"] as const)(
      "guards the last publication step against a concurrent %s",
      async (race) => {
        const root = await realpath(await mkdtemp(join(tmpdir(), "octant-office-race-")));
        onTestFinished(() => rm(root, { recursive: true, force: true }));
        const controller = new AbortController();
        let current = true;
        const context = {
          ...fullContext,
          binding: { ...availableBinding, canonicalRoot: root, knownCanonicalRoot: root },
          isCurrent: () => current,
          signal: controller.signal,
        };
        const target = join(root, create.displayName);
        const { publishFile } = liveWorkFilesystem;
        if (!publishFile) throw new Error("Missing guarded publish");
        const filesystem: WorkFilesystemPort = {
          ...liveWorkFilesystem,
          publishFile: async (input) => {
            if (input.expected) {
              if (race === "abort") controller.abort();
              if (race === "revoke") current = false;
              if (race === "edit") await writeFile(target, competing);
              if (race === "replace") {
                const copy = join(root, "copy");
                await writeFile(copy, await readFile(target));
                await rename(copy, target);
              }
              if (race === "stage") await writeFile(join(root, input.from), competing);
            }
            await publishFile(input);
          },
        };
        const { service, projection } = createService(filesystem);
        const created = await service.mutate(create, context);
        if (created.outcome.kind !== "created") throw new Error("create failed");
        const { artifactId } = created.outcome.artifact;
        const before = await readFile(target);
        const result = await service.mutate(
          {
            kind: "revise-artifact",
            requestId: ids.request,
            projectId: ids.project,
            artifactId,
            expectedArtifactVersion: 1,
            content: "Revision",
          },
          context,
        );
        expect(result.outcome.kind).toBe(
          {
            edit: "stale",
            replace: "stale",
            abort: "interrupted",
            revoke: "unauthorized",
            stage: "failed",
          }[race],
        );
        expect(projection.lookup(artifactId)?.sequence).toBe(1);
        expect((await readFile(target)).equals(race === "edit" ? competing : before)).toBe(true);
        expect(await readdir(root)).toEqual([create.displayName]);
      },
    );

    it.each(["docx", "xlsx", "pptx"] as const)(
      "reopens a saved %s and restores the last committed bytes if append fails",
      async (format) => {
        const root = await realpath(await mkdtemp(join(tmpdir(), "octant-office-save-")));
        onTestFinished(() => rm(root, { recursive: true, force: true }));
        const context = {
          ...fullContext,
          directory: "drafts",
          binding: { ...availableBinding, canonicalRoot: root, knownCanonicalRoot: root },
        };
        const append = vi.fn<WorkMutationEventStorePort["append"]>(({ frame }) => frame);
        const { service, projection } = createService(liveWorkFilesystem, { append });
        const displayName = `report.${format}`;
        const target = join(root, "drafts", displayName);
        const result = await service.mutate(
          { ...create, format, displayName, content: "# Title" },
          context,
        );
        if (result.outcome.kind !== "created") throw new Error("create failed");
        const { artifactId } = result.outcome.artifact;
        const revise = {
          kind: "revise-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId,
          expectedArtifactVersion: 1,
          content: "# Edited",
        } as const;
        expect((await service.mutate(revise, context)).outcome.kind).toBe("revised");
        const saved = await readFile(target);
        expect(getWorkFormatAdapter(format)?.decode(saved)).toBe("# Edited");
        const next = { ...revise, expectedArtifactVersion: 2, content: "# More" };
        for (const request of [
          next,
          { ...next, kind: "rename-artifact", displayName: `new.${format}` },
        ] as const) {
          append.mockImplementationOnce(() => {
            throw new Error("journal unavailable");
          });
          expect((await service.mutate(request, context)).outcome.kind).toBe("failed");
          expect(await readFile(target)).toEqual(saved);
          expect(await readdir(join(root, "drafts"))).toEqual([displayName]);
          expect(projection.lookup(artifactId)?.sequence).toBe(2);
        }
        await link(target, join(root, "other"));
        expect((await service.mutate(next, context)).outcome.kind).not.toBe("revised");
        expect(await readFile(target)).toEqual(saved);
        expect(await readFile(join(root, "other"))).toEqual(saved);
      },
    );

    it("keeps another writer's Office file if it replaces the source while a conversion commits", async () => {
      const fs = workFilesystemFixture();
      const { service } = createService(fs, {
        append: ({ frame }) => {
          if (frame.outcome.kind === "revised") fs.putFile(path, competing);
          return frame;
        },
      });
      const revise = await original(service);
      const result = await service.mutate(
        {
          kind: "transform-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId: revise.artifactId,
          targetFormat: "markdown",
          expectedArtifactVersion: 1,
        },
        fullContext,
      );
      expect(result.outcome.kind).toBe("revised");
      expect(fs.readBytes(path)).toEqual(competing);
      expect(new TextDecoder().decode(fs.readBytes("/work/report.md"))).toBe("Original");
    });

    it("refuses a new directory at the same root path during a create", async () => {
      const fs = workFilesystemFixture();
      const { publishFile } = fs;
      if (!publishFile) throw new Error("Missing guarded publish");
      let swapped = false;
      const { service } = createService({
        ...fs,
        currentDirectoryIdentity: (name) =>
          swapped
            ? { canonicalPath: name, device: "1", inode: "another-directory" }
            : fs.currentDirectoryIdentity?.(name),
        publishFile: async (input) => {
          swapped = true;
          await publishFile(input);
        },
      });
      expect((await service.mutate(create, fullContext)).outcome.kind).toBe("unauthorized");
      expect(fs.readBytes(path)).toBeUndefined();
    });

    it("refuses a different file with the same bytes between saves", async () => {
      const fs = workFilesystemFixture();
      const { service } = createService(fs);
      const revise = await original(service);
      const bytes = await fs.readFile(path);
      fs.putFile(path, bytes);
      expect((await service.mutate(revise, fullContext)).outcome.kind).toBe("stale");
      expect(fs.readBytes(path)).toEqual(bytes);
    });

    it.each(["version", "transform", "export", "delete"] as const)(
      "refuses to journal an Office %s after a byte-identical source swap during the last read",
      async (operation) => {
        const fs = workFilesystemFixture();
        const append = vi.fn<WorkMutationEventStorePort["append"]>(({ frame }) => frame);
        let armed = false;
        let reads = 0;
        const { service, projection } = createService(
          {
            ...fs,
            openFile: async (name) => {
              const file = await fs.openFile(name);
              if (!armed || name !== path || ++reads !== (operation === "delete" ? 1 : 2))
                return file;
              return {
                ...file,
                close: async () => {
                  await file.close();
                  fs.putFile(path, await fs.readFile(path));
                },
              };
            },
          },
          { append },
        );
        const { requestId, projectId, artifactId, expectedArtifactVersion } =
          await original(service);
        const common = { requestId, projectId, artifactId, expectedArtifactVersion };
        const requests = {
          version: { ...common, kind: "version-artifact" },
          transform: { ...common, kind: "transform-artifact", targetFormat: "docx" },
          export: { ...common, kind: "export-artifact", exportFormat: "docx" },
          delete: { ...common, kind: "delete-artifact" },
        } satisfies Record<typeof operation, WorkMutationRequest>;
        const before = await fs.stat(path);
        const bytes = await fs.readFile(path);
        append.mockClear();
        armed = true;
        expect((await service.mutate(requests[operation], fullContext)).outcome.kind).toBe("stale");
        expect((await fs.stat(path)).inode).not.toBe(before.inode);
        expect(await fs.readFile(path)).toEqual(bytes);
        expect(append).not.toHaveBeenCalled();
        expect(projection.lookup(artifactId)?.sequence).toBe(1);
      },
    );

    it("pins the replayed source after external handoff and refuses a byte-identical replacement", async () => {
      const fs = workFilesystemFixture();
      const append = vi.fn<WorkMutationEventStorePort["append"]>(({ frame }) => frame);
      const first = createService(fs, { append });
      const revise = await original(first.service);
      const creation = append.mock.calls[0]?.[0].frame;
      if (!creation) throw new Error("Missing creation frame");
      const { service, projection } = createService(fs, { append });
      projection.apply(structuredClone(creation));
      const exported = await service.mutate(
        {
          kind: "export-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId: revise.artifactId,
          expectedArtifactVersion: 1,
          exportFormat: "docx",
        },
        fullContext,
      );
      expect(exported.outcome).toMatchObject({
        kind: "exported",
        handoff: { handoffKind: "external-handoff" },
      });
      const bytes = await fs.readFile(path);
      fs.putFile(path, bytes);
      const reply = await service.mutate({ ...revise, expectedArtifactVersion: 2 }, fullContext);
      expect(reply.outcome.kind).toBe("stale");
      expect(await fs.readFile(path)).toEqual(bytes);
      expect(projection.lookup(revise.artifactId)?.sequence).toBe(2);
      expect(append).toHaveBeenCalledTimes(2);
    });

    it("refuses a version when the original file was moved behind a link", async () => {
      const fs = workFilesystemFixture();
      const { service, projection } = createService(fs);
      const { artifactId } = await original(service);
      const destination = "/work/moved.docx";
      await fs.rename(path, destination);
      fs.putSymlink(path, destination);
      const reply = await service.mutate(
        {
          kind: "version-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId,
          expectedArtifactVersion: 1,
        },
        fullContext,
      );
      expect(reply.outcome.kind).toBe("stale");
      expect(projection.lookup(artifactId)?.sequence).toBe(1);
      expect(getWorkFormatAdapter("docx")?.decode(await fs.readFile(destination))).toBe("Original");
    });

    it("keeps a version-only save bound to an unchanged file through deletion", async () => {
      const fs = workFilesystemFixture();
      const { service, projection } = createService(fs);
      const { artifactId } = await original(service);
      const request = { requestId: ids.request, projectId: ids.project, artifactId };
      const before = await fs.stat(path);
      const version = { ...request, kind: "version-artifact", expectedArtifactVersion: 1 } as const;
      expect((await service.mutate(version, fullContext)).outcome.kind).toBe("revised");
      expect(await fs.stat(path)).toEqual(before);
      expect((await service.mutate(version, fullContext)).outcome.kind).toBe("stale");
      const deletion = { ...request, kind: "delete-artifact", expectedArtifactVersion: 2 } as const;
      expect((await service.mutate(deletion, fullContext)).outcome.kind).toBe("deleted");
      expect(fs.readBytes(path)).toBeUndefined();
      expect(projection.lookup(artifactId)?.deleted).toBe(true);
    });

    it("keeps a replayed reference bound to its host and folder addition", async () => {
      const fs = workFilesystemFixture();
      const first = createService(fs);
      const workingFolderId = decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`);
      const context = { ...fullContext, workingFolderId };
      const { outcome } = await first.service.mutate(create, context);
      if (outcome.kind !== "created") throw new Error("create failed");
      const before = await fs.readFile(path);
      const { service, projection } = createService(fs);
      const frame = {
        requestId: ids.request,
        projectId: ids.project,
        sequence: 1,
        occurredAt: outcome.version.createdAt,
        outcome,
      };
      const revise = {
        kind: "revise-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: outcome.artifact.artifactId,
        expectedArtifactVersion: 1,
        content: "New text",
      } as const;
      projection.apply({
        ...frame,
        outcome: {
          ...outcome,
          previewTarget: {
            ...outcome.previewTarget,
            hostId: decodePreviewHostId("55555555-5555-4555-8555-555555555556"),
          },
        },
      });
      expect((await service.mutate(revise, context)).outcome.kind).toBe("unauthorized");
      projection.apply(frame);
      const readded = {
        ...context,
        workingFolderId: decodeProjectWorkingFolderId(`folder_${"b".repeat(64)}`),
      };
      expect((await service.mutate(revise, readded)).outcome.kind).toBe("unauthorized");
      expect(fs.readBytes(path)).toEqual(before);
      expect((await service.mutate(revise, context)).outcome.kind).toBe("revised");
    });

    it.each(["revise", "export", "transform"] as const)(
      "rechecks the saved hash on %s after an edit between resolution and encoding",
      async (operation) => {
        const fs = workFilesystemFixture();
        let reads = 0;
        let armed = false;
        const { service, projection } = createService({
          ...fs,
          openFile: async (name) => {
            if (armed && name === path && ++reads === 2) {
              const bytes = getWorkFormatAdapter("docx")?.encode("External");
              if (!bytes) throw new Error("Missing Office adapter");
              await fs.writeFile(path, bytes);
            }
            return fs.openFile(name);
          },
        });
        const revise = await original(service);
        armed = true;
        const request: WorkMutationRequest =
          operation === "export"
            ? { ...revise, kind: "export-artifact", exportFormat: "markdown" }
            : operation === "transform"
              ? { ...revise, kind: "transform-artifact", targetFormat: "markdown" }
              : revise;
        expect((await service.mutate(request, fullContext)).outcome.kind).toBe("stale");
        expect(fs.readBytes("/work/report.md")).toBeUndefined();
        expect(getWorkFormatAdapter("docx")?.decode(await fs.readFile(path))).toBe("External");
        expect(projection.lookup(revise.artifactId)?.sequence).toBe(1);
      },
    );

    it.each(["export", "transform"] as const)(
      "undoes only the Markdown file made by the Office %s on append failure",
      async (operation) => {
        for (const action of ["edit", "replace", "untouched"] as const) {
          const fs = workFilesystemFixture();
          const target = "/work/report.md";
          const { service, projection } = createService(fs, {
            append: ({ frame }) => {
              if (frame.outcome.kind === "created") return frame;
              if (action === "edit") void fs.writeFile(target, competing);
              if (action === "replace") fs.putFile(target, new TextEncoder().encode("Original"));
              throw new Error("journal unavailable");
            },
          });
          const revise = await original(service);
          const source = await fs.readFile(path);
          const result = await service.mutate(
            operation === "export"
              ? { ...revise, kind: "export-artifact", exportFormat: "markdown" }
              : { ...revise, kind: "transform-artifact", targetFormat: "markdown" },
            fullContext,
          );
          expect(result.outcome.kind).toBe("failed");
          expect(fs.readBytes(path)).toEqual(source);
          expect(projection.lookup(revise.artifactId)?.sequence).toBe(1);
          if (action === "untouched") {
            expect(fs.readBytes(target)).toBeUndefined();
          } else {
            expect(fs.readBytes(target)).toEqual(
              action === "edit" ? competing : new TextEncoder().encode("Original"),
            );
            expect(result.outcome).toMatchObject({
              message: expect.stringContaining("Check it on disk"),
            });
          }
        }
      },
    );

    it("does not undo a save when the committed journal envelope mismatches", async () => {
      const fs = workFilesystemFixture();
      const { service, projection } = createService(fs, {
        append: ({ frame }) => {
          if (frame.outcome.kind === "created") return frame;
          throw new WorkMutationEventStoreError("journal-mismatch", "committed envelope mismatch");
        },
      });
      const revise = await original(service);
      const result = await service.mutate(revise, fullContext);
      expect(getWorkFormatAdapter("docx")?.decode(await fs.readFile(path))).toBe("Edited");
      expect(projection.lookup(revise.artifactId)?.sequence).toBe(1);
      expect(result.outcome).toMatchObject({
        kind: "failed",
        reason: "write-failed",
        message: expect.stringContaining("Check it on disk"),
      });
    });

    it("does not adopt an existing conversion or export destination with identical text", async () => {
      const fs = workFilesystemFixture();
      const { service, projection } = createService(fs);
      const revise = await original(service);
      const target = "/work/report.md";
      fs.putFile(target, new TextEncoder().encode("Original"));
      const before = await fs.stat(target);
      for (const request of [
        { ...revise, kind: "export-artifact", exportFormat: "markdown" },
        { ...revise, kind: "transform-artifact", targetFormat: "markdown" },
      ] as const) {
        expect((await service.mutate(request, fullContext)).outcome.kind).toBe("failed");
        expect(await fs.stat(target)).toEqual(before);
        expect(fs.readBytes(path)).toBeDefined();
        expect(projection.lookup(revise.artifactId)?.sequence).toBe(1);
      }
    });

    it("allows one save from a shared baseline, even when both edits have identical content", async () => {
      const append = vi.fn<WorkMutationEventStorePort["append"]>(({ frame }) => frame);
      const { service } = createService(workFilesystemFixture(), { append });
      const revise = await original(service);
      const replies = await Promise.all([
        service.mutate(revise, fullContext),
        service.mutate(revise, fullContext),
      ]);
      expect(replies.map((reply) => reply.outcome.kind).sort()).toEqual(["revised", "stale"]);
      expect(append).toHaveBeenCalledTimes(2);
    });

    it.each(["create", "revise"] as const)(
      "keeps partial writes off the %s destination",
      async (operation) => {
        const fs = workFilesystemFixture();
        let interrupted = false;
        const wrap = (file: Awaited<ReturnType<WorkFilesystemPort["openWriteFile"]>>) => ({
          ...file,
          write: async (bytes: Uint8Array) => {
            if (!interrupted) return file.write(bytes);
            await file.write(bytes.slice(0, 11));
            throw new Error("write interrupted");
          },
        });
        const append = vi.fn<WorkMutationEventStorePort["append"]>(({ frame }) => frame);
        const { service } = createService(
          {
            ...fs,
            openWriteFile: async (...args) => wrap(await fs.openWriteFile(...args)),
            openDirectory: async (name) => {
              const dir = await fs.openDirectory(name);
              return {
                ...dir,
                openWriteFile: async (...args) => wrap(await dir.openWriteFile(...args)),
              };
            },
          },
          { append },
        );
        const request = operation === "create" ? create : await original(service);
        const before = fs.readBytes(path);
        append.mockClear();
        interrupted = true;
        expect((await service.mutate(request, fullContext)).outcome).toMatchObject({
          kind: "failed",
          reason: "write-failed",
        });
        expect(fs.readBytes(path)).toEqual(before);
        expect(await (await fs.openDirectory("/work")).read(10)).toEqual(
          operation === "create" ? [] : [{ name: create.displayName }],
        );
        expect(append).not.toHaveBeenCalled();
      },
    );

    it.each(["create", "revise", "rename"] as const)(
      "does not undo someone else's write when the %s journal append fails",
      async (operation) => {
        const fs = workFilesystemFixture();
        const target = operation === "rename" ? "/work/renamed.docx" : path;
        let fail = false;
        const { service } = createService(fs, {
          append: ({ frame }) => {
            if (!fail) return frame;
            void fs.writeFile(target, competing);
            throw new Error("journal unavailable");
          },
        });
        const request = operation === "create" ? create : await original(service);
        fail = true;
        const result = await service.mutate(
          operation === "rename" && request.kind === "revise-artifact"
            ? { ...request, kind: "rename-artifact", displayName: "renamed.docx" }
            : request,
          fullContext,
        );
        expect(result.outcome).toMatchObject({
          kind: "failed",
          reason: "write-failed",
          message: expect.stringContaining("Check it on disk"),
        });
        expect(fs.readBytes(target)).toEqual(competing);
      },
    );

    it("refuses create and rename collisions even if the other file has the same bytes", async () => {
      const fs = workFilesystemFixture();
      const { service, projection } = createService(fs);
      const revise = await original(service);
      const existing = "/work/existing.docx";
      fs.putFile(existing, await fs.readFile(path));
      const before = await fs.stat(existing);
      for (const request of [
        { ...create, displayName: "existing.docx" },
        { ...revise, kind: "rename-artifact", displayName: "existing.docx" },
      ] as const) {
        expect((await service.mutate(request, fullContext)).outcome.kind).toBe("failed");
        expect(await fs.stat(existing)).toEqual(before);
        expect(fs.readBytes(path)).toEqual(fs.readBytes(existing));
        expect(projection.lookup(revise.artifactId)?.sequence).toBe(1);
      }
    });

    it("does not allow renaming a text file over an Office document", async () => {
      const fs = workFilesystemFixture();
      const { service } = createService(fs);
      const text = await service.mutate(
        { ...create, format: "markdown", displayName: "text.md" },
        fullContext,
      );
      if (text.outcome.kind !== "created") throw new Error("create failed");
      fs.putFile(path, competing);
      const result = await service.mutate(
        {
          kind: "rename-artifact",
          requestId: ids.request,
          projectId: ids.project,
          artifactId: text.outcome.artifact.artifactId,
          displayName: create.displayName,
          expectedArtifactVersion: 1,
        },
        fullContext,
      );
      expect(result.outcome.kind).toBe("failed");
      expect(fs.readBytes(path)).toEqual(competing);
      expect(fs.readBytes("/work/text.md")).toBeDefined();
    });

    it("refuses a linked source even when its target inside the Project has the same bytes", async () => {
      const fs = workFilesystemFixture();
      const { service } = createService(fs);
      const revise = await original(service);
      const before = await fs.readFile(path);
      fs.putFile("/work/other.docx", before);
      fs.putSymlink(path, "/work/other.docx");
      expect((await service.mutate(revise, fullContext)).outcome.kind).not.toBe("revised");
      expect(fs.readBytes("/work/other.docx")).toEqual(before);
    });

    it("refuses a new file whose package cannot be reread safely", async () => {
      const fs = workFilesystemFixture();
      const { service } = createService(fs);
      expect(
        (await service.mutate({ ...create, content: "Invalid\u0000" }, fullContext)).outcome.kind,
      ).toBe("unsupported");
      expect(fs.readBytes(path)).toBeUndefined();
    });
  });

  describe("revising Office files with existing structure", () => {
    async function open(format: OfficeFormat, parts: Map<string, Uint8Array>) {
      const fs = workFilesystemFixture();
      const append = vi.fn<WorkMutationEventStorePort["append"]>(({ frame }) => frame);
      const { service, projection } = createService(fs, { append });
      const displayName = `report.${format}`;
      const request = { requestId: ids.request, projectId: ids.project };
      const { outcome } = await service.mutate(
        { ...request, kind: "create-artifact", displayName, format, content: "Draft" },
        fullContext,
      );
      if (outcome.kind !== "created") throw new Error("create failed");
      const path = `/work/${displayName}`;
      const original = packageBytes(parts);
      fs.putFile(path, original);
      const { observedAt } = outcome.version.sourceVersion;
      const sourceVersion = {
        observedAt,
        byteSize: original.byteLength,
        contentSha256: decodeContentSha256(createHash("sha256").update(original).digest("hex")),
      };
      // Replay the known rich source, so the edit is bound to its real byte count and digest.
      projection.apply({
        ...request,
        sequence: 1,
        occurredAt: observedAt,
        outcome: { ...outcome, version: { ...outcome.version, sourceVersion } },
      });
      append.mockClear();
      const { artifactId } = outcome.artifact;
      return {
        append,
        original,
        bytes: () => fs.readFile(path),
        sequence: () => projection.lookup(artifactId)?.sequence,
        async revise(
          content: string,
          expectedArtifactVersion = 1,
          context: WorkMutationContext = fullContext,
        ) {
          return (
            await service.mutate(
              {
                ...request,
                kind: "revise-artifact",
                artifactId,
                content,
                expectedArtifactVersion,
              },
              context,
            )
          ).outcome.kind;
        },
      };
    }

    it("edits a styled run and table independently, preserving redlines, header, comments, media and links", async () => {
      const parts = wordParts();
      const file = await open("docx", parts);
      const text = "Annual Report & <outlook>\nTotal\nReview";
      expect(
        await file.revise(text, 1, { ...fullContext, posture: "approval-gated", approved: false }),
      ).toBe("unauthorized");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(await file.revise(text)).toBe("revised");
      const saved = await file.bytes();
      expect(getWorkFormatAdapter("docx")?.decode(saved)).toBe(text);
      substitute(parts, "word/document.xml", ">Draft</w:t>", ">Report &amp; &lt;outlook&gt;</w:t>");
      substitute(parts, "word/document.xml", ">Draft</w:t>", ">Total</w:t>");
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));
      expect(await file.revise(text, 1)).toBe("stale");
      file.append.mockImplementationOnce(() => {
        throw new Error("journal unavailable");
      });
      expect(await file.revise(text.replace("Total", "Net"), 2)).toBe("failed");
      expect(await file.bytes()).toEqual(saved);
      expect(file.sequence()).toBe(2);
    });

    it("revises split words in a styled heading and a table without moving surrounding text or replacing runs", async () => {
      const parts = wordParts();
      const path = "word/document.xml";
      const bold = "<w:rPr><w:b/></w:rPr>";
      substitute(
        parts,
        path,
        `<w:r>${bold}<w:t>Draft</w:t></w:r>`,
        `<w:r>${bold}<w:t>20&#50;6</w:t></w:r>` +
          `<w:r w:rsidR="00000001">${bold}<w:t>: Dr</w:t></w:r>` +
          `<w:r>${bold}<w:t>a</w:t></w:r>` +
          `<w:r>${bold}<w:t>ft copy</w:t></w:r>` +
          `<w:r>${bold}<w:t>&#33;</w:t></w:r>`,
      );
      substitute(parts, path, ">Draft<", ">Dr</w:t></w:r><w:r><w:t>aft<");
      const file = await open("docx", parts);
      const text = "Annual 2026: Plan & <scope> copy!\n Total \nReview";
      expect(await file.revise(text)).toBe("revised");
      const saved = await file.bytes();
      expect(getWorkFormatAdapter("docx")?.decode(saved)).toBe(text);
      substitute(parts, path, ">: Dr<", ">: Plan &amp; &lt;scope&gt;<");
      substitute(parts, path, ">a<", "><");
      substitute(parts, path, "<w:t>ft copy<", '<w:t xml:space="preserve"> copy<');
      substitute(parts, path, "<w:t>Dr<", '<w:t xml:space="preserve"> Total <');
      substitute(parts, path, ">aft<", "><");
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));

      const second = "Annual 2026: Final!\n Total \nReview";
      expect(await file.revise(second, 2)).toBe("revised");
      expect(getWorkFormatAdapter("docx")?.decode(await file.bytes())).toBe(second);
      expect(file.sequence()).toBe(3);
    });

    it.each([
      {
        original: "<w:r><w:t>Dr</w:t></w:r><w:r><w:t xml:space='default'>aft copy</w:t></w:r>",
        expected: "<w:r><w:t>Plan</w:t></w:r><w:r><w:t xml:space='preserve'> copy</w:t></w:r>",
        revised: "Plan copy",
      },
      {
        original: "<w:r><w:t/></w:r><w:r><w:t>Draft</w:t></w:r>",
        expected: "<w:r><w:t/></w:r><w:r><w:t>New Draft</w:t></w:r>",
        revised: "New Draft",
      },
    ])(
      "preserves Word spacing and empty runs when changing a cell to $revised",
      async ({ original, expected, revised }) => {
        const parts = wordParts();
        const path = "word/document.xml";
        substitute(parts, path, "<w:r><w:t>Draft</w:t></w:r>", original);
        const file = await open("docx", parts);
        expect(await file.revise(`Annual Draft\n${revised}\nReview`)).toBe("revised");
        substitute(parts, path, original, expected);
        expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
      },
    );

    it("inserts at a split within the same formatting but refuses the boundary between styles", async () => {
      const parts = wordParts();
      substitute(
        parts,
        "word/document.xml",
        ">Draft<",
        ">Dr</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>aft<",
      );
      const file = await open("docx", parts);
      expect(await file.revise("Annual new Draft\nDraft\nReview")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      const text = "Annual Dr-aft\nDraft\nReview";
      expect(await file.revise(text)).toBe("revised");
      expect(getWorkFormatAdapter("docx")?.decode(await file.bytes())).toBe(text);
    });

    it("keeps a complete Unicode character when only the low surrogate matches the old suffix", async () => {
      const parts = wordParts();
      substitute(
        parts,
        "word/document.xml",
        "<w:r><w:t>Draft</w:t></w:r>",
        "<w:r><w:t>A</w:t></w:r><w:r><w:t>\u{1F600}</w:t></w:r>",
      );
      const file = await open("docx", parts);
      const text = "Annual Draft\nB\u{1F200}\nReview";
      expect(await file.revise(text)).toBe("revised");
      expect(getWorkFormatAdapter("docx")?.decode(await file.bytes())).toBe(text);
    });

    it("refuses to choose which copy to delete when repeated text has different styles", async () => {
      const parts = wordParts();
      substitute(
        parts,
        "word/document.xml",
        "<w:r><w:t>Draft</w:t></w:r>",
        "<w:r><w:t>Dr</w:t></w:r><w:r><w:t>aft</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>Draft</w:t></w:r>",
      );
      const file = await open("docx", parts);
      expect(await file.revise("Annual Draft\nDraft\nReview")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
    });

    const splitDraft = "<w:r><w:t>Dr</w:t></w:r><w:r><w:t>aft</w:t></w:r>";
    it.each([
      [
        "different run properties",
        "<w:r><w:rPr><w:b/></w:rPr><w:t>Dr</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>aft</w:t></w:r>",
      ],
      ["a field", `<w:fldSimple w:instr="DATE">${splitDraft}</w:fldSimple>`],
      ["a tracked insertion", `<w:ins w:id="4" w:author="Sam">${splitDraft}</w:ins>`],
      [
        "a tracked formatting change",
        `<w:pPr><w:pPrChange w:id="4" w:author="Sam"><w:pPr/></w:pPrChange></w:pPr>${splitDraft}`,
      ],
      ["a hyperlink", `<w:hyperlink w:anchor="here">${splitDraft}</w:hyperlink>`],
      ["a tab", "<w:r><w:t>Dr</w:t><w:tab/></w:r><w:r><w:t>aft</w:t></w:r>"],
      [
        "a bookmark",
        '<w:r><w:t>Dr</w:t></w:r><w:bookmarkStart w:id="5" w:name="name"/><w:r><w:t>aft</w:t></w:r><w:bookmarkEnd w:id="5"/>',
      ],
    ])("keeps the original file and journal when a Word edit crosses %s", async (_label, runs) => {
      const parts = wordParts();
      substitute(parts, "word/document.xml", "<w:r><w:t>Draft</w:t></w:r>", runs);
      const file = await open("docx", parts);
      expect(await file.revise("Annual Report\nTotal\nReview")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(file.sequence()).toBe(1);
    });

    it("protects text split across runs inside a tracked table row", async () => {
      const parts = wordParts();
      substitute(parts, "word/document.xml", "<w:r><w:t>Draft</w:t></w:r>", splitDraft);
      substitute(
        parts,
        "word/document.xml",
        "<w:tr>",
        '<w:tr><w:trPr><w:ins w:id="4" w:author="Sam"/></w:trPr>',
      );
      const file = await open("docx", parts);
      expect(await file.revise("Annual Draft\nTotal\nReview")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(await file.revise("Annual Report\nDraft\nReview")).toBe("revised");
    });

    it("revises only the selected copy of a split word in a nested table and preserves every other part", async () => {
      const parts = nestedWordParts();
      const file = await open("docx", parts);
      const adapter = getWorkFormatAdapter("docx");
      expect(adapter?.decode(file.original)).toBe("Annual Draft\nDraft\nDraft\n\nDraft\n\nReview");
      const text = "Annual Draft\nDraft\nDraft\n\n Plan & <cost> \n\nReview";
      expect(await file.revise(text)).toBe("revised");
      const saved = await file.bytes();
      expect(adapter?.decode(saved)).toBe(text);
      substitute(
        parts,
        "word/document.xml",
        "<w:t>Dr<",
        '<w:t xml:space="preserve"> Plan &amp; &lt;cost&gt; <',
      );
      substitute(parts, "word/document.xml", ">aft<", "><");
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));
      expect(file.sequence()).toBe(2);
    });

    const trackedChange = 'w:id="6" w:author="Sam"';
    function alternateProperties(properties: string) {
      return (
        '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="w">' +
        properties +
        "</mc:Choice><mc:Fallback>" +
        properties +
        "</mc:Fallback></mc:AlternateContent>"
      );
    }
    function compatibilityBox(value: string) {
      return (
        '<x:box xmlns:x="urn:example" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x" mc:ProcessContent="x:box">' +
        value +
        "</x:box>"
      );
    }

    it("preserves an unrelated alternate paragraph while editing an ordinary table cell", async () => {
      const parts = wordParts();
      const sibling = alternateProperties("<w:p/>");
      substitute(parts, "word/document.xml", "</w:tc>", sibling + "</w:tc>");
      const file = await open("docx", parts);
      const original = getWorkFormatAdapter("docx")?.decode(file.original);
      expect(original).toContain("Annual Draft\nDraft");
      expect(
        await file.revise((original ?? "").replace("Annual Draft\nDraft", "Annual Draft\nReport")),
      ).toBe("revised");
      expect(
        new TextDecoder().decode(readWorkZip(await file.bytes()).get("word/document.xml")),
      ).toContain(sibling);
    });

    it.each([
      [
        "an extension-wrapped span",
        '<w:shd w:val="clear" w:fill="EEEEEE"/>',
        compatibilityBox('<w:gridSpan w:val="2"/>'),
      ],
      [
        "an extension-wrapped tracked row",
        "<w:tr>",
        "<w:tr>" + compatibilityBox('<w:trPr><w:ins w:id="6" w:author="Sam"/></w:trPr>'),
      ],
      [
        "a tracked row in alternate content",
        "<w:tr>",
        "<w:tr>" + alternateProperties('<w:trPr><w:ins w:id="6" w:author="Sam"/></w:trPr>'),
      ],
      [
        "an alternate column span",
        '<w:shd w:val="clear" w:fill="EEEEEE"/>',
        alternateProperties('<w:gridSpan w:val="2"/>'),
      ],
      [
        "an alternate set of outer cell properties",
        "<w:tc>",
        "<w:tc>" + alternateProperties('<w:tcPr><w:vMerge w:val="restart"/></w:tcPr>'),
      ],
      ["a tracked outer row", "<w:tr>", `<w:tr><w:trPr><w:ins ${trackedChange}/></w:trPr>`],
      ["a tracked outer cell", "<w:tc>", `<w:tc><w:tcPr><w:cellDel ${trackedChange}/></w:tcPr>`],
      [
        "a tracked change to the outer grid",
        "</w:tblGrid>",
        '<w:tblGridChange w:id="6"><w:tblGrid><w:gridCol w:w="900"/></w:tblGrid></w:tblGridChange></w:tblGrid>',
      ],
      [
        "a tracked change to the inner table properties",
        "</w:tblPr>",
        `<w:tblPrChange ${trackedChange}><w:tblPr/></w:tblPrChange></w:tblPr>`,
      ],
      [
        "a tracked change to row-specific table properties",
        "<w:tr>",
        `<w:tr><w:tblPrEx><w:tblPrExChange ${trackedChange}><w:tblPrEx/></w:tblPrExChange></w:tblPrEx>`,
      ],
      [
        "a tracked inner row",
        '<w:tr w:rsidR="00000001">',
        `<w:tr><w:trPr><w:del ${trackedChange}/></w:trPr>`,
      ],
      [
        "a tracked inner cell",
        '<w:shd w:val="clear" w:fill="EEEEEE"/>',
        `<w:cellMerge ${trackedChange} w:vMerge="rest"/>`,
      ],
      ["a merged outer cell", "<w:tc>", '<w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>'],
      ["a merged inner cell", '<w:shd w:val="clear" w:fill="EEEEEE"/>', "<w:hMerge/>"],
      [
        "an inner cell spanning columns",
        '<w:shd w:val="clear" w:fill="EEEEEE"/>',
        '<w:gridSpan w:val="2"/>',
      ],
      ["an ambiguous insertion between styles", "<w:b/></w:rPr><w:t>aft", "<w:i/></w:rPr><w:t>aft"],
    ])("refuses the entire nested table revision with %s", async (_label, before, after) => {
      const parts = nestedWordParts();
      substitute(parts, "word/document.xml", before, after);
      const file = await open("docx", parts);
      expect(await file.revise("Annual Report\nDraft\nDraft\n\nDr-aft\n\nReview")).toBe(
        "unsupported",
      );
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(file.sequence()).toBe(1);
    });

    it("counts paragraphs in a wrapped nested table but keeps them read-only", async () => {
      const parts = nestedWordParts();
      const path = "word/document.xml";
      substitute(parts, path, "<w:tbl><w:tblPr>", "<w:sdt><w:sdtContent><w:tbl><w:tblPr>");
      substitute(parts, path, "</w:tbl>", "</w:tbl></w:sdtContent></w:sdt>");
      const file = await open("docx", parts);
      expect(await file.revise("Annual Draft\nDraft\nDraft\n\nPlan\n\nReview")).toBe("unsupported");
      expect(await file.revise("Annual Report\nDraft\nDraft\n\nDraft\nReview")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(await file.revise("Annual Report\nDraft\nDraft\n\nDraft\n\nReview")).toBe("revised");
      substitute(parts, path, ">Draft<", ">Report<");
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    it("keeps the value types, styles and formulas, drops cached results on every sheet and requests recalculation", async () => {
      const parts = workbookParts();
      const file = await open("xlsx", parts);
      expect(await file.revise('"Q1, sales",21,FALSE,45000,38')).toBe("revised");
      const saved = await file.bytes();
      expect(getWorkFormatAdapter("xlsx")?.decode(saved)).toBe('"Q1, sales",21,FALSE,45000,');
      const path = "xl/worksheets/sheet1.xml";
      substitute(parts, path, ">Label<", ">Q1, sales<");
      substitute(parts, path, ">19<", ">21<");
      substitute(parts, path, "<v>1</v>", "<v>0</v>");
      substitute(parts, path, "<v>38</v>", "");
      substitute(parts, "xl/worksheets/totals.xml", "<v>42</v>", "");
      substitute(parts, "xl/workbook.xml", 'fullCalcOnLoad="0"', 'fullCalcOnLoad="1"');
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));
      expect(await file.revise('"Q1, sales",22,FALSE,45000,', 2)).toBe("revised");
    });

    const readFirstSheet = (bytes: Uint8Array) =>
      parseWorkbook(bytes, { maxRows: 10, maxColumns: 10, maxWorksheets: 2 }, "document")
        ?.worksheets[0];

    it.each([
      ["FALSE", false, "0"],
      ["TRUE", true, "true"],
    ] as const)(
      "saves a label edit with the requested Excel boolean %s and preserves unchanged markup",
      async (csv, value, stored) => {
        const parts = workbookParts();
        const path = "xl/worksheets/sheet1.xml";
        substitute(parts, path, "<v>1</v>", "<v>true</v>");
        const file = await open("xlsx", parts);
        expect(readFirstSheet(file.original)?.rows[0]?.[2]).toBe(true);
        expect(await file.revise(`Changed,19,${csv},45000,38`)).toBe("revised");
        const saved = await file.bytes();
        expect(readFirstSheet(saved)?.rows[0]?.[2]).toBe(value);
        expect(new TextDecoder().decode(readWorkZip(saved).get(path))).toContain(
          `<c r="C1" t="b"><v>${stored}</v></c>`,
        );
        expect(file.sequence()).toBe(2);
      },
    );

    it.each([
      ["", ""],
      ["<v/>", ""],
      ["<v> </v>", ""],
      ["<v>0</v>", "FALSE"],
      ["<v>false</v>", "FALSE"],
      ["<v>true</v>", "TRUE"],
    ])(
      "distinguishes a missing Excel boolean formula result from a cached value (%s)",
      async (stored, csv) => {
        const parts = workbookParts();
        const path = "xl/worksheets/sheet1.xml";
        substitute(
          parts,
          path,
          '<c r="E1"><f>B1*2</f><v>38</v></c>',
          `<c r="E1" t="b"><f>B1=19</f>${stored}</c>`,
        );
        const file = await open("xlsx", parts);
        expect(readFirstSheet(file.original)?.details.get(1)?.[0]?.result).toBe(
          csv ? "cached" : "missing",
        );
        expect(getWorkFormatAdapter("xlsx")?.decode(file.original)).toBe(
          `Label,19,TRUE,45000,${csv}`,
        );
        expect(await file.revise(`Changed,19,TRUE,45000,${csv}`)).toBe("revised");
        const saved = await file.bytes();
        expect(readFirstSheet(saved)?.details.get(1)).toEqual([
          { row: 1, column: 5, formula: "B1=19", result: "missing" },
        ]);
        expect(getWorkFormatAdapter("xlsx")?.decode(saved)).toBe("Changed,19,TRUE,45000,");
      },
    );

    it("refuses an invalid stored Excel boolean without writing a revision", async () => {
      const parts = workbookParts();
      substitute(parts, "xl/worksheets/sheet1.xml", "<v>1</v>", "<v>2</v>");
      const file = await open("xlsx", parts);
      expect(readFirstSheet(file.original)).toBeUndefined();
      expect(getWorkFormatAdapter("xlsx")?.decode(file.original)).toBeUndefined();
      expect(await file.revise("Changed,19,FALSE,45000,38")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(file.sequence()).toBe(1);
    });

    it("invalidates typed cross-sheet formula caches without erasing stored errors or styles", async () => {
      const parts = workbookParts();
      const totals = "xl/worksheets/totals.xml";
      const formula = "1/(Sheet1!B1-19)";
      substitute(
        parts,
        totals,
        '<c r="A1"><f>Sheet1!B1+23</f><v>42</v></c>',
        `<c r="A1" t="e" s="0"><f>${formula}</f><v>#DIV/0!</v></c>` +
          '<c r="B1" t="e"><v>#N/A</v></c>' +
          '<c r="C1" t="b"><f>Sheet1!B1=19</f><v>1</v></c>' +
          '<c r="D1" t="str"><f>Sheet1!A1</f><v>Label</v></c>',
      );
      const readTotals = (bytes: Uint8Array) =>
        parseWorkbook(bytes, { maxRows: 10, maxColumns: 10, maxWorksheets: 2 }, "document")
          ?.worksheets[1];
      const file = await open("xlsx", parts);
      expect(readTotals(file.original)?.details.get(1)).toEqual([
        { row: 1, column: 1, formula, result: "error" },
        { row: 1, column: 2, result: "error" },
        { row: 1, column: 3, formula: "Sheet1!B1=19", result: "cached" },
        { row: 1, column: 4, formula: "Sheet1!A1", result: "cached" },
      ]);
      expect(await file.revise("Draft,21,TRUE,45000,38")).toBe("revised");
      const saved = await file.bytes();
      const reopened = readTotals(saved);
      expect(reopened?.rows[0]).toEqual(["", "#N/A", "", ""]);
      expect(reopened?.details.get(1)).toEqual([
        { row: 1, column: 1, formula, result: "missing" },
        { row: 1, column: 2, result: "error" },
        { row: 1, column: 3, formula: "Sheet1!B1=19", result: "missing" },
        { row: 1, column: 4, formula: "Sheet1!A1", result: "missing" },
      ]);
      substitute(parts, totals, ' t="e" s="0"', ' s="0"');
      substitute(parts, totals, "<v>#DIV/0!</v>", "");
      substitute(parts, totals, ' t="b"', "");
      substitute(parts, totals, "<v>1</v>", "");
      substitute(parts, totals, ' t="str"', "");
      substitute(parts, totals, "<v>Label</v>", "");
      const first = "xl/worksheets/sheet1.xml";
      substitute(parts, first, ">Label<", ">Draft<");
      substitute(parts, first, ">19<", ">21<");
      substitute(parts, first, "<v>38</v>", "");
      substitute(parts, "xl/workbook.xml", 'fullCalcOnLoad="0"', 'fullCalcOnLoad="1"');
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));
    });

    it.each(["&#160;Label", " Label"])(
      "replaces plain inline Excel text with an existing leading space (%s)",
      async (label) => {
        const parts = workbookParts();
        const path = "xl/worksheets/sheet1.xml";
        substitute(parts, path, "<t>Label</t>", `<t>${label}</t>`);
        const file = await open("xlsx", parts);
        expect(await file.revise(" New,19,TRUE,45000,38")).toBe("unsupported");
        expect(file.append).not.toHaveBeenCalled();
        expect(await file.revise("New,19,TRUE,45000,38")).toBe("revised");
        const saved = await file.bytes();
        expect(getWorkFormatAdapter("xlsx")?.decode(saved)).toBe("New,19,TRUE,45000,");
        expect(new TextDecoder().decode(readWorkZip(saved).get(path))).toContain(
          "<is><t>New</t></is>",
        );
      },
    );

    it.each(['<t extra="1"> Label</t>', '<t> Label</t><phoneticPr fontId="0"/>'])(
      "refuses plain inline Excel text with unsupported markup (%s)",
      async (label) => {
        const parts = workbookParts();
        substitute(parts, "xl/worksheets/sheet1.xml", "<t>Label</t>", label);
        const file = await open("xlsx", parts);
        expect(await file.revise("New,19,TRUE,45000,38")).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
      },
    );

    const bold = (value: string) => `<r><rPr><b/></rPr><t>${value}</t></r>`;
    const italic = (value: string) => `<r><rPr><i/></rPr><t>${value}</t></r>`;

    it.each(["inline", "shared"])(
      "matches %s Excel styles using XML line breaks and refuses ambiguous deletions",
      async (kind) => {
        const shared = kind === "shared";
        const parts = shared ? sharedWorkbookParts() : workbookParts();
        const path = shared ? "xl/sharedStrings.xml" : "xl/worksheets/sheet1.xml";
        const runs = bold(shared ? "A\rB" : "A\r\nB") + italic("A\nB");
        substitute(parts, path, shared ? "<t>Sales</t>" : "<t>Label</t>", runs);
        const file = await open("xlsx", parts);
        const peer = shared ? ',"A\nBA\nB"' : "";
        const preview = parseWorkbook(file.original, {
          maxRows: 10,
          maxColumns: 10,
          maxWorksheets: 2,
        });
        expect(preview?.worksheets[0]?.rows[0]?.[0]).toBe("A\nBA\nB");
        expect(await file.revise('"A\nB",19,TRUE,45000,38' + peer)).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
        expect(file.sequence()).toBe(1);

        expect(await file.revise('"A\nCA\nB",19,TRUE,45000,38' + peer)).toBe("revised");
        const saved = await file.bytes();
        expect(getWorkFormatAdapter("xlsx")?.decode(saved)).toBe(
          '"A\nCA\nB",19,TRUE,45000,' + peer,
        );
        const xml = new TextDecoder().decode(readWorkZip(saved).get(path));
        expect(xml).toContain(bold("A\nC") + italic("A\nB"));
        if (shared) expect(xml).toContain(runs);
      },
    );

    it("keeps all inline runs when changing another cell, then edits only the matching runs", async () => {
      const parts = workbookParts();
      const first = "xl/worksheets/sheet1.xml";
      const prefix = '<r><t xml:space="preserve">Q&#49; </t></r>';
      const label = prefix + bold("Sa") + bold("les");
      substitute(parts, first, "<t>Label</t>", label);
      const file = await open("xlsx", parts);
      expect(await file.revise("Q1 Sales,22,TRUE,45000,38")).toBe("revised");
      substitute(parts, first, ">19<", ">22<");
      substitute(parts, first, "<v>38</v>", "");
      substitute(parts, "xl/worksheets/totals.xml", "<v>42</v>", "");
      substitute(parts, "xl/workbook.xml", 'fullCalcOnLoad="0"', 'fullCalcOnLoad="1"');
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));

      const next = '"Q1 Tax, A & B ",22,TRUE,45000,';
      expect(await file.revise(next, 2)).toBe("revised");
      substitute(
        parts,
        first,
        label,
        prefix + '<r><rPr><b/></rPr><t xml:space="preserve">Tax, A &amp; B </t></r>' + bold(""),
      );
      const saved = await file.bytes();
      expect(getWorkFormatAdapter("xlsx")?.decode(saved)).toBe(next);
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));
    });

    it("splits a formatted shared string without changing peers on either sheet or borrowing another style", async () => {
      const parts = sharedWorkbookParts();
      const first = "xl/worksheets/sheet1.xml";
      const strings = "xl/sharedStrings.xml";
      substitute(parts, strings, "<t>Sales</t>", italic("Sa") + italic("les"));
      const file = await open("xlsx", parts);
      expect(await file.revise("Year,19,TRUE,45000,38,Sales")).toBe("revised");
      substitute(parts, first, "<v>1</v>", "<v>2</v>");
      substitute(parts, first, "<v>38</v>", "");
      substitute(parts, "xl/worksheets/totals.xml", "<v>5</v>", "");
      substitute(parts, "xl/workbook.xml", 'fullCalcOnLoad="0"', 'fullCalcOnLoad="1"');
      substitute(parts, strings, 'uniqueCount="2"', 'uniqueCount="3"');
      substitute(parts, strings, "</sst>", `<si>${italic("Year")}${italic("")}</si></sst>`);
      const saved = await file.bytes();
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));

      const reopened = await open("xlsx", readWorkZip(saved));
      const next = "=1+2,19,TRUE,45000,,Sales";
      expect(await reopened.revise(next)).toBe("revised");
      substitute(parts, strings, italic("Year"), italic("=1+2"));
      const updated = await reopened.bytes();
      expect(getWorkFormatAdapter("xlsx")?.decode(updated)).toBe(next);
      expect(readWorkZip(updated)).toEqual(readWorkZip(packageBytes(parts)));
      const sheets = parseWorkbook(updated, {
        maxRows: 10,
        maxColumns: 10,
        maxWorksheets: 2,
      })?.worksheets;
      expect(sheets?.[0]?.rows[0]).toEqual(["=1+2", 19, true, 45000, "", "Sales"]);
      expect(sheets?.[1]?.rows[1]).toEqual(["Year", "Sales"]);
    });

    it("reuses a formatted shared string slot across repeated joins and splits", async () => {
      const parts = sharedWorkbookParts();
      const strings = "xl/sharedStrings.xml";
      substitute(parts, strings, "<t>Sales</t>", bold("Sales"));
      const file = await open("xlsx", parts);
      expect(await file.revise("First,19,TRUE,45000,38,Sales")).toBe("revised");
      const expected = readWorkZip(await file.bytes());
      expect(await file.revise("Sales,19,TRUE,45000,,Sales", 2)).toBe("revised");
      expect(await file.revise("Second,19,TRUE,45000,,Sales", 3)).toBe("revised");
      expect(await file.revise("Sales,19,TRUE,45000,,Sales", 4)).toBe("revised");
      expect(await file.revise("Third,19,TRUE,45000,,Sales", 5)).toBe("revised");
      substitute(expected, strings, bold("First"), bold("Third"));
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(expected)));
    });

    it("leaves unsupported shared strings and another edit's destination intact", async () => {
      const parts = sharedWorkbookParts();
      const strings = "xl/sharedStrings.xml";
      const unsupported = '<si><t>Other</t><phoneticPr fontId="0"/></si>';
      substitute(parts, "xl/worksheets/totals.xml", "<v>0</v>", "<v>1</v>");
      substitute(parts, strings, "<t>Sales</t>", bold("Sales"));
      substitute(parts, strings, 'uniqueCount="2"', 'uniqueCount="3"');
      substitute(parts, strings, "</sst>", `${unsupported}</sst>`);
      const file = await open("xlsx", parts);
      expect(await file.revise("New,19,TRUE,45000,38,Year")).toBe("revised");
      substitute(parts, strings, 'uniqueCount="3"', 'uniqueCount="4"');
      substitute(parts, strings, "</sst>", `<si>${bold("New")}</si></sst>`);
      expect(readWorkZip(await file.bytes()).get(strings)).toEqual(
        readWorkZip(packageBytes(parts)).get(strings),
      );
    });

    it("reuses shared text only when the full edited runs match, including during a swap", async () => {
      const parts = sharedWorkbookParts();
      const strings = "xl/sharedStrings.xml";
      const first = "xl/worksheets/sheet1.xml";
      substitute(parts, strings, "<t>Sales</t>", bold("Sales"));
      const file = await open("xlsx", parts);
      expect(await file.revise("Year,19,TRUE,45000,38,Year")).toBe("revised");
      const saved = readWorkZip(await file.bytes());
      expect(saved.get(strings)).toEqual(readWorkZip(file.original).get(strings));
      expect(new TextDecoder().decode(saved.get(first)).match(/<v>0<\/v>/g)).toHaveLength(2);
      expect(await file.revise("First,19,TRUE,45000,,Second", 2)).toBe("revised");
      const split = readWorkZip(await file.bytes());
      expect(await file.revise("Second,19,TRUE,45000,,First", 3)).toBe("revised");
      const swapped = readWorkZip(await file.bytes());
      expect(swapped.get(strings)).toEqual(split.get(strings));
      expect(swapped.get("xl/worksheets/totals.xml")).toEqual(
        saved.get("xl/worksheets/totals.xml"),
      );
    });

    it("keeps supported Excel font properties intact when replacing a label", async () => {
      const parts = workbookParts();
      const path = "xl/worksheets/sheet1.xml";
      const properties =
        '<rPr><rFont val="Aptos"/><b val="1"/><sz val="11.5"/><color theme="1" tint="-0.25"/><u val="single"/><scheme val="minor"/></rPr>';
      substitute(parts, path, "<t>Label</t>", `<r>${properties}<t>Label</t></r>`);
      const file = await open("xlsx", parts);
      expect(await file.revise("Year,19,TRUE,45000,38")).toBe("revised");
      expect(new TextDecoder().decode(readWorkZip(await file.bytes()).get(path))).toContain(
        `<r>${properties}<t>Year</t></r>`,
      );
    });

    it.each([
      ["a replacement across styles", bold("Sa") + italic("les"), "Year"],
      ["an insertion between styles", bold("Sa") + italic("les"), "Sa-les"],
      ["a repeated label across styles", bold("Sales") + italic("Sales"), "Sales"],
      ["phonetic annotations", bold("Sales") + '<rPh sb="0" eb="1"><t>S</t></rPh>', "Year"],
      ["unsupported formatting", "<r><rPr><extLst/></rPr><t>Sales</t></r>", "Year"],
      ["an unknown font attribute", '<r><rPr><b unknown="1"/></rPr><t>Sales</t></r>', "Year"],
      ["an invalid bold setting", '<r><rPr><b val="yes_or_no"/></rPr><t>Sales</t></r>', "Year"],
      ["an invalid color", '<r><rPr><color rgb="red"/></rPr><t>Sales</t></r>', "Year"],
      ["a missing font size", "<r><rPr><sz/></rPr><t>Sales</t></r>", "Year"],
      ["an encoded character", bold("_x000D_"), "Year"],
      ["an escape in the replacement", bold("Sales"), "_x000D_"],
    ])(
      "refuses formatted Excel edits with %s before saving any cells",
      async (_reason, runs, value) => {
        for (const shared of [false, true]) {
          const parts = shared ? sharedWorkbookParts() : workbookParts();
          const path = shared ? "xl/sharedStrings.xml" : "xl/worksheets/sheet1.xml";
          substitute(parts, path, shared ? "<t>Sales</t>" : "<t>Label</t>", runs);
          const file = await open("xlsx", parts);
          const original = getWorkFormatAdapter("xlsx")?.decode(file.original);
          if (!original) throw new Error("Unreadable workbook fixture");
          const next = original.replace(/^[^,]+,19,/, `${value},22,`);
          expect(await file.revise(next)).toBe("unsupported");
          expect(await file.bytes()).toEqual(file.original);
          expect(file.append).not.toHaveBeenCalled();
          expect(file.sequence()).toBe(1);
        }
      },
    );

    it("edits one shared string without changing its peers on either sheet, then reopens and edits again", async () => {
      const parts = sharedWorkbookParts();
      const file = await open("xlsx", parts);
      const first = "xl/worksheets/sheet1.xml";
      const strings = "xl/sharedStrings.xml";
      const label = '"=Q1, <sales> & costs "';
      expect(await file.revise(`${label},19,TRUE,45000,38,Sales`)).toBe("revised");
      const saved = await file.bytes();
      expect(getWorkFormatAdapter("xlsx")?.decode(saved)).toBe(`${label},19,TRUE,45000,,Sales`);
      substitute(parts, first, "<v>1</v>", "<v>2</v>");
      substitute(parts, first, "<v>38</v>", "");
      substitute(parts, "xl/worksheets/totals.xml", "<v>5</v>", "");
      substitute(parts, "xl/workbook.xml", 'fullCalcOnLoad="0"', 'fullCalcOnLoad="1"');
      substitute(parts, strings, 'uniqueCount="2"', 'uniqueCount="3"');
      substitute(
        parts,
        strings,
        "</sst>",
        '<si><t xml:space="preserve">=Q1, &lt;sales&gt; &amp; costs </t></si></sst>',
      );
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));

      const reopened = await open("xlsx", readWorkZip(saved));
      expect(await reopened.revise("Updated,19,TRUE,45000,,Sales")).toBe("revised");
      const updated = await reopened.bytes();
      expect(getWorkFormatAdapter("xlsx")?.decode(updated)).toBe("Updated,19,TRUE,45000,,Sales");
      substitute(parts, strings, "=Q1, &lt;sales&gt; &amp; costs ", "Updated");
      expect(readWorkZip(updated)).toEqual(readWorkZip(packageBytes(parts)));

      // Joining the original label and splitting it again must not grow the table.
      expect(await reopened.revise("Sales,19,TRUE,45000,,Sales", 2)).toBe("revised");
      expect(await reopened.revise("New,19,TRUE,45000,,Sales", 3)).toBe("revised");
      substitute(parts, strings, ">Updated<", ">New<");
      expect(readWorkZip(await reopened.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    it("shares a new plain label across edits without borrowing rich formatting or changing another sheet", async () => {
      const parts = sharedWorkbookParts();
      const strings = "xl/sharedStrings.xml";
      substitute(parts, strings, ' count="4" uniqueCount="2"', "");
      const file = await open("xlsx", parts);
      expect(await file.revise("Year,19,TRUE,45000,38,Year")).toBe("revised");
      const saved = readWorkZip(await file.bytes());
      const xml = new TextDecoder().decode(saved.get(strings));
      expect(xml).toContain("<si><r><rPr><b/></rPr><t>Year</t></r></si><si><t>Sales</t></si>");
      expect(xml.match(/<si>/g)).toHaveLength(3);
      expect(
        new TextDecoder().decode(saved.get("xl/worksheets/sheet1.xml")).match(/<v>2<\/v>/g),
      ).toHaveLength(2);
      expect(await file.revise("Year,19,TRUE,45000,,Sales", 2)).toBe("revised");
      const updated = await file.bytes();
      expect(getWorkFormatAdapter("xlsx")?.decode(updated)).toBe("Year,19,TRUE,45000,,Sales");
      expect(readWorkZip(updated).get(strings)).toEqual(saved.get(strings));
    });

    it("keeps a shared entry needed as another cell's destination in the same save", async () => {
      const parts = sharedWorkbookParts();
      const strings = "xl/sharedStrings.xml";
      substitute(
        parts,
        strings,
        'uniqueCount="2"',
        `xmlns:x="urn:example" x:note=' uniqueCount="2"' uniqueCount='2'`,
      );
      const file = await open("xlsx", parts);
      expect(await file.revise("First,19,TRUE,45000,38,Second")).toBe("revised");
      const saved = readWorkZip(await file.bytes());
      expect(new TextDecoder().decode(saved.get(strings))).toContain(
        `x:note=' uniqueCount="2"' uniqueCount='4'`,
      );
      expect(await file.revise("New,19,TRUE,45000,,First", 2)).toBe("revised");
      const updated = await file.bytes();
      expect(getWorkFormatAdapter("xlsx")?.decode(updated)).toBe("New,19,TRUE,45000,,First");
      expect(readWorkZip(updated).get("xl/worksheets/totals.xml")).toEqual(
        saved.get("xl/worksheets/totals.xml"),
      );
    });

    it("refuses a split that would exceed the workbook's XML node limit on reopen", async () => {
      const parts = sharedWorkbookParts();
      const nodes = [...parts.values()].reduce(
        (sum, bytes) => sum + parseOfficeXml(bytes).count,
        0,
      );
      // Splitting two labels adds four nodes and removing two cached values frees only two.
      const extra = MAX_OFFICE_XML_NODES - nodes;
      substitute(parts, "xl/styles.xml", 'count="2"', `count="${extra + 2}"`);
      substitute(parts, "xl/styles.xml", "</cellXfs>", "<xf/>".repeat(extra) + "</cellXfs>");
      const file = await open("xlsx", parts);
      expect(await file.revise("First,19,TRUE,45000,38,Second")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(await file.revise("First,19,TRUE,45000,38,Sales")).toBe("revised");
    });

    it.each([
      ["xl/sharedStrings.xml", "<t>Sales</t>", "<r><rPr><b/></rPr><t>Sales</t><t/></r>"],
      ["xl/sharedStrings.xml", "<t>Sales</t>", '<t>Sales</t><phoneticPr fontId="0"/>'],
      ["xl/sharedStrings.xml", "<t>Sales</t>", "<t>Sale</t><t>s</t>"],
      ["xl/sharedStrings.xml", 'uniqueCount="2"', 'uniqueCount="3"'],
      ["xl/sharedStrings.xml", 'count="4"', 'count="3"'],
      ["xl/worksheets/sheet1.xml", "<v>1</v>", "<v>1.5</v>"],
      ["xl/worksheets/sheet1.xml", 's="0" t="s"', 's="0" t="s" vm="1"'],
      ["xl/worksheets/sheet1.xml", "<v>1</v>", "<v>1</v><extLst/>"],
      ["xl/worksheets/totals.xml", "<v>1</v>", "<v>2</v>"],
    ])(
      "refuses a shared string edit with unsupported structure in %s (%s to %s)",
      async (path, from, to) => {
        const parts = sharedWorkbookParts();
        substitute(parts, path, from, to);
        const file = await open("xlsx", parts);
        expect(await file.revise("Updated,22,TRUE,45000,38,Sales")).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
        expect(file.sequence()).toBe(1);
      },
    );

    it("refuses shared text that Excel would truncate or interpret as an escape", async () => {
      const file = await open("xlsx", sharedWorkbookParts());
      for (const label of ["x".repeat(32768), "_x000A_"]) {
        expect(await file.revise(`${label},19,TRUE,45000,38,Sales`)).toBe("unsupported");
      }
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
    });

    it("keeps a final formula-only row addressable through consecutive edits after clearing the cache", async () => {
      const parts = workbookParts();
      substitute(
        parts,
        "xl/worksheets/sheet1.xml",
        "</sheetData>",
        '<row r="2"><c r="A2"><f>SUM(B1:E1)</f><v>45057</v></c></row></sheetData>',
      );
      const file = await open("xlsx", parts);
      expect(await file.revise("Label,22,TRUE,45000,38\n45057")).toBe("revised");
      expect(await file.revise("Label,23,TRUE,45000,\n", 2)).toBe("revised");
      expect(getWorkFormatAdapter("xlsx")?.decode(await file.bytes())).toBe(
        "Label,23,TRUE,45000,\n",
      );
    });

    it.each(["9007199254740993", "1e-900", "2e-308", "1e309", "0.1234567890123456"])(
      "refuses a numeric revision that Excel cannot retain (%s)",
      async (value) => {
        const file = await open("xlsx", workbookParts());
        expect(await file.revise(`Label,${value},TRUE,45000,38`)).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
      },
    );

    it("repairs an older Work shape transform on edit and keeps the original 4:3 frame", async () => {
      const adapter = getWorkFormatAdapter("pptx");
      if (!adapter) throw new Error("missing adapter");
      const parts = readWorkZip(adapter.encode("# Original\n- Body"));
      substitute(
        parts,
        "ppt/presentation.xml",
        'cx="12192000" cy="6858000" type="screen16x9"',
        'cx="9144000" cy="6858000" type="screen4x3"',
      );
      const path = "ppt/slides/slide1.xml";
      const originalSlide = new TextDecoder()
        .decode(parts.get(path))
        .replaceAll("11277600", "8229600");
      parts.set(
        path,
        new TextEncoder().encode(
          originalSlide
            .replaceAll("<p:spPr><a:xfrm>", "<p:spPr><p:xfrm>")
            .replaceAll("</a:xfrm><a:prstGeom ", "</p:xfrm><a:prstGeom "),
        ),
      );
      const file = await open("pptx", parts);
      expect(await file.revise("# Edited\n- Body")).toBe("revised");
      parts.set(path, new TextEncoder().encode(originalSlide.replace(">Original<", ">Edited<")));
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    it("edits slide text in presentation order without changing the template, size, group, notes or other slides", async () => {
      const parts = presentationParts();
      const file = await open("pptx", parts);
      const text = "# Report & results\n- Review\n---\n# Last\n- Fixed";
      expect(await file.revise(text)).toBe("revised");
      const saved = await file.bytes();
      expect(getWorkFormatAdapter("pptx")?.decode(saved)).toBe(text);
      substitute(parts, "ppt/slides/slide2.xml", ">First<", ">Report &amp; results<");
      substitute(parts, "ppt/slides/slide2.xml", ">enue<", ">iew<");
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));
    });

    const slidePath = "ppt/slides/slide2.xml";
    function slideRun(text: string, properties = "") {
      return `<a:r>${properties}<a:t>${text}</a:t></a:r>`;
    }
    function splitBody(properties = "", between = "") {
      return slideRun("Rev", properties) + between + slideRun("enue", properties);
    }
    const defaultStyle = '<a:rPr lang="en-US" dirty="0"/>';
    const originalTitle = slideRun("First", defaultStyle);
    const originalBody = slideRun("Rev", defaultStyle) + slideRun("enue", '<a:rPr b="1"/>');

    function presentationWithSubtitle(runs?: string) {
      const parts = presentationParts();
      substitute(parts, slidePath, 'type="title"', 'type="ctrTitle"');
      const body =
        runs === undefined
          ? ""
          : '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="ctr"/>' +
            runs +
            '<a:endParaRPr lang="en-US"/></a:p></p:txBody>';
      substitute(
        parts,
        slidePath,
        "</p:sp>",
        '</p:sp><p:sp><p:nvSpPr><p:cNvPr id="7" name="Subtitle"/>' +
          '<p:cNvSpPr><a:spLocks noTextEdit="0"/></p:cNvSpPr>' +
          '<p:nvPr><p:ph type="subTitle" idx="2"/></p:nvPr></p:nvSpPr><p:spPr/>' +
          body +
          "</p:sp>",
      );
      return parts;
    }

    it("revises a styled subtitle and reopens it without changing adjacent text or other parts", async () => {
      const style = '<a:rPr i="1" sz="2400"><a:latin typeface="Georgia"/></a:rPr>';
      const parts = presentationWithSubtitle(
        slideRun("FY&#50;6 ", defaultStyle) +
          splitBody(style) +
          "</a:p><a:p/><a:p>" +
          slideRun("Internal"),
      );
      const file = await open("pptx", parts);
      const adapter = getWorkFormatAdapter("pptx");
      const original = "# First\n- FY26 Revenue\n- Internal\n- Revenue\n---\n# Last\n- Fixed";
      expect(adapter?.decode(file.original)).toBe(original);
      const text = original.replace("FY26 Revenue", "FY26 Sales & <costs>");
      expect(await file.revise(text)).toBe("revised");
      const saved = await file.bytes();
      expect(adapter?.decode(saved)).toBe(text);
      substitute(parts, slidePath, ">Rev<", ">Sales &amp; &lt;costs&gt;<");
      substitute(parts, slidePath, ">enue<", "><");
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));

      const second = text.replace("Internal", "Public").replace("Revenue", "Review");
      expect(await file.revise(second, 2)).toBe("revised");
      const reopened = await file.bytes();
      expect(adapter?.decode(reopened)).toBe(second);
      substitute(parts, slidePath, ">Internal<", ">Public<");
      substitute(parts, slidePath, ">enue<", ">iew<");
      expect(readWorkZip(reopened)).toEqual(readWorkZip(packageBytes(parts)));
      expect(file.sequence()).toBe(3);
    });

    it("protects locked subtitles while allowing an adjacent body edit", async () => {
      const parts = presentationWithSubtitle(splitBody());
      substitute(parts, slidePath, 'noTextEdit="0"', 'noTextEdit="true"');
      const file = await open("pptx", parts);
      expect(await file.revise("# First\n- Sales\n- Review\n---\n# Last\n- Fixed")).toBe(
        "unsupported",
      );
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(await file.revise("# First\n- Revenue\n- Review\n---\n# Last\n- Fixed")).toBe(
        "revised",
      );
      substitute(parts, slidePath, originalBody, originalBody.replace("enue", "iew"));
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    it.each(["Sales ", " Sales", "   "])(
      "keeps a locked subtitle's spaces when editing the title (%j)",
      async (text) => {
        const parts = presentationWithSubtitle(slideRun(text));
        substitute(parts, slidePath, 'noTextEdit="0"', 'noTextEdit="true"');
        const file = await open("pptx", parts);
        const adapter = getWorkFormatAdapter("pptx");
        const edited = `# Edited\n- ${text}\n- Revenue\n---\n# Last\n- Fixed`;
        expect(await file.revise(edited)).toBe("revised");
        const bytes = await file.bytes();
        expect(adapter?.decode(bytes)).toBe(edited);
        substitute(parts, slidePath, ">First<", ">Edited<");
        expect(readWorkZip(bytes)).toEqual(readWorkZip(packageBytes(parts)));
      },
    );

    it("preserves grouped subtitle lines but does not edit inside the group", async () => {
      const parts = presentationParts();
      substitute(
        parts,
        slidePath,
        'name="Logo"/><p:cNvSpPr/><p:nvPr/>',
        'name="Logo"/><p:cNvSpPr/><p:nvPr><p:ph type="subTitle" idx="2"/></p:nvPr>',
      );
      const file = await open("pptx", parts);
      const edited = "# Edited\n- Revenue\n- Revenue\n---\n# Last\n- Fixed";
      expect(await file.revise(edited.replace("Revenue\n---", "New\n---"))).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(await file.revise(edited)).toBe("revised");
      substitute(parts, slidePath, ">First<", ">Edited<");
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    it.each(["body", "title"])(
      "skips a grouped %s placeholder without a text body",
      async (type) => {
        const parts = presentationParts();
        substitute(
          parts,
          slidePath,
          'name="Logo"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Revenue</a:t></a:r></a:p></p:txBody>',
          `name="Logo"/><p:cNvSpPr/><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:spPr/>`,
        );
        const file = await open("pptx", parts);
        expect(await file.revise("# Edited\n- Revenue\n---\n# Last\n- Fixed")).toBe("revised");
        substitute(parts, slidePath, ">First<", ">Edited<");
        expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
      },
    );

    it.each(["&#xA;", "&#13;"])(
      "preserves a subtitle containing a line break (%s)",
      async (breakText) => {
        const parts = presentationWithSubtitle(slideRun("Sales" + breakText + "Plan"));
        const file = await open("pptx", parts);
        const edited = "# Edited\n- Sales Plan\n- Revenue\n---\n# Last\n- Fixed";
        expect(await file.revise(edited.replace("Sales Plan", "Updated"))).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(await file.revise(edited)).toBe("revised");
        substitute(parts, slidePath, ">First<", ">Edited<");
        expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
      },
    );

    it("keeps an empty subtitle shape without a text body when editing the title", async () => {
      const parts = presentationWithSubtitle();
      const file = await open("pptx", parts);
      expect(await file.revise("# Edited\n- Revenue\n---\n# Last\n- Fixed")).toBe("revised");
      substitute(parts, slidePath, ">First<", ">Edited<");
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    it.each([
      ["omitting a subtitle", originalBody, ""],
      ["inserting between subtitle styles", originalBody, "- Rev-enue\n"],
      ["crossing a subtitle break", splitBody("", "<a:br/>"), "- Sales\n"],
    ])("leaves the file and journal unchanged when %s", async (_label, runs, line) => {
      const file = await open("pptx", presentationWithSubtitle(runs));
      expect(await file.revise(`# Edited\n${line}- Review\n---\n# Last\n- Fixed`)).toBe(
        "unsupported",
      );
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(file.sequence()).toBe(1);
    });

    it("revises split text in a centered title and body while preserving the rest of the deck", async () => {
      const parts = presentationParts();
      const style =
        '<a:rPr lang="en-US" b="1"><a:solidFill><a:srgbClr val="276A89"/></a:solidFill></a:rPr>';
      substitute(parts, slidePath, 'type="title"', 'type="ctrTitle"');
      substitute(
        parts,
        slidePath,
        originalTitle,
        '<a:pPr algn="ctr"/>' +
          slideRun("20&#50;6 ") +
          slideRun("Q1 Dr", style) +
          slideRun("a", style) +
          slideRun("ft copy", style) +
          slideRun("&#33;", style) +
          '<a:endParaRPr lang="en-US"/>',
      );
      substitute(parts, slidePath, originalBody, "<a:r><a:t/></a:r>" + splitBody());
      const file = await open("pptx", parts);
      const text = "# 2026 Q1 Plan & <scope> copy!\n- Sales\n---\n# Last\n- Fixed";
      expect(await file.revise(text)).toBe("revised");
      const saved = await file.bytes();
      expect(getWorkFormatAdapter("pptx")?.decode(saved)).toBe(text);
      substitute(parts, slidePath, ">Q1 Dr<", ">Q1 Plan &amp; &lt;scope&gt;<");
      substitute(parts, slidePath, ">a<", "><");
      substitute(parts, slidePath, ">ft copy<", "> copy<");
      substitute(parts, slidePath, ">Rev<", ">Sales<");
      substitute(parts, slidePath, ">enue<", "><");
      expect(readWorkZip(saved)).toEqual(readWorkZip(packageBytes(parts)));

      const second = "# 2026 Q1 Final!\n- Net Sales\n---\n# Last\n- Fixed";
      expect(await file.revise(second, 2)).toBe("revised");
      expect(getWorkFormatAdapter("pptx")?.decode(await file.bytes())).toBe(second);
      expect(file.sequence()).toBe(3);
    });

    it("inserts at a split in an identically formatted title and keeps both runs", async () => {
      const parts = presentationParts();
      substitute(
        parts,
        slidePath,
        originalTitle,
        slideRun("Fi", defaultStyle) + slideRun("rst", defaultStyle),
      );
      const file = await open("pptx", parts);
      const text = "# Fi🔹rst\n- Revenue\n---\n# Last\n- Fixed";
      expect(await file.revise(text)).toBe("revised");
      substitute(parts, slidePath, ">Fi<", ">Fi🔹<");
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    it("keeps a locked title intact while allowing a split body revision", async () => {
      const parts = presentationParts();
      substitute(
        parts,
        slidePath,
        '<a:spLocks noGrp="1"/>',
        '<a:spLocks noGrp="1" noTextEdit="1"/>',
      );
      substitute(parts, slidePath, originalTitle, slideRun("Fi") + slideRun("rst"));
      substitute(parts, slidePath, originalBody, splitBody());
      const file = await open("pptx", parts);
      expect(await file.revise("# Plan\n- Sales\n---\n# Last\n- Fixed")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(await file.revise("# First\n- Sales\n---\n# Last\n- Fixed")).toBe("revised");
      substitute(parts, slidePath, ">Rev<", ">Sales<");
      substitute(parts, slidePath, ">enue<", "><");
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    it("keeps character animations bound to the unchanged shape", async () => {
      const parts = presentationParts();
      substitute(parts, slidePath, originalBody, splitBody());
      substitute(
        parts,
        slidePath,
        "</p:sld>",
        '<p:timing><p:tnLst><p:anim><p:cBhvr><p:cTn id="1"/><p:tgtEl>' +
          '<p:spTgt spid="3"><p:txEl><p:charRg st="4" end="6"/></p:txEl></p:spTgt>' +
          "</p:tgtEl></p:cBhvr></p:anim></p:tnLst></p:timing></p:sld>",
      );
      const file = await open("pptx", parts);
      expect(await file.revise("# First\n- Sales\n---\n# Last\n- Fixed")).toBe("unsupported");
      expect(await file.bytes()).toEqual(file.original);
      expect(file.append).not.toHaveBeenCalled();
      expect(await file.revise("# Edited\n- Revenue\n---\n# Last\n- Fixed")).toBe("revised");
      substitute(parts, slidePath, ">First<", ">Edited<");
      expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
    });

    const linked =
      '<a:rPr><a:hlinkClick action="ppaction://hlinkshowjump?jump=nextslide"/></a:rPr>';
    it.each(["a:defPPr", "a:lvl1pPr"])(
      "preserves a hyperlink inherited from the text body's %s defaults",
      async (level) => {
        const parts = presentationParts();
        const defaults = linked.replaceAll("a:rPr", "a:defRPr");
        substitute(
          parts,
          slidePath,
          "<a:lstStyle/><a:p>" + originalBody,
          `<a:lstStyle><${level}>${defaults}</${level}></a:lstStyle><a:p>` + splitBody(),
        );
        const file = await open("pptx", parts);
        expect(await file.revise("# First\n- Sales\n---\n# Last\n- Fixed")).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
        expect(await file.revise("# First\n- Revenue!\n---\n# Last\n- Fixed")).toBe("revised");
        substitute(parts, slidePath, ">enue<", ">enue!<");
        expect(readWorkZip(await file.bytes())).toEqual(readWorkZip(packageBytes(parts)));
      },
    );

    it.each([
      ["different styles", originalBody, "Sales"],
      [
        "different fonts",
        slideRun("Rev", '<a:rPr><a:latin typeface="Arial"/></a:rPr>') +
          slideRun("enue", '<a:rPr><a:latin typeface="Georgia"/></a:rPr>'),
        "Sales",
      ],
      ["one missing style", slideRun("Rev", defaultStyle) + slideRun("enue"), "Sales"],
      ["an insertion between styles", originalBody, "Rev-enue"],
      ["an ambiguous deletion", originalBody.replace("enue", "Rev"), "Rev"],
      ["a break", splitBody("", "<a:br/>"), "Sales"],
      [
        "a field",
        splitBody(
          "",
          '<a:fld id="{2E33A96D-7F74-4CFA-B951-36029F6DFE13}" type="slidenum"><a:t>1</a:t></a:fld>',
        ),
        "Sales",
      ],
      ["misplaced paragraph properties", splitBody("", "<a:pPr/>"), "Sales"],
      ["duplicate run properties", splitBody("<a:rPr/><a:rPr/>"), "Sales"],
      ["a hyperlink", splitBody(linked), "Sales"],
      [
        "a paragraph hyperlink",
        "<a:pPr>" + linked.replaceAll("a:rPr", "a:defRPr") + "</a:pPr>" + splitBody(),
        "Sales",
      ],
      ["an extension", splitBody("<a:rPr><a:extLst/></a:rPr>"), "Sales"],
      ["extra run metadata", splitBody().replaceAll("<a:r>", '<a:r custom="1">'), "Sales"],
      ["extra text metadata", splitBody().replaceAll("<a:t>", '<a:t custom="1">'), "Sales"],
    ])(
      "leaves the whole presentation and journal intact when a body edit crosses %s",
      async (_label, runs, bullet) => {
        const parts = presentationParts();
        substitute(parts, slidePath, originalBody, runs);
        const file = await open("pptx", parts);
        expect(await file.revise(`# Edited\n- ${bullet}\n---\n# Last\n- Fixed`)).toBe(
          "unsupported",
        );
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
        expect(file.sequence()).toBe(1);
      },
    );

    it.each([
      ["docx", "editing across styles", wordParts, "New\nTotal\nReview"],
      ["docx", "overwriting a tracked change", wordParts, "Annual Draft\nTotal\nChanged"],
      [
        "xlsx",
        "renaming a table column without its table definition",
        tableParts,
        "Month,19,TRUE,45000,38",
      ],
      ["xlsx", "replacing a formula result", workbookParts, "Label,22,TRUE,45000,44"],
      ["xlsx", "changing a number to a formula", workbookParts, "Label,=1+1,TRUE,45000,38"],
      ["pptx", "removing a slide", presentationParts, "# First\n- Review"],
      ["pptx", "removing a title", presentationParts, "- Revenue\n---\n# Last\n- Fixed"],
      [
        "pptx",
        "adding a bullet",
        presentationParts,
        "# First\n- Review\n- Sales\n---\n# Last\n- Fixed",
      ],
    ] as const)(
      "refuses a %s revision that would lose structure by %s",
      async (format, _change, source, text) => {
        const file = await open(format, source());
        expect(await file.revise(text)).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
        expect(file.sequence()).toBe(1);
      },
    );

    it.each([
      ["xl/worksheets/sheet1.xml", "<sheetData>", "<sheetProtection/><sheetData>"],
      ["xl/worksheets/sheet1.xml", 'r="C1"', 'r="B1"'],
      ["xl/worksheets/totals.xml", "<f>", '<f t="array" ref="A1:B1">'],
      ["xl/worksheets/totals.xml", 'r="A1"', 'r="A1" vm="1"'],
      ["xl/worksheets/totals.xml", 'r="A1"', 'r="A1" cm="1"'],
      ["xl/worksheets/totals.xml", 'r="A1"', 'r="A1" t="inlineStr"'],
      ["xl/worksheets/totals.xml", "<v>0</v>", "<v>1</v>"],
      ["xl/workbook.xml", 'sheetId="2"', 'sheetId="1"'],
      ["xl/workbook.xml", 'calcId="42"', 'calcId="42" calcMode="manual"'],
    ])(
      "refuses ambiguous or protected workbook structure at %s (%s to %s)",
      async (path, from, to) => {
        const parts = workbookParts();
        substitute(parts, path, from, to);
        const file = await open("xlsx", parts);
        expect(await file.revise("Label,22,TRUE,45000,38")).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["ppt/presentation.xml", 'id="257"', 'id="256"'],
      ["ppt/slides/slide2.xml", 'id="4"', 'id="2"'],
      ["ppt/_rels/presentation.xml.rels", "slide2.xml", "slide1.xml"],
      ["[Content_Types].xml", "presentationml.slide+xml", "presentationml.notesSlide+xml"],
    ])(
      "rejects conflicting presentation ids, targets and types at %s (%s to %s)",
      async (path, from, to) => {
        const parts = presentationParts();
        substitute(parts, path, from, to);
        const file = await open("pptx", parts);
        expect(await file.revise("# Result\n- Review\n---\n# Last\n- Fixed")).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["word/_rels/document.xml.rels", "header1.xml", "unknown.xml"],
      ["word/_rels/document.xml.rels", "rId2", "rId1"],
      ["word/_rels/document.xml.rels", "header1.xml", "../../word/header1.xml"],
      ["word/_rels/document.xml.rels", "header1.xml", 'header1.xml" TargetMode="External'],
      [
        "[Content_Types].xml",
        "wordprocessingml.document.main",
        "ms-word.document.macroEnabled.main",
      ],
      ["[Content_Types].xml", "wordprocessingml.header", "ms-office.vbaProject"],
      ["[Content_Types].xml", "wordprocessingml.header", "digital-signature-xmlsignature"],
      ["word/document.xml", "</w:tbl>", "</w:tc>"],
      ["word/document.xml", "<w:body>", "<w:body><w:fldChar/>"],
      ["word/document.xml", "Annual ", "Annual &undefined;"],
      ["word/document.xml", "Annual ", "Annual &#x0;"],
      ["word/document.xml", "w:body", "w:body xmlns:w='urn:unrelated'"],
      ["word/document.xml", "<w:body>", "<w:body><!DOCTYPE broken>"],
      ["word/document.xml", 'r:id="rId1"', 'r:id="missing"'],
      ["word/document.xml", 'r:id="rId1"', 'r:id="rId2"'],
      ["word/_rels/document.xml.rels", "header1.xml", "comments.xml"],
    ])(
      "leaves the original and journal alone for an unsupported package with %s changed from %s to %s",
      async (path, from, to) => {
        const parts = wordParts();
        substitute(parts, path, from, to);
        const file = await open("docx", parts);
        expect(await file.revise("Annual Report\nTotal\nReview")).toBe("unsupported");
        expect(await file.bytes()).toEqual(file.original);
        expect(file.append).not.toHaveBeenCalled();
      },
    );
  });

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
      await writeFile(path, original, { flag: "wx" });
      await rename(path, renamedPath);
      const replaced = await service.mutate({ ...identity, expectedArtifactVersion: 3 }, context);
      expect(replaced.outcome.kind).toBe("stale");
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

  it("still restores an ordinary rename cancelled after the move", async () => {
    const filesystem = workFilesystemFixture();
    const controller = new AbortController();
    const { service } = createService({
      ...filesystem,
      rename: async (from, to) => {
        await filesystem.rename(from, to);
        controller.abort();
      },
    });
    const { outcome } = await service.mutate(
      {
        kind: "create-artifact",
        requestId: ids.request,
        projectId: ids.project,
        format: "markdown",
        displayName: "notes.md",
        content: "Original",
      },
      fullContext,
    );
    if (outcome.kind !== "created") throw new Error("create failed");
    const reply = await service.mutate(
      {
        kind: "rename-artifact",
        requestId: ids.request,
        projectId: ids.project,
        artifactId: outcome.artifact.artifactId,
        displayName: "renamed.md",
        expectedArtifactVersion: 1,
      },
      { ...fullContext, signal: controller.signal },
    );
    expect(reply.outcome.kind).toBe("interrupted");
    expect(filesystem.readBytes("/work/notes.md")).toBeDefined();
    expect(filesystem.readBytes("/work/renamed.md")).toBeUndefined();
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
