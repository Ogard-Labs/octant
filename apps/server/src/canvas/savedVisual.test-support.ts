import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeCanvasActor,
  decodeCanvasWorkspaceScope,
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeEventActor,
  decodeUtcTimestamp,
  type CanvasId,
  type OctantMode,
  type CanvasDesignBlock,
} from "@octant/contracts";
import { ManagedRuntime } from "effect";
import { CanvasEventStore } from "./canvasEventStore";
import { CanvasService } from "./canvasService";
import {
  makePersistenceLive,
  Persistence,
  type PersistenceService,
} from "../persistence/persistenceService";
import { searchThreads } from "../persistence/threadSearchProjection";
import { seedScaleStore } from "../scale/scaleFixture";

function workspaceFor(store: PersistenceService, mode: OctantMode, threadId: string) {
  if (mode === "chat") return decodeCanvasWorkspaceScope({ kind: "chat-virtual", projectId: null });
  if (mode === "work") {
    const project = store.readProjects().find((item) => item.type === "work");
    if (project?.type !== "work") throw new Error("Missing Work project");
    return decodeCanvasWorkspaceScope({
      kind: "work-root",
      projectId: project.id,
      rootId: project.bindingHistory[0]?.revisionId,
    });
  }
  const thread = store.readCodeThread(decodeCodeThreadId(threadId));
  if (!thread) throw new Error("Missing Code thread");
  return decodeCanvasWorkspaceScope({
    kind: "code-worktree",
    projectId: thread.projectId,
    repositoryId: thread.repositoryId,
    bindingRevisionId: thread.bindingRevisionId,
    checkoutId: thread.checkoutId,
    verified: true,
  });
}

// The provider and browser evidence use the same disposable store. Reopen it
// through a fresh runtime, without keeping the original projection or client.
export async function reopenSavedVisual(
  mode: OctantMode,
  query: string,
  run: (
    publish: (title: string, block: CanvasDesignBlock, renderedText?: string) => string,
  ) => Promise<void>,
) {
  const dataDirectory = await mkdtemp(join(tmpdir(), "octant-saved-visual-"));
  const open = () => ManagedRuntime.make(makePersistenceLive({ dataDirectory }));
  let runtime = open();
  try {
    const store = await runtime.runPromise(Persistence);
    const { firstThreadIds } = seedScaleStore(store, {
      threadsPerMode: 6,
      projectsPerType: 1,
      sampledPerMode: 1,
      liveRunsPerMode: 1,
    });
    const threadId = firstThreadIds[mode];
    const workspace = workspaceFor(store, mode, threadId);
    const projectId = workspace.projectId;
    const project = projectId === null ? undefined : store.readProject(projectId);
    const actorId = randomUUID();
    const service = new CanvasService(
      {
        projection: store.canvasProjection,
        eventStore: new CanvasEventStore({
          journal: store.journal,
          uuid: randomUUID,
          actor: decodeEventActor({ kind: "local-user", actorId }),
        }),
        uuid: randomUUID,
        clock: () => decodeUtcTimestamp(new Date().toISOString()),
      },
      {
        authorize: (entry) => entry.currentVersion.definition.provenance.threadId === threadId,
        threadMayOwnCanvas: (id) =>
          id === threadId && store.readChatThread(decodeChatThreadId(id))?.lifecycle === "active",
      },
    );
    let saved: CanvasId | undefined;
    let measured = false;
    await run((title, block, renderedText) => {
      const result = service.createInlineVisual(
        {
          schemaVersion: 1,
          kind: "canvas-create",
          requestId: randomUUID(),
          intent: "blank",
          hostId: "local",
          mode,
          workspace,
          originThreadId: threadId,
          title,
          sourceManifest: [],
          requestedAuthority: {
            filesystem: false,
            shell: false,
            git: false,
            network: false,
            tools: false,
            subagents: false,
            executionPolicy: "plan",
            permissionPersistence: "current-session",
          },
        },
        { mode, projectId, workspace, originThreadId: threadId },
        project,
        {
          block,
          renderedText,
          authoredBy: decodeCanvasActor({ kind: "agent", actorId }),
        },
      );
      if (result.kind !== "accepted") throw new Error("Inline visual was refused");
      saved = result.card.canvasId;
      measured = renderedText !== undefined;
      return saved;
    });
    if (!saved) throw new Error("No interactive reply was saved");
    await runtime.dispose();
    runtime = open();
    const reopened = await runtime.runPromise(Persistence);
    const found = searchThreads(
      reopened.connection,
      query,
      [{ mode, threadId, updatedAt: new Date().toISOString() }],
      50,
    );
    const hit = found.matches.find((item) => item.field === "canvas" && item.anchorId === saved);
    assert.equal(hit?.threadId, threadId);
    if (measured)
      assert.ok(hit?.visualTurnId, "Measured words should lead to the originating turn");
    const visual = reopened.canvasProjection.getById(saved)?.currentVersion.definition;
    assert.equal(visual?.provenance.threadId, threadId);
    const block = visual?.blocks[0];
    assert.ok(block?.kind === "design");
    return block;
  } finally {
    await runtime.dispose();
    await rm(dataDirectory, { recursive: true, force: true });
  }
}
