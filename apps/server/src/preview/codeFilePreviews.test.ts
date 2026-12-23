import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodePreviewCodeFileRequest,
  type PreviewCodeFileRequest,
  type WindowId,
  decodePreviewHostId,
  decodeWindowId,
  decodeCodeThreadId,
} from "@octant/contracts";
import { it, expect, vi } from "vitest";
import { liveCodeTestSourcePort } from "../code/codeDirectoryPort";
import { CodeFilePreviews } from "./codeFilePreviews";
import { buildPdfFixture } from "./previewTestFixtures";
import { PreviewService } from "./previewService";

it("binds each Code preview to the chosen local checkout and window and rechecks every read", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "code-preview-")));
  try {
    const hostId = decodePreviewHostId(randomUUID());
    const windowId = decodeWindowId(randomUUID());
    const choice = decodePreviewCodeFileRequest({
      threadId: randomUUID(),
      checkoutId: randomUUID(),
      projectId: randomUUID(),
      relativePath: "report.pdf",
    });
    const write = (text: string) =>
      writeFileSync(join(root, choice.relativePath), buildPdfFixture([[text]]));
    write("Local report");
    symlinkSync(join(root, ".."), join(root, "outside.pdf"));
    let current = true;
    let identity = "checkout-1";
    const resolve = vi.fn(async (_windowId: WindowId, selected: PreviewCodeFileRequest) => ({
      port: liveCodeTestSourcePort,
      folder: root,
      relativePath: selected.relativePath,
      identity,
      current: () => current,
    }));
    const files = new CodeFilePreviews({ hostId, uuid: randomUUID, resolve });
    expect(
      await files.mint(
        windowId,
        decodePreviewCodeFileRequest({ ...choice, relativePath: "outside.pdf" }),
      ),
    ).toBeUndefined();
    const target = await files.mint(windowId, choice);
    if (target === undefined) throw new Error("Expected file target");
    expect(target).toMatchObject({
      kind: "file",
      displayName: "report.pdf",
      boundCodeThreadId: choice.threadId,
    });
    expect(JSON.stringify(target)).not.toContain(root);
    expect(await files.mint(windowId, choice)).toEqual(target);
    expect(await files.resolveFile(undefined, target, 1_024)).toBeUndefined();
    expect(await files.resolveFile(decodeWindowId(randomUUID()), target, 1_024)).toBeUndefined();
    expect(
      await files.resolveFile(
        windowId,
        { ...target, boundCodeThreadId: decodeCodeThreadId(randomUUID()) },
        1_024,
      ),
    ).toBeUndefined();
    const service = new PreviewService({
      hostId,
      budget: { maxSniffBytes: 4096, maxByteSize: 1024 * 1024, maxRenderBytes: 1024 * 1024 },
      textBudget: { maxLinesPerChunk: 4, maxBytesPerChunk: 1024 },
      targetResolver: {
        async resolve(target, windowId, limit) {
          const source = await files.resolveFile(windowId, target, limit);
          return source === undefined ? { ok: false, code: "not-found" } : { ok: true, ...source };
        },
      },
      projectRootResolver: {
        async resolve() {
          return { ok: true, canonicalRoot: join(root, "wrong-checkout") };
        },
      },
    });
    const authority = {
      localWindowId: windowId,
      mode: "code",
      projectType: "code",
      activeProjectId: choice.projectId,
      activeHostId: hostId,
      activeThreadId: choice.threadId,
      posture: "plan",
    } as const;
    const opened = await service.open({ authority, target });
    if (opened.kind !== "limited-fidelity") throw new Error("Expected PDF preview");
    expect(opened.manifest.capabilities.canOpenExternally).toBe(false);
    const request = {
      authority,
      target,
      sourceVersion: opened.manifest.sourceVersion,
      afterSequence: 0,
      confirmPdfRead: async () => true,
    };
    expect(await service.readChunks(request)).toMatchObject({
      kind: "chunks",
      chunks: [
        {
          payload: {
            pageText: "Local report",
            sourceBase64: Buffer.from(buildPdfFixture([["Local report"]])).toString("base64"),
          },
        },
      ],
    });
    expect(await service.readChunks({ ...request, confirmPdfRead: async () => false })).toEqual({
      kind: "unauthorized",
      targetId: target.targetId,
    });
    write("Changed");
    expect(await service.readChunks(request)).toMatchObject({ kind: "stale" });
    writeFileSync(join(root, choice.relativePath), Buffer.alloc(1024 * 1024 + 1));
    expect(await service.open({ authority, target })).toMatchObject({
      kind: "too-large",
      byteSize: 1024 * 1024 + 1,
      canOpenExternally: false,
    });
    expect(await service.readChunks(request)).toMatchObject({ kind: "failed" });
    write("Changed");
    identity = "checkout-2";
    expect(await service.open({ authority, target })).toMatchObject({ kind: "unauthorized" });
    expect(await service.readChunks(request)).toMatchObject({ kind: "unauthorized" });
    expect(
      await service.handoff({
        authority: { ...authority, posture: "full" },
        target,
        principalKind: "local-window",
        kind: "open-external",
      }),
    ).toMatchObject({ kind: "unauthorized" });
    expect(await files.mint(windowId, choice)).not.toEqual(target);
    identity = "checkout-1";
    current = false;
    expect(
      await service.refresh({ authority, target, knownVersion: request.sourceVersion }),
    ).toMatchObject({ kind: "unauthorized" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
