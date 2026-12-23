import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeHostAnswer } from "@octant/contracts";
import {
  CloudDocumentBrowseResult,
  CloudDocumentOpenResult,
  CloudDocumentRoots,
  decodeCloudDocumentRequest,
} from "@octant/contracts/cloud-documents";
import { Effect } from "effect";
import { it, expect, onTestFinished, vi } from "vitest";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import type { CloudDocumentBroker, CloudDocumentGrant } from "./cloudDocumentBroker";
import { createCloudDocumentService } from "./cloudDocumentService";

it("reopens a Picker selection, binds only the chosen file and reads back one guarded edit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-google-documents-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const context = { mode: "work", projectId: randomUUID(), threadId: randomUUID() } as const;
  const scope = {
    ...context,
    principalId: "person",
    actor: "person",
    bindingId: "local",
    plan: false,
  } as const;
  const connect = {
    route: "personal",
    service: "drive",
    clientId: "desktop.apps.googleusercontent.com",
    offline: true,
    permission: "read-write",
    picker: true,
  } as const;
  const account = "fixture-user";
  const attemptId = randomUUID();
  const id = "selected-doc";
  const grant: CloudDocumentGrant = {
    ...connect,
    account,
    candidates: [id],
    connectionId: randomUUID(),
    generation: 1,
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  };
  const broker: CloudDocumentBroker = {
    start: async () => ({
      attemptId,
      authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    }),
    status: async () => ({ status: "connected", grant, candidates: [id] }),
    cancel: async () => {},
    disconnect: async () => true,
    list: async () => [grant],
    access: async () => ({ ...grant, accessToken: "synthetic-access" }),
  };
  let text = "Before";
  let revisionId = "before-revision";
  const posts: unknown[] = [];
  const fetch = Object.assign(
    vi.fn(async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.origin + url.pathname;
      const editor = "https://docs.googleapis.com/v1/documents/" + id;
      if (path === "https://www.googleapis.com/drive/v3/about")
        return Response.json({ user: { permissionId: account } });
      if (path === "https://www.googleapis.com/drive/v3/files/root")
        return Response.json({
          id: "my-drive",
          name: "Drive",
          mimeType: "application/vnd.google-apps.folder",
          version: "1",
          trashed: false,
          capabilities: { canAddChildren: true },
        });
      if (path === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST")
        throw new Error("Creation reply lost");
      if (path === "https://www.googleapis.com/drive/v3/files/" + id)
        return Response.json({
          id,
          name: "Outline",
          mimeType: "application/vnd.google-apps.document",
          version: "30",
          trashed: false,
          isAppAuthorized: true,
          capabilities: { canEdit: true, canModifyContent: true, canCopy: true },
        });
      if (path === editor)
        return Response.json({
          documentId: id,
          revisionId,
          body: {
            content: [
              {
                startIndex: 1,
                endIndex: 2 + text.length,
                paragraph: { elements: [{ textRun: { content: text + "\n" } }] },
              },
            ],
          },
        });
      if (path === editor + ":batchUpdate") {
        posts.push(JSON.parse(String(init?.body)));
        text = "After";
        revisionId = "after-revision";
        return Response.json({
          documentId: id,
          writeControl: { requiredRevisionId: revisionId },
          replies: [{}, {}],
        });
      }
      return new Response(null, { status: 403 });
    }),
    { preconnect: () => undefined },
  );
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal } = yield* Persistence;
        const start = () => {
          const host = createCloudDocumentService({ journal, broker, fetch, resolve: () => scope });
          return (command: unknown, windowId = "window") =>
            host.request(
              windowId,
              decodeCloudDocumentRequest({ context, command }),
              new AbortController().signal,
            );
        };
        yield* Effect.promise(async () => {
          const authorize = start();
          await authorize({ kind: "connect", ...connect });
          expect(await authorize({ kind: "status", attemptId })).toEqual({ status: "connected" });
          const request = start();
          const { roots, destinations } = decodeHostAnswer(CloudDocumentRoots)(
            await request({ kind: "roots" }),
          );
          expect(destinations).toEqual([
            expect.objectContaining({ label: "My Drive (selected files)" }),
          ]);
          expect(destinations[0]?.opaqueRef).not.toBe(roots[0]?.opaqueRef);
          const listed = decodeHostAnswer(CloudDocumentBrowseResult)(
            await request({ kind: "browse", opaqueRef: roots[0]?.opaqueRef }),
          );
          if (listed.outcome !== "listed") throw new Error("Missing selected document");
          expect(listed.items).toHaveLength(1);
          expect(listed.items[0]).toMatchObject({ title: "Outline", kind: "document" });
          expect(JSON.stringify(listed)).not.toContain(id);
          expect(await request({ kind: "open", opaqueRef: id })).toEqual({ outcome: "refused" });
          const opaqueRef = listed.items[0]?.opaqueRef;
          const opened = decodeHostAnswer(CloudDocumentOpenResult)(
            await request({ kind: "open", opaqueRef }),
          );
          if (opened.outcome !== "opened") throw new Error("Missing selected paragraph");
          expect(opened).toMatchObject({
            canSave: true,
            canCopy: true,
            copyDestinationRef: destinations[0]?.opaqueRef,
            content: { kind: "paragraph", anchor: "1", text: "Before" },
          });
          const save = {
            kind: "save",
            opaqueRef,
            revision: opened.revision,
            operationId: randomUUID(),
            edit: { kind: "paragraph", anchor: "1", text: "After" },
          };
          expect(await request(save)).toMatchObject({ outcome: "saved", opaqueRef });
          await request(save);
          expect(posts).toEqual([
            {
              requests: [
                { deleteContentRange: { range: { startIndex: 1, endIndex: 7 } } },
                { insertText: { location: { index: 1 }, text: "After" } },
              ],
              writeControl: { requiredRevisionId: "before-revision" },
            },
          ]);
          expect(
            fetch.mock.calls.some(([url]) => new URL(String(url)).pathname === "/drive/v3/files"),
          ).toBe(false);
          const operationId = randomUUID();
          const creation = {
            kind: "create",
            operationId,
            destinationRef: destinations[0]?.opaqueRef,
            name: "Private draft",
            format: "docs",
            edit: save.edit,
          };
          expect(await request(creation)).toEqual({ outcome: "unconfirmed" });
          fetch.mockClear();
          const another = decodeHostAnswer(CloudDocumentRoots)(
            await request({ kind: "roots" }, "other"),
          );
          expect(another.destinations[0]).not.toHaveProperty("pendingCreationId");
          expect(
            await request(
              { kind: "reconcile", opaqueRef: another.destinations[0]?.opaqueRef, operationId },
              "other",
            ),
          ).toEqual({ outcome: "refused" });
          const restarted = start();
          const restored = decodeHostAnswer(CloudDocumentRoots)(await restarted({ kind: "roots" }));
          const destination = restored.destinations[0];
          expect(destination?.pendingCreationId).toBe(operationId);
          expect(destination?.opaqueRef).not.toBe(creation.destinationRef);
          expect(JSON.stringify(restored.roots)).not.toContain(operationId);
          expect(JSON.stringify(restored)).not.toContain(creation.name);
          expect(
            await restarted({ kind: "reconcile", opaqueRef: destination?.opaqueRef, operationId }),
          ).toEqual({ outcome: "unconfirmed" });
          expect(
            await restarted({
              ...creation,
              destinationRef: destination?.opaqueRef,
              operationId: randomUUID(),
            }),
          ).toEqual({ outcome: "refused" });
          expect(fetch).not.toHaveBeenCalled();
        });
      }).pipe(
        Effect.provide(
          makePersistenceLive({ dataDirectory: directory, clock: () => new Date().toISOString() }),
        ),
      ),
    ),
  );
});
