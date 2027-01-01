import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  CANVAS_AGGREGATE_TYPE,
  CANVAS_CARD_SCHEMA_VERSION,
  CANVAS_CREATED,
  CANVAS_SCHEMA_VERSION,
  CANVAS_VERSION_APPENDED,
  decodeCanvasCreateResult,
  decodeCanvasGetOutcome,
  decodeCanvasHistoryOutcome,
  decodeCanvasThreadReferenceCardsOutcome,
  decodeCheckoutThreadCommandResult,
  decodeCodeFileOpenResultEnvelope,
  decodeCodeFileSaveResultEnvelope,
  decodeCheckoutThreadView,
  decodeProjectCommandResult,
  decodeShellBootstrap,
  decodeShellCommandResult,
  LOCAL_HOST_ID,
  type CanvasThreadReferenceCard,
  type ThreadWithCheckout,
  type ThreadRoute,
} from "@octant/contracts";
import { decodeArtifactLibraryListing } from "@octant/contracts/artifact-library";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import {
  turnOnOctantHarness,
  withLocalWindow,
  type LocalTestWindow,
} from "../localWindow.test-support";
import { expect, it, vi } from "vitest";
import type { Journal } from "../persistence/journal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const person = { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID } as const;
const title = "Plan a holiday in Bergen";
const itinerary = "bergen.md";

type LocalWindow = Awaited<ReturnType<typeof openWindow>>;
type ThreadSurface =
  | { readonly kind: "draft-thread"; readonly projectId: string }
  | { readonly kind: "thread"; readonly threadId: string };

function holidayHome() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-holiday-")));
  const directory = join(home, "data");
  vi.stubEnv("HOME", home);
  vi.stubEnv("OCTANT_DATA_DIR", directory);
  vi.stubEnv(DEFAULT_FOLDER_ENVIRONMENT, join(home, "Octant"));
  const transport = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Offline fixture"));
  return {
    directory,
    close() {
      transport.mockRestore();
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

function withHost<T>(
  dataDirectory: string,
  run: (window: LocalWindow, journal: Journal) => Promise<T>,
  codeFileHelperPath?: string,
) {
  return withLocalWindow(
    dataDirectory,
    async (window, journal) => run(await openWindow(window), journal),
    codeFileHelperPath,
  );
}

async function openWindow({ windowId, json, request }: LocalTestWindow) {
  let { workspace, workspaceVersion } = decodeShellBootstrap(
    await json("/api/shell/bootstrap", "POST"),
  );
  async function apply(operation: unknown) {
    const result = decodeShellCommandResult(
      await json("/api/shell/commands", "POST", {
        kind: "apply-workspace-operation",
        windowId,
        expectedVersion: workspaceVersion,
        operation,
      }),
    );
    if (result.kind !== "workspace-replaced") throw new Error("Expected a workspace change.");
    workspace = result.workspace;
    workspaceVersion = result.version;
  }
  await apply({ kind: "set-active-mode", mode: "code" });
  const open = (surface: ThreadSurface) =>
    apply({
      kind: "switch-project-surface",
      mode: "code",
      surface: { ...surface, id: randomUUID(), mode: "code", title },
    });
  async function openInPane(mode: ThreadRoute, surface: unknown) {
    await apply({ kind: "open-surface", mode, paneId: workspace.activePaneIds[mode], surface });
    expect(workspace.layouts[mode]).toMatchObject({ kind: "pane", surface });
  }
  const openItinerary = (threadId: string) =>
    openInPane("code", {
      kind: "code-file",
      id: randomUUID(),
      mode: "code",
      title: itinerary,
      threadId,
      relativePath: itinerary,
    });
  function openCanvas(card: CanvasThreadReferenceCard) {
    const { mode, workspace: scope } = card.scope;
    return openInPane(mode, {
      kind: "canvas",
      id: randomUUID(),
      mode,
      title: card.title,
      projectId: scope.projectId,
      canvasId: card.canvasId,
    });
  }
  return { json, request, open, openCanvas, openItinerary };
}

async function startHolidayThread(
  { json, open }: LocalWindow,
  executionPolicy: "plan" | "approval-gated" = "plan",
) {
  // The Project policy requires a configured provider. Direct edits never start a turn.
  const providerInstanceId = randomUUID();
  const modelId = "local-fixture";
  await turnOnOctantHarness(json);
  expect(
    await json("/api/providers/commands", "POST", {
      kind: "create-openai-compatible-provider",
      instanceId: providerInstanceId,
      expectedVersion: 0,
      displayName: "Offline fixture",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "http://127.0.0.1:9/v1",
        authentication: "none",
        protocol: "chat-completions",
        manualModelIds: [modelId],
      },
    }),
  ).toMatchObject({ kind: "provider-created" });
  const projectId = randomUUID();
  const scratch = decodeProjectCommandResult(
    await json("/api/projects/commands", "POST", {
      kind: "create-scratch-project",
      projectType: "code",
      projectId,
      expectedVersion: 0,
      hostId: LOCAL_HOST_ID,
      title,
    }),
  );
  if (scratch.kind !== "scratch-project-created") throw new Error("Expected a scratch folder.");
  expect(scratch.project).toMatchObject({ id: projectId, type: "code", origin: "scratch" });
  await open({ kind: "draft-thread", projectId });
  const prepared = decodeCheckoutThreadCommandResult(
    await json("/api/code/commands", "POST", { kind: "prepare-code-project-checkout", projectId }),
  );
  if (prepared.kind !== "checkout-prepared") throw new Error("Expected a checkout.");
  const { checkout, bindingRevisionId } = prepared;
  expect(checkout).toMatchObject({ kind: "plain-folder", head: { kind: "none" } });
  const binding = {
    projectId,
    bindingRevisionId,
    repositoryId: checkout.repositoryId,
    checkoutId: checkout.id,
  };
  const now = new Date().toISOString();
  const created = decodeCheckoutThreadCommandResult(
    await json("/api/code/commands", "POST", {
      kind: THREAD_COMMAND.checkout.create,
      thread: {
        ...binding,
        id: randomUUID(),
        title,
        lifecycle: "active",
        providerInstanceId,
        modelId,
        executionPolicy,
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: "main",
          remoteName: "origin",
          proposedBaseRepository: "local/fixture",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    }),
  );
  if (created.kind !== "thread-created") throw new Error("Expected a checkout thread.");
  await open({ kind: "thread", threadId: created.thread.id });
  return {
    thread: created.thread,
    folder: scratch.project.binding.canonicalRoot,
    workspace: { kind: "code-worktree", ...binding, verified: true },
  };
}

async function reopenHolidayThread({ json, open }: LocalWindow, thread: ThreadWithCheckout) {
  await open({ kind: "thread", threadId: thread.id });
  // At startup every checkout is waiting. The desktop's authenticated
  // bootstrap observes it again before a document can use its scope.
  expect(await json("/api/code/bootstrap")).toMatchObject({
    checkouts: [expect.objectContaining({ id: thread.checkoutId, availability: "available" })],
  });
  expect(decodeCheckoutThreadView(await json(`/api/code/threads/${thread.id}`))).toMatchObject({
    thread,
    checkout: { kind: "plain-folder", id: thread.checkoutId, head: { kind: "none" } },
  });
}

it.runIf(process.platform === "darwin" || process.platform === "linux")(
  "reopens a No project holiday document with its Code thread, checkout and edit history after restart",
  { timeout: 30_000 },
  async () => {
    const { directory, close } = holidayHome();
    try {
      const first = await withHost(directory, async (window) => {
        const { thread, workspace } = await startHolidayThread(window);
        const { json } = window;
        const created = decodeCanvasCreateResult(
          await json("/api/canvas/create", "POST", {
            kind: "canvas-create",
            schemaVersion: CANVAS_CARD_SCHEMA_VERSION,
            requestId: randomUUID(),
            intent: "template",
            templateId: "quick-start-document",
            title,
            hostId: LOCAL_HOST_ID,
            mode: "code",
            originThreadId: thread.id,
            workspace,
            sourceManifest: [],
            requestedAuthority: {
              filesystem: false,
              shell: false,
              git: false,
              network: false,
              tools: true,
              subagents: false,
              executionPolicy: thread.executionPolicy,
              permissionPersistence: thread.permissionPersistence,
            },
          }),
        );
        if (created.kind !== "accepted") throw new Error(created.message);
        const { canvasId, versionId } = created.receipt;
        const initial = decodeCanvasGetOutcome(await json(`/api/canvas/get?canvasId=${canvasId}`));
        if (initial.kind !== "ready") throw new Error("Expected the new document.");
        const draft = "Take the train to Bergen on Saturday. Walk up Fløyen on Sunday.";
        const revised = "Take the train to Bergen on Saturday. Visit KODE on Sunday if it rains.";
        const edit = async (expectedSequence: number, text: string) => {
          const next = randomUUID();
          const blocks = initial.version.definition.blocks.map((block) =>
            block.kind === "rich-text" ? { ...block, text } : block,
          );
          expect(blocks).toContainEqual(expect.objectContaining({ kind: "rich-text", text }));
          expect(
            await json("/api/canvas/document-revise", "POST", {
              kind: "canvas-document-revise",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              canvasId,
              versionId: next,
              expectedSequence,
              actor: person,
              issuedAt: new Date().toISOString(),
              blocks,
            }),
          ).toMatchObject({
            kind: "accepted",
            canvasId,
            versionId: next,
            sequence: expectedSequence + 1,
          });
          return { versionId: next, blocks };
        };
        const written = await edit(1, draft);
        const latest = await edit(2, revised);
        return { thread, workspace, canvasId, versionId, written, latest };
      });

      await withHost(directory, async (window, journal) => {
        const { json, openCanvas } = window;
        const { thread, workspace, canvasId, versionId, written, latest } = first;
        const { projectId, id: threadId } = thread;
        const get = `/api/canvas/get?canvasId=${canvasId}`;
        const history = `/api/canvas/history?canvasId=${canvasId}`;
        expect(await json(history)).toMatchObject({ kind: "unauthorized" });
        await reopenHolidayThread(window, thread);
        const cardsFor = async (id: string) =>
          decodeCanvasThreadReferenceCardsOutcome(
            await json(
              `/api/canvas/thread-reference-cards?mode=code&threadId=${id}&projectId=${projectId}`,
            ),
          ).cards;
        expect(await cardsFor(randomUUID())).toEqual([]);
        const cards = await cardsFor(threadId);
        expect(cards).toMatchObject([
          {
            canvasId,
            versionId: latest.versionId,
            originThreadId: threadId,
            scope: { mode: "code", workspace },
          },
        ]);
        const library = decodeArtifactLibraryListing(
          await json("/api/artifacts/library", "POST", { tab: "all" }),
        );
        expect(library.entries).toMatchObject([
          {
            canvasId,
            projectId,
            title,
            mode: "code",
            kind: "document",
            versionCount: 3,
            currentVersionId: latest.versionId,
          },
        ]);
        expect(library.entries[0]).not.toHaveProperty("projectName");
        expect(library.projects.some((project) => project.projectId === projectId)).toBe(false);
        const [card] = cards;
        if (!card) throw new Error("Missing holiday document.");
        await openCanvas(card);
        const edit = { createdBy: person, checkpoint: { kind: "manual-edit" } };
        expect(decodeCanvasHistoryOutcome(await json(history))).toMatchObject({
          kind: "ready",
          history: {
            canvasId,
            currentVersionId: latest.versionId,
            entries: [
              { versionId, sequence: 1, createdBy: person },
              { versionId: written.versionId, sequence: 2, ...edit },
              { versionId: latest.versionId, sequence: 3, ...edit },
            ],
          },
        });
        const provenance = { mode: "code", projectId, threadId, actor: person };
        for (const version of [written, latest]) {
          const path = version === latest ? get : `${get}&versionId=${version.versionId}`;
          expect(decodeCanvasGetOutcome(await json(path))).toMatchObject({
            kind: "ready",
            workspace,
            version: {
              canvasId,
              versionId: version.versionId,
              definition: { provenance, blocks: version.blocks },
            },
          });
        }
        const events = journal.replayAggregate({
          aggregateType: CANVAS_AGGREGATE_TYPE,
          aggregateId: canvasId,
          afterVersion: 0,
          limit: 4,
        });
        expect(events.map(({ eventName }) => eventName)).toEqual([
          CANVAS_CREATED,
          CANVAS_VERSION_APPENDED,
          CANVAS_VERSION_APPENDED,
        ]);
        expect(journal.aggregateVersions("work-artifact")).toEqual([]);
      });
    } finally {
      close();
    }
  },
);

// The editor needs the native helper, byte responses and a raw UTF-8 PUT.
const helperPath = process.env.OCTANT_CODE_FILE_HELPER_PATH;

async function readItinerary(window: LocalWindow, thread: ThreadWithCheckout, expected: string) {
  const query = new URLSearchParams({
    threadId: thread.id,
    checkoutId: thread.checkoutId,
    path: itinerary,
  });
  const { result } = decodeCodeFileOpenResultEnvelope(
    await window.json(`/api/code/files/open?${query}`),
  );
  if (result.status !== "editable") {
    throw new Error(`Cannot edit itinerary: ${JSON.stringify(result)}`);
  }
  const response = await window.request(`/api/code/content/${result.content.contentId}`);
  expect(response.ok).toBe(true);
  expect(await response.text()).toBe(expected);
  return result;
}

it.skipIf(process.platform !== "darwin" || !helperPath)(
  "edits a No project Markdown itinerary and reopens the revised file after a host restart",
  { timeout: 30_000 },
  async () => {
    if (!helperPath) throw new Error("Native file helper required.");
    const { directory, close } = holidayHome();
    const heading = "# Bergen weekend\n";
    const saturday = "\n- Saturday: Take the train to Bergen.\n";
    const draft = heading + saturday + "- Sunday: Walk up Fløyen.\n";
    const revised = heading + saturday + "- Sunday: Visit KODE if it rains.\n";
    try {
      const first = await withHost(
        directory,
        async (window) => {
          const { thread, folder } = await startHolidayThread(window, "approval-gated");
          expect(dirname(folder)).toBe(join(directory, "scratch-folders"));
          expect(statSync(folder).mode & 0o777).toBe(0o700);
          const path = join(folder, itinerary);
          // The editor saves existing files. Only the heading is fixture data.
          writeFileSync(path, heading, { flag: "wx" });
          await window.openItinerary(thread.id);
          let file = await readItinerary(window, thread, heading);
          const { fileId } = file;
          for (const text of [draft, revised]) {
            const { identity, digest } = file.metadata;
            const response = await window.request("/api/code/files/content", {
              method: "PUT",
              headers: {
                "content-type": "text/plain; charset=utf-8",
                "x-octant-code-thread-id": thread.id,
                "x-octant-code-checkout-id": thread.checkoutId,
                "x-octant-code-relative-path": encodeURIComponent(itinerary),
                "x-octant-code-file-device": identity.device,
                "x-octant-code-file-inode": identity.inode,
                "x-octant-code-expected-digest": digest,
              },
              body: text,
            });
            expect(response.ok).toBe(true);
            const { result } = decodeCodeFileSaveResultEnvelope(await response.json());
            expect(result).toMatchObject({ status: "completed" });
            file = await readItinerary(window, thread, text);
            expect(file.fileId).toBe(fileId);
            expect(file.metadata.digest).not.toBe(digest);
          }
          return { thread, path, fileId, digest: file.metadata.digest };
        },
        helperPath,
      );

      await withHost(
        directory,
        async (window, journal) => {
          const { thread, path, fileId, digest } = first;
          const { id: threadId, checkoutId } = thread;
          await reopenHolidayThread(window, thread);
          const query = new URLSearchParams({ threadId, checkoutId });
          expect(await window.json(`/api/code/files/listing?${query}`)).toMatchObject({
            status: "listed",
            listing: {
              entries: expect.arrayContaining([
                expect.objectContaining({ kind: "file", path: itinerary, fileId }),
              ]),
            },
          });
          await window.openItinerary(threadId);
          expect(await readItinerary(window, thread, revised)).toMatchObject({
            fileId,
            metadata: { digest },
          });
          expect(readFileSync(path, "utf8")).toBe(revised);
          const saved = journal.latestAggregateEvent({
            aggregateType: "code-file",
            aggregateId: fileId,
          });
          expect(saved).toMatchObject({
            actor: person,
            payload: {
              file: { threadId, checkoutId, relativePath: itinerary, digest, state: "completed" },
            },
          });
          expect(journal.aggregateVersions(CANVAS_AGGREGATE_TYPE)).toEqual([]);
        },
        helperPath,
      );
    } finally {
      close();
    }
  },
);
