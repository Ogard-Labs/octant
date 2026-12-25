import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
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
    // Deliberately publish for the earliest prompt in the fixture. Its turn
    // must survive a reopen even if later prompts preceded publication.
    const prompt = searchThreads(
      store.connection,
      mode === "chat" ? "Chat" : "prompt",
      [{ mode, threadId, updatedAt: new Date().toISOString() }],
      50,
      "turn",
    ).matches.find((hit) => hit.field === "prompt");
    assert.ok(prompt?.anchorId, "Fixture must include a turn for the visual");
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
    await run((title, block, renderedText) => {
      const result = service.createInlineVisual(
        { mode, projectId, workspace, originThreadId: threadId },
        project,
        { title, block, renderedText, visualTurnId: prompt.anchorId },
      );
      if (result.kind !== "accepted") throw new Error("Inline visual was refused");
      saved = result.card.canvasId;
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
    assert.equal(hit?.visualTurnId, prompt.anchorId);
    const entry = reopened.canvasProjection.getById(saved);
    assert.equal(entry?.visualTurnId, prompt.anchorId);
    const visual = entry?.currentVersion.definition;
    assert.equal(visual?.provenance.threadId, threadId);
    const block = visual?.blocks[0];
    assert.ok(block?.kind === "design");
    return block;
  } finally {
    await runtime.dispose();
    await rm(dataDirectory, { recursive: true, force: true });
  }
}
