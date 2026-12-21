import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  decodeCodeCommandResult,
  decodeCodeThreadView,
  decodeProjectCommandResult,
  decodeShellBootstrap,
  decodeShellCommandResult,
  LOCAL_HOST_ID,
  type CanvasThreadReferenceCard,
} from "@octant/contracts";
import { decodeArtifactLibraryListing } from "@octant/contracts/artifact-library";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import type { Journal } from "../persistence/journal";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { startOctantServer, type ServeOptions } from "../server";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const origin = "http://127.0.0.1:13773";
const person = { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID } as const;
const title = "Plan a holiday in Bergen";

type LocalWindow = Awaited<ReturnType<typeof openWindow>>;
type ThreadSurface =
  | { readonly kind: "draft-thread"; readonly projectId: string }
  | { readonly kind: "code-overview"; readonly threadId: string };

async function openWindow(dispatch: ServeOptions["fetch"], desktopBridgeSecret: string) {
  const windowId = randomUUID();
  const capability = randomBytes(32).toString("base64url");
  const rendererIdentity = randomBytes(32).toString("base64url");
  const registered = await dispatch(
    new Request(`${origin}/api/desktop/window-authorities`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-desktop-secret": desktopBridgeSecret,
      },
      body: JSON.stringify({ windowId, capability, rendererIdentity }),
    }),
  );
  expect(registered.status).toBe(204);
  async function json(path: string, method: "GET" | "POST" = "GET", body?: unknown) {
    const response = await dispatch(
      new Request(origin + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
          "x-octant-renderer-identity": rendererIdentity,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    const result: unknown = await response.json();
    expect(response.ok, `${path} returned ${JSON.stringify(result)}`).toBe(true);
    return result;
  }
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
  async function openCanvas(card: CanvasThreadReferenceCard) {
    const { mode, workspace: scope } = card.scope;
    const surface = {
      kind: "canvas",
      id: randomUUID(),
      mode,
      title: card.title,
      projectId: scope.projectId,
      canvasId: card.canvasId,
    };
    await apply({ kind: "open-surface", mode, paneId: workspace.activePaneIds[mode], surface });
    expect(workspace.layouts[mode]).toMatchObject({ kind: "pane", surface });
  }
  return { json, open, openCanvas };
}

// Each scope owns a new server and SQLite connection. Only the data directory survives.
function withHost<T>(
  dataDirectory: string,
  run: (window: LocalWindow, journal: Journal) => Promise<T>,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal } = yield* Persistence;
        const desktopBridgeSecret = randomBytes(32).toString("base64url");
        let dispatch: ServeOptions["fetch"] | undefined;
        yield* startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          desktopBridgeSecret,
          serve: ({ fetch }) => {
            dispatch = fetch;
            return { url: new URL(origin), stop() {} };
          },
        });
        return yield* Effect.promise(async () => {
          if (!dispatch) throw new Error("The host did not register its routes.");
          return run(await openWindow(dispatch, desktopBridgeSecret), journal);
        });
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
  );
}

async function startHolidayThread({ json, open }: LocalWindow) {
  // The Project policy requires a configured provider. Direct edits never start a turn.
  const providerInstanceId = randomUUID();
  const modelId = "local-fixture";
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
  expect(scratch).toMatchObject({
    kind: "scratch-project-created",
    project: { id: projectId, type: "code", origin: "scratch" },
  });
  await open({ kind: "draft-thread", projectId });
  const prepared = decodeCodeCommandResult(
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
  const created = decodeCodeCommandResult(
    await json("/api/code/commands", "POST", {
      kind: "create-code-thread",
      thread: {
        ...binding,
        id: randomUUID(),
        title,
        lifecycle: "active",
        providerInstanceId,
        modelId,
        executionPolicy: "plan",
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
  if (created.kind !== "thread-created") throw new Error("Expected a Code thread.");
  await open({ kind: "code-overview", threadId: created.thread.id });
  return {
    thread: created.thread,
    workspace: { kind: "code-worktree", ...binding, verified: true },
  };
}

it.runIf(process.platform === "darwin" || process.platform === "linux")(
  "reopens a No project holiday document with its Code thread, checkout and edit history after restart",
  { timeout: 30_000 },
  async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-holiday-")));
    const directory = join(home, "data");
    vi.stubEnv("HOME", home);
    vi.stubEnv("OCTANT_DATA_DIR", directory);
    vi.stubEnv(DEFAULT_FOLDER_ENVIRONMENT, join(home, "Octant"));
    const transport = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Offline fixture"));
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

      await withHost(directory, async ({ json, open, openCanvas }, journal) => {
        const { thread, workspace, canvasId, versionId, written, latest } = first;
        const { projectId, id: threadId } = thread;
        const get = `/api/canvas/get?canvasId=${canvasId}`;
        const history = `/api/canvas/history?canvasId=${canvasId}`;
        expect(await json(history)).toMatchObject({ kind: "unauthorized" });
        await open({ kind: "code-overview", threadId });
        // At startup every checkout is waiting. The desktop's authenticated
        // bootstrap observes it again before a document can use its scope.
        expect(await json("/api/code/bootstrap")).toMatchObject({
          checkouts: [
            expect.objectContaining({ id: thread.checkoutId, availability: "available" }),
          ],
        });
        expect(decodeCodeThreadView(await json(`/api/code/threads/${threadId}`))).toMatchObject({
          thread,
          checkout: { kind: "plain-folder", id: thread.checkoutId, head: { kind: "none" } },
        });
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
      transport.mockRestore();
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    }
  },
);
