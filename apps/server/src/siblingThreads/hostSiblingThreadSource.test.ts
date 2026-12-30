import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeSiblingThreadId,
  decodeWindowId,
  type ThreadWithCheckout,
  type Project,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { SIBLING_THREAD_UNREACHABLE, isProviderAllowedByProjectPolicy } from "@octant/domain";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  createHostSiblingThreadsSlot,
  createPeerThreadsHostPort,
  hostSiblingThreadSource,
} from "./hostSiblingThreadSource";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { SiblingThreadsService } from "./siblingThreadTools";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
const projectA = decodeProjectId("20000000-0000-4000-8000-000000000001");
const projectB = decodeProjectId("20000000-0000-4000-8000-000000000002");
const projectC = decodeProjectId("20000000-0000-4000-8000-000000000003");
const threadA = decodeThreadId("30000000-0000-4000-8000-000000000001");
const threadBCode = decodeThreadId("30000000-0000-4000-8000-000000000002");
const threadBWork = decodeThreadId("30000000-0000-4000-8000-000000000003");
const threadC = decodeThreadId("30000000-0000-4000-8000-000000000004");
const providerAllowed = decodeProviderInstanceId("40000000-0000-4000-8000-000000000001");
const providerBlocked = decodeProviderInstanceId("40000000-0000-4000-8000-000000000002");
const modelId = decodeProviderModelId("gpt-5");

function fixture(options: {
  readonly widerView: boolean;
  /** Defaults to `widerView`, as a person-started turn has both. */
  readonly hubReads?: boolean;
  /** `unset` is a Project whose journal never set the switch. */
  readonly crossProjectReadB?: "enabled" | "disabled" | "unset";
  /** Gives Project B a provider rule that admits the caller. */
  readonly providerRuleB?: boolean;
  readonly callerProviderId?: typeof providerAllowed;
  readonly restrictedPeerTranscript?: string;
}) {
  const dir = mkdtempSync(join(tmpdir(), "octant-sibling-host-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const connection = openSqlite(join(dir, "store.sqlite3"));
  cleanups.push(() => connection.close());
  const clock = () => "2026-11-29T12:00:00.000Z";
  applyMigrations(connection, MIGRATIONS, clock);
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock,
  });
  const ingestion = new ExternalContentIngestionStore({
    journal,
    connection,
    uuid: randomUUID,
    clock,
    actor: { kind: "system", actorId: randomUUID() as never },
  });
  const service = new SiblingThreadsService({
    journal,
    connection,
    uuid: randomUUID,
    clock,
    actor: { kind: "system", actorId: randomUUID() as never },
    recordExternalContentIngestion: (input) => ingestion.record(input),
  });

  const projects = new Map<string, Project>([
    [
      String(projectA),
      {
        id: projectA,
        type: "code",
        name: "Alpha",
        lifecycle: "active",
      } as unknown as Project,
    ],
    [
      String(projectB),
      {
        id: projectB,
        type: "code",
        name: "Beta",
        lifecycle: "active",
        ...(options.crossProjectReadB === "unset"
          ? {}
          : { crossProjectThreadReads: options.crossProjectReadB ?? "disabled" }),
        ...(options.providerRuleB === true
          ? { providerPolicy: { mode: "whitelist", providerInstanceIds: [providerAllowed] } }
          : {}),
      } as unknown as Project,
    ],
    [
      String(projectC),
      {
        id: projectC,
        type: "code",
        name: "Restricted",
        lifecycle: "active",
        crossProjectThreadReads: "enabled",
        providerPolicy: { mode: "whitelist", providerInstanceIds: [providerAllowed] },
      } as unknown as Project,
    ],
  ]);

  const checkoutThreads: ThreadWithCheckout[] = [
    {
      id: threadA,
      projectId: projectA,
      title: "Caller thread",
      lifecycle: "active",
      createdAt: "2026-11-29T10:00:00.000Z",
      updatedAt: "2026-11-29T10:00:00.000Z",
    } as unknown as ThreadWithCheckout,
    {
      id: threadBCode,
      projectId: projectB,
      title: "Fix billing webhooks",
      lifecycle: "active",
      coordinatorThreadId: threadA,
      createdAt: "2026-11-29T11:00:00.000Z",
      updatedAt: "2026-11-29T11:00:00.000Z",
    } as unknown as ThreadWithCheckout,
    {
      id: threadC,
      projectId: projectC,
      title: "Secret provider-restricted thread",
      lifecycle: "active",
      createdAt: "2026-11-29T11:30:00.000Z",
      updatedAt: "2026-11-29T11:30:00.000Z",
    } as unknown as ThreadWithCheckout,
  ];

  const folderThreads: ThreadWithFolderGrant[] = [
    {
      id: threadBWork,
      projectId: projectB,
      title: "Launch announcement draft",
      lifecycle: "active",
      createdAt: "2026-11-29T11:15:00.000Z",
      updatedAt: "2026-11-29T11:15:00.000Z",
    } as unknown as ThreadWithFolderGrant,
  ];

  const slot = createHostSiblingThreadsSlot();
  slot.bindHost({
    readProject: (projectId) => projects.get(String(projectId)),
    canSharePeerTranscript: (threadId: string) => threadId !== options.restrictedPeerTranscript,
    isProjectPolicyTargetAllowed: (project, providerId) =>
      isProviderAllowedByProjectPolicy(project, {
        id: providerId,
        displayName: "Provider",
        dataTags: [],
      } as never),
    windowCanReachProject: (_windowId, project) => project.lifecycle === "active",
    code: {
      threads: () => checkoutThreads,
      thread: (id) => checkoutThreads.find((t) => String(t.id) === String(id)),
      runtimeWorks: () => [],
      turnAwaitsPerson: () => false,
      decisionPending: () => false,
      mentions: {
        readTranscript: async (_w, threadId) => [
          {
            role: "assistant",
            text: `Transcript of ${String(threadId)}`,
            occurredAt: clock(),
          } as never,
        ],
      },
    },
    work: {
      threads: () => folderThreads,
      thread: (id) => folderThreads.find((t) => String(t.id) === String(id)),
      activity: () => ({
        executing: false,
        awaitingInput: true,
        interrupted: false,
        recovering: false,
      }),
      turnUpdates: () => [{ updatedAt: "2026-11-29T11:20:00.000Z" }],
      mentions: {
        readTranscript: async () => [
          { role: "assistant", text: "Work transcript line", occurredAt: clock() } as never,
        ],
      },
    },
    codeActiveWork: async () => [
      {
        mode: "code",
        threadId: String(threadBCode),
        title: "Fix billing webhooks",
        board: { status: "waiting", reason: "awaiting-input" },
        updatedAt: "2026-11-29T11:00:00.000Z",
        project: {
          id: String(projectB),
          name: "Beta",
          repository: { owner: "acme", repository: "billing" },
        },
        branch: "fix/webhooks",
        ownWorktree: true,
        pullRequests: {
          items: [
            {
              identity: { repositoryOwner: "acme", repositoryName: "billing", number: 42 },
              title: "UNTRUSTED PR TITLE MUST NEVER APPEAR",
            },
          ],
        } as never,
        issues: {
          items: [
            {
              forge: "linear",
              identifier: "ACME-99",
              title: "UNTRUSTED ISSUE TITLE MUST NEVER APPEAR",
            },
          ],
        } as never,
      },
    ],
    workActiveWork: async () => [
      {
        mode: "work",
        threadId: String(threadBWork),
        title: "Launch announcement draft",
        board: { status: "waiting", reason: "awaiting-input" },
        updatedAt: "2026-11-29T11:20:00.000Z",
        project: { id: String(projectB), name: "Beta" },
      },
    ],
    routineThreadIds: () => new Set(),
  });

  const source = hostSiblingThreadSource({
    slot,
    callerMode: "code",
    windowId,
    widerView: options.widerView,
    hubReads: options.hubReads ?? options.widerView,
    callerProviderInstanceId: options.callerProviderId ?? providerAllowed,
    callerModelId: modelId,
    fallback: {
      thread: () => undefined,
      projectThreads: () => [],
      readTranscript: async () => undefined,
    },
  });

  return { service, source, slot, checkoutThreads, folderThreads };
}

describe("a coordinator's worker in another Project", () => {
  const sourceOf = (
    holdsCoordinatorScope: boolean,
    widerView = true,
    reach: "directs" | "closed" = "directs",
  ) => {
    const { service, slot, checkoutThreads } = fixture({ widerView });
    const host = slot.currentHost()!;
    const scopes: string[] = [];
    slot.bindHost({
      ...host,
      windowCanReachProject: (_window, project) => String(project.id) === String(projectA),
      code: {
        ...host.code,
        mentions: {
          readTranscript: async (scope) => {
            scopes.push(String(scope));
            return [];
          },
        },
      },
    });
    const source = hostSiblingThreadSource({
      slot,
      callerMode: "code",
      windowId,
      widerView,
      hubReads: false,
      callerProviderInstanceId: providerAllowed,
      callerModelId: modelId,
      coordinatorReach: (threadId) => (threadId === String(threadBCode) ? reach : undefined),
      holdsCoordinatorScope: () => holdsCoordinatorScope,
      fallback: {
        thread: () => undefined,
        projectThreads: () => [],
        readTranscript: async () => undefined,
      },
    });
    const read = () =>
      service.answer({
        callerThreadId: decodeSiblingThreadId(String(threadA)),
        source,
        call: {
          operation: "read",
          reference: `${String(threadBCode)}@${String(projectB)}`,
        } as never,
      });
    return { source, scopes, read, checkoutThreads };
  };

  it("is read under the host while the turn holds the person's scope", async () => {
    const { read, scopes } = sourceOf(true);
    expect((await read()).answer.status).not.toBe("refused");
    expect(scopes).toEqual([String(ROUTINE_HOST_SCOPE_ID)]);
  });

  it("is refused to a turn that does not hold it, as any thread there is", async () => {
    for (const widerView of [true, false]) {
      const { read, scopes, source } = sourceOf(false, widerView);
      expect((await read()).answer.status).toBe("refused");
      expect(scopes).toEqual([]);
      expect(
        source.thread(decodeSiblingThreadId(String(threadBCode)))?.coordinatorReach,
      ).toBeUndefined();
    }
  });

  it("is the only thread the missing scope alone holds back", () => {
    const withheld = (holds: boolean, id: unknown) =>
      sourceOf(holds).source.scopeWithheldFrom?.(decodeSiblingThreadId(String(id)));
    expect(withheld(false, threadBCode)).toBe(true);
    expect(withheld(true, threadBCode)).toBe(false);
    expect(withheld(false, threadC)).toBe(false);
  });

  it("tells the turn the same of a thread the scope shuts, so it learns nothing of it", () => {
    const { source } = sourceOf(false, true, "closed");
    expect(source.scopeWithheldFrom?.(decodeSiblingThreadId(String(threadBCode)))).toBe(true);
    const holding = sourceOf(true, true, "closed").source;
    expect(holding.scopeWithheldFrom?.(decodeSiblingThreadId(String(threadBCode)))).toBe(false);
  });

  it("reads a thread of its own Project under its own window", async () => {
    const { source, scopes, checkoutThreads } = sourceOf(true);
    checkoutThreads.push({ ...checkoutThreads[0]!, id: threadC, projectId: projectA } as never);
    await source.readTranscript(decodeSiblingThreadId(String(threadC)), {} as never);
    expect(scopes).toEqual([String(windowId)]);
  });
});

describe("host sibling thread source — cross-Project status, turn gate, and row facts", () => {
  it("lists open folder and checkout threads across Projects on a wider-view turn with activeWorkRow facts and no PR/issue titles", async () => {
    const { service, source } = fixture({ widerView: true, crossProjectReadB: "enabled" });
    const outcome = await service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source,
      call: { operation: "list" },
    });

    expect(outcome.answer.status).toBe("listed");
    if (outcome.answer.status !== "listed") throw new Error("expected listed");
    const refs = outcome.answer.threads.map((t) => t.reference);
    expect(refs).toContain(`${String(threadBCode)}@${String(projectB)}`);
    expect(refs).toContain(`${String(threadBWork)}@${String(projectB)}`);
    expect(refs).toContain(`${String(threadC)}@${String(projectC)}`);

    const billingRow = outcome.answer.threads.find(
      (t) => t.reference === `${String(threadBCode)}@${String(projectB)}`,
    );
    expect(billingRow).toMatchObject({
      kind: "worker",
      projectTitle: "Beta",
      board: { status: "waiting", reason: "awaiting-input" },
      repository: "acme/billing",
      branch: "fix/webhooks",
      ownWorktree: true,
      pullRequests: [{ owner: "acme", repository: "billing", number: 42 }],
      issues: [{ forge: "linear", identifier: "ACME-99" }],
    });
    const workRow = outcome.answer.threads.find(
      (t) => t.reference === `${String(threadBWork)}@${String(projectB)}`,
    );
    expect(workRow).toMatchObject({
      kind: "thread",
      projectTitle: "Beta",
      board: { status: "waiting", reason: "awaiting-input" },
    });
    expect(workRow?.repository).toBeUndefined();
    expect(workRow?.pullRequests).toBeUndefined();

    const serialized = JSON.stringify(outcome.providerResult);
    expect(serialized).not.toContain("UNTRUSTED PR TITLE");
    expect(serialized).not.toContain("UNTRUSTED ISSUE TITLE");
  });

  it("lets a routine's turn read a thread in another Project whose switch was never set, without hub members", async () => {
    const { service, source, slot } = fixture({
      widerView: true,
      hubReads: false,
      crossProjectReadB: "unset",
    });
    slot.bindRemote({ members: () => [] } as unknown as Parameters<typeof slot.bindRemote>[0]);
    const sourceFor = (hubReads: boolean) =>
      hostSiblingThreadSource({
        slot,
        callerMode: "code",
        windowId,
        widerView: true,
        hubReads,
        callerProviderInstanceId: providerAllowed,
        callerModelId: modelId,
        fallback: source,
      });
    expect(sourceFor(false).remote).toBeUndefined();
    expect(sourceFor(true).remote).toBeDefined();
    const read = await service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source,
      call: { operation: "read", reference: `${String(threadBCode)}@${String(projectB)}` },
    });
    expect(read.answer.status).toBe("read");
  });

  it("withholds a Project with a provider rule whose switch was never set, even from a caller its rule admits", async () => {
    const { service, source } = fixture({
      widerView: true,
      crossProjectReadB: "unset",
      providerRuleB: true,
    });
    const read = await service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source,
      call: { operation: "read", reference: `${String(threadBCode)}@${String(projectB)}` },
    });
    expect(read.answer).toEqual({
      status: "refused",
      reason: "unauthorized",
      message: SIBLING_THREAD_UNREACHABLE,
    });
  });

  it("keeps outside-agent turns (widerView: false) on their own Project only", async () => {
    const { service, source } = fixture({ widerView: false, crossProjectReadB: "enabled" });
    const listed = await service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source,
      call: { operation: "list" },
    });
    expect(listed.answer.status).toBe("listed");
    if (listed.answer.status !== "listed") throw new Error("expected listed");
    expect(listed.answer.threads).toEqual([]);

    const read = await service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source,
      call: { operation: "read", reference: `${String(threadBCode)}@${String(projectB)}` },
    });
    expect(read.answer).toEqual({
      status: "refused",
      reason: "unauthorized",
      message: SIBLING_THREAD_UNREACHABLE,
    });
  });

  it("gates cross-Project transcript reads behind the per-Project switch and enforces the target Project's provider rule", async () => {
    // Switch turned off -> read and wait refused uniformly.
    const off = fixture({ widerView: true, crossProjectReadB: "disabled" });
    const refusedRead = await off.service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source: off.source,
      call: { operation: "read", reference: `${String(threadBCode)}@${String(projectB)}` },
    });
    expect(refusedRead.answer).toEqual({
      status: "refused",
      reason: "unauthorized",
      message: SIBLING_THREAD_UNREACHABLE,
    });
    const refusedWait = await off.service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source: off.source,
      call: { operation: "wait", reference: `${String(threadBCode)}@${String(projectB)}` },
    });
    expect(refusedWait.answer).toEqual({
      status: "refused",
      reason: "unauthorized",
      message: SIBLING_THREAD_UNREACHABLE,
    });

    // Switch enabled -> cross-Project read succeeds for both checkout and folder threads.
    const on = fixture({ widerView: true, crossProjectReadB: "enabled" });
    const codeRead = await on.service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source: on.source,
      call: { operation: "read", reference: `${String(threadBCode)}@${String(projectB)}` },
    });
    expect(codeRead.answer.status).toBe("read");
    const workRead = await on.service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source: on.source,
      call: { operation: "read", reference: `${String(threadBWork)}@${String(projectB)}` },
    });
    expect(workRead.answer.status).toBe("read");

    // Target Project's provider rule rejects caller's model -> hidden from list, wait, and read!
    const blocked = fixture({
      widerView: true,
      crossProjectReadB: "enabled",
      callerProviderId: providerBlocked,
    });
    const blockedList = await blocked.service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source: blocked.source,
      call: { operation: "list" },
    });
    expect(blockedList.answer.status).toBe("listed");
    if (blockedList.answer.status !== "listed") throw new Error("expected listed");
    expect(blockedList.answer.threads.map((t) => t.reference)).not.toContain(
      `${String(threadC)}@${String(projectC)}`,
    );
    const blockedRead = await blocked.service.answer({
      callerThreadId: decodeSiblingThreadId(String(threadA)),
      source: blocked.source,
      call: { operation: "read", reference: `${String(threadC)}@${String(projectC)}` },
    });
    expect(blockedRead.answer).toEqual({
      status: "refused",
      reason: "unauthorized",
      message: SIBLING_THREAD_UNREACHABLE,
    });
  });

  it("keeps connector-bearing transcripts on the source host while still sharing thread status", async () => {
    const { slot } = fixture({ widerView: true, restrictedPeerTranscript: String(threadBWork) });
    const hostDeps = slot.currentHost();
    if (hostDeps === undefined) throw new Error("expected host deps");
    const port = createPeerThreadsHostPort(hostDeps);
    const work = decodeSiblingThreadId(String(threadBWork));
    const code = decodeSiblingThreadId(String(threadBCode));

    await expect(port.readTranscript(projectB, work)).resolves.toBeUndefined();
    expect(port.readOpenThread(projectB, work)?.state).toBe("waiting-for-person");
    await expect(port.readTranscript(projectB, code)).resolves.toEqual([
      expect.objectContaining({ text: `Transcript of ${code}` }),
    ]);
  });

  it("reports authoritative doneAt timestamps in peer thread state for done checkout and folder threads", () => {
    const { slot, checkoutThreads, folderThreads } = fixture({ widerView: true });
    const hostDeps = slot.currentHost();
    if (hostDeps === undefined) throw new Error("expected host deps");
    const port = createPeerThreadsHostPort(hostDeps);

    checkoutThreads[1] = {
      ...checkoutThreads[1],
      markedDoneAt: "2026-11-29T12:45:00.000Z",
    } as unknown as ThreadWithCheckout;
    folderThreads[0] = {
      ...folderThreads[0],
      completedAt: "2026-11-29T12:50:00.000Z",
    } as unknown as ThreadWithFolderGrant;

    expect(
      port.readThreadState(projectB, decodeSiblingThreadId(String(threadBCode))),
    ).toMatchObject({
      state: "done",
      doneAt: "2026-11-29T12:45:00.000Z",
    });
    expect(
      port.readThreadState(projectB, decodeSiblingThreadId(String(threadBWork))),
    ).toMatchObject({
      state: "done",
      doneAt: "2026-11-29T12:50:00.000Z",
    });

    // A folder thread a person marked Done and that stayed out reports its mark,
    // not the time of its last unrelated change.
    folderThreads[0] = {
      ...folderThreads[0],
      completedAt: undefined,
      completionConfirmed: true,
      markedDoneAt: "2026-11-29T12:40:00.000Z",
      updatedAt: "2026-11-29T13:30:00.000Z",
    } as unknown as ThreadWithFolderGrant;
    expect(
      port.readThreadState(projectB, decodeSiblingThreadId(String(threadBWork))),
    ).toMatchObject({
      state: "done",
      doneAt: "2026-11-29T12:40:00.000Z",
    });
  });
});
