import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeForgeHost, decodeForgeRepositoryPath } from "@octant/contracts/forge-identity";
import { cleanedUpWorktreeSentence } from "@octant/domain/code-worktree-cleanup-policy";
import {
  decodeUtcTimestamp,
  AutomationRunReference,
  decodeAgentRun,
  decodeEventActor,
  decodeCodeCheckoutId,
  decodeCodeCheckoutIdentity,
  decodeCodeEvidenceReference,
  decodeCodeOperationCommand,
  decodeCodeOperationId,
  decodePullRequestLinkId,
  decodeSideTaskReportOwed,
  decodeProviderSessionId,
  type CodeOperationEventFrame,
  decodeThreadWithCheckout,
  decodeThreadId,
  type ThreadId,
  type AgentRun,
  type CodeTerminalId,
  type ThreadWithCheckout,
  type CodeCheckoutId,
  type CodeReviewFinding,
  type CodeReviewFindingId,
  type CodeFileId,
  type CodeTerminalLiveFrame,
  type WindowId,
  type CodeOperationId,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { SideTaskReportEntry } from "../sideTasks/sideTaskReportStore";
import { SERVER_PROJECT_FILE_ATTACHMENT_REFUSAL } from "../attachments/attachedFiles";
import { turnBlocksInPlaceRestore } from "@octant/domain/checkout-thread-policy";
import { STOPPED_BY_ANOTHER } from "@octant/domain/turn-outcome-words";
import { describe, expect, it, vi } from "vitest";
import { PROJECT_MODEL_REFUSAL } from "../threadModelRule";
import {
  CodeOperationService,
  CodeOperationServiceError,
  CodeOperationSnapshotRequiredError,
  type CodeOperationServiceOptions,
  type CodeOperationGitPort,
} from "./codeOperationService";
import { requireLinuxConfinement } from "../process/linuxConfinement";
import { ReviewFindingServiceError } from "./reviewFindingService";
import type { GitlabAgentOutcome, GitlabAgentWrite } from "./gitlabMergeRequestActions";
import { TerminalService } from "./terminalService";
import { Schema } from "effect";
import { DeviceId, StableHostId, RemoteSessionId } from "@octant/contracts/remote-access";
import { admitComposerArtifactPrompt } from "@octant/domain/composer-artifact-command";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import type { ComposerPromptAdmit } from "../composer/composerPromptAdmission";
import { CodeProjectAccess } from "../codeProjectAccess";
import { createCheckoutThreadRouteHandler } from "../checkoutThreadRoutes";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import type { ProviderTerminalLaunch } from "../providers/providerTerminal";

const ids = {
  window: "11111111-1111-4111-8111-111111111111" as WindowId,
  thread: decodeThreadId("22222222-2222-4222-8222-222222222222"),
  checkout: decodeCodeCheckoutId("33333333-3333-4333-8333-333333333333"),
  operation: decodeCodeOperationId("44444444-4444-4444-8444-444444444444"),
  terminal: "55555555-5555-4555-8555-555555555555" as CodeTerminalId,
};

const testRunId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const thread = (): ThreadWithCheckout =>
  decodeThreadWithCheckout({
    id: ids.thread,
    projectId: "66666666-6666-4666-8666-666666666666",
    bindingRevisionId: "77777777-7777-4777-8777-777777777777",
    repositoryId: `repo_${"8".repeat(64)}`,
    checkoutId: ids.checkout,
    title: "Exact checkout",
    lifecycle: "active",
    providerInstanceId: "99999999-9999-4999-8999-999999999999",
    modelId: "model-id",
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/exact",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: "2026-07-21T10:00:00.000Z",
    },
    version: 1,
    createdAt: "2026-07-21T10:00:00.000Z",
    updatedAt: "2026-07-21T10:00:00.000Z",
  });

describe("CodeOperationService", () => {
  it("tells a window that attaches later which extra folder a restarted shell started in", async () => {
    const extra = realpathSync(mkdtempSync(join(tmpdir(), "octant-terminal-extra-")));
    try {
      const snapshot = {
        terminalId: ids.terminal,
        status: "running" as const,
        canRerun: false,
        transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
      };
      const terminals = {
        launch: vi.fn(async () => snapshot),
        attach: vi.fn(() => snapshot),
        observe: vi.fn(() => () => undefined),
        write: vi.fn(),
        resize: vi.fn(),
        terminate: vi.fn(),
      };
      const service = new CodeOperationService({
        authority: {
          readThread: vi.fn(() => thread()),
          readCheckout: vi.fn(() =>
            decodeCodeCheckoutIdentity({
              id: ids.checkout,
              repositoryId: thread().repositoryId,
              kind: "existing-worktree",
              availability: "available",
              head: { kind: "branch", name: "feature/exact", oid: "b".repeat(40) },
              observedAt: "2026-07-21T10:00:00.000Z",
            }),
          ),
          canAccessProject: vi.fn(async () => true),
          approvalContextDigest: vi.fn(async () => "a".repeat(64)),
          resolveCheckoutRoot: vi.fn(async () => ({
            checkoutRoot: "/private/exact-checkout",
            workingDirectory: "/private/exact-checkout",
            extraFolders: [extra],
            shell: "/bin/zsh",
            credentialReferences: [],
            environment: {},
          })),
        },
        approvals: { validate: vi.fn(async () => true) },
        terminals,
        repositoryTests: {
          discover: vi.fn(async () => []),
          run: vi.fn(),
        },
        git: {
          observe: vi.fn(),
          stage: vi.fn(),
          unstage: vi.fn(),
          discard: vi.fn(),
          commit: vi.fn(),
          push: vi.fn(),
        },
        pullRequests: {
          ensure: vi.fn(),
          observeReview: vi.fn(async () => ({ status: "unavailable" as const })),
        },
        reviewFindings: { create: vi.fn(), changeState: vi.fn() },
        turns: {
          start: vi.fn(async () => ({ state: "running" as const })),
          answerInput: vi.fn(),
          answerApproval: vi.fn(),
          cancel: vi.fn(),
        },
        evidence: { put: vi.fn() },
        events: {
          replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
          append: vi.fn(),
          historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
          summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
        },
      } as never);
      const scope = { threadId: ids.thread, checkoutId: ids.checkout, terminalId: ids.terminal };

      await expect(
        service.execute(ids.window, {
          kind: "start-terminal",
          operationId: ids.operation,
          ...scope,
          columns: 80,
          rows: 24,
          credentialRefs: [],
          folder: extra,
        }),
      ).resolves.toMatchObject({ kind: "terminal-state", startedIn: extra });
      await expect(
        service.execute(ids.window, {
          kind: "attach-terminal",
          operationId: decodeCodeOperationId("47474747-4747-4474-8474-474747474747"),
          ...scope,
        }),
      ).resolves.toMatchObject({ kind: "terminal-state", startedIn: extra });
    } finally {
      rmSync(extra, { recursive: true, force: true });
    }
  });

  it("uses authoritative window, thread, checkout, root, and credentials without returning them", async () => {
    let terminalOutputObserver: ((snapshot: any) => void) | undefined;
    const removeTerminalOutputObserver = vi.fn();
    const terminals = {
      launch: vi.fn(async () => ({
        terminalId: ids.terminal,
        status: "running" as const,
        canRerun: false,
        transcript: {
          chunks: ["private output"],
          byteLength: 14,
          truncated: false,
          characters: 14,
        },
      })),
      attach: vi.fn(),
      observe: vi.fn((_terminalId, listener) => {
        terminalOutputObserver = listener;
        return removeTerminalOutputObserver;
      }),
      write: vi.fn(),
      resize: vi.fn(),
      terminate: vi.fn(),
    };
    const evidence = {
      put: vi.fn((content: string) =>
        decodeCodeEvidenceReference({
          contentId: content.includes("TERMINAL_OK")
            ? "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
            : "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          digest: (content.includes("TERMINAL_OK") ? "b" : "a").repeat(64),
          byteLength: Buffer.byteLength(content),
        }),
      ),
      read: vi.fn(async () => "prompt"),
    };
    let activeThread = decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" });
    const otherThread = decodeThreadWithCheckout({
      ...thread(),
      id: decodeThreadId("12121212-1212-4212-8212-121212121212"),
      checkoutId: decodeCodeCheckoutId("34343434-3434-4434-8434-343434343434"),
      repositoryId: `repo_${"c".repeat(64)}`,
    });
    let approved = true;
    let standing: "cleaned-up" | undefined;
    const authority = {
      cleanedUpWorktree: vi.fn(async () => standing),
      readThread: vi.fn((threadId) => (threadId === otherThread.id ? otherThread : activeThread)),
      readCheckout: vi.fn((checkoutId) => {
        const owner = checkoutId === otherThread.checkoutId ? otherThread : activeThread;
        return decodeCodeCheckoutIdentity({
          id: owner.checkoutId,
          repositoryId: owner.repositoryId,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "feature/exact", oid: "b".repeat(40) },
          observedAt: "2026-07-21T10:00:00.000Z",
        });
      }),
      canAccessProject: vi.fn(async () => true),
      approvalContextDigest: vi.fn(async () => "a".repeat(64)),
      resolveCheckoutRoot: vi.fn(async () => ({
        checkoutRoot: "/private/exact-checkout",
        workingDirectory: "/private/exact-checkout/packages/app",
        shell: "/bin/zsh",
        credentialReferences: [{ environmentName: "TOKEN", reference: "keychain:token" }],
        environment: { TOKEN: "secret" },
      })),
    };
    const reviewFindings = { create: vi.fn(), changeState: vi.fn() };
    const turns = {
      start: vi.fn(async () => ({ state: "running" as const })),
      answerInput: vi.fn(),
      answerApproval: vi.fn(),
      cancel: vi.fn(),
    };
    const events = {
      replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
      append: vi.fn(),
      historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
    };
    const git = {
      observe: vi.fn(),
      stage: vi.fn(),
      unstage: vi.fn(),
      discard: vi.fn(),
      commit: vi.fn(),
      push: vi.fn(),
    };
    const approvals = { validate: vi.fn(async () => approved) };
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority,
      approvals,
      terminals,
      repositoryTests: {
        discover: vi.fn(async () => []),
        run: vi.fn(),
      },
      git,
      pullRequests: {
        ensure: vi.fn(),
        observeReview: vi.fn(async () => ({ status: "unavailable" as const })),
      },
      reviewFindings,
      turns,
      evidence,
      events,
    });

    const result = await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: ids.terminal,
      columns: 120,
      rows: 40,
      credentialRefs: ["TOKEN"],
    });

    expect(terminals.launch).toHaveBeenCalledWith({
      terminalId: ids.terminal,
      projectId: thread().projectId,
      shell: "/bin/zsh",
      cwd: "/private/exact-checkout/packages/app",
      // The bound repository, not the path, scopes this shell's saved state.
      stateScope: `repo_${"8".repeat(64)}`,
      columns: 120,
      rows: 40,
      credentialReferences: [{ environmentName: "TOKEN", reference: "keychain:token" }],
      executionPolicy: "approval-gated",
    });
    approved = false;
    await expect(
      service.execute("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as WindowId, {
        kind: "write-terminal",
        operationId: decodeCodeOperationId("abababab-abab-4bab-8bab-abababababab"),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
        data: "whoami",
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "waiting" },
    });
    expect(terminals.write).not.toHaveBeenCalled();
    // A thread whose worktree was cleaned up is refused in the host's words,
    // even while the stored checkout still reads available.
    approved = true;
    standing = "cleaned-up";
    await expect(
      service.execute("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as WindowId, {
        kind: "write-terminal",
        operationId: decodeCodeOperationId("adadadad-adad-4dad-8dad-adadadadadad"),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
        data: "whoami",
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "waiting", message: cleanedUpWorktreeSentence("cleaned-up") },
    });
    standing = undefined;
    approved = false;
    activeThread = thread();
    await expect(
      service.execute("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as WindowId, {
        kind: "write-terminal",
        operationId: decodeCodeOperationId("acacacac-acac-4cac-8cac-acacacacacac"),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
        data: "pwd",
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    // Typing reaches a shell that is already open; the root was resolved once
    // when it opened, and re-resolving per key is what made typing crawl.
    expect(authority.resolveCheckoutRoot).toHaveBeenCalledTimes(1);
    activeThread = decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" });
    expect(terminals.write).not.toHaveBeenCalled();
    approved = true;
    expect(evidence.put).toHaveBeenCalledWith("private output");
    expect(result).toEqual({
      kind: "terminal-state",
      operationId: ids.operation,
      terminalId: ids.terminal,
      state: "running",
      transcript: {
        contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        digest: "a".repeat(64),
        byteLength: 14,
      },
    });
    expect(JSON.stringify(result)).not.toContain("/private/exact-checkout");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(events.append).toHaveBeenCalledWith({
      threadId: ids.thread,
      operationId: ids.operation,
      expectedCursor: 0,
      event: { kind: "operation-result", result },
    });
    terminals.attach.mockReturnValue({
      terminalId: ids.terminal,
      status: "running",
      canRerun: false,
      transcript: { chunks: ["private output"], byteLength: 14, truncated: false, characters: 14 },
    });
    approved = false;
    const attached = await service.execute(ids.window, {
      kind: "attach-terminal",
      operationId: decodeCodeOperationId("47474747-4747-4474-8474-474747474747"),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: ids.terminal,
    });
    expect(attached).toMatchObject({
      kind: "terminal-state",
      terminalId: ids.terminal,
      state: "running",
    });
    expect(terminals.attach).toHaveBeenCalledWith(ids.terminal);
    await expect(
      service.readTerminal(ids.window, {
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
      }),
    ).resolves.toMatchObject({ terminalId: ids.terminal, status: "running" });
    await expect(
      service.readTerminal("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as WindowId, {
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
      }),
    ).rejects.toEqual(new CodeOperationServiceError("unauthorized"));
    const journalCallsBeforeInterrupt = events.append.mock.calls.length;
    await expect(
      service.interruptTerminal(ids.window, {
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
      }),
    ).resolves.toMatchObject({ terminalId: ids.terminal, status: "running" });
    expect(terminals.write).toHaveBeenLastCalledWith(ids.terminal, "\u0003");
    expect(events.append).toHaveBeenCalledTimes(journalCallsBeforeInterrupt);
    terminals.write.mockClear();
    // The surface resumes from where the snapshot it was already sent ends, so
    // output between the attach and the observe is neither lost nor repeated.
    expect(terminals.observe).toHaveBeenLastCalledWith(ids.terminal, expect.any(Function), {
      afterCharacters: 14,
    });
    approved = true;
    terminalOutputObserver?.({
      text: "\nTERMINAL_OK\n",
      replace: false,
      snapshot: {
        terminalId: ids.terminal,
        status: "running",
        canRerun: false,
        transcript: {
          chunks: ["private output\nTERMINAL_OK\n"],
          byteLength: 27,
          truncated: false,
          characters: 0,
        },
      },
    });
    expect(events.append).toHaveBeenCalledWith({
      threadId: ids.thread,
      operationId: decodeCodeOperationId("47474747-4747-4474-8474-474747474747"),
      expectedCursor: 1,
      event: {
        kind: "terminal-output",
        terminalId: ids.terminal,
        content: {
          contentId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          digest: "b".repeat(64),
          byteLength: 13,
        },
        replace: false,
      },
    });
    if (result.kind !== "terminal-state" || result.transcript === undefined) {
      throw new Error("Expected terminal evidence.");
    }

    events.replay.mockReturnValue({
      status: "ok",
      frames: [
        {
          threadId: ids.thread,
          operationId: ids.operation,
          cursor: 1,
          occurredAt: "2026-07-21T10:00:00.000Z",
          event: { kind: "operation-result", result },
        } as never,
      ],
      nextCursor: 1,
    });
    evidence.read.mockResolvedValueOnce("private output");
    await expect(
      service.readEvidence(ids.window, ids.thread, ids.operation, result.transcript.contentId),
    ).resolves.toEqual({ reference: result.transcript, text: "private output" });
    await expect(
      service.readEvidence(
        ids.window,
        ids.thread,
        ids.operation,
        decodeCodeEvidenceReference({
          contentId: "abababab-abab-4bab-8bab-abababababab",
          digest: "b".repeat(64),
          byteLength: 1,
        }).contentId,
      ),
    ).rejects.toEqual(new CodeOperationServiceError("unauthorized"));

    const prompt = decodeCodeEvidenceReference({
      contentId: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd",
      digest: "c".repeat(64),
      byteLength: 6,
    });
    const reply = decodeCodeEvidenceReference({
      contentId: "dededede-dede-4ede-8ede-dededededede",
      digest: "d".repeat(64),
      byteLength: 5,
    });
    events.replay.mockClear();
    events.replay.mockReturnValueOnce({
      status: "ok",
      frames: [
        {
          threadId: ids.thread,
          operationId: ids.operation,
          cursor: 1,
          occurredAt: "2026-07-21T10:00:00.000Z",
          event: {
            kind: "conversation-turn-started",
            providerInstanceId: "00000000-0000-4000-8000-000000000908",
            modelId: "model-a",
            sessionId: "80000000-0000-4000-8000-000000000010",
            prompt,
          },
        },
        {
          threadId: ids.thread,
          operationId: ids.operation,
          cursor: 2,
          occurredAt: "2026-07-21T10:00:01.000Z",
          event: { kind: "provider-content", channel: "message", content: reply },
        },
      ] as never,
      nextCursor: 2,
    });
    evidence.read.mockResolvedValueOnce("prompt").mockResolvedValueOnce("reply");

    await expect(
      service.readEvidenceBatch(ids.window, ids.thread, [
        { operationId: ids.operation, contentId: prompt.contentId },
        { operationId: ids.operation, contentId: reply.contentId },
      ]),
    ).resolves.toEqual([
      { operationId: ids.operation, contentId: prompt.contentId, text: "prompt" },
      { operationId: ids.operation, contentId: reply.contentId, text: "reply" },
    ]);
    expect(events.replay).toHaveBeenCalledTimes(1);

    events.replay.mockReturnValueOnce({
      status: "ok",
      frames: [
        {
          threadId: ids.thread,
          operationId: ids.operation,
          cursor: 1,
          occurredAt: "2026-07-21T10:00:00.000Z",
          event: { kind: "operation-result", result },
        } as never,
      ],
      nextCursor: 1,
    });
    await expect(
      service.execute(ids.window, {
        kind: "start-terminal",
        operationId: ids.operation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
        columns: 120,
        rows: 40,
        credentialRefs: ["TOKEN"],
      }),
    ).resolves.toEqual(result);
    expect(terminals.launch).toHaveBeenCalledTimes(1);

    events.replay.mockReturnValue({ status: "snapshot-required", reason: "gap" } as never);
    await expect(service.subscribe(ids.window, ids.thread, ids.operation, 0, 10)).rejects.toEqual(
      new CodeOperationSnapshotRequiredError("gap"),
    );
    events.replay.mockReturnValue({ status: "ok", frames: [], nextCursor: 0 });

    await expect(
      service.execute(ids.window, {
        kind: "write-terminal",
        operationId: decodeCodeOperationId("45454545-4545-4454-8454-454545454545"),
        threadId: otherThread.id,
        checkoutId: otherThread.checkoutId,
        terminalId: ids.terminal,
        data: "whoami",
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    expect(terminals.write).not.toHaveBeenCalled();
    terminalOutputObserver?.({
      text: "",
      replace: false,
      snapshot: {
        terminalId: ids.terminal,
        status: "exited",
        canRerun: true,
        exitCode: 0,
        transcript: {
          chunks: ["private output\nTERMINAL_OK\n"],
          byteLength: 27,
          truncated: false,
          characters: 0,
        },
      },
    });
    expect(events.append).toHaveBeenCalledWith({
      threadId: ids.thread,
      operationId: decodeCodeOperationId("47474747-4747-4474-8474-474747474747"),
      expectedCursor: 2,
      event: {
        kind: "terminal-state-changed",
        terminalId: ids.terminal,
        state: "exited",
        exitCode: 0,
      },
    });
    expect(removeTerminalOutputObserver).toHaveBeenCalledTimes(2);

    const findingId = "56565656-5656-4565-8565-565656565656" as CodeReviewFindingId;
    reviewFindings.create.mockResolvedValue({
      id: "57575757-5757-4575-8575-575757575757" as CodeReviewFindingId,
    } as CodeReviewFinding);
    await expect(
      service.execute(ids.window, {
        kind: "create-review-finding",
        operationId: decodeCodeOperationId("46464646-4646-4464-8464-464646464646"),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        findingId,
        fileId: "58585858-5858-4585-8585-585858585858" as CodeFileId,
        path: "src/file.ts",
        fileDigest: "d".repeat(64),
        location: { kind: "line", line: 1 },
        severity: "warning",
        summary: "Preserve the requested identity.",
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "stale" },
    });
    expect(reviewFindings.create).toHaveBeenCalledWith(
      ids.window,
      expect.objectContaining({ id: findingId }),
      undefined,
      undefined,
    );

    reviewFindings.changeState.mockRejectedValueOnce(new ReviewFindingServiceError("stale"));
    await expect(
      service.execute(ids.window, {
        kind: "update-review-finding",
        operationId: decodeCodeOperationId("51515151-5151-4515-8515-515151515151"),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        findingId,
        expectedVersion: 1,
        state: "resolved",
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "stale" },
    });

    git.stage.mockResolvedValueOnce({ status: "unavailable" });
    await expect(
      service.execute(ids.window, {
        kind: "stage-git",
        operationId: decodeCodeOperationId("52525252-5252-4525-8525-525252525252"),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        gitOperationId: decodeCodeOperationId("53535353-5353-4535-8535-535353535353"),
        paths: ["src/file.ts"],
        expectedStateToken: "f".repeat(64),
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unavailable" },
    });

    activeThread = decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" });
    approved = true;
    const providerOperation = decodeCodeOperationId("48484848-4848-4484-8484-484848484848");
    await expect(
      service.execute(ids.window, {
        kind: "start-provider-turn",
        operationId: providerOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        sessionId: "60606060-6060-4060-8060-606060606060",
        prompt: decodeCodeEvidenceReference({
          contentId: "61616161-6161-4161-8161-616161616161",
          digest: "e".repeat(64),
          byteLength: 6,
        }),
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(turns.start).toHaveBeenCalledOnce();
    expect(events.append).toHaveBeenCalledWith({
      threadId: ids.thread,
      operationId: providerOperation,
      expectedCursor: 0,
      event: {
        kind: "conversation-turn-started",
        providerInstanceId: activeThread.providerInstanceId,
        modelId: activeThread.modelId,
        sessionId: "60606060-6060-4060-8060-606060606060",
        prompt: expect.objectContaining({
          contentId: "61616161-6161-4161-8161-616161616161",
        }),
        checkoutId: ids.checkout,
        executionPolicy: "approval-gated",
      },
    });
    expect(events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: ids.thread,
        operationId: providerOperation,
        expectedCursor: 1,
        event: expect.objectContaining({ kind: "operation-result" }),
      }),
    );

    turns.answerApproval.mockResolvedValue({ state: "running" });
    approved = false;
    await expect(
      service.execute(ids.window, {
        kind: "answer-provider-approval",
        operationId: decodeCodeOperationId("49494949-4949-4494-8494-494949494949"),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        approvalId: "50505050-5050-4050-8050-505050505050",
        decision: "approved",
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(turns.answerApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approvalId: "50505050-5050-4050-8050-505050505050" }),
    );
    // A plain allow keeps nothing for the session.
    expect(turns.answerApproval.mock.lastCall?.[0]).not.toHaveProperty("keepForSession");
    // A standing Project answer is the person's only while the request still
    // speaks for them: a device lowered after its request arrived answers once.
    for (const [current, kept] of [
      [false, false],
      [true, true],
    ] as const) {
      await service.execute(
        ids.window,
        {
          kind: "answer-provider-approval",
          operationId: decodeCodeOperationId(
            current
              ? "4a4a4a4a-4a4a-44a4-84a4-4a4a4a4a4a4a"
              : "4b4b4b4b-4b4b-44b4-84b4-4b4b4b4b4b4b",
          ),
          threadId: ids.thread,
          checkoutId: ids.checkout,
          approvalId: "50505050-5050-4050-8050-505050505050",
          decision: "approved",
          rememberForProject: true,
        },
        { initiator: "user", admissionCurrent: () => current },
      );
      const answer = turns.answerApproval.mock.lastCall?.[0];
      expect(answer?.rememberedForProjectBy !== undefined).toBe(kept);
    }

    const approvalOperation = decodeCodeOperationId("47474747-4747-4474-8474-474747474747");
    const approvalTerminal = "59595959-5959-4595-8595-595959595959" as CodeTerminalId;
    events.replay.mockReturnValue({ status: "ok", frames: [], nextCursor: 0 });
    await expect(
      service.execute(ids.window, {
        kind: "start-terminal",
        operationId: approvalOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: approvalTerminal,
        columns: 120,
        rows: 40,
        credentialRefs: ["TOKEN"],
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "waiting" },
    });
    expect(events.append).toHaveBeenLastCalledWith({
      threadId: ids.thread,
      operationId: approvalOperation,
      expectedCursor: 0,
      event: { kind: "operation-state", state: "waiting" },
    });

    // The same terminal opened by the person at the window is their own act:
    // it starts without a prompt while the agent's request above stays gated.
    const userTerminalOperation = decodeCodeOperationId("48484848-4848-4484-8484-484848484848");
    const userTerminal = "58585858-5858-4585-8585-585858585858" as CodeTerminalId;
    const launchesBeforeUser = terminals.launch.mock.calls.length;
    const approvalChecksBeforeUser = approvals.validate.mock.calls.length;
    await expect(
      service.execute(
        ids.window,
        {
          kind: "start-terminal",
          operationId: userTerminalOperation,
          threadId: ids.thread,
          checkoutId: ids.checkout,
          terminalId: userTerminal,
          columns: 120,
          rows: 40,
          credentialRefs: [],
        },
        { initiator: "user" },
      ),
    ).resolves.toMatchObject({ kind: "terminal-state", state: "running" });
    expect(terminals.launch).toHaveBeenCalledTimes(launchesBeforeUser + 1);
    expect(approvals.validate).toHaveBeenCalledTimes(approvalChecksBeforeUser);

    // Vouching for a command is authority to open a shell and nothing else.
    // A checkout mutation keeps its ordinary gate even when the caller labels
    // it user-initiated. (Local review notes are reads, so they cannot show it.)
    const userMutationOperation = decodeCodeOperationId("49494949-4949-4494-8494-494949494949");
    events.replay.mockReturnValue({ status: "ok", frames: [], nextCursor: 0 });
    await expect(
      service.execute(
        ids.window,
        {
          kind: "stage-git",
          operationId: userMutationOperation,
          threadId: ids.thread,
          checkoutId: ids.checkout,
          gitOperationId: decodeCodeOperationId("51515151-5151-4515-8515-515151515151"),
          paths: ["src/index.ts"],
          expectedStateToken: "f".repeat(64),
        },
        { initiator: "user" },
      ),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "waiting" } });

    approved = true;
    events.replay.mockReturnValue({
      status: "ok",
      frames: [
        {
          threadId: ids.thread,
          operationId: approvalOperation,
          cursor: 1,
          occurredAt: "2026-07-21T10:00:00.000Z",
          event: { kind: "operation-state", state: "waiting" },
        } as never,
      ],
      nextCursor: 1,
    });
    const resumed = await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: approvalOperation,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: approvalTerminal,
      columns: 120,
      rows: 40,
      credentialRefs: ["TOKEN"],
    });
    expect(events.append).toHaveBeenLastCalledWith({
      threadId: ids.thread,
      operationId: approvalOperation,
      expectedCursor: 1,
      event: { kind: "operation-result", result: resumed },
    });
    expect(terminals.launch).toHaveBeenCalledTimes(3);

    approved = false;
    terminals.attach.mockReturnValue({
      terminalId: approvalTerminal,
      status: "running",
      canRerun: false,
      transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
    });
    const approvalChecksAfterStart = approvals.validate.mock.calls.length;
    const resizeOperation = decodeCodeOperationId("67676767-6767-4676-8676-676767676767");
    events.replay.mockReturnValue({ status: "ok", frames: [], nextCursor: 0 });
    await expect(
      service.execute(ids.window, {
        kind: "resize-terminal",
        operationId: resizeOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: approvalTerminal,
        columns: 100,
        rows: 30,
      }),
    ).resolves.toMatchObject({ kind: "terminal-state", state: "running" });
    expect(terminals.resize).toHaveBeenCalledWith(approvalTerminal, 100, 30);
    expect(approvals.validate).toHaveBeenCalledTimes(approvalChecksAfterStart);

    events.replay.mockReturnValue({
      status: "ok",
      frames: [
        {
          threadId: ids.thread,
          operationId: approvalOperation,
          cursor: 1,
          occurredAt: "2026-07-21T10:00:00.000Z",
          event: { kind: "operation-state", state: "waiting" },
        } as never,
        {
          threadId: ids.thread,
          operationId: approvalOperation,
          cursor: 2,
          occurredAt: "2026-07-21T10:00:01.000Z",
          event: { kind: "operation-result", result: resumed },
        } as never,
      ],
      nextCursor: 2,
    });
    await expect(
      service.execute(ids.window, {
        kind: "start-terminal",
        operationId: approvalOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: approvalTerminal,
        columns: 120,
        rows: 40,
        credentialRefs: ["TOKEN"],
      }),
    ).resolves.toEqual(resumed);
    expect(terminals.launch).toHaveBeenCalledTimes(3);

    events.append.mockImplementationOnce(() => {
      throw new Error("event journal unavailable");
    });
    terminalOutputObserver?.({
      text: "unpersisted output",
      replace: false,
      snapshot: {
        terminalId: approvalTerminal,
        status: "running",
        canRerun: false,
        transcript: {
          chunks: ["unpersisted output"],
          byteLength: 18,
          truncated: false,
          characters: 0,
        },
      },
    });
    expect(terminals.terminate).toHaveBeenCalledWith(approvalTerminal);
  });

  /** A service that answers approvals on an approval-gated thread. */
  const answering = () => {
    const activeThread = decodeThreadWithCheckout({
      ...thread(),
      executionPolicy: "approval-gated",
    });
    const answerApproval = vi.fn(
      async (_input: Record<string, unknown>): Promise<Record<string, unknown>> => ({
        state: "running",
      }),
    );
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: {
        readThread: vi.fn(() => activeThread),
        readCheckout: vi.fn(() =>
          decodeCodeCheckoutIdentity({
            id: ids.checkout,
            repositoryId: activeThread.repositoryId,
            kind: "existing-worktree",
            availability: "available",
            head: { kind: "branch", name: "development", oid: "a".repeat(40) },
            observedAt: "2026-07-21T10:00:00.000Z",
          }),
        ),
        canAccessProject: vi.fn(async () => true),
        approvalContextDigest: vi.fn(async () => "a".repeat(64)),
        resolveCheckoutRoot: vi.fn(async () => ({
          checkoutRoot: "/tmp/repo",
          credentialReferences: [],
        })),
      } as never,
      approvals: { validate: vi.fn(async () => false) },
      terminals: {} as never,
      repositoryTests: {} as never,
      git: {} as never,
      pullRequests: {} as never,
      reviewFindings: {} as never,
      turns: { start: vi.fn(), answerInput: vi.fn(), answerApproval, cancel: vi.fn() } as never,
      evidence: { put: vi.fn(), read: vi.fn(async () => "prompt") } as never,
      events: {
        replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
        append: vi.fn(),
      } as never,
    });
    return { service, answerApproval };
  };

  it("keeps a session answer from a device paired at Approve and steer and from an unproved device its route admitted", async () => {
    // Anyone the route let answer keeps a session answer, a device held at
    // Approve and steer or an unproved one as much
    // as the person; the runtime decides whether the ask offered one.
    const { service, answerApproval } = answering();
    for (const initiator of ["agent", "user"] as const) {
      await service.execute(
        ids.window,
        {
          kind: "answer-provider-approval",
          operationId: decodeCodeOperationId(
            initiator === "agent"
              ? "4e4e4e4e-4e4e-44e4-84e4-4e4e4e4e4e4e"
              : "4f4f4f4f-4f4f-44f4-84f4-4f4f4f4f4f4f",
          ),
          threadId: ids.thread,
          checkoutId: ids.checkout,
          approvalId: "50505050-5050-4050-8050-505050505050",
          decision: "approved",
          keepForSession: true,
        },
        { initiator, admissionCurrent: () => false },
      );
      expect(answerApproval.mock.lastCall?.[0]).toMatchObject({ keepForSession: true });
    }
  });

  it("hands on a reason from a device paired at Full or at Approve and steer, and from an unproved device its route admitted", async () => {
    // Anyone the route let answer hands on a reason: a device held below Full
    // or an unproved one as much as the person.
    const { service, answerApproval } = answering();
    answerApproval.mockResolvedValue({ state: "running", declineReason: "delivered" });
    for (const initiator of ["agent", "user"] as const) {
      await expect(
        service.execute(
          ids.window,
          {
            kind: "answer-provider-approval",
            operationId: decodeCodeOperationId(
              initiator === "agent"
                ? "4c4c4c4c-4c4c-44c4-84c4-4c4c4c4c4c4c"
                : "4d4d4d4d-4d4d-44d4-84d4-4d4d4d4d4d4d",
            ),
            threadId: ids.thread,
            checkoutId: ids.checkout,
            approvalId: "50505050-5050-4050-8050-505050505050",
            decision: "denied",
            reason: "Use the staging bucket.",
          },
          { initiator },
        ),
      ).resolves.toMatchObject({ kind: "provider-turn-state", declineReason: "delivered" });
      expect(answerApproval.mock.lastCall?.[0]).toMatchObject({
        decision: "denied",
        reason: "Use the staging bucket.",
      });
    }
  });

  it("recovers a stale running turn only while host admission remains current", async () => {
    const providerOperation = decodeCodeOperationId("48484848-4848-4484-8484-484848484848");
    const prompt = decodeCodeEvidenceReference({
      contentId: "61616161-6161-4161-8161-616161616161",
      digest: "e".repeat(64),
      byteLength: 6,
    });
    const activeThread = decodeThreadWithCheckout({
      ...thread(),
      executionPolicy: "approval-gated",
    });
    const turns = {
      start: vi.fn(async () => ({ state: "running" as const })),
      answerInput: vi.fn(),
      answerApproval: vi.fn(),
      cancel: vi.fn(),
    };
    const events = {
      append: vi.fn(),
      historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      replay: vi.fn(() => ({
        status: "ok" as const,
        frames: [
          {
            threadId: ids.thread,
            operationId: providerOperation,
            cursor: 0,
            occurredAt: "2026-07-21T10:00:00.000Z",
            event: {
              kind: "conversation-turn-started",
              providerInstanceId: activeThread.providerInstanceId,
              modelId: activeThread.modelId,
              sessionId: "60606060-6060-4060-8060-606060606060",
              prompt,
            },
          },
          {
            threadId: ids.thread,
            operationId: providerOperation,
            cursor: 1,
            occurredAt: "2026-07-21T10:00:01.000Z",
            event: {
              kind: "operation-result",
              result: {
                kind: "provider-turn-state",
                operationId: providerOperation,
                state: "running",
              },
            },
          },
        ],
        nextCursor: 2,
      })),
    };
    const evidence = {
      put: vi.fn(),
      read: vi.fn(async () => "prompt"),
    };
    const authority = {
      readThread: vi.fn(() => activeThread),
      readCheckout: vi.fn(() =>
        decodeCodeCheckoutIdentity({
          id: ids.checkout,
          repositoryId: activeThread.repositoryId,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "development", oid: "a".repeat(40) },
          observedAt: "2026-07-21T10:00:00.000Z",
        }),
      ),
      canAccessProject: vi.fn(async () => true),
      resolveCheckoutRoot: vi.fn(async () => ({
        checkoutRoot: "/tmp/repo",
        credentialReferences: [],
      })),
    };
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: authority as never,
      approvals: { validate: vi.fn(async () => true) },
      terminals: {
        launch: vi.fn(),
        attach: vi.fn(),
        write: vi.fn(),
        resize: vi.fn(),
        terminate: vi.fn(),
      },
      repositoryTests: { run: vi.fn() } as never,
      git: {
        observe: vi.fn(),
        stage: vi.fn(),
        commit: vi.fn(),
        push: vi.fn(),
      } as never,
      pullRequests: {
        createPullRequest: vi.fn(),
        observePullRequest: vi.fn(),
        mergePullRequest: vi.fn(),
      } as never,
      reviewFindings: {
        createFinding: vi.fn(),
        updateFinding: vi.fn(),
      } as never,
      turns: turns as never,
      evidence: evidence as never,
      events: events as never,
    });

    await expect(
      service.execute(ids.window, {
        kind: "start-provider-turn",
        operationId: providerOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        sessionId: "60606060-6060-4060-8060-606060606060",
        prompt,
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(turns.start).toHaveBeenCalledOnce();
    // Recovery must not append a second operation-result for the same receipt.
    expect(events.append).not.toHaveBeenCalled();
    turns.start.mockClear();
    const release = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    let current = true;
    evidence.read.mockImplementation(async () => {
      entered.resolve();
      await release.promise;
      return "prompt";
    });
    const pending = service.execute(
      ids.window,
      {
        kind: "start-provider-turn",
        operationId: providerOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        sessionId: "60606060-6060-4060-8060-606060606060",
        prompt,
      },
      { admissionCurrent: () => current },
    );
    await entered.promise;
    current = false;
    release.resolve();
    await expect(pending).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    expect(turns.start).not.toHaveBeenCalled();
    expect(events.append).not.toHaveBeenCalled();
  });

  it("does not relaunch a cached running turn after it has already recorded what changed", async () => {
    const providerOperation = decodeCodeOperationId("4a4a4a4a-4a4a-44a4-84a4-4a4a4a4a4a4a");
    const prompt = decodeCodeEvidenceReference({
      contentId: "63636363-6363-4363-8363-636363636363",
      digest: "a".repeat(64),
      byteLength: 6,
    });
    const activeThread = decodeThreadWithCheckout({
      ...thread(),
      executionPolicy: "approval-gated",
    });
    const turns = {
      start: vi.fn(async () => ({ state: "running" as const })),
      answerInput: vi.fn(),
      answerApproval: vi.fn(),
      cancel: vi.fn(),
    };
    const events = {
      append: vi.fn(),
      historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      replay: vi.fn(() => ({
        status: "ok" as const,
        frames: [
          {
            threadId: ids.thread,
            operationId: providerOperation,
            cursor: 0,
            occurredAt: "2026-07-21T10:00:00.000Z",
            event: {
              kind: "conversation-turn-started",
              providerInstanceId: activeThread.providerInstanceId,
              modelId: activeThread.modelId,
              sessionId: "60606060-6060-4060-8060-606060606060",
              prompt,
            },
          },
          {
            threadId: ids.thread,
            operationId: providerOperation,
            cursor: 1,
            occurredAt: "2026-07-21T10:00:02.000Z",
            event: {
              kind: "conversation-turn-changed-files",
              changedFiles: {
                files: [{ path: "src/app.ts", insertions: 1, deletions: 0 }],
                total: 1,
                truncated: false,
              },
            },
          },
          {
            threadId: ids.thread,
            operationId: providerOperation,
            cursor: 2,
            occurredAt: "2026-07-21T10:00:01.000Z",
            event: {
              kind: "operation-result",
              result: {
                kind: "provider-turn-state",
                operationId: providerOperation,
                state: "running",
              },
            },
          },
        ],
        nextCursor: 3,
      })),
    };
    const evidence = {
      put: vi.fn(),
      read: vi.fn(async () => "prompt"),
    };
    const authority = {
      readThread: vi.fn(() => activeThread),
      readCheckout: vi.fn(() =>
        decodeCodeCheckoutIdentity({
          id: ids.checkout,
          repositoryId: activeThread.repositoryId,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "development", oid: "a".repeat(40) },
          observedAt: "2026-07-21T10:00:00.000Z",
        }),
      ),
      canAccessProject: vi.fn(async () => true),
      resolveCheckoutRoot: vi.fn(async () => ({
        checkoutRoot: "/tmp/repo",
        credentialReferences: [],
      })),
    };
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: authority as never,
      approvals: { validate: vi.fn(async () => true) },
      terminals: {
        launch: vi.fn(),
        attach: vi.fn(),
        write: vi.fn(),
        resize: vi.fn(),
        terminate: vi.fn(),
      },
      repositoryTests: { run: vi.fn() } as never,
      git: {
        observe: vi.fn(),
        stage: vi.fn(),
        commit: vi.fn(),
        push: vi.fn(),
      } as never,
      pullRequests: {
        createPullRequest: vi.fn(),
        observePullRequest: vi.fn(),
        mergePullRequest: vi.fn(),
      } as never,
      reviewFindings: {
        createFinding: vi.fn(),
        updateFinding: vi.fn(),
      } as never,
      turns: turns as never,
      evidence: evidence as never,
      events: events as never,
    });

    await expect(
      service.execute(ids.window, {
        kind: "start-provider-turn",
        operationId: providerOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        sessionId: "60606060-6060-4060-8060-606060606060",
        prompt,
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "interrupted" });
    // The change list is settlement evidence: the turn had already begun to
    // settle, so a crash before the terminal state must not launch it again.
    expect(turns.start).not.toHaveBeenCalled();
    expect(events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: { kind: "operation-state", state: "interrupted" },
      }),
    );
  });

  it("pages a long journal to find a change list written after the first 256 frames", async () => {
    const providerOperation = decodeCodeOperationId("4b4b4b4b-4b4b-44b4-84b4-4b4b4b4b4b4b");
    const prompt = decodeCodeEvidenceReference({
      contentId: "64646464-6464-4464-8464-646464646464",
      digest: "b".repeat(64),
      byteLength: 6,
    });
    const activeThread = decodeThreadWithCheckout({
      ...thread(),
      executionPolicy: "approval-gated",
    });
    const turns = {
      start: vi.fn(async () => ({ state: "running" as const })),
      answerInput: vi.fn(),
      answerApproval: vi.fn(),
      cancel: vi.fn(),
    };
    const started = {
      threadId: ids.thread,
      operationId: providerOperation,
      cursor: 0,
      occurredAt: "2026-07-21T10:00:00.000Z",
      event: {
        kind: "conversation-turn-started" as const,
        providerInstanceId: activeThread.providerInstanceId,
        modelId: activeThread.modelId,
        sessionId: "60606060-6060-4060-8060-606060606060",
        prompt,
      },
    };
    const running = {
      threadId: ids.thread,
      operationId: providerOperation,
      cursor: 1,
      occurredAt: "2026-07-21T10:00:01.000Z",
      event: {
        kind: "operation-result" as const,
        result: {
          kind: "provider-turn-state" as const,
          operationId: providerOperation,
          state: "running" as const,
        },
      },
    };
    const usage = (cursor: number) => ({
      threadId: ids.thread,
      operationId: providerOperation,
      cursor,
      occurredAt: "2026-07-21T10:00:02.000Z",
      event: { kind: "usage" as const, inputTokens: 1, outputTokens: 1 },
    });
    const firstPage = [started, running, ...Array.from({ length: 254 }, (_, i) => usage(i + 2))];
    const events = {
      append: vi.fn(),
      historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      replay: vi.fn((input: { readonly afterCursor: number }) =>
        input.afterCursor === 0
          ? { status: "ok" as const, frames: firstPage, nextCursor: 256 }
          : {
              status: "ok" as const,
              frames: [
                {
                  threadId: ids.thread,
                  operationId: providerOperation,
                  cursor: 256,
                  occurredAt: "2026-07-21T10:00:03.000Z",
                  event: {
                    kind: "conversation-turn-changed-files" as const,
                    changedFiles: {
                      files: [{ path: "src/app.ts", insertions: 1, deletions: 0 }],
                      total: 1,
                      truncated: false,
                    },
                  },
                },
              ],
              nextCursor: 257,
            },
      ),
    };
    const evidence = {
      put: vi.fn(),
      read: vi.fn(async () => "prompt"),
    };
    const authority = {
      readThread: vi.fn(() => activeThread),
      readCheckout: vi.fn(() =>
        decodeCodeCheckoutIdentity({
          id: ids.checkout,
          repositoryId: activeThread.repositoryId,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "development", oid: "a".repeat(40) },
          observedAt: "2026-07-21T10:00:00.000Z",
        }),
      ),
      canAccessProject: vi.fn(async () => true),
      resolveCheckoutRoot: vi.fn(async () => ({
        checkoutRoot: "/tmp/repo",
        credentialReferences: [],
      })),
    };
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: authority as never,
      approvals: { validate: vi.fn(async () => true) },
      terminals: {
        launch: vi.fn(),
        attach: vi.fn(),
        write: vi.fn(),
        resize: vi.fn(),
        terminate: vi.fn(),
      },
      repositoryTests: { run: vi.fn() } as never,
      git: {
        observe: vi.fn(),
        stage: vi.fn(),
        commit: vi.fn(),
        push: vi.fn(),
      } as never,
      pullRequests: {
        createPullRequest: vi.fn(),
        observePullRequest: vi.fn(),
        mergePullRequest: vi.fn(),
      } as never,
      reviewFindings: {
        createFinding: vi.fn(),
        updateFinding: vi.fn(),
      } as never,
      turns: turns as never,
      evidence: evidence as never,
      events: events as never,
    });

    await expect(
      service.execute(ids.window, {
        kind: "start-provider-turn",
        operationId: providerOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        sessionId: "60606060-6060-4060-8060-606060606060",
        prompt,
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "interrupted" });
    expect(turns.start).not.toHaveBeenCalled();
    expect(events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCursor: 257,
        event: { kind: "operation-state", state: "interrupted" },
      }),
    );
  });

  it("refuses to recover a stale provider turn the Project provider policy no longer accepts", async () => {
    const providerOperation = decodeCodeOperationId("49494949-4949-4494-8494-494949494949");
    const prompt = decodeCodeEvidenceReference({
      contentId: "62626262-6262-4262-8262-626262626262",
      digest: "f".repeat(64),
      byteLength: 6,
    });
    const activeThread = decodeThreadWithCheckout({
      ...thread(),
      executionPolicy: "approval-gated",
    });
    const turns = {
      start: vi.fn(async () => ({ state: "running" as const })),
      answerInput: vi.fn(),
      answerApproval: vi.fn(),
      cancel: vi.fn(),
    };
    const events = {
      append: vi.fn(),
      historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      replay: vi.fn(() => ({
        status: "ok" as const,
        frames: [
          {
            threadId: ids.thread,
            operationId: providerOperation,
            cursor: 0,
            occurredAt: "2026-07-21T10:00:00.000Z",
            event: {
              kind: "conversation-turn-started",
              providerInstanceId: activeThread.providerInstanceId,
              modelId: activeThread.modelId,
              sessionId: "60606060-6060-4060-8060-606060606060",
              prompt,
            },
          },
          {
            threadId: ids.thread,
            operationId: providerOperation,
            cursor: 1,
            occurredAt: "2026-07-21T10:00:01.000Z",
            event: {
              kind: "operation-result",
              result: {
                kind: "provider-turn-state",
                operationId: providerOperation,
                state: "running",
              },
            },
          },
        ],
        nextCursor: 2,
      })),
    };
    const authority = {
      readThread: vi.fn(() => activeThread),
      readCheckout: vi.fn(() =>
        decodeCodeCheckoutIdentity({
          id: ids.checkout,
          repositoryId: activeThread.repositoryId,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "development", oid: "a".repeat(40) },
          observedAt: "2026-07-21T10:00:00.000Z",
        }),
      ),
      canAccessProject: vi.fn(async () => true),
      resolveCheckoutRoot: vi.fn(async () => ({
        checkoutRoot: "/tmp/repo",
        credentialReferences: [],
      })),
    };
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: authority as never,
      approvals: { validate: vi.fn(async () => true) },
      terminals: {
        launch: vi.fn(),
        attach: vi.fn(),
        write: vi.fn(),
        resize: vi.fn(),
        terminate: vi.fn(),
      },
      repositoryTests: { run: vi.fn() } as never,
      git: {
        observe: vi.fn(),
        stage: vi.fn(),
        commit: vi.fn(),
        push: vi.fn(),
      } as never,
      pullRequests: {
        createPullRequest: vi.fn(),
        observePullRequest: vi.fn(),
        mergePullRequest: vi.fn(),
      } as never,
      reviewFindings: {
        createFinding: vi.fn(),
        updateFinding: vi.fn(),
      } as never,
      turns: turns as never,
      evidence: { put: vi.fn(), read: vi.fn(async () => "prompt") } as never,
      events: events as never,
      // The Project's policy changed while the turn was open.
      modelRule: () => ({ message: PROJECT_MODEL_REFUSAL }),
    });

    await expect(
      service.execute(ids.window, {
        kind: "start-provider-turn",
        operationId: providerOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        sessionId: "60606060-6060-4060-8060-606060606060",
        prompt,
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: {
        category: "unauthorized",
        message: "This provider or model is not allowed by this Project's provider policy.",
      },
    });
    // The stale turn was never resumed and no checkout work was started.
    expect(turns.start).not.toHaveBeenCalled();
    expect(authority.resolveCheckoutRoot).not.toHaveBeenCalled();
  });

  it("never discards uncommitted work on an auto-accepting thread without an approval", async () => {
    const discard = vi.fn(async () => ({ status: "applied" as const }));
    let approved = false;
    const activeThread = decodeThreadWithCheckout({
      ...thread(),
      executionPolicy: "auto-accept-edits",
    });
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: {
        readThread: vi.fn(() => activeThread),
        readCheckout: vi.fn(() =>
          decodeCodeCheckoutIdentity({
            id: ids.checkout,
            repositoryId: activeThread.repositoryId,
            kind: "existing-worktree",
            availability: "available",
            head: { kind: "branch", name: "development", oid: "a".repeat(40) },
            observedAt: "2026-07-21T10:00:00.000Z",
          }),
        ),
        canAccessProject: vi.fn(async () => true),
        approvalContextDigest: vi.fn(async () => "a".repeat(64)),
        resolveCheckoutRoot: vi.fn(async () => ({
          checkoutRoot: "/tmp/repo",
          credentialReferences: [],
        })),
      } as never,
      approvals: { validate: vi.fn(async () => approved) },
      terminals: {
        launch: vi.fn(),
        attach: vi.fn(),
        write: vi.fn(),
        resize: vi.fn(),
        terminate: vi.fn(),
      } as never,
      repositoryTests: { run: vi.fn() } as never,
      git: { observe: vi.fn(), stage: vi.fn(), discard, commit: vi.fn(), push: vi.fn() } as never,
      pullRequests: {
        createPullRequest: vi.fn(),
        observePullRequest: vi.fn(),
        mergePullRequest: vi.fn(),
      } as never,
      reviewFindings: { createFinding: vi.fn(), updateFinding: vi.fn() } as never,
      turns: { start: vi.fn(), answerInput: vi.fn(), answerApproval: vi.fn(), cancel: vi.fn() },
      evidence: { put: vi.fn(), read: vi.fn(async () => "prompt") } as never,
      events: {
        replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
        append: vi.fn(),
      } as never,
    });
    const command = {
      kind: "discard-git-changes",
      operationId: ids.operation,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      gitOperationId: decodeCodeOperationId("53535353-5353-4535-8535-535353535353"),
      paths: ["src/file.ts"],
      expectedStateToken: "f".repeat(64),
    } as const;

    // The posture waives project file writes. Destroying uncommitted work is
    // not one, so the host waits for a receipt rather than proceeding.
    await expect(service.execute(ids.window, command)).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "waiting" },
    });
    expect(discard).not.toHaveBeenCalled();

    approved = true;
    await expect(service.execute(ids.window, command)).resolves.toMatchObject({
      kind: "git-mutation-state",
      mutation: "discard",
      state: "completed",
    });
    expect(discard).toHaveBeenCalledWith({
      checkoutId: ids.checkout,
      checkoutRoot: "/tmp/repo",
      paths: ["src/file.ts"],
      expectedStateToken: "f".repeat(64),
      executionPolicy: "auto-accept-edits",
    });
  });

  describe("overwriting files in place", () => {
    const restoredCheckpoint = { worktree: "c".repeat(40), index: "d".repeat(40) };
    const restoreCommand = {
      kind: "restore-git-checkpoint",
      operationId: ids.operation,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      gitOperationId: decodeCodeOperationId("53535353-5353-4535-8535-535353535353"),
      checkpoint: restoredCheckpoint,
    } as const;
    const discardCommand = {
      operationId: ids.operation,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      gitOperationId: restoreCommand.gitOperationId,
      kind: "discard-git-changes",
      paths: ["src/file.ts"],
      expectedStateToken: "f".repeat(64),
    } as const;
    const writerProject = "66666666-6666-4666-8666-666666666666";
    const otherProject = "abababab-abab-4bab-8bab-abababababab";

    function liveTurn(input: {
      readonly title?: string;
      readonly projectId?: string;
      readonly posture?: ThreadWithCheckout["executionPolicy"];
      readonly checkoutRoot?: string;
      readonly threadId?: ThreadId;
      readonly state?: "running" | "waiting" | "completed";
    }) {
      return {
        thread: decodeThreadWithCheckout({
          ...thread(),
          id: input.threadId ?? decodeThreadId("12121212-1212-4212-8212-121212121212"),
          projectId: input.projectId ?? writerProject,
          title: input.title ?? "Rewrite the parser",
          executionPolicy: input.posture ?? "approval-gated",
        }),
        checkoutRoot: input.checkoutRoot ?? "/tmp/repo",
        state: input.state ?? "running",
      };
    }

    function restoreFixture(
      live: ReadonlyArray<ReturnType<typeof liveTurn>>,
      requester: ThreadWithCheckout = thread(),
      /** Other threads on the same checkout, which may start turns of their own. */
      others: ReadonlyArray<ThreadWithCheckout> = [],
    ) {
      const restoreCheckpoint = vi.fn(async () => ({
        status: "applied" as const,
        undo: { worktree: "e".repeat(40), index: "f".repeat(40) },
      }));
      const discard = vi.fn<CodeOperationGitPort["discard"]>(async () => ({ status: "applied" }));
      const validate = vi.fn(async () => true);
      const checkpoint = vi.fn(async () => ({ status: "unavailable" as const }));
      const start = vi.fn(async () => ({ state: "running" as const }));
      // The runtime has no live turn of its own to stop.
      const cancel = vi.fn(
        async (): Promise<{
          readonly state: "failed" | "interrupted";
          readonly stoppedOperationId?: typeof ids.operation;
        }> => ({ state: "failed" }),
      );
      const append = vi.fn();
      const restorePointRecorded = vi.fn(
        (_input: {
          readonly threadId: ThreadId;
          readonly checkoutId: typeof ids.checkout;
          readonly checkpoint: typeof restoredCheckpoint;
        }): "recorded" | "unrecorded" | "unreadable" => "recorded",
      );
      const service = new CodeOperationService({
        coordinatorScopeOriginOfTurn: () => undefined,
        restorePointRecorded,
        authority: {
          readThread: vi.fn(
            (id: ThreadId) => others.find((other) => String(other.id) === String(id)) ?? requester,
          ),
          readCheckout: vi.fn(() =>
            decodeCodeCheckoutIdentity({
              id: ids.checkout,
              repositoryId: requester.repositoryId,
              kind: "existing-worktree",
              availability: "available",
              head: { kind: "branch", name: "development", oid: "a".repeat(40) },
              observedAt: "2026-07-21T10:00:00.000Z",
            }),
          ),
          canAccessProject: vi.fn(async () => true),
          approvalContextDigest: vi.fn(async () => "a".repeat(64)),
          resolveCheckoutRoot: vi.fn(async () => ({
            checkoutRoot: "/tmp/repo",
            credentialReferences: [],
          })),
        } as never,
        approvals: { validate },
        terminals: {} as never,
        repositoryTests: {} as never,
        git: { restoreCheckpoint, checkpoint, discard } as never,
        pullRequests: {} as never,
        reviewFindings: {} as never,
        turns: {
          start,
          answerInput: vi.fn(),
          answerApproval: vi.fn(),
          cancel,
          holdsTurn: (threadId: string) =>
            live.some((turn) => String(turn.thread.id) === threadId && turn.state !== "completed"),
          threadsWritingIn: (checkoutRoot: string, exceptThreadId: ThreadId) =>
            live
              .filter((turn) =>
                turnBlocksInPlaceRestore(
                  {
                    threadId: String(turn.thread.id),
                    checkoutRoot: turn.checkoutRoot,
                    state: turn.state,
                    posture: turn.thread.executionPolicy,
                  },
                  { threadId: String(exceptThreadId), checkoutRoot },
                ),
              )
              .map((turn) => turn.thread),
        },
        evidence: { put: vi.fn(), read: vi.fn(async () => "Implement this.") } as never,
        events: {
          replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
          append,
        } as never,
      });
      return {
        service,
        restoreCheckpoint,
        checkpoint,
        start,
        cancel,
        append,
        discard,
        validate,
        restorePointRecorded,
      };
    }

    it("refuses a restore point the thread recorded in another checkout and leaves the files alone", async () => {
      const { service, restoreCheckpoint, restorePointRecorded } = restoreFixture([]);
      restorePointRecorded.mockReturnValueOnce("unrecorded");
      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "conflict",
          message:
            "That restore point was recorded in another checkout, so it cannot be restored here. Nothing changed.",
        },
      });
      expect(restorePointRecorded).toHaveBeenCalledWith({
        threadId: ids.thread,
        checkoutId: ids.checkout,
        checkpoint: restoredCheckpoint,
      });
      expect(restoreCheckpoint).not.toHaveBeenCalled();
    });

    it("refuses a restore whose restore points cannot be read and leaves the files alone", async () => {
      const { service, restoreCheckpoint, restorePointRecorded } = restoreFixture([]);
      restorePointRecorded.mockReturnValueOnce("unreadable");
      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: { category: "unavailable" },
      });
      expect(restoreCheckpoint).not.toHaveBeenCalled();
    });

    it("records which checkout a restore ran on", async () => {
      const { service } = restoreFixture([]);
      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "git-mutation-state",
        mutation: "restore-checkpoint",
        state: "completed",
        checkoutId: ids.checkout,
      });
    });

    it.each(["stale-state", "unlisted-path", "untracked-path"] as const)(
      "returns the tracked discard refusal %s instead of failing to decode its result",
      async (reason) => {
        const { service, discard } = restoreFixture([]);
        discard.mockResolvedValueOnce({ status: "rejected", reason });
        await expect(service.execute(ids.window, discardCommand)).resolves.toMatchObject({
          kind: "git-mutation-state",
          mutation: "discard",
          state: "rejected",
          reason,
        });
      },
    );

    it.each(["running", "waiting"] as const)(
      "refuses discard while another thread is %s and names it",
      async (state) => {
        const { service, discard } = restoreFixture([liveTurn({ state })]);
        await expect(service.execute(ids.window, discardCommand)).resolves.toMatchObject({
          kind: "operation-failed",
          failure: {
            category: "conflict",
            message:
              'Another thread is writing in this checkout: "Rewrite the parser". Wait for its turn to finish or stop it, then discard.',
          },
        });
        expect(discard).not.toHaveBeenCalled();
      },
    );

    it("keeps another Project's writing thread title private when refusing discard", async () => {
      const { service, discard } = restoreFixture([
        liveTurn({ projectId: otherProject, title: "Private plans" }),
      ]);
      const result = await service.execute(ids.window, discardCommand);
      expect(result).toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "conflict",
          message:
            "A thread in another Project is writing in this checkout. Wait for its turn to finish or stop it, then discard.",
        },
      });
      expect(JSON.stringify(result)).not.toContain("Private plans");
      expect(discard).not.toHaveBeenCalled();
    });

    it.each([
      { description: "a Plan turn", turn: liveTurn({ posture: "plan" }) },
      {
        description: "a turn in another checkout",
        turn: liveTurn({ checkoutRoot: "/tmp/repo-worktree" }),
      },
      { description: "a completed turn", turn: liveTurn({ state: "completed" }) },
    ])("allows discard beside $description", async ({ turn }) => {
      const { service, discard } = restoreFixture([turn]);
      await expect(service.execute(ids.window, discardCommand)).resolves.toMatchObject({
        kind: "git-mutation-state",
        mutation: "discard",
        state: "completed",
      });
      expect(discard).toHaveBeenCalledOnce();
    });

    it("refuses discard during the requesting thread's own turn", async () => {
      const { service, discard } = restoreFixture([liveTurn({ threadId: ids.thread })]);
      await expect(service.execute(ids.window, discardCommand)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "conflict",
          message:
            "A turn is running in this thread. Wait for it to finish or stop it, then discard.",
        },
      });
      expect(discard).not.toHaveBeenCalled();
    });

    it("rechecks writers after a delayed discard approval and allows a fresh retry once they stop", async () => {
      const live: ReturnType<typeof liveTurn>[] = [];
      const { service, discard, validate } = restoreFixture(
        live,
        decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
      );
      const entered = Promise.withResolvers<void>();
      const approved = Promise.withResolvers<boolean>();
      validate.mockImplementationOnce(() => {
        entered.resolve();
        return approved.promise;
      });
      const discarding = service.execute(ids.window, discardCommand);
      await entered.promise;
      live.push(liveTurn({}));
      approved.resolve(true);
      await expect(discarding).resolves.toMatchObject({
        kind: "operation-failed",
        failure: { category: "conflict" },
      });
      expect(discard).not.toHaveBeenCalled();
      live.length = 0;
      await expect(
        service.execute(ids.window, {
          ...discardCommand,
          operationId: decodeCodeOperationId("54545454-5454-4545-8545-545454545454"),
        }),
      ).resolves.toMatchObject({ kind: "git-mutation-state", state: "completed" });
      expect(discard).toHaveBeenCalledOnce();
    });

    it("releases the checkout after discard fails so a fresh retry can proceed", async () => {
      const { service, discard } = restoreFixture([]);
      discard.mockRejectedValueOnce(new Error("Git stopped before completion"));
      await expect(service.execute(ids.window, discardCommand)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: { category: "failed" },
      });
      await expect(
        service.execute(ids.window, {
          ...discardCommand,
          operationId: decodeCodeOperationId("54545454-5454-4545-8545-545454545454"),
        }),
      ).resolves.toMatchObject({
        kind: "git-mutation-state",
        mutation: "discard",
        state: "completed",
      });
      expect(discard).toHaveBeenCalledTimes(2);
    });

    it("makes a turn wait for discard before capturing files and refuses another overwrite", async () => {
      const writer = liveTurn({}).thread;
      const { service, discard, checkpoint, start, restoreCheckpoint } = restoreFixture(
        [],
        thread(),
        [writer],
      );
      const entered = Promise.withResolvers<void>();
      const overwrite = Promise.withResolvers<void>();
      discard.mockImplementationOnce(async () => {
        entered.resolve();
        await overwrite.promise;
        return { status: "applied" };
      });
      const discarding = service.execute(ids.window, discardCommand);
      await entered.promise;
      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "conflict",
          message:
            "Another operation is overwriting this checkout. Wait for it to finish, then restore.",
        },
      });
      const starting = service.execute(ids.window, { ...startProviderTurn, threadId: writer.id });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(checkpoint).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: { category: "conflict" },
      });
      expect(restoreCheckpoint).not.toHaveBeenCalled();
      overwrite.resolve();
      await expect(discarding).resolves.toMatchObject({
        kind: "git-mutation-state",
        state: "completed",
      });
      await expect(starting).resolves.toMatchObject({
        kind: "provider-turn-state",
        state: "running",
      });
      expect(checkpoint).toHaveBeenCalledOnce();
    });

    it("refuses a restore while another Project's restore is overwriting the same folder", async () => {
      const otherRestorer = decodeThreadWithCheckout({
        ...thread(),
        id: decodeThreadId("13131313-1313-4313-8313-131313131313"),
        projectId: otherProject,
      });
      const { service, restoreCheckpoint } = restoreFixture([], thread(), [otherRestorer]);
      const entered = Promise.withResolvers<void>();
      const overwrite = Promise.withResolvers<void>();
      restoreCheckpoint.mockImplementationOnce(async () => {
        entered.resolve();
        await overwrite.promise;
        return { status: "applied", undo: { worktree: "e".repeat(40), index: "f".repeat(40) } };
      });

      const first = service.execute(ids.window, restoreCommand);
      await entered.promise;
      await expect(
        service.execute(ids.window, {
          ...restoreCommand,
          operationId: decodeCodeOperationId("54545454-5454-4545-8545-545454545454"),
          threadId: otherRestorer.id,
        }),
      ).resolves.toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "conflict",
          message:
            "Another operation is overwriting this checkout. Wait for it to finish, then restore.",
        },
      });
      expect(restoreCheckpoint).toHaveBeenCalledOnce();

      overwrite.resolve();
      await expect(first).resolves.toMatchObject({
        kind: "git-mutation-state",
        state: "completed",
      });
    });

    it("makes a turn that starts while another Project restores the same folder wait for the files", async () => {
      const writer = liveTurn({}).thread;
      const restorer = decodeThreadWithCheckout({ ...thread(), projectId: otherProject });
      const { service, restoreCheckpoint, checkpoint, start } = restoreFixture([], restorer, [
        writer,
      ]);
      const entered = Promise.withResolvers<void>();
      const overwrite = Promise.withResolvers<void>();
      restoreCheckpoint.mockImplementationOnce(async () => {
        entered.resolve();
        await overwrite.promise;
        return { status: "applied", undo: { worktree: "e".repeat(40), index: "f".repeat(40) } };
      });

      const restoring = service.execute(ids.window, restoreCommand);
      await entered.promise;
      const starting = service.execute(ids.window, { ...startProviderTurn, threadId: writer.id });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(checkpoint).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      // The waiting turn already holds the folder, so no second overwrite starts.
      await expect(
        service.execute(ids.window, {
          ...restoreCommand,
          operationId: decodeCodeOperationId("54545454-5454-4545-8545-545454545454"),
        }),
      ).resolves.toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "conflict",
          message:
            "A thread in another Project is writing in this checkout. Wait for its turn to finish or stop it, then restore.",
        },
      });

      overwrite.resolve();
      await expect(restoring).resolves.toMatchObject({
        kind: "git-mutation-state",
        state: "completed",
      });
      await expect(starting).resolves.toMatchObject({
        kind: "provider-turn-state",
        state: "running",
      });
      expect(checkpoint).toHaveBeenCalledOnce();
      expect(restoreCheckpoint).toHaveBeenCalledOnce();
    });

    it("captures no checkpoint for a turn stopped while it waited for another Project's restore", async () => {
      const writer = liveTurn({}).thread;
      const restorer = decodeThreadWithCheckout({ ...thread(), projectId: otherProject });
      const { service, restoreCheckpoint, checkpoint, start } = restoreFixture([], restorer, [
        writer,
      ]);
      const entered = Promise.withResolvers<void>();
      const overwrite = Promise.withResolvers<void>();
      restoreCheckpoint.mockImplementationOnce(async () => {
        entered.resolve();
        await overwrite.promise;
        return { status: "applied", undo: { worktree: "e".repeat(40), index: "f".repeat(40) } };
      });

      const restoring = service.execute(ids.window, restoreCommand);
      await entered.promise;
      const starting = service.execute(ids.window, { ...startProviderTurn, threadId: writer.id });
      await new Promise((resolve) => setTimeout(resolve, 0));
      await expect(
        service.execute(ids.window, {
          kind: "cancel-provider-turn",
          operationId: decodeCodeOperationId("55555555-5555-4555-8555-555555555555"),
          threadId: writer.id,
          checkoutId: ids.checkout,
        }),
      ).resolves.toMatchObject({ kind: "provider-turn-state", state: "interrupted" });

      overwrite.resolve();
      await restoring;
      await expect(starting).resolves.toMatchObject({
        kind: "provider-turn-state",
        state: "interrupted",
      });
      expect(checkpoint).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    });

    it.each([
      { live: "another turn", stoppedOperationId: ids.operation, atStop: 1 },
      { live: "the start itself", stoppedOperationId: startProviderTurn.operationId, atStop: 0 },
    ])(
      "journals a preparing start as stopped when Stop also ends $live only if the runtime had not taken it on",
      async ({ stoppedOperationId, atStop }) => {
        const writer = liveTurn({}).thread;
        const restorer = decodeThreadWithCheckout({ ...thread(), projectId: otherProject });
        const { service, restoreCheckpoint, cancel, append } = restoreFixture([], restorer, [
          writer,
        ]);
        cancel.mockResolvedValueOnce({ state: "interrupted", stoppedOperationId });
        const entered = Promise.withResolvers<void>();
        const overwrite = Promise.withResolvers<void>();
        restoreCheckpoint.mockImplementationOnce(async () => {
          entered.resolve();
          await overwrite.promise;
          return { status: "applied", undo: { worktree: "e".repeat(40), index: "f".repeat(40) } };
        });
        const startResults = () =>
          append.mock.calls.filter(
            ([input]) =>
              String(input.operationId) === String(startProviderTurn.operationId) &&
              input.event.kind === "operation-result",
          );

        const restoring = service.execute(ids.window, restoreCommand);
        await entered.promise;
        const starting = service.execute(ids.window, { ...startProviderTurn, threadId: writer.id });
        await new Promise((resolve) => setTimeout(resolve, 0));
        await service.execute(ids.window, {
          kind: "cancel-provider-turn",
          operationId: decodeCodeOperationId("55555555-5555-4555-8555-555555555555"),
          threadId: writer.id,
          checkoutId: ids.checkout,
        });
        expect(startResults()).toHaveLength(atStop);

        overwrite.resolve();
        await restoring;
        await expect(starting).resolves.toMatchObject({
          kind: "provider-turn-state",
          state: "interrupted",
        });
        expect(startResults()).toHaveLength(1);
        expect(startResults()[0]?.[0].event.result).toMatchObject({ state: "interrupted" });
      },
    );

    it.each([
      ["the person's", "user", "person", undefined],
      ["an agent's", undefined, "another", STOPPED_BY_ANOTHER],
    ] as const)(
      "journals %s stop request ahead of a preparing start's interrupted result",
      async (_whose, initiator, stopRequestedBy, reason) => {
        const writer = liveTurn({}).thread;
        const restorer = decodeThreadWithCheckout({ ...thread(), projectId: otherProject });
        const { service, restoreCheckpoint, cancel, append } = restoreFixture([], restorer, [
          writer,
        ]);
        cancel.mockResolvedValueOnce({ state: "interrupted", stoppedOperationId: ids.operation });
        const entered = Promise.withResolvers<void>();
        const overwrite = Promise.withResolvers<void>();
        restoreCheckpoint.mockImplementationOnce(async () => {
          entered.resolve();
          await overwrite.promise;
          return { status: "applied", undo: { worktree: "e".repeat(40), index: "f".repeat(40) } };
        });
        const startEvents = () =>
          append.mock.calls
            .filter(
              ([input]) => String(input.operationId) === String(startProviderTurn.operationId),
            )
            .map(([input]) => input.event);

        const restoring = service.execute(ids.window, restoreCommand);
        await entered.promise;
        const starting = service.execute(ids.window, {
          ...startProviderTurn,
          threadId: writer.id,
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        await service.execute(
          ids.window,
          {
            kind: "cancel-provider-turn",
            operationId: decodeCodeOperationId("55555555-5555-4555-8555-555555555555"),
            threadId: writer.id,
            checkoutId: ids.checkout,
          },
          initiator === undefined ? {} : { initiator },
        );
        expect(cancel).toHaveBeenCalledWith(expect.objectContaining({ stopRequestedBy }));

        overwrite.resolve();
        await restoring;
        await expect(starting).resolves.toMatchObject({
          kind: "provider-turn-state",
          state: "interrupted",
        });
        const [asked, ended] = startEvents().slice(-2);
        expect(asked?.kind).toBe("conversation-turn-stop-requested");
        expect(ended).toMatchObject({
          kind: "operation-result",
          result: { kind: "provider-turn-state", state: "interrupted" },
        });
        expect(
          ended?.kind === "operation-result" && ended.result.kind === "provider-turn-state"
            ? ended.result.failure?.message
            : undefined,
        ).toBe(reason);
      },
    );

    it("refuses discard from a thread whose turn is still capturing its checkpoint", async () => {
      const { service, discard, checkpoint } = restoreFixture([]);
      const entered = Promise.withResolvers<void>();
      const capture = Promise.withResolvers<void>();
      checkpoint.mockImplementationOnce(async () => {
        entered.resolve();
        await capture.promise;
        return { status: "unavailable" };
      });
      const starting = service.execute(ids.window, startProviderTurn);
      await entered.promise;
      try {
        await expect(service.execute(ids.window, discardCommand)).resolves.toMatchObject({
          kind: "operation-failed",
          failure: { category: "conflict" },
        });
        expect(discard).not.toHaveBeenCalled();
      } finally {
        capture.resolve();
        await starting;
      }
    });

    it("refuses to restore while another thread is writing in the same checkout and names it", async () => {
      const { service, restoreCheckpoint } = restoreFixture([liveTurn({})]);

      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "conflict",
          message:
            'Another thread is writing in this checkout: "Rewrite the parser". Wait for its turn to finish or stop it, then restore.',
        },
      });
      expect(restoreCheckpoint).not.toHaveBeenCalled();
    });

    it("refuses while another thread's turn waits on an approval", async () => {
      const { service, restoreCheckpoint } = restoreFixture([liveTurn({ state: "waiting" })]);

      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: { category: "conflict" },
      });
      expect(restoreCheckpoint).not.toHaveBeenCalled();
    });

    it("does not name a writing thread that belongs to another Project", async () => {
      const { service, restoreCheckpoint } = restoreFixture([
        liveTurn({ projectId: otherProject, title: "Private plans" }),
      ]);

      const result = await service.execute(ids.window, restoreCommand);

      expect(result).toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "conflict",
          message:
            "A thread in another Project is writing in this checkout. Wait for its turn to finish or stop it, then restore.",
        },
      });
      expect(JSON.stringify(result)).not.toContain("Private plans");
      expect(restoreCheckpoint).not.toHaveBeenCalled();
    });

    it("restores when the other thread's turn is a Plan turn", async () => {
      const { service, restoreCheckpoint } = restoreFixture([liveTurn({ posture: "plan" })]);

      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "git-mutation-state",
        state: "completed",
      });
      expect(restoreCheckpoint).toHaveBeenCalledOnce();
    });

    it("restores when the other thread works in a different checkout root", async () => {
      const { service, restoreCheckpoint } = restoreFixture([
        liveTurn({ checkoutRoot: "/tmp/repo-worktree" }),
      ]);

      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "git-mutation-state",
        state: "completed",
      });
      expect(restoreCheckpoint).toHaveBeenCalledOnce();
    });

    it("restores when the only live turn is the requesting thread's own", async () => {
      const { service, restoreCheckpoint } = restoreFixture([liveTurn({ threadId: ids.thread })]);

      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "git-mutation-state",
        state: "completed",
      });
      expect(restoreCheckpoint).toHaveBeenCalledOnce();
    });

    it("never restores from a Plan thread", async () => {
      const planThread = decodeThreadWithCheckout({ ...thread(), executionPolicy: "plan" });
      const { service, restoreCheckpoint } = restoreFixture([], planThread);

      await expect(service.execute(ids.window, restoreCommand)).resolves.toMatchObject({
        kind: "operation-failed",
      });
      expect(restoreCheckpoint).not.toHaveBeenCalled();
    });
  });

  it("prepares host input once before a fresh turn and refuses a stale input without a checkpoint", async () => {
    const fixture = providerTurnFixture();
    const prepareTurnInput = vi.fn(async () => undefined);
    const result = await fixture.service.execute(ids.window, startProviderTurn, {
      prepareTurnInput,
    });
    expect(prepareTurnInput).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ kind: "operation-failed", admission: "refused" });
    expect(fixture.git.checkpoint).not.toHaveBeenCalled();
    expect(fixture.turns.start).not.toHaveBeenCalled();
  });

  it("reads a turn's words for an artifact command before any provider does, and refuses words it cannot read", async () => {
    // The thread holds a slide deck, which a bare `/deck` would open.
    const admitPrompt = vi.fn<ComposerPromptAdmit>(({ prompt }) =>
      admitComposerArtifactPrompt(prompt, (command) =>
        command === "deck"
          ? { canvasId: "62626262-6262-4262-8262-626262626262", title: "Launch review" }
          : undefined,
      ),
    );
    const rewritten = decodeCodeEvidenceReference({
      contentId: "63636363-6363-4363-8363-636363636363",
      digest: "f".repeat(64),
      byteLength: 48,
    });

    const bare = providerTurnFixture({ admitPrompt });
    bare.evidence.read.mockResolvedValue("/deck");
    await expect(bare.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "operation-failed",
      admission: "refused",
      failure: { category: "invalid", message: expect.stringContaining("Launch review") },
    });
    expect(bare.turns.start).not.toHaveBeenCalled();

    const asked = providerTurnFixture({ admitPrompt });
    asked.evidence.read.mockResolvedValueOnce("/deck launch review");
    asked.evidence.put.mockReturnValue(rewritten);
    await asked.service.execute(ids.window, startProviderTurn);
    const stored = asked.evidence.put.mock.calls[0]?.[0] as string | undefined;
    expect(stored).toContain("launch review");
    // A turn refused from here on leaves no event that names the new words.
    expect(asked.evidence.put).toHaveBeenCalledWith(stored, { sentFor: ids.thread });
    expect(stored?.startsWith("/deck")).toBe(false);

    const unreadable = providerTurnFixture({ admitPrompt });
    unreadable.evidence.read.mockImplementation(async () => undefined as never);
    await expect(unreadable.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "operation-failed",
      admission: "refused",
      failure: { category: "unavailable" },
    });
    expect(unreadable.turns.start).not.toHaveBeenCalled();
  });

  it("retains the prepared input fence through provider startup", async () => {
    const fixture = providerTurnFixture();
    let current = true;
    fixture.evidence.read.mockImplementation(async () => {
      current = false;
      return "process the selected files";
    });
    await expect(
      fixture.service.execute(ids.window, startProviderTurn, {
        prepareTurnInput: async ({ checkoutRoot, current: admissionCurrent }) => {
          expect(checkoutRoot).toBe("/checkout");
          expect(admissionCurrent()).toBe(true);
          return () => current;
        },
      }),
    ).resolves.toMatchObject({ kind: "operation-failed", admission: "refused" });
    expect(fixture.turns.start).not.toHaveBeenCalled();
  });

  it("recovers an accepted turn without preparing its live source again", async () => {
    const fixture = providerTurnFixture({ recordEvents: true });
    const prepareTurnInput = vi.fn(async () => () => true);
    await fixture.service.execute(ids.window, startProviderTurn, { prepareTurnInput });
    expect(prepareTurnInput).toHaveBeenCalledOnce();
    prepareTurnInput.mockRejectedValue(new Error("The source is now unavailable"));
    await expect(
      fixture.service.execute(ids.window, startProviderTurn, { prepareTurnInput }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(prepareTurnInput).toHaveBeenCalledOnce();
    expect(fixture.turns.start.mock.calls[1]?.[0]).toMatchObject({
      sessionId: fixture.turns.start.mock.calls[0]?.[0].sessionId,
    });
  });

  it("journals who sent a turn with its start, and starts nothing when it cannot", async () => {
    const sender = {
      kind: "worker",
      threadId: "40000000-0000-4000-8000-0000000000aa",
      textAt: { start: 2, end: 6 },
    } as const;
    const started = (fixture: ReturnType<typeof providerTurnFixture>) =>
      fixture.events.append.mock.calls
        .map(([entry]) => entry.event)
        .find((event) => event.kind === "conversation-turn-started");
    const kept = providerTurnFixture();
    await kept.service.execute(ids.window, startProviderTurn, { sender });
    expect(started(kept)).toMatchObject({ sender });

    const own = providerTurnFixture();
    await own.service.execute(ids.window, startProviderTurn);
    expect(started(own)).not.toHaveProperty("sender");

    const refused = providerTurnFixture();
    await expect(
      refused.service.execute(ids.window, startProviderTurn, {
        sender: { kind: "thread", threadId: "no thread" },
      }),
    ).resolves.toMatchObject({ kind: "operation-failed", admission: "refused" });
    expect(refused.events.append).not.toHaveBeenCalled();
    expect(refused.turns.start).not.toHaveBeenCalled();
  });

  it("names the same sender when a turn a usage limit stopped is sent again, and none for other words", async () => {
    const sender = { kind: "outside-agent", name: "Release bot" } as const;
    const stoppedAt = (digest: string) =>
      providerTurnFixture({
        stoppedTurn: () => ({
          state: "waiting",
          failure: {
            category: "interrupted",
            message: "Usage limit reached.",
            usageLimit: {
              kind: "temporary",
              resetsAt: decodeUtcTimestamp("2026-07-21T10:00:00.000Z"),
            },
          },
          evidence: { ...startProviderTurn.prompt, digest },
          sender,
        }),
      });
    for (const [digest, expected] of [
      [startProviderTurn.prompt.digest, sender],
      ["0".repeat(64), undefined],
    ] as const) {
      const fixture = stoppedAt(digest);
      await fixture.service.execute(ids.window, startProviderTurn);
      const event = fixture.events.append.mock.calls
        .map(([entry]) => entry.event)
        .find((entry) => entry.kind === "conversation-turn-started");
      expect(event?.kind === "conversation-turn-started" ? event.sender : null).toEqual(expected);
    }
  });

  it("tells the host when a turn only repeats the words a usage limit stopped", async () => {
    const stopped = (digest: string) =>
      ({
        state: "waiting",
        failure: {
          category: "interrupted",
          message: "Usage limit reached.",
          usageLimit: {
            kind: "temporary",
            resetsAt: decodeUtcTimestamp("2026-07-21T10:00:00.000Z"),
          },
        },
        evidence: { ...startProviderTurn.prompt, digest },
      }) as const;
    for (const [digest, executeOptions, resent] of [
      // Resume now sends the same words, and the host's own retry says so itself.
      [startProviderTurn.prompt.digest, {}, true],
      ["0".repeat(64), { limitRecovery: true }, true],
      ["0".repeat(64), {}, undefined],
    ] as const) {
      const onScopedOperation = vi.fn();
      const fixture = providerTurnFixture({
        stoppedTurn: () => stopped(digest),
        onScopedOperation,
      });
      await fixture.service.execute(ids.window, startProviderTurn, executeOptions);
      expect(onScopedOperation.mock.calls.map(([scoped]) => scoped.resent)).toEqual([resent]);
    }
  });

  it("refuses a host turn revoked while its checkout checkpoint is being prepared", async () => {
    const release = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    let current = true;
    const fixture = providerTurnFixture();
    fixture.git.checkpoint.mockImplementation(async () => {
      entered.resolve();
      await release.promise;
      return { status: "failed" };
    });

    const pending = fixture.service.execute(ids.window, startProviderTurn, {
      admissionCurrent: () => current,
    });
    await entered.promise;
    current = false;
    release.resolve();

    await expect(pending).resolves.toMatchObject({
      kind: "operation-failed",
      admission: "refused",
      failure: { category: "unauthorized" },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(fixture.events.append).not.toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ kind: "conversation-turn-started" }),
      }),
    );
  });

  it("starts a paired person's turn while leaving the local window's feedback pending", async () => {
    const prepare = vi.fn(() => ({ attachments: [], take: () => ({ attachments: [] }) }));
    const fixture = providerTurnFixture({
      takeProductFeedbackForTurn: Object.assign(() => ({ attachments: [] }), { prepare }),
    });
    await fixture.service.execute(ids.window, startProviderTurn, {
      initiator: "user",
      actor: decodeEventActor({ kind: "remote-device", actorId: ids.window, deviceId: ids.window }),
      admissionCurrent: () => true,
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(fixture.turns.start).toHaveBeenCalledOnce();
  });

  it("fails a recorded host turn revoked while its prompt is loading without starting it", async () => {
    const release = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    let current = true;
    const prepare = vi.fn(() => ({ attachments: [], take: () => ({ attachments: [] }) }));
    const takeProductFeedbackForTurn = Object.assign(
      vi.fn(() => ({ attachments: [] })),
      { prepare },
    );
    const fixture = providerTurnFixture({ takeProductFeedbackForTurn });
    fixture.evidence.read.mockImplementation(async () => {
      entered.resolve();
      await release.promise;
      return "does this still hold?";
    });

    const pending = fixture.service.execute(ids.window, startProviderTurn, {
      admissionCurrent: () => current,
    });
    await entered.promise;
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ kind: "conversation-turn-started" }),
      }),
    );
    current = false;
    release.resolve();

    await expect(pending).resolves.toMatchObject({
      kind: "operation-failed",
      admission: "refused",
      failure: { category: "unauthorized" },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(takeProductFeedbackForTurn).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(fixture.events.append).toHaveBeenLastCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "operation-result",
          result: expect.objectContaining({
            kind: "operation-failed",
            admission: "refused",
            failure: expect.objectContaining({ category: "unauthorized" }),
          }),
        }),
      }),
    );
  });

  it("retains pending issue context after refused admission until a later turn starts", async () => {
    const consumeIssueContextFramed = vi.fn();
    const fixture = providerTurnFixture({ consumeIssueContextFramed });
    fixture.turns.start.mockResolvedValueOnce({
      state: "failed",
      admission: "refused",
      failure: { category: "unauthorized", message: "Turn admission is no longer current." },
    });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
      admission: "refused",
    });
    expect(consumeIssueContextFramed).not.toHaveBeenCalled();

    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("56565656-5656-4565-8565-565656565656"),
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(consumeIssueContextFramed).toHaveBeenCalledExactlyOnceWith(String(ids.thread));
  });

  it("carries a waiting agent message in the turn's context and records it delivered only when told a provider accepted the turn", async () => {
    const waiting = [{ messageId: "message-1", text: "<framed agent message>" }];
    const carryAgentMessages = vi.fn(async () => waiting);
    const confirmAgentMessagesDelivered = vi.fn(async () => undefined);
    const fixture = providerTurnFixture({ carryAgentMessages, confirmAgentMessagesDelivered });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "running",
    });

    expect(carryAgentMessages).toHaveBeenCalledWith(String(ids.thread));
    const start = fixture.turns.start.mock.lastCall?.[0];
    expect(start?.context).toEqual(
      expect.arrayContaining([{ kind: "user-message", text: "<framed agent message>" }]),
    );
    // A turn the runtime took on has sent nothing yet: the context is still
    // in memory, so the message stays waiting until the runtime reports the
    // provider has it.
    expect(confirmAgentMessagesDelivered).not.toHaveBeenCalled();
    start?.onContextDelivered?.();
    expect(confirmAgentMessagesDelivered).toHaveBeenCalledExactlyOnceWith(["message-1"]);
  });

  it("says a coordinator heard its roster only when a provider accepted the turn", async () => {
    const delivered = vi.fn();
    const fixture = providerTurnFixture({
      coordinatorContext: () => ({ text: "Coordinator roster.", delivered }),
    });
    fixture.turns.start.mockResolvedValueOnce({
      state: "failed",
      admission: "refused",
      failure: { category: "unauthorized", message: "Turn admission is no longer current." },
    });
    await fixture.service.execute(ids.window, startProviderTurn);
    expect(delivered).not.toHaveBeenCalled();

    await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      operationId: decodeCodeOperationId("56565656-5656-4565-8565-565656565656"),
    });
    const start = fixture.turns.start.mock.lastCall?.[0];
    expect(start?.context).toEqual(
      expect.arrayContaining([{ kind: "user-message", text: "Coordinator roster." }]),
    );
    expect(delivered).not.toHaveBeenCalled();
    start?.onContextDelivered?.();
    expect(delivered).toHaveBeenCalledOnce();
  });

  it("starts the person's turn without agent messages when they cannot be read", async () => {
    const confirmAgentMessagesDelivered = vi.fn(async () => undefined);
    const fixture = providerTurnFixture({
      carryAgentMessages: async () => {
        throw new Error("The message journal is unavailable.");
      },
      confirmAgentMessagesDelivered,
    });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "running",
    });
    expect(confirmAgentMessagesDelivered).not.toHaveBeenCalled();
  });

  it("sends the images the journal recorded, and refuses ones no turn may claim", async () => {
    const reference = {
      attachmentId: "40000000-0000-4000-8000-000000000001",
      displayName: "shot.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "b".repeat(64),
    };
    const bytes = new Uint8Array([1, 2, 3]);
    const attachments = {
      peek: (_threadId: unknown, requested: ReadonlyArray<string>) =>
        requested.every((id) => String(id) === reference.attachmentId)
          ? { status: "ok" as const, attachments: [reference] }
          : { status: "unknown" as const, attachmentId: requested[0]! },
      release: vi.fn(),
      read: vi.fn(async () => bytes),
      threadFolder: () => "/octant-data/code-threads/thread",
    };
    let supported = true;
    const { service, turns, events } = providerTurnFixture({
      attachments: attachments as never,
      supportsAttachments: () => supported,
    });
    const turn = (attachmentIds: ReadonlyArray<string>, operationId: string) =>
      ({
        ...startProviderTurn,
        operationId: decodeCodeOperationId(operationId),
        attachmentIds,
      }) as never;
    const journalled = () =>
      events.append.mock.calls
        .map(([entry]) => (entry as { readonly event: { readonly kind: string } }).event)
        .filter((event) => event.kind === "conversation-turn-started");

    // An id this host never staged is refused before anything reaches the
    // provider, and before the turn's start is journalled.
    await expect(
      service.execute(
        ids.window,
        turn(["40000000-0000-4000-8000-000000000009"], "70000000-0000-4000-8000-000000000001"),
      ),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "invalid" } });
    expect(turns.start).not.toHaveBeenCalled();
    expect(journalled()).toHaveLength(0);

    // A provider that cannot take a picture is told so rather than sent the
    // turn with its images silently removed.
    supported = false;
    await expect(
      service.execute(
        ids.window,
        turn([reference.attachmentId], "70000000-0000-4000-8000-000000000002"),
      ),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "invalid" } });
    expect(turns.start).not.toHaveBeenCalled();

    supported = true;
    await expect(
      service.execute(
        ids.window,
        turn([reference.attachmentId], "70000000-0000-4000-8000-000000000003"),
      ),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          {
            attachmentId: reference.attachmentId,
            displayName: "shot.png",
            mediaType: "image/png",
            bytes,
          },
        ],
      }),
    );
    // The journal names the image by what the host measured, never its bytes.
    expect(journalled().at(-1)).toMatchObject({ attachments: [reference] });
  });

  it("names an attached file of any type by its read-only path, for a model that reads no images too", async () => {
    const reference = {
      attachmentId: "40000000-0000-4000-8000-000000000031",
      displayName: "report.pdf",
      mediaType: "application/pdf",
      byteLength: 3,
      digest: "e".repeat(64),
    };
    const folder = "/octant-data/code-threads/thread";
    const attachments = {
      peek: () => ({ status: "ok" as const, attachments: [reference] }),
      release: vi.fn(),
      read: vi.fn(async () => new Uint8Array([1, 2, 3])),
      readablePath: vi.fn(async () => `${folder}/${reference.attachmentId}/report.pdf`),
      threadFolder: vi.fn(() => folder),
    };
    const { service, turns } = providerTurnFixture({
      attachments: attachments as never,
      supportsAttachments: () => false,
    });
    await expect(
      service.execute(ids.window, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("70000000-0000-4000-8000-000000000031"),
        attachmentIds: [reference.attachmentId],
      } as never),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    const start = turns.start.mock.calls.at(-1)?.[0] as {
      readonly attachments?: ReadonlyArray<unknown>;
      readonly attachmentsFolder?: string;
      readonly context?: ReadonlyArray<{ readonly kind: string; readonly text?: string }>;
    };
    // Not sent as a picture: the provider takes images alone.
    expect(start.attachments).toBeUndefined();
    // The session is granted the thread's own attachments folder, and the
    // turn names the file in it.
    expect(start.attachmentsFolder).toBe(folder);
    expect(
      start.context?.some(
        (block) =>
          block.text?.includes(`${folder}/${reference.attachmentId}/report.pdf`) === true &&
          block.text.includes("read-only"),
      ),
    ).toBe(true);
  });

  it("describes images for a model that cannot read them before the start, and sends those words", async () => {
    const reference = {
      attachmentId: "40000000-0000-4000-8000-000000000021",
      displayName: "login.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "c".repeat(64),
    };
    const attachments = {
      peek: () => ({ status: "ok" as const, attachments: [reference] }),
      release: vi.fn(),
      read: vi.fn(async () => new Uint8Array([1, 2, 3])),
      threadFolder: () => "/octant-data/code-threads/thread",
    };
    const stored = new Map<string, string>();
    const evidence = {
      put: vi.fn((content: string) => {
        const contentId = `50000000-0000-4000-8000-${String(stored.size + 1).padStart(12, "0")}`;
        stored.set(contentId, content);
        return { contentId, digest: "d".repeat(64), byteLength: content.length } as never;
      }),
      read: vi.fn(async (ref: { readonly contentId: string }) =>
        ref.contentId === undefined
          ? "Fix the form"
          : (stored.get(ref.contentId) ?? "Fix the form"),
      ),
    };
    const describeImages = vi.fn(async () => ({
      status: "described" as const,
      images: [
        {
          attachmentId: reference.attachmentId,
          name: "login.png",
          describedBy: { model: "Haiku 5.5", provider: "Anthropic" },
          text: "A sign-in form with a red error.",
        },
      ],
    }));
    const { service, turns, events } = providerTurnFixture({
      attachments: attachments as never,
      supportsAttachments: () => false,
      describeImages,
      evidence: evidence as never,
      recordEvents: true,
    });
    await expect(
      service.execute(ids.window, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("70000000-0000-4000-8000-000000000021"),
        attachmentIds: [reference.attachmentId],
      } as never),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    const started = events.append.mock.calls
      .map(([entry]) => (entry as { readonly event: { readonly kind: string } }).event)
      .find((event) => event.kind === "conversation-turn-started");
    // The image stays on the turn; the start names who described it.
    expect(started).toMatchObject({
      attachments: [reference],
      describedImages: [
        {
          attachmentId: reference.attachmentId,
          name: "login.png",
          describedBy: { model: "Haiku 5.5", provider: "Anthropic" },
        },
      ],
    });
    const sent = turns.start.mock.calls[0]?.[0];
    expect(sent?.attachments).toBeUndefined();
    expect(sent?.context?.map((block) => block.text)).toContain(
      "[Image login.png (attachment 40000000-0000-4000-8000-000000000021), described by Haiku 5.5 (Anthropic)]: A sign-in form with a red error.",
    );
  });

  it("refuses an image Sees images cannot describe with its reason, before the start is journaled", async () => {
    const reference = {
      attachmentId: "40000000-0000-4000-8000-000000000022",
      displayName: "login.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "c".repeat(64),
    };
    const attachments = {
      peek: () => ({ status: "ok" as const, attachments: [reference] }),
      release: vi.fn(),
      read: vi.fn(async () => new Uint8Array([1, 2, 3])),
      threadFolder: () => "/octant-data/code-threads/thread",
    };
    const { service, turns, events } = providerTurnFixture({
      attachments: attachments as never,
      supportsAttachments: () => false,
      describeImages: async () => ({
        status: "refused",
        reason: "Luna can't read images. Set a model that sees images in Model roles.",
      }),
    });
    await expect(
      service.execute(ids.window, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("70000000-0000-4000-8000-000000000022"),
        attachmentIds: [reference.attachmentId],
      } as never),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { message: "Luna can't read images. Set a model that sees images in Model roles." },
    });
    expect(turns.start).not.toHaveBeenCalled();
    expect(
      events.append.mock.calls.some(
        ([entry]) =>
          (entry as { readonly event: { readonly kind: string } }).event.kind ===
          "conversation-turn-started",
      ),
    ).toBe(false);
  });

  it("starts the approved first message only once even after an interrupted move continuation", async () => {
    const prepareWorktree = vi.fn(async () => undefined);
    const inspectMovedTurn = vi.fn(async () => () => true);
    const fixture = providerTurnFixture({ recordEvents: true, prepareWorktree, inspectMovedTurn });
    const command = {
      ...startProviderTurn,
      sessionId: startProviderTurn.operationId,
      expectedFirstTurn: { threadVersion: thread().version },
      typedByPerson: true,
    };
    const submit = () =>
      fixture.service.execute(ids.window, command, {
        initiator: "user",
        typedByPerson: true,
        admissionCurrent: () => true,
      });
    expect(await submit()).toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(fixture.turns.start).toHaveBeenCalledOnce();
    expect(prepareWorktree).not.toHaveBeenCalled();
    expect(inspectMovedTurn).toHaveBeenCalled();
    const recorded = fixture.events.append.mock.calls.find(
      ([entry]) => entry.event.kind === "conversation-turn-started",
    )?.[0];
    if (!recorded) throw new Error("No first turn.");
    await submit();
    expect(fixture.turns.start).toHaveBeenCalledOnce();
    // Only the durable start survived the interruption, with no result.
    const recovered = providerTurnFixture({
      recordEvents: true,
      prepareWorktree,
      inspectMovedTurn,
    });
    recovered.events.append(recorded);
    expect(
      await recovered.service.execute(ids.window, command, {
        initiator: "user",
        typedByPerson: true,
        admissionCurrent: () => true,
      }),
    ).toMatchObject({ kind: "operation-failed" });
    await recovered.service.execute(ids.window, {
      ...startProviderTurn,
      sessionId: command.sessionId,
    });
    expect(recovered.turns.start).not.toHaveBeenCalled();
  });

  it("refuses a first message outside the person's live window", async () => {
    const command = {
      ...startProviderTurn,
      sessionId: startProviderTurn.operationId,
      expectedFirstTurn: { threadVersion: thread().version },
      typedByPerson: true,
    };
    const inspectMovedTurn = vi.fn(async () => () => true);
    const fixture = providerTurnFixture({ recordEvents: true, inspectMovedTurn });
    const options = {
      initiator: "user",
      typedByPerson: true,
      admissionCurrent: () => true,
    } as const;
    for (const denied of [
      { ...options, initiator: "agent" as const },
      { ...options, admissionCurrent: () => false },
      { initiator: "user" as const, admissionCurrent: () => true },
    ]) {
      expect(await fixture.service.execute(ids.window, command, denied)).toMatchObject({
        kind: "operation-failed",
      });
    }
    // The person confirmed the words alone; nothing else rides along.
    const withCanvas = decodeCodeOperationCommand({
      ...command,
      canvasSelections: [
        {
          id: "e0000000-0000-4000-8000-000000000001",
          canvasId: "e0000000-0000-4000-8000-000000000002",
          versionId: "e0000000-0000-4000-8000-000000000003",
          sequence: 1,
          displayName: "Launch board",
          scope: "whole-canvas",
        },
      ],
    });
    expect(await fixture.service.execute(ids.window, withCanvas, options)).toMatchObject({
      kind: "operation-failed",
      admission: "refused",
    });
    expect(inspectMovedTurn).not.toHaveBeenCalled();
    expect(fixture.turns.start).not.toHaveBeenCalled();
  });

  it("leaves a moved conversation paused if setup, a changed target or prior work prevents a first turn", async () => {
    const prepareWorktree = vi.fn(async () => undefined);
    const command = {
      ...startProviderTurn,
      sessionId: startProviderTurn.operationId,
      expectedFirstTurn: { threadVersion: thread().version },
      typedByPerson: true,
    };
    for (const inspectMovedTurn of [async () => undefined, async () => () => false]) {
      const fixture = providerTurnFixture({
        recordEvents: true,
        prepareWorktree,
        inspectMovedTurn,
      });
      expect(
        await fixture.service.execute(ids.window, command, {
          initiator: "user",
          typedByPerson: true,
          admissionCurrent: () => true,
        }),
      ).toMatchObject({ kind: "operation-failed" });
      expect(fixture.turns.start).not.toHaveBeenCalled();
    }
    const existing = providerTurnFixture({
      recordEvents: true,
      prepareWorktree,
      inspectMovedTurn: async () => () => true,
    });
    await existing.service.execute(ids.window, {
      ...startProviderTurn,
      operationId: ids.operation,
    });
    expect(
      await existing.service.execute(ids.window, command, {
        initiator: "user",
        typedByPerson: true,
        admissionCurrent: () => true,
      }),
    ).toMatchObject({ kind: "operation-failed" });
    expect(existing.turns.start).toHaveBeenCalledOnce();
    expect(prepareWorktree).toHaveBeenCalledOnce();
  });

  it("does not start a provider while required worktree preparation is refused", async () => {
    const prepareWorktree = vi.fn(async () => "Worktree setup failed. Retry or Skip setup first.");
    const fixture = providerTurnFixture({ prepareWorktree });
    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { message: "Worktree setup failed. Retry or Skip setup first." },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(prepareWorktree).toHaveBeenCalledOnce();
  });

  it("refuses a Code follow-up when its Project provider policy no longer accepts it", async () => {
    const fixture = providerTurnFixture({
      modelRule: () => ({ message: PROJECT_MODEL_REFUSAL }),
    });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "operation-failed",
      failure: {
        category: "unauthorized",
        message: "This provider or model is not allowed by this Project's provider policy.",
      },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(fixture.events.append).not.toHaveBeenCalled();
  });

  it("starts and resumes no turn on a model a coordinator's other Project refuses", async () => {
    const message = "The provider rule of Project 2 does not allow this model.";
    const fixture = providerTurnFixture({
      modelRule: () => ({ message, assignment: message }),
    });
    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized", message },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(fixture.events.append).not.toHaveBeenCalled();
  });

  it("lets the refusal name a Project only to a person at their window, not to an agent", async () => {
    const modelRule = vi.fn((_id: string, _model: unknown, shownIn?: unknown) => {
      const message = shownIn === ids.window ? "Named." : "Not named.";
      return { message, assignment: message };
    });
    const fixture = providerTurnFixture({ modelRule });
    const agent = { kind: "thread", threadId: ids.thread, textAt: { start: 0, end: 1 } } as const;
    for (const [options, message] of [
      [undefined, "Named."],
      [{ sender: agent }, "Not named."],
      [{ coordinatorScopeOrigin: undefined, coordinatorHostTurn: true }, "Not named."],
    ] as const)
      await expect(
        fixture.service.execute(ids.window, startProviderTurn, options as never),
      ).resolves.toMatchObject({ failure: { message } });
  });

  it("does not take up a stale turn again on a model a coordinator's other Project refuses", async () => {
    const message = "The provider rule of Project 2 does not allow this model.";
    let refuses = false;
    const fixture = providerTurnFixture({
      recordEvents: true,
      modelRule: () => (refuses ? { message, assignment: message } : undefined),
    });
    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      state: "running",
    });
    // The same start again takes the turn up when nothing stands in its way.
    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      state: "running",
    });
    expect(fixture.turns.start).toHaveBeenCalledTimes(2);
    refuses = true;
    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized", message },
    });
    expect(fixture.turns.start).toHaveBeenCalledTimes(2);
  });

  describe("where a coordinator's turn came from", () => {
    const device = { deviceId: String(ids.window) };
    const coordinator = () => decodeThreadWithCheckout({ ...thread(), coordinator: true });
    const originFixture = (
      origin: { readonly deviceId?: string } | undefined,
      options: Parameters<typeof providerTurnFixture>[0] = {},
    ) => {
      const roster = vi.fn(() => undefined);
      const fixture: ReturnType<typeof providerTurnFixture> = providerTurnFixture({
        recordEvents: true,
        thread: coordinator(),
        coordinatorScopeOriginOf: () => origin,
        // As the host reads it: what the first start recorded.
        coordinatorScopeOriginOfTurn: () => recorded(fixture),
        coordinatorContext: roster,
        ...options,
      });
      return { roster, ...fixture };
    };
    const recorded = (fixture: Pick<ReturnType<typeof providerTurnFixture>, "events">) =>
      fixture.events.append.mock.calls
        .map(([call]) => call.event)
        .find((event) => event.kind === "conversation-turn-started")?.coordinatorScopeOrigin;

    it("is recorded with the start, and told to the runtime and the roster", async () => {
      for (const origin of [{}, device, undefined]) {
        const fixture = originFixture(origin);
        await fixture.service.execute(ids.window, startProviderTurn);
        expect(recorded(fixture)).toEqual(origin);
        expect(fixture.turns.start.mock.calls[0]?.[0].coordinatorScopeOrigin).toEqual(origin);
        expect(fixture.roster).toHaveBeenCalledExactlyOnceWith(String(ids.thread), origin);
      }
    });

    it("is nothing for a turn the host starts and names no origin for", async () => {
      const unnamed = originFixture({});
      await unnamed.service.execute(ROUTINE_HOST_SCOPE_ID, startProviderTurn, {
        coordinatorHostTurn: true,
      });
      expect(unnamed.turns.start).toHaveBeenCalledOnce();
      expect(recorded(unnamed)).toBeUndefined();

      const named = originFixture(undefined);
      await named.service.execute(ROUTINE_HOST_SCOPE_ID, startProviderTurn, {
        coordinatorHostTurn: true,
        coordinatorScopeOrigin: device,
      });
      expect(recorded(named)).toEqual(device);
    });

    it("is never what a caller names under any scope but the host's", async () => {
      const fixture = originFixture(undefined);
      await fixture.service.execute(ids.window, startProviderTurn, { coordinatorScopeOrigin: {} });
      expect(fixture.turns.start).toHaveBeenCalledOnce();
      expect(recorded(fixture)).toBeUndefined();
    });

    it("holds no more than the turn an agent sends it from, whatever its window holds", async () => {
      for (const [own, sending, holds] of [
        [{}, {}, {}],
        [{}, undefined, undefined],
        [{}, device, device],
        [device, {}, device],
        [undefined, {}, undefined],
      ] as const) {
        const fixture = originFixture(own);
        await fixture.service.execute(ids.window, startProviderTurn, {
          coordinatorScopeOrigin: sending,
        });
        expect(fixture.turns.start).toHaveBeenCalledOnce();
        expect(recorded(fixture)).toEqual(holds);
      }
    });

    it("is nothing for a routine's run, whoever pressed Run now", async () => {
      const fixture = originFixture({});
      await fixture.service.execute(ids.window, startProviderTurn, {
        routineRun: { runId: "42424242-4242-4242-8242-424242424242" } as never,
        coordinatorScopeOrigin: {},
      });
      expect(fixture.turns.start).toHaveBeenCalledOnce();
      expect(recorded(fixture)).toBeUndefined();
    });

    it("is not recorded for a thread with no coordinator of its own", async () => {
      const fixture = originFixture({}, { thread: thread() });
      await fixture.service.execute(ids.window, startProviderTurn);
      expect(fixture.turns.start).toHaveBeenCalledOnce();
      expect(recorded(fixture)).toBeUndefined();
    });

    it("is recorded for a thread the person put under a coordinator", async () => {
      const directed = {
        ...thread(),
        coordinatorDirection: {
          directionId: "42424242-4242-4242-8242-424242424241",
          coordinatorThreadId: "42424242-4242-4242-8242-424242424240",
          since: "2026-07-21T08:00:00.000Z",
        },
      } as never;
      const fixture = originFixture({}, { thread: directed });
      await fixture.service.execute(ids.window, startProviderTurn);
      expect(recorded(fixture)).toEqual({});
    });

    it("is what the turn has left when it is taken up again", async () => {
      const fixture = originFixture({}, { coordinatorScopeOriginOfTurn: () => undefined });
      await fixture.service.execute(ids.window, startProviderTurn);
      await fixture.service.execute(ids.window, startProviderTurn);
      expect(fixture.turns.start.mock.calls[0]?.[0].coordinatorScopeOrigin).toEqual({});
      expect(fixture.turns.start.mock.calls[1]?.[0].coordinatorScopeOrigin).toBeUndefined();
    });

    it("stays what the first start recorded when the turn is taken up again", async () => {
      let origin: { readonly deviceId?: string } | undefined = undefined;
      const fixture = originFixture(undefined, { coordinatorScopeOriginOf: () => origin });
      await fixture.service.execute(ids.window, startProviderTurn);
      // A person asks for the same start again: the turn stays the device's.
      origin = {};
      await fixture.service.execute(ids.window, startProviderTurn);
      expect(fixture.turns.start).toHaveBeenCalledTimes(2);
      expect(fixture.turns.start.mock.calls[1]?.[0].coordinatorScopeOrigin).toBeUndefined();

      let holds = true;
      const mine = originFixture(undefined, {
        coordinatorScopeOriginOf: () => (holds ? {} : undefined),
      });
      await mine.service.execute(ids.window, startProviderTurn);
      await mine.service.execute(ids.window, startProviderTurn);
      expect(mine.turns.start.mock.calls[1]?.[0].coordinatorScopeOrigin).toEqual({});
      // And a device that holds nothing takes the person's turn up without it.
      holds = false;
      await mine.service.execute(ids.window, startProviderTurn);
      expect(mine.turns.start).toHaveBeenCalledTimes(3);
      expect(mine.turns.start.mock.calls[2]?.[0].coordinatorScopeOrigin).toBeUndefined();
    });
  });

  it("runs only a definition the server discovered for the checkout", async () => {
    const discovered = {
      id: "abcdabcd-abcd-4bcd-8bcd-abcdabcdabcd",
      name: "test",
      source: {
        kind: "package-script" as const,
        packagePath: "package.json",
        packageManager: "bun" as const,
        script: "test",
      },
      argv: ["bun", "run", "test"],
      cwd: ".",
      environmentRefs: [],
      timeoutMs: 900_000,
      artifactPaths: [],
    };
    const forged = { ...discovered, argv: ["bun", "run", "publish-secrets"] };
    const run = vi.fn(async (input: { readonly definition: unknown }) => ({
      id: testRunId,
      definition: input.definition,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      checkoutRevision: "a".repeat(40),
      executionPolicy: "full-access",
      startedAt: "2026-08-15T08:00:00.000Z",
      completedAt: "2026-08-15T08:01:00.000Z",
      exitCode: 0,
      termination: "exited",
      stdout: { text: "ok", byteLength: 2, truncated: false },
      stderr: { text: "", byteLength: 0, truncated: false },
      artifacts: [],
      verdict: "passed",
      concerns: [],
    }));
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: {
        readThread: vi.fn(() => thread()),
        readCheckout: vi.fn(() =>
          decodeCodeCheckoutIdentity({
            id: ids.checkout,
            repositoryId: thread().repositoryId,
            kind: "existing-worktree",
            availability: "available",
            head: { kind: "branch", name: "development", oid: "a".repeat(40) },
            observedAt: "2026-08-15T08:00:00.000Z",
          }),
        ),
        canAccessProject: vi.fn(async () => true),
        resolveCheckoutRoot: vi.fn(async () => ({
          checkoutRoot: "/repo",
          shell: "/bin/zsh",
          credentialReferences: [],
          environment: {},
        })),
      } as never,
      approvals: { validate: vi.fn(async () => true) },
      terminals: {} as never,
      repositoryTests: { discover: vi.fn(async () => [discovered]), run } as never,
      git: {} as never,
      pullRequests: {} as never,
      reviewFindings: {} as never,
      turns: {} as never,
      evidence: {
        put: vi.fn(() =>
          decodeCodeEvidenceReference({
            contentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            digest: "c".repeat(64),
            byteLength: 3,
          }),
        ),
      } as never,
      events: {
        append: vi.fn(),
        replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
      } as never,
    });
    const command = (definition: unknown) =>
      ({
        kind: "run-repository-test",
        operationId: ids.operation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        testRunId,
        definition,
      }) as never;

    await expect(service.execute(ids.window, command(forged))).resolves.toMatchObject({
      kind: "operation-failed",
      failure: {
        category: "unauthorized",
        message: "Repository test definition was not discovered in this checkout.",
      },
    });
    expect(run).not.toHaveBeenCalled();

    await expect(service.execute(ids.window, command(discovered))).resolves.toMatchObject({
      kind: "repository-test-state",
      state: "completed",
      verdict: "passed",
    });
    expect(run).toHaveBeenCalledOnce();
  });

  it("resolves a checkout turn's `#thread` mentions on the host and journals only what the user typed", async () => {
    const asked: Array<{
      threadMentionIds: ReadonlyArray<string>;
      readerThreadId: string;
      windowId: string;
    }> = [];
    const fixture = providerTurnFixture({
      resolveThreadMentionContext: async (input) => {
        asked.push({
          threadMentionIds: input.threadMentionIds.map(String),
          readerThreadId: input.readerThreadId,
          windowId: String(input.windowId),
        });
        return input.threadMentionIds.map((threadId) => ({
          kind: "resolved" as const,
          threadId,
          text: "Read-only context from other threads.\n\nReferenced thread: Release notes (chat, Recents)\nuser: ship the notes",
        }));
      },
    });

    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        threadMentionIds: ["release-notes-thread"],
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    // Ids only: the transcript is read by the host on this send's own window,
    // never taken from the command, and the thread reading it is the turn's own.
    expect(asked).toEqual([
      {
        threadMentionIds: ["release-notes-thread"],
        readerThreadId: String(ids.thread),
        windowId: ids.window,
      },
    ]);
    const started = fixture.turns.start.mock.calls[0]![0];
    expect((started.context ?? []).map((block) => block.text).join("\n")).toContain(
      "Referenced thread: Release notes",
    );
    // The durable message is exactly what the user typed: the prompt the
    // provider is sent, and the prompt evidence the journal records, carry no
    // trace of the thread the chip named.
    expect(started.prompt).toBe("does this still hold?");
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "conversation-turn-started",
          prompt: startProviderTurn.prompt,
          threadMentionIds: ["release-notes-thread"],
        }),
      }),
    );
  });

  it("journals the pull requests and issues a Code message mentioned, and reads nothing for the agent", async () => {
    const asked = vi.fn(async () => []);
    const fixture = providerTurnFixture({ resolveThreadMentionContext: asked });
    const message = "review [#2901 Fix](https://github.com/acme/app/pull/2901)";
    fixture.evidence.read.mockImplementation(async () => message);
    Object.assign(fixture.evidence, { readNow: () => message });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "running",
    });

    expect(asked).not.toHaveBeenCalled();
    const started = fixture.turns.start.mock.calls[0]![0];
    expect(started.prompt).toBe("review [#2901 Fix](https://github.com/acme/app/pull/2901)");
    expect(JSON.stringify(started.context ?? [])).not.toContain("acme/app");
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "conversation-turn-started",
          trackerMentions: [
            {
              kind: "pull-request",
              source: "github",
              id: "2901",
              url: "https://github.com/acme/app/pull/2901",
            },
          ],
        }),
      }),
    );
  });

  it("takes no restore point on a Plan turn, which may write nothing", async () => {
    const checkpoint = vi.fn(async () => ({ status: "failed" as const }));
    const planning = providerTurnFixture({
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "plan" }),
      git: { checkpoint } as never,
    });

    await expect(planning.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "running",
    });

    // Capturing one stages the tree into a scratch index and writes trees into
    // the object database. Plan mode promises the repository is not written to,
    // and a turn that changes no file has nothing to restore anyway.
    expect(checkpoint).not.toHaveBeenCalled();

    const editing = providerTurnFixture({ git: { checkpoint } as never });
    await expect(editing.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
    });
    expect(checkpoint).toHaveBeenCalledOnce();
  });

  it("forwards the thread execution policy into git mutations", async () => {
    const stage = vi.fn(async () => ({ status: "applied" as const }));
    const fixture = providerTurnFixture({
      git: { stage } as never,
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: "stage-git",
        operationId: decodeCodeOperationId("52525252-5252-4525-8525-525252525252"),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        gitOperationId: decodeCodeOperationId("53535353-5353-4535-8535-535353535353"),
        paths: ["src/file.ts"],
        expectedStateToken: "f".repeat(64),
      }),
    ).resolves.toMatchObject({ kind: "git-mutation-state", state: "completed" });
    expect(stage).toHaveBeenCalledWith(
      expect.objectContaining({
        executionPolicy: "full-access",
        paths: ["src/file.ts"],
      }),
    );
  });

  it("sends snapshotted profile instructions with the checkout turn", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        profileId: "60000000-0000-4000-8000-000000000001",
        profileContext: {
          displayName: "Reviewer",
          instructions: "Review as a skeptic.",
          approvedSkillIds: ["code-reviewer"],
        },
      }),
      resolveProfileSkills: vi.fn(async () => [
        {
          qualifiedId: "agents-skills-directory:project:code-reviewer:sha256:aa",
          displayName: "Code reviewer",
          text: "Review diffs in isolation.",
        },
      ]),
    });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
    });
    expect(fixture.turns.start.mock.calls[0]![0].context).toEqual([
      { kind: "instructions", text: "Review as a skeptic." },
      // The admitted skill is third-party text, sent apart from the profile's.
      { kind: "skill-instructions", text: "Review diffs in isolation." },
    ]);
  });

  it("leaves a checkout turn without a profile unchanged", async () => {
    const resolveProfileSkills = vi.fn(async () => [
      {
        qualifiedId: "agents-skills-directory:project:code-reviewer:sha256:aa",
        displayName: "Code reviewer",
        text: "should never load",
      },
    ]);
    const fixture = providerTurnFixture({ resolveProfileSkills });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
    });
    expect(resolveProfileSkills).not.toHaveBeenCalled();
    expect(fixture.turns.start.mock.calls[0]![0].context).toBeUndefined();
  });

  it("does not load an approved skill the resolver refused", async () => {
    const resolveProfileSkills = vi.fn(async () => []);
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        profileId: "60000000-0000-4000-8000-000000000001",
        profileContext: {
          displayName: "Reviewer",
          approvedSkillIds: ["missing-skill"],
        },
      }),
      resolveProfileSkills,
    });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
    });
    expect(resolveProfileSkills).toHaveBeenCalledWith({
      approvedSkillIds: ["missing-skill"],
      threadId: String(thread().id),
      projectId: String(thread().projectId),
    });
    expect(fixture.turns.start.mock.calls[0]![0].context).toBeUndefined();
  });

  it("sends approved selected skill instructions to the Code provider", async () => {
    const fixture = providerTurnFixture({
      resolveSelectedExtensions: async () => ({
        kind: "resolved",
        context: [{ kind: "instructions", text: "Use the synthetic project review checklist." }],
      }),
    });
    const result = await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      extensionSelections: [
        {
          kind: "skill",
          skillId: `agents-skills-directory:project:review:sha256:${"a".repeat(64)}`,
          packageDigest: `sha256:${"a".repeat(64)}`,
          catalogEpoch: `sha256:${"b".repeat(64)}`,
          origin: { kind: "draft", reference: "review" },
        },
      ],
    });
    expect(result.kind).toBe("provider-turn-state");
    expect(fixture.turns.start.mock.calls[0]?.[0].context).toContainEqual({
      kind: "instructions",
      text: "Use the synthetic project review checklist.",
    });
  });

  it("hands a selected MCP server's tools to the checkout turn and resolves them in the turn's window", async () => {
    const tools = {
      definitions: [{ name: "notes_search", inputSchema: { type: "object" } }],
      execute: async () => ({ result: "framed notes" }),
    };
    const resolveSelectedExtensions = vi.fn(async () => ({
      kind: "resolved" as const,
      context: [],
      tools,
    }));
    const fixture = providerTurnFixture({ resolveSelectedExtensions });
    const result = await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      extensionSelections: [
        {
          kind: "plugin",
          extensionId: "94000000-0000-4000-8000-000000000011",
          packageId: "94000000-0000-4000-8000-000000000012",
          componentId: "notes-server",
          packageVersion: "1.0.0",
          packageDigest: `sha256:${"a".repeat(64)}`,
          catalogEpoch: `sha256:${"b".repeat(64)}`,
          origin: { kind: "draft", reference: "notes" },
        },
      ],
    });
    expect(result.kind).toBe("provider-turn-state");
    expect(resolveSelectedExtensions).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "code", windowId: ids.window }),
    );
    expect(fixture.turns.start.mock.calls[0]?.[0].extensionTools).toBe(tools);
  });

  it("refuses a turn on a thread whose checkout is a folder on a remote machine, and offers no decision there", async () => {
    const fixture = providerTurnFixture({
      remoteRoot: true,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });
    const result = await fixture.service.execute(ids.window, startProviderTurn);
    expect(result).toMatchObject({
      kind: "operation-failed",
      failure: {
        category: "unavailable",
        message:
          "This thread's checkout is a folder on a remote machine, which Octant no longer supports.",
      },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(fixture.events.append).not.toHaveBeenCalled();
    await expect(
      fixture.service.admitsTurn(ids.window, { id: ids.thread, checkoutId: ids.checkout }),
    ).resolves.toBe(false);
  });

  it("hands a local thread's runtime scratch to its turn and none to a server Project's thread", async () => {
    const scratch = { kind: "thread", folder: "/octant-data/runtime-scratch/thread" } as const;
    const forLaunch = vi.fn(async () => scratch);
    const local = providerTurnFixture({ runtimeScratch: { forLaunch } });
    await local.service.execute(ids.window, startProviderTurn);
    expect(forLaunch).toHaveBeenCalledWith({ mode: "code", threadId: String(ids.thread) });
    expect(local.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeScratch: scratch }),
    );

    forLaunch.mockClear();
    const server = providerTurnFixture({
      runtimeScratch: { forLaunch },
      remoteRoot: true,
      holdsServerThread: () => true,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });
    await server.service.execute(ids.window, startProviderTurn);
    expect(forLaunch).not.toHaveBeenCalled();
    expect(server.turns.start.mock.calls.at(-1)?.[0]).not.toHaveProperty("runtimeScratch");
  });

  it("runs a server Project's turns with no checkpoint, and refuses its other operations", async () => {
    const checkpoint = vi.fn(async () => ({ status: "unavailable" as const }));
    const fixture = providerTurnFixture({
      remoteRoot: true,
      holdsServerThread: () => true,
      git: { checkpoint } as never,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });
    const result = await fixture.service.execute(ids.window, startProviderTurn);
    expect(result.kind).toBe("provider-turn-state");
    expect(fixture.turns.start).toHaveBeenCalledOnce();
    expect(checkpoint).not.toHaveBeenCalled();
    await expect(
      fixture.service.admitsTurn(ids.window, { id: ids.thread, checkoutId: ids.checkout }),
    ).resolves.toBe(true);

    const git = await fixture.service.execute(ids.window, {
      kind: "observe-git",
      operationId: decodeCodeOperationId("49494949-4949-4494-8494-494949494949"),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      gitOperationId: "4b4b4b4b-4b4b-44b4-84b4-4b4b4b4b4b4b" as never,
      maxDiffBytes: 1024,
    });
    expect(git).toMatchObject({
      kind: "operation-failed",
      failure: { category: "unavailable" },
    });
    expect(fixture.turns.start).toHaveBeenCalledOnce();
  });

  it("offers the connectors a checkout thread was created with on a turn that names none", async () => {
    const tools = {
      definitions: [{ name: "notes_search", inputSchema: { type: "object" } }],
      execute: async () => ({ result: "framed notes" }),
    };
    const resolveSelectedExtensions = vi.fn<
      NonNullable<CodeOperationServiceOptions["resolveSelectedExtensions"]>
    >(async () => ({ kind: "resolved", context: [], tools }));
    const offered = decodeThreadWithCheckout({
      ...thread(),
      offeredExtensionIds: ["94000000-0000-4000-8000-000000000011"],
    });
    const fixture = providerTurnFixture({ resolveSelectedExtensions, thread: offered });
    const result = await fixture.service.execute(ids.window, startProviderTurn);
    expect(result.kind).toBe("provider-turn-state");
    expect(resolveSelectedExtensions).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "code", selections: [], thread: offered }),
    );
    expect(fixture.turns.start.mock.calls[0]?.[0].extensionTools).toBe(tools);
  });

  it("offers a hosted connector to a thread in a server Project and refuses a command connector there", async () => {
    const tools = {
      definitions: [{ name: "notes_search", inputSchema: { type: "object" } }],
      execute: async () => ({ result: "framed notes" }),
    };
    // The resolver tells the two apart by how each server is reached; the
    // service asks it as a server thread and keeps its refusal.
    const resolveSelectedExtensions = vi.fn<
      NonNullable<CodeOperationServiceOptions["resolveSelectedExtensions"]>
    >(async ({ selections }) =>
      selections.some(
        (selection) => selection.kind === "plugin" && selection.componentId === "files-server",
      )
        ? { kind: "unavailable", message: "Runs a program on this computer." }
        : { kind: "resolved", context: [], tools },
    );
    const fixture = providerTurnFixture({
      remoteRoot: true,
      holdsServerThread: () => true,
      resolveSelectedExtensions,
      pinnedExtensionIds: () => ["94000000-0000-4000-8000-000000000011"],
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });
    const selection = {
      kind: "plugin",
      extensionId: "94000000-0000-4000-8000-000000000011",
      packageId: "94000000-0000-4000-8000-000000000012",
      componentId: "notes-server",
      packageVersion: "1.0.0",
      packageDigest: `sha256:${"a".repeat(64)}`,
      catalogEpoch: `sha256:${"b".repeat(64)}`,
      origin: { kind: "draft", reference: "notes" },
    } as const;
    const hosted = await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      extensionSelections: [selection],
    });
    expect(hosted.kind).toBe("provider-turn-state");
    expect(resolveSelectedExtensions).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "code",
        onServer: true,
        pinnedExtensionIds: ["94000000-0000-4000-8000-000000000011"],
      }),
    );
    expect(fixture.turns.start.mock.calls[0]?.[0].extensionTools).toBe(tools);

    const command = await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      operationId: decodeCodeOperationId("4a4a4a4a-4a4a-44a4-84a4-4a4a4a4a4a4a"),
      extensionSelections: [{ ...selection, componentId: "files-server" }],
    });
    expect(command).toMatchObject({
      kind: "operation-failed",
      failure: { category: "unavailable", message: "Runs a program on this computer." },
    });
    expect(fixture.turns.start).toHaveBeenCalledOnce();
  });

  it("refuses before journaling a server Project's turn that carries a file its server could not open, and still sends its images", async () => {
    const file = {
      attachmentId: "40000000-0000-4000-8000-000000000041",
      displayName: "report.pdf",
      mediaType: "application/pdf",
      byteLength: 3,
      digest: "f".repeat(64),
    };
    const image = {
      ...file,
      attachmentId: "40000000-0000-4000-8000-000000000042",
      displayName: "shot.png",
      mediaType: "image/png",
    };
    let staged = [file];
    const attachments = {
      peek: () => ({ status: "ok" as const, attachments: staged }),
      release: vi.fn(),
      read: vi.fn(async () => new Uint8Array([1, 2, 3])),
      readablePath: vi.fn(async () => "/octant-data/code-threads/thread/report.pdf"),
      threadFolder: () => "/octant-data/code-threads/thread",
    };
    const fixture = providerTurnFixture({
      remoteRoot: true,
      holdsServerThread: () => true,
      attachments: attachments as never,
      supportsAttachments: () => true,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });
    const journalled = () =>
      fixture.events.append.mock.calls
        .map(([entry]) => (entry as { readonly event: { readonly kind: string } }).event)
        .filter((event) => event.kind === "conversation-turn-started");
    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        attachmentIds: [file.attachmentId],
      } as never),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unsupported", message: SERVER_PROJECT_FILE_ATTACHMENT_REFUSAL },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(journalled()).toHaveLength(0);
    expect(attachments.readablePath).not.toHaveBeenCalled();

    staged = [image];
    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("70000000-0000-4000-8000-000000000042"),
        attachmentIds: [image.attachmentId],
      } as never),
    ).resolves.toMatchObject({ kind: "provider-turn-state" });
  });

  it("copies a server Project's file to its server and names the copy there", async () => {
    const file = {
      attachmentId: "40000000-0000-4000-8000-000000000041",
      displayName: "report.pdf",
      mediaType: "application/pdf",
      byteLength: 3,
      digest: "f".repeat(64),
    };
    const attachments = {
      peek: () => ({ status: "ok" as const, attachments: [file] }),
      release: vi.fn(),
      read: vi.fn(async () => new Uint8Array([1, 2, 3])),
      readablePath: vi.fn(async () => "/octant-data/code-threads/thread/report.pdf"),
      threadFolder: () => "/octant-data/code-threads/thread",
    };
    const serverPath = "/home/me/.octant/thread-attachments/thread/attachment/report.pdf";
    const transferServerAttachments = vi.fn(
      async (
        _thread: ThreadWithCheckout,
        files: ReadonlyArray<{ readonly displayName: string }>,
      ) => ({
        status: "transferred" as const,
        files: files.map((sent) => ({
          displayName: sent.displayName,
          mediaType: "application/pdf",
          byteLength: 3,
          path: serverPath,
        })),
      }),
    );
    const fixture = providerTurnFixture({
      remoteRoot: true,
      holdsServerThread: () => true,
      transferServerAttachments,
      attachments: attachments as never,
      supportsAttachments: () => true,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });
    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        attachmentIds: [file.attachmentId],
      } as never),
    ).resolves.toMatchObject({ kind: "provider-turn-state" });
    expect(transferServerAttachments).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ displayName: "report.pdf", bytes: new Uint8Array([1, 2, 3]) }),
    ]);
    const sent = JSON.stringify(fixture.turns.start.mock.calls[0]?.[0]);
    expect(sent).toContain(serverPath);
    expect(attachments.readablePath).not.toHaveBeenCalled();
  });

  it("refuses before journaling a server Project's turn whose file could not be copied to its server", async () => {
    const file = {
      attachmentId: "40000000-0000-4000-8000-000000000041",
      displayName: "report.pdf",
      mediaType: "application/pdf",
      byteLength: 3,
      digest: "f".repeat(64),
    };
    const attachments = {
      peek: () => ({ status: "ok" as const, attachments: [file] }),
      release: vi.fn(),
      read: vi.fn(async () => new Uint8Array([1, 2, 3])),
      readablePath: vi.fn(async () => "/octant-data/code-threads/thread/report.pdf"),
      threadFolder: () => "/octant-data/code-threads/thread",
    };
    const fixture = providerTurnFixture({
      remoteRoot: true,
      holdsServerThread: () => true,
      transferServerAttachments: async () => ({
        status: "refused",
        message: "The copy to the server failed.",
      }),
      attachments: attachments as never,
      supportsAttachments: () => true,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });
    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        attachmentIds: [file.attachmentId],
      } as never),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unavailable", message: "The copy to the server failed." },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(
      fixture.events.append.mock.calls
        .map(([entry]) => (entry as { readonly event: { readonly kind: string } }).event)
        .filter((event) => event.kind === "conversation-turn-started"),
    ).toHaveLength(0);
  });

  it("runs a server Project's Git panel with Git on its server, and refuses it when the server has none", async () => {
    const localStage = vi.fn(async () => ({ status: "applied" as const }));
    const serverStage = vi.fn(async () => ({ status: "applied" as const }));
    const stage = {
      kind: "stage-git",
      operationId: decodeCodeOperationId("4c4c4c4c-4c4c-44c4-84c4-4c4c4c4c4c4c"),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      gitOperationId: "4d4d4d4d-4d4d-44d4-84d4-4d4d4d4d4d4d" as never,
      paths: ["README.md"],
      expectedStateToken: "a".repeat(64),
    } as const;
    let serverHasGit = true;
    const fixture = providerTurnFixture({
      remoteRoot: true,
      holdsServerThread: () => true,
      git: { stage: localStage } as never,
      serverGit: () => (serverHasGit ? ({ stage: serverStage } as never) : undefined),
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "full-access" }),
    });
    expect(await fixture.service.execute(ids.window, stage)).toMatchObject({
      kind: "git-mutation-state",
    });
    expect(serverStage).toHaveBeenCalledOnce();
    serverHasGit = false;
    expect(
      await fixture.service.execute(ids.window, {
        ...stage,
        operationId: decodeCodeOperationId("4e4e4e4e-4e4e-44e4-84e4-4e4e4e4e4e4e"),
      }),
    ).toMatchObject({ kind: "operation-failed", failure: { category: "unavailable" } });
    expect(serverStage).toHaveBeenCalledOnce();
    expect(localStage).not.toHaveBeenCalled();
  });

  it("runs a server Project's tests on its server, never this host's, and refuses them at Plan", async () => {
    const definition = {
      id: "abcdabcd-abcd-4bcd-8bcd-abcdabcdabcd",
      name: "test",
      source: { kind: "octant-file" as const, path: ".octant/tests.json", selectedId: "unit" },
      argv: ["make", "test"],
      cwd: ".",
      environmentRefs: [],
      timeoutMs: 60_000,
      artifactPaths: [],
    };
    const serverRun = vi.fn(async (input: { readonly checkoutRevision: string }) => ({
      id: testRunId,
      definition,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      checkoutRevision: input.checkoutRevision,
      executionPolicy: "full-access",
      startedAt: "2026-08-15T08:00:00.000Z",
      completedAt: "2026-08-15T08:01:00.000Z",
      exitCode: 0,
      termination: "exited",
      stdout: { text: "ok", byteLength: 2, truncated: false },
      stderr: { text: "", byteLength: 0, truncated: false },
      artifacts: [],
      verdict: "passed",
      concerns: [],
    }));
    const localRun = vi.fn();
    const evidence = {
      put: vi.fn(() =>
        decodeCodeEvidenceReference({
          contentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          digest: "c".repeat(64),
          byteLength: 3,
        }),
      ),
      read: vi.fn(),
    };
    const command = {
      kind: "run-repository-test",
      operationId: decodeCodeOperationId("4f4f4f4f-4f4f-44f4-84f4-4f4f4f4f4f4f"),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      testRunId,
      definition,
    } as never;
    const fixture = (executionPolicy: "full-access" | "plan") =>
      providerTurnFixture({
        remoteRoot: true,
        holdsServerThread: () => true,
        repositoryTests: { discover: vi.fn(), run: localRun } as never,
        serverRepositoryTests: () =>
          ({
            head: async () => "e".repeat(40),
            discover: async () => [definition],
            run: serverRun,
          }) as never,
        evidence: evidence as never,
        thread: decodeThreadWithCheckout({ ...thread(), executionPolicy }),
      });
    expect(await fixture("full-access").service.execute(ids.window, command)).toMatchObject({
      kind: "repository-test-state",
      state: "completed",
      verdict: "passed",
    });
    expect(serverRun).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutRevision: "e".repeat(40) }),
    );
    expect(await fixture("plan").service.execute(ids.window, command)).toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    expect(serverRun).toHaveBeenCalledOnce();
    expect(localRun).not.toHaveBeenCalled();
  });

  it("opens a server thread's pull request by name after checking its remote with Git on the server", async () => {
    const githubRemote = [
      {
        name: "origin",
        fetch: { kind: "network" as const, url: "git@github.com:acme/site.git" },
        push: { kind: "network" as const, url: "git@github.com:acme/site.git" },
      },
    ];
    const localRemotes = vi.fn(async () => githubRemote);
    let serverRemotes: typeof githubRemote = githubRemote;
    const serverObserveRemotes = vi.fn(async () => serverRemotes);
    const ensure = vi.fn(async () => ({
      status: "created" as const,
      draft: false,
      pullRequest: {
        number: 7,
        url: "https://github.com/acme/site/pull/7",
        state: "open" as const,
        baseRepository: "acme/site",
        baseBranch: "main",
        headOwner: "acme",
        headBranch: "octant/fix-1",
      },
    }));
    const fixture = providerTurnFixture({
      remoteRoot: true,
      holdsServerThread: () => true,
      git: { observeRemotes: localRemotes } as never,
      serverGit: () => ({ observeRemotes: serverObserveRemotes }) as never,
      pullRequests: { ensure } as never,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "full-access" }),
    });
    const create = {
      kind: "create-pull-request",
      operationId: decodeCodeOperationId("4f4f4f4f-4f4f-44f4-84f4-4f4f4f4f4f4f"),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      title: "Fix the site",
      body: "Made on the server.",
      idempotencyKey: "server-pr",
      authorization: { kind: "full-access" },
    } as const;
    expect(await fixture.service.execute(ids.window, create)).toMatchObject({
      kind: "pull-request-state",
      state: "created",
      number: 7,
    });
    expect(serverObserveRemotes).toHaveBeenCalledWith({ checkoutRoot: "/private/exact-checkout" });
    expect(localRemotes).not.toHaveBeenCalled();

    serverRemotes = [];
    expect(
      await fixture.service.execute(ids.window, {
        ...create,
        operationId: decodeCodeOperationId("50505050-5050-4505-8505-505050505050"),
        idempotencyKey: "server-pr-2",
      }),
    ).toMatchObject({ kind: "pull-request-state", state: "unavailable", failureCode: "no-remote" });

    // A remote on a host that is no GitHub host is no remote to open a pull request on.
    serverRemotes = [
      {
        name: "origin",
        fetch: { kind: "network" as const, url: "git@gitlab.com:acme/site.git" },
        push: { kind: "network" as const, url: "git@gitlab.com:acme/site.git" },
      },
    ];
    expect(
      await fixture.service.execute(ids.window, {
        ...create,
        operationId: decodeCodeOperationId("51515151-5151-4515-8515-515151515151"),
        idempotencyKey: "server-pr-3",
      }),
    ).toMatchObject({ kind: "pull-request-state", state: "unavailable", failureCode: "no-remote" });
    expect(ensure).toHaveBeenCalledOnce();
  });

  describe("on a GitLab Project", () => {
    const mergeRequestUrl = "https://gitlab.example/group/sub/app/-/merge_requests/12";
    function gitlabFixture(
      options: {
        readonly executionPolicy?: ThreadWithCheckout["executionPolicy"];
        readonly write?: GitlabAgentOutcome;
      } = {},
    ) {
      const agentLocate = vi.fn(async () => ({
        status: "found" as const,
        number: 12,
        url: mergeRequestUrl,
        host: "gitlab.com",
        baseBranch: "main",
        headBranch: "feature/exact",
        path: "group/sub/app",
      }));
      const agentWrite = vi.fn(
        async (_windowId: WindowId, _threadId: unknown, write: GitlabAgentWrite) =>
          write.kind === "create"
            ? ({
                status: "created",
                number: 12,
                url: mergeRequestUrl,
                baseBranch: "main",
                host: decodeForgeHost("gitlab.example"),
                path: decodeForgeRepositoryPath("group/sub/app"),
              } as const)
            : (options.write ?? ({ status: "done" } as const)),
      );
      const ensure = vi.fn();
      const observeRemotes = vi.fn(async () => []);
      const record = vi.fn();
      const fixture = providerTurnFixture({
        git: { observeRemotes } as never,
        pullRequests: { ensure, actions: { comment: vi.fn() } } as never,
        pullRequestLinks: { recordGitlabLink: record, recordObservation: vi.fn() },
        projectForge: async () => "gitlab",
        gitlabMergeRequests: { agentLocate, agentWrite },
        standingMergeAllowance: () => ["project"],
        projectForgeChoices: () => ({ defaultBranchPush: false, comments: true }) as never,
        threadReadOutsideContent: () => false,
        thread: decodeThreadWithCheckout({
          ...thread(),
          executionPolicy: options.executionPolicy ?? "full-access",
        }),
      });
      return { ...fixture, agentLocate, agentWrite, ensure, observeRemotes, record };
    }
    const create = {
      kind: "create-pull-request",
      operationId: decodeCodeOperationId("71717171-7171-4717-8717-717171717171"),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      title: "Add search",
      body: "Searches.",
      draft: true,
      idempotencyKey: "gitlab-create",
      authorization: { kind: "full-access" },
    } as const;
    const comment = {
      kind: "comment-pull-request",
      operationId: decodeCodeOperationId("72727272-7272-4727-8727-727272727272"),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      body: "Done.",
      authorization: { kind: "standing", allowedBy: "project" },
    } as const;

    it("a GitLab create links the thread on the host and path the Project resolved", async () => {
      const fixture = gitlabFixture();
      expect(await fixture.service.execute(ids.window, create)).toEqual({
        kind: "pull-request-state",
        operationId: create.operationId,
        state: "created",
        number: 12,
        url: mergeRequestUrl,
        headRepository: "group/sub/app",
        headBranch: "feature/exact",
        baseRepository: "group/sub/app",
        baseBranch: "main",
        forge: "gitlab",
      });
      expect(fixture.agentWrite).toHaveBeenCalledWith(
        ids.window,
        ids.thread,
        {
          kind: "create",
          baseBranch: "development",
          headBranch: "feature/exact",
          title: "Add search",
          body: "Searches.",
          draft: true,
        },
        expect.anything(),
      );
      expect(fixture.ensure).not.toHaveBeenCalled();
      expect(fixture.observeRemotes).not.toHaveBeenCalled();
      expect(fixture.record).toHaveBeenCalledWith({
        projectId: thread().projectId,
        threadId: ids.thread,
        host: "gitlab.example",
        path: "group/sub/app",
        number: 12,
        url: mergeRequestUrl,
        baseBranch: "main",
        headBranch: "feature/exact",
      });
    });

    it("a standing comment claim on a GitLab merge request is held again by GitLab's authority", async () => {
      const fixture = gitlabFixture({
        executionPolicy: "approval-gated",
        write: { status: "refused", reason: "comments-not-allowed" },
      });
      expect(await fixture.service.execute(ids.window, comment)).toMatchObject({
        kind: "operation-failed",
        failure: { category: "unauthorized" },
      });
      expect(fixture.agentWrite).toHaveBeenCalledWith(
        ids.window,
        ids.thread,
        { kind: "comment", number: 12, body: "Done.", claim: "project-choice" },
        expect.anything(),
      );
      expect(fixture.ensure).not.toHaveBeenCalled();
    });

    it("says a comment GitLab never confirmed may be there, so it is not sent twice", async () => {
      const lost = gitlabFixture({ write: { status: "unavailable", reason: "unavailable" } });
      expect(await lost.service.execute(ids.window, comment)).toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "unavailable",
          message: expect.stringContaining("may already be posted"),
        },
      });
      // A signed-out account is refused before anything is posted.
      const signedOut = gitlabFixture({
        write: { status: "unavailable", reason: "unauthenticated" },
      });
      expect(await signedOut.service.execute(ids.window, comment)).toMatchObject({
        kind: "pull-request-state",
        state: "unavailable",
        failureCode: "auth",
      });
    });

    it("a paired device cannot create a GitLab merge request through a thread operation", async () => {
      const fixture = gitlabFixture();
      expect(
        await fixture.service.execute(ids.window, create, {
          initiator: "user",
          actor: decodeEventActor({
            kind: "remote-device",
            actorId: ids.window,
            deviceId: ids.window,
          }),
        }),
      ).toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "unsupported",
          message:
            "This GitLab thread operation is unavailable on a paired device. Nothing reached GitLab.",
        },
      });
      expect(fixture.agentWrite).not.toHaveBeenCalled();
      expect(fixture.agentLocate).not.toHaveBeenCalled();
    });

    it("a merge operation on a GitLab checkout names GitLab's merge path, never a missing GitHub remote", async () => {
      const fixture = gitlabFixture();
      expect(
        await fixture.service.execute(ids.window, {
          kind: "merge-pull-request",
          operationId: decodeCodeOperationId("74747474-7474-4747-8747-747474747474"),
          threadId: ids.thread,
          checkoutId: ids.checkout,
          method: "squash",
          headSha: "a".repeat(40),
          authorization: { kind: "standing", allowedBy: "project" },
        }),
      ).toMatchObject({
        kind: "operation-failed",
        failure: {
          category: "unsupported",
          message:
            "On GitLab, an agent merges with octant_pull_request's merge, which takes GitLab's own path. Nothing reached GitLab.",
        },
      });
      expect(fixture.observeRemotes).not.toHaveBeenCalled();
      expect(fixture.agentLocate).not.toHaveBeenCalled();
      expect(fixture.agentWrite).not.toHaveBeenCalled();
    });

    it("a GitLab update with labels is refused before anything is sent", async () => {
      const fixture = gitlabFixture();
      expect(
        await fixture.service.execute(ids.window, {
          kind: "update-pull-request",
          operationId: decodeCodeOperationId("73737373-7373-4737-8737-737373737373"),
          threadId: ids.thread,
          checkoutId: ids.checkout,
          addLabels: ["bug"],
          authorization: { kind: "full-access" },
        }),
      ).toMatchObject({ kind: "operation-failed", failure: { category: "unsupported" } });
      expect(fixture.agentLocate).not.toHaveBeenCalled();
      expect(fixture.agentWrite).not.toHaveBeenCalled();
    });
  });

  it("opens a pull request from another local branch only when a worktree of the repository holds it", async () => {
    const githubRemote = [
      {
        name: "origin",
        fetch: { kind: "network" as const, url: "git@github.com:acme/site.git" },
        push: { kind: "network" as const, url: "git@github.com:acme/site.git" },
      },
    ];
    const branchWorktree = vi.fn(async ({ branch }: { readonly branch: string }) =>
      branch === "stack-two" || branch === "trunk"
        ? {
            status: "checked-out" as const,
            oid: "c".repeat(40),
            worktreeRoot: "/worktrees/two",
            defaultBranch: branch === "trunk" ? ("yes" as const) : ("no" as const),
          }
        : branch === "parked"
          ? { status: "not-checked-out" as const }
          : { status: "absent" as const },
    );
    const ensure = vi.fn(async () => ({
      status: "created" as const,
      draft: false,
      pullRequest: {
        number: 8,
        url: "https://github.com/acme/site/pull/8",
        state: "open" as const,
        baseRepository: "acme/site",
        baseBranch: "development",
        headOwner: "acme",
        headBranch: "stack-two",
      },
    }));
    const fixture = providerTurnFixture({
      git: { observeRemotes: vi.fn(async () => githubRemote), branchWorktree } as never,
      pullRequests: { ensure } as never,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "full-access" }),
    });
    const create = (head: string, id: number) =>
      ({
        kind: "create-pull-request",
        operationId: decodeCodeOperationId(
          `61616161-6161-4616-8616-${String(id).padStart(12, "0")}`,
        ),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        title: "Second layer",
        body: "",
        headBranch: head,
        idempotencyKey: `named-head-${id}`,
        authorization: { kind: "full-access" },
      }) as const;

    expect(await fixture.service.execute(ids.window, create("stack-two", 1))).toMatchObject({
      kind: "pull-request-state",
      state: "created",
      number: 8,
    });
    expect(ensure).toHaveBeenCalledWith(
      expect.objectContaining({ headBranch: "stack-two" }),
      expect.anything(),
    );
    for (const [head, id] of [
      ["development", 2],
      ["parked", 3],
      ["missing", 4],
    ] as const) {
      expect(await fixture.service.execute(ids.window, create(head, id))).toMatchObject({
        kind: "operation-failed",
        failure: { category: "unauthorized" },
      });
    }
    expect(ensure).toHaveBeenCalledOnce();
    // The default branch may be a head when it is not the base; its push is
    // where the default-branch rule applies.
    await fixture.service.execute(ids.window, create("trunk", 5));
    expect(ensure).toHaveBeenLastCalledWith(
      expect.objectContaining({ headBranch: "trunk" }),
      expect.anything(),
    );
  });

  it("pushes a named head that is the default branch only as the default-branch rule allows", async () => {
    const forgeDefault = vi.fn<() => Promise<string | undefined>>(async () => undefined);
    const run = async (options: {
      readonly remoteHead: "yes" | "no" | "unknown";
      readonly switchOn: boolean;
      readonly approved: boolean;
    }) => {
      const push = vi.fn(async () => ({ status: "applied" as const }));
      const fixture = providerTurnFixture({
        git: {
          branchWorktree: async () => ({
            status: "checked-out" as const,
            oid: "c".repeat(40),
            worktreeRoot: "/worktrees/trunk",
            defaultBranch: options.remoteHead,
          }),
          push,
        } as never,
        pullRequests: {
          ensure: vi.fn(),
          observeReview: vi.fn(),
          actions: { defaultBranch: forgeDefault },
        } as never,
        projectForgeChoices: () =>
          ({ defaultBranchPush: options.switchOn, comments: true }) as never,
        thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "full-access" }),
      });
      await fixture.service.execute(
        ids.window,
        {
          kind: "push-git",
          operationId: decodeCodeOperationId("64646464-6464-4646-8646-646464646464"),
          threadId: ids.thread,
          checkoutId: ids.checkout,
          gitOperationId: "65656565-6565-4656-8656-656565656565" as never,
          remote: "origin",
          localRef: "refs/heads/trunk",
          remoteRef: "refs/heads/trunk",
          expectedHeadOid: "c".repeat(40),
          expectedStateToken: "b".repeat(64),
          confirmation: { remote: "origin", refspec: "refs/heads/trunk:refs/heads/trunk" },
          authorization: options.approved
            ? { kind: "approved", approvalId: "approval" as never }
            : { kind: "full-access" },
        },
        { pushesNamedHead: true },
      );
      return push.mock.calls.length > 0;
    };
    // Switch off: Full access alone does not push to the default branch.
    expect(await run({ remoteHead: "yes", switchOn: false, approved: false })).toBe(false);
    // Switch on: the thread's usual rule, which Full access satisfies.
    expect(await run({ remoteHead: "yes", switchOn: true, approved: false })).toBe(true);
    // Unless the push remote's HEAD names it, GitHub's answer decides: a HEAD
    // naming another branch may only be what the remote said before a rename.
    forgeDefault.mockResolvedValue("main");
    expect(await run({ remoteHead: "unknown", switchOn: false, approved: false })).toBe(true);
    expect(await run({ remoteHead: "no", switchOn: false, approved: false })).toBe(true);
    forgeDefault.mockResolvedValue("trunk");
    expect(await run({ remoteHead: "unknown", switchOn: false, approved: false })).toBe(false);
    expect(await run({ remoteHead: "no", switchOn: false, approved: false })).toBe(false);
    // Neither can tell: the push is treated as one to the default branch.
    forgeDefault.mockResolvedValue(undefined);
    expect(await run({ remoteHead: "unknown", switchOn: false, approved: false })).toBe(false);
    expect(await run({ remoteHead: "no", switchOn: false, approved: false })).toBe(false);
  });

  it("replaces the thread's own branch without an approval only while the Project's choice covers it", async () => {
    const run = async (
      options: {
        readonly choice?: () => boolean;
        readonly strict?: boolean;
        readonly executionPolicy?: "full-access" | "approval-gated" | "plan";
        readonly forgeDefault?: string | undefined;
        readonly initiator?: "user";
        readonly remoteBranch?: string;
        readonly whileQueued?: () => void;
      } = {},
    ) => {
      // Git asks once more when the push leaves the checkout's queue.
      const push = vi.fn(async (input: { readonly current?: () => boolean }) => {
        options.whileQueued?.();
        return input.current?.() === false
          ? { status: "rejected" as const, reason: "stale-state" as const }
          : { status: "applied" as const };
      });
      const fixture = providerTurnFixture({
        git: {
          branchWorktree: async () => ({
            status: "checked-out" as const,
            oid: "c".repeat(40),
            worktreeRoot: "/worktrees/own",
            defaultBranch: "no",
          }),
          push,
        } as never,
        pullRequests: {
          ensure: vi.fn(),
          observeReview: vi.fn(),
          actions: {
            defaultBranch: async () =>
              "forgeDefault" in options ? options.forgeDefault : "development",
          },
        } as never,
        projectForgeChoices: () =>
          ({
            comments: false,
            defaultBranchPush: false,
            ownBranchReplace: options.choice?.() ?? true,
          }) as never,
        threadStrict: () => options.strict ?? false,
        thread: decodeThreadWithCheckout({
          ...thread(),
          executionPolicy: options.executionPolicy ?? "approval-gated",
        }),
      });
      const ref = `refs/heads/${thread().deliveryTarget.branchIntent}`;
      const remoteRef =
        options.remoteBranch === undefined ? ref : `refs/heads/${options.remoteBranch}`;
      const result = await fixture.service.execute(
        ids.window,
        {
          kind: "push-git",
          operationId: decodeCodeOperationId("66666666-6464-4646-8646-646464646464"),
          threadId: ids.thread,
          checkoutId: ids.checkout,
          gitOperationId: "67676767-6565-4656-8656-656565656565" as never,
          remote: "origin",
          localRef: ref as never,
          remoteRef: remoteRef as never,
          expectedHeadOid: "c".repeat(40),
          expectedStateToken: "b".repeat(64),
          confirmation: { remote: "origin", refspec: `${ref}:${remoteRef}` as never },
          force: { mode: "with-lease", expectedRemoteOid: "e".repeat(40) },
          authorization: { kind: "standing", allowedBy: "project" },
        },
        options.initiator === undefined ? {} : { initiator: options.initiator },
      );
      if (push.mock.calls.length === 0) {
        expect(result).toMatchObject({ kind: "operation-failed" });
        return "refused";
      }
      expect(push.mock.calls[0]?.[0]).toMatchObject({
        authority: "approved",
        force: { mode: "with-lease", expectedRemoteOid: "e".repeat(40) },
      });
      expect(result).toMatchObject({ kind: "git-mutation-state" });
      return result.kind === "git-mutation-state" && result.state === "completed"
        ? "pushed"
        : "stopped in the queue";
    };
    expect(await run()).toBe("pushed");
    expect(await run({ executionPolicy: "full-access", strict: true })).toBe("pushed");
    expect(await run({ strict: true })).toBe("refused");
    expect(await run({ executionPolicy: "plan" })).toBe("refused");
    expect(await run({ choice: () => false })).toBe("refused");
    // The choice is read again at the push, after Git and the forge answered.
    let reads = 0;
    expect(await run({ choice: () => (reads += 1) === 1 })).toBe("refused");
    expect(reads).toBe(2);
    // And once more when the push leaves the checkout's queue.
    let allowed = true;
    expect(await run({ choice: () => allowed, whileQueued: () => (allowed = false) })).toBe(
      "stopped in the queue",
    );
    // A window that names the choice is held to it too: never the base branch.
    expect(await run({ initiator: "user" })).toBe("pushed");
    const baseBranch = thread().deliveryTarget.proposedBaseBranch;
    expect(await run({ initiator: "user", remoteBranch: baseBranch })).toBe("refused");
    // The branch is the default one, or nobody can tell.
    expect(await run({ forgeDefault: thread().deliveryTarget.branchIntent })).toBe("refused");
    expect(await run({ forgeDefault: undefined })).toBe("refused");
  });

  it("pushes another worktree's branch only for a create from a named head, never forced", async () => {
    const branchWorktree = vi.fn(async () => ({
      status: "checked-out" as const,
      oid: "c".repeat(40),
      worktreeRoot: "/worktrees/two",
      defaultBranch: "no" as const,
    }));
    const push = vi.fn(async () => ({ status: "applied" as const }));
    const fixture = providerTurnFixture({
      git: { branchWorktree, push } as never,
      // GitHub names another branch as the default.
      pullRequests: {
        ensure: vi.fn(),
        observeReview: vi.fn(),
        actions: { defaultBranch: async () => "development" },
      } as never,
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "full-access" }),
    });
    const command = (id: number) =>
      ({
        kind: "push-git",
        operationId: decodeCodeOperationId(
          `62626262-6262-4626-8626-${String(id).padStart(12, "0")}`,
        ),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        gitOperationId: `63636363-6363-4636-8636-${String(id).padStart(12, "0")}` as never,
        remote: "origin",
        localRef: "refs/heads/stack-two",
        remoteRef: "refs/heads/stack-two",
        expectedHeadOid: "c".repeat(40),
        expectedStateToken: "b".repeat(64),
        confirmation: { remote: "origin", refspec: "refs/heads/stack-two:refs/heads/stack-two" },
        authorization: { kind: "full-access" },
      }) as const;

    // Any other push of a branch the thread does not own keeps its refusal.
    expect(await fixture.service.execute(ids.window, command(1))).toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    expect(push).not.toHaveBeenCalled();

    await fixture.service.execute(ids.window, command(2), { pushesNamedHead: true });
    expect(push).toHaveBeenCalledWith(
      expect.objectContaining({
        localRef: "refs/heads/stack-two",
        namedHead: { branch: "stack-two", worktreeRoot: "/worktrees/two" },
      }),
    );
    expect(push).toHaveBeenCalledWith(expect.not.objectContaining({ force: expect.anything() }));

    expect(
      await fixture.service.execute(
        ids.window,
        { ...command(3), force: { mode: "with-lease", expectedRemoteOid: "d".repeat(40) } },
        { pushesNamedHead: true },
      ),
    ).toMatchObject({ kind: "operation-failed", failure: { category: "unauthorized" } });
    expect(push).toHaveBeenCalledOnce();
  });

  it.each([
    ["user", "person"],
    ["agent", "agent"],
  ] as const)(
    "records who opened a pull request and its node IDs for a %s request",
    async (initiator, openedBy) => {
      const recordObservation = vi.fn(async () => ({ status: "ignored" as const }));
      const ensure = vi.fn(async () => ({
        status: "created" as const,
        pullRequest: {
          number: 175,
          url: "https://github.com/octant/octant/pull/175",
          baseRepository: "octant/octant",
          baseBranch: "main",
          headOwner: "fork-owner",
          headBranch: "feature/exact",
          pullRequestNodeId: "PR_kwDO175",
          baseRepositoryNodeId: "R_kgDOOctantBase",
        },
      }));
      const fixture = providerTurnFixture({
        pullRequests: {
          ensure,
          observeReview: vi.fn(async () => ({ status: "unavailable" as const })),
        },
        pullRequestLinks: { recordObservation },
        thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "full-access" }),
      });

      const result = await fixture.service.execute(
        ids.window,
        {
          kind: "create-pull-request",
          operationId: decodeCodeOperationId("51515151-5151-4515-8515-515151515151"),
          threadId: ids.thread,
          checkoutId: ids.checkout,
          title: "Add forge identity",
          body: "Records node IDs.",
          idempotencyKey: "pr-node-ids",
          authorization: { kind: "full-access" },
        },
        initiator === "user" ? { initiator } : {},
      );

      expect(result).toMatchObject({
        kind: "pull-request-state",
        state: "created",
        openedBy,
        number: 175,
        pullRequestNodeId: "PR_kwDO175",
        baseRepositoryNodeId: "R_kgDOOctantBase",
      });
      expect(recordObservation).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: thread().projectId,
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 175,
          headOwner: "fork-owner",
          pullRequestNodeId: "PR_kwDO175",
          baseRepositoryNodeId: "R_kgDOOctantBase",
          threadIds: [ids.thread],
        }),
      );
    },
  );

  it.each(["person", "agent", "existing", "ignored", "unrecorded", "attached", "remote"] as const)(
    "reports a newly linked pull request only from the thread's own local checkout (%s)",
    async (path) => {
      const attached = decodeCodeCheckoutId("34343434-3434-4434-8434-343434343434");
      const owner = decodeThreadWithCheckout({
        ...thread(),
        linkedCheckouts: [
          { label: "other", checkoutId: attached, repositoryId: `repo_${"c".repeat(64)}` },
        ],
      });
      const link = {
        linkId: decodePullRequestLinkId("50000000-0000-4000-8000-000000000001"),
        status: "active",
        projectId: owner.projectId,
        forge: "github",
        host: "github.com",
        repositoryPath: "octant/octant",
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 175,
        threadIds: [owner.id],
        linkedAt: owner.createdAt,
        createdOrder: 1,
        displayOrder: 1,
      } as const;
      const recordObservation = vi.fn(async () => {
        if (path === "unrecorded") throw new Error("Link unavailable");
        return path === "ignored"
          ? { status: "ignored" as const }
          : { status: "created" as const, link };
      });
      const onPullRequestOpened = vi.fn();
      const state = path === "existing" ? "existing" : "created";
      const { service } = providerTurnFixture({
        thread: owner,
        remoteRoot: path === "remote",
        holdsServerThread: () => true,
        serverGit: () => ({}) as CodeOperationGitPort,
        pullRequests: {
          ensure: async () => ({
            status: state,
            pullRequest: {
              number: 175,
              url: "https://github.com/octant/octant/pull/175",
              baseRepository: "octant/octant",
              baseBranch: "main",
              headOwner: "octant",
              headBranch: "feature/exact",
            },
          }),
          observeReview: async () => ({ status: "unavailable" }),
        },
        pullRequestLinks: { recordObservation },
        onPullRequestOpened,
      });
      const result = await service.execute(
        ids.window,
        {
          kind: "create-pull-request",
          operationId: ids.operation,
          threadId: ids.thread,
          checkoutId: path === "attached" ? attached : ids.checkout,
          title: "Ship a change",
          body: "Ready for review.",
          idempotencyKey: "open-pr",
          authorization: { kind: "full-access" },
        },
        path === "person" ? { initiator: "user" } : {},
      );
      expect(result).toMatchObject({ kind: "pull-request-state", state });
      if (path === "person" || path === "agent") {
        expect(onPullRequestOpened).toHaveBeenCalledExactlyOnceWith({ thread: owner, link });
      } else {
        expect(onPullRequestOpened).not.toHaveBeenCalled();
      }
    },
  );

  it("keeps that a push made the branch only for the repository the thread's own branch is in", async () => {
    const attached = decodeCodeCheckoutId("34343434-3434-4434-8434-343434343434");
    const branch = "refs/heads/feature/exact";
    const describe = vi.fn();
    const pushFrom = async (checkoutId: typeof attached) => {
      describe.mockClear();
      const { service } = providerTurnFixture({
        thread: decodeThreadWithCheckout({
          ...thread(),
          executionPolicy: "full-access",
          linkedCheckouts: [
            { label: "other", checkoutId: attached, repositoryId: `repo_${"c".repeat(64)}` },
          ],
        }),
        git: {
          push: async () => ({ status: "applied" as const, createdBranch: true as const }),
        } as never,
        unconfirmedSteps: { list: () => [], settle: () => "settled", describe },
      });
      await expect(
        service.execute(
          ids.window,
          {
            kind: "push-git",
            operationId: ids.operation,
            threadId: ids.thread,
            checkoutId,
            gitOperationId: "65656565-6565-4656-8656-656565656565" as never,
            remote: "origin",
            localRef: branch,
            remoteRef: branch,
            expectedHeadOid: "a".repeat(40),
            expectedStateToken: "b".repeat(64),
            confirmation: { remote: "origin", refspec: `${branch}:${branch}` },
            authorization: { kind: "full-access" },
          },
          { initiator: "user" },
        ),
      ).resolves.toMatchObject({ mutation: "push", state: "completed" });
    };
    await pushFrom(ids.checkout);
    expect(describe).toHaveBeenCalledExactlyOnceWith(
      ids.thread,
      { id: "65656565-6565-4656-8656-656565656565", kind: "git" },
      expect.objectContaining({ kind: "push", remoteRef: branch, createdBranch: true }),
    );
    // A branch of that name in the other repository says nothing about this one.
    await pushFrom(attached);
    expect(describe).not.toHaveBeenCalled();
  });

  it("keeps the delivery-target baseRepository in PR results while recording a renamed canonicalBaseRepository in the link registry", async () => {
    const recordObservation = vi.fn(async () => ({ status: "ignored" as const }));
    const ensure = vi.fn(async () => ({
      status: "existing" as const,
      pullRequest: {
        number: 176,
        url: "https://github.com/renamed-org/renamed-repo/pull/176",
        baseRepository: "octant/octant",
        canonicalBaseRepository: "renamed-org/renamed-repo",
        baseBranch: "main",
        headOwner: "octant",
        headBranch: "feature/exact",
        pullRequestNodeId: "PR_kwDO176",
        baseRepositoryNodeId: "R_kgDORenamedBase",
      },
    }));
    const fixture = providerTurnFixture({
      pullRequests: {
        ensure,
        observeReview: vi.fn(async () => ({ status: "unavailable" as const })),
      },
      pullRequestLinks: { recordObservation },
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "full-access" }),
    });

    const result = await fixture.service.execute(ids.window, {
      kind: "create-pull-request",
      operationId: decodeCodeOperationId("51515151-5151-4515-8515-515151515152"),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      title: "Renamed repo PR",
      body: "Follows redirect.",
      idempotencyKey: "pr-renamed-canonical",
      authorization: { kind: "full-access" },
    });

    expect(result).not.toHaveProperty("openedBy");
    expect(result).toMatchObject({
      kind: "pull-request-state",
      state: "existing",
      number: 176,
      baseRepository: "octant/octant",
      pullRequestNodeId: "PR_kwDO176",
      baseRepositoryNodeId: "R_kgDORenamedBase",
    });
    expect(recordObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: thread().projectId,
        repositoryOwner: "renamed-org",
        repositoryName: "renamed-repo",
        lookupRepositoryOwner: "octant",
        lookupRepositoryName: "octant",
        number: 176,
        pullRequestNodeId: "PR_kwDO176",
        baseRepositoryNodeId: "R_kgDORenamedBase",
        threadIds: [ids.thread],
      }),
    );
  });

  it("refuses a selected skill before Code provider execution when no material resolver exists", async () => {
    const fixture = providerTurnFixture();
    const result = await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      extensionSelections: [
        {
          kind: "skill",
          skillId: `agents-skills-directory:project:review:sha256:${"a".repeat(64)}`,
          packageDigest: `sha256:${"a".repeat(64)}`,
          catalogEpoch: `sha256:${"b".repeat(64)}`,
          origin: { kind: "draft", reference: "review" },
        },
      ],
    });
    expect(result).toMatchObject({
      kind: "operation-failed",
      failure: {
        category: "unavailable",
        message: "This extension is unavailable for this thread on this host.",
      },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
  });

  it("keeps using the snapshotted instructions after the live profile would have changed", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        profileId: "60000000-0000-4000-8000-000000000001",
        profileContext: {
          displayName: "Reviewer",
          instructions: "Review as a skeptic.",
          approvedSkillIds: [],
        },
      }),
    });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
    });
    expect(fixture.turns.start.mock.calls[0]![0].context).toEqual([
      { kind: "instructions", text: "Review as a skeptic." },
    ]);
  });

  it("does not carry a checkout turn's mention context into the next turn", async () => {
    const fixture = providerTurnFixture({
      resolveThreadMentionContext: async (input) =>
        input.threadMentionIds.map((threadId) => ({
          kind: "resolved" as const,
          threadId,
          text: "Referenced thread: Release notes (chat, Recents)\nuser: ship the notes",
        })),
    });

    await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      threadMentionIds: ["release-notes-thread"],
    });
    await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      operationId: decodeCodeOperationId("49494949-4949-4494-8494-494949494949"),
      sessionId: "60606060-6060-4060-8060-606060606061",
    });

    // A mention is context for the turn that made it. The follow-up that named
    // no thread is sent with no mention context at all.
    const second = fixture.turns.start.mock.calls[1]![0];
    expect(second.context).toBeUndefined();
    expect(second.prompt).toBe("does this still hold?");
  });

  it("says a Code mention could not be read rather than quoting a thread the sender may not open", async () => {
    const fixture = providerTurnFixture({
      resolveThreadMentionContext: async (input) =>
        input.threadMentionIds.map((threadId) => ({ kind: "unreadable" as const, threadId })),
    });

    await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      threadMentionIds: ["release-notes-thread"],
    });

    const started = fixture.turns.start.mock.calls[0]![0];
    const context = (started.context ?? []).map((block) => block.text).join("\n");
    expect(context).toContain("could not be read");
    expect(context).not.toContain("Referenced thread");
    expect(started.prompt).toBe("does this still hold?");
  });

  it("refuses a window claiming a side-task report as its Code prompt", async () => {
    const fixture = providerTurnFixture();
    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        delivery: { kind: "side-task-report", reportIds: [crypto.randomUUID()] },
      }),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "unauthorized" } });
    expect(fixture.turns.start).not.toHaveBeenCalled();
  });

  it("refuses a turn that claims a retired remote result", async () => {
    const fixture = providerTurnFixture();
    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        delivery: { kind: "delegation-result", requestIds: [crypto.randomUUID()] },
      }),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "unauthorized" } });
    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        ...startProviderTurn,
        delivery: { kind: "delegation-result", requestIds: [crypto.randomUUID()] },
      }),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "invalid" } });
    expect(fixture.turns.start).not.toHaveBeenCalled();
  });

  it("refuses a window's turn that claims a helper question", async () => {
    const ownQuestion = "d6a1b000-0000-4000-8000-0000000000e1";
    const pending = vi.fn(
      (parentThreadId: string, requests: ReadonlyArray<{ readonly requestId: string }>) =>
        parentThreadId === String(ids.thread) &&
        requests.every((request) => String(request.requestId) === ownQuestion),
    );
    const fixture = providerTurnFixture({
      recordEvents: true,
      helperQuestions: { pending, markRead: () => true },
    });
    const mark = (requestId: string) => ({
      kind: "helper-question" as const,
      requests: [{ runId: "d6a1b000-0000-4000-8000-0000000000e9", requestId }],
    });
    await expect(
      fixture.service.execute(ids.window, { ...startProviderTurn, delivery: mark(ownQuestion) }),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "unauthorized" } });
    expect(pending).not.toHaveBeenCalled();

    // The host may wake the thread only for a question still waiting on it.
    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("74747474-7474-4474-8474-7474747474e1"),
        delivery: mark("d6a1b000-0000-4000-8000-0000000000e2"),
      }),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "invalid" } });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("74747474-7474-4474-8474-7474747474e2"),
        delivery: mark(ownQuestion),
      }),
    ).resolves.toMatchObject({
      kind: "provider-turn-state",
      delivery: { kind: "helper-question" },
    });
  });

  function sideTaskReportFixture(
    recordIngestion = vi.fn(() => true),
    onSideTaskReportAdmitted = vi.fn(),
  ) {
    const entry: SideTaskReportEntry = {
      childThreadId: "d6a1b000-0000-4000-8000-0000000000c1",
      state: "owed",
      report: decodeSideTaskReportOwed({
        reportId: "d6a1b000-0000-4000-8000-0000000000c2",
        parentThreadId: ids.thread,
        parentMode: "code",
        title: "Fix stale install docs",
        outcome: "completed",
        text: "The docs are updated.",
        endedAt: "2026-07-21T10:00:00.000Z",
        owedAt: "2026-07-21T10:00:00.000Z",
      }),
    };
    const fixture = providerTurnFixture({
      recordEvents: true,
      sideTaskReports: { reportsForParent: () => [entry], recordIngestion },
      onSideTaskReportAdmitted,
    });
    const journaled = (
      operationId: CodeOperationId,
      expectedCursor: number,
      state: "waiting" | "completed",
    ) => {
      const parent = thread();
      fixture.events.append({
        threadId: ids.thread,
        operationId,
        expectedCursor,
        event: {
          kind: "conversation-turn-started",
          providerInstanceId: parent.providerInstanceId,
          modelId: parent.modelId,
          sessionId: decodeProviderSessionId(startProviderTurn.sessionId),
          prompt: startProviderTurn.prompt,
          executionPolicy: parent.executionPolicy,
        },
      });
      fixture.events.append({
        threadId: ids.thread,
        operationId,
        expectedCursor: expectedCursor + 1,
        event: { kind: "operation-state", state },
      });
    };
    const deliver = (operationId: string) =>
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId(operationId),
        delivery: { kind: "side-task-report", reportIds: [entry.report.reportId] },
      });
    return { ...fixture, deliver, journaled, recordIngestion, onSideTaskReportAdmitted };
  }

  it("delivers a side-task report after a rate-limited turn was followed by a completed one", async () => {
    const fixture = sideTaskReportFixture();
    const limited = decodeCodeOperationId("74747474-7474-4474-8474-747474747401");
    const later = decodeCodeOperationId("74747474-7474-4474-8474-747474747402");
    fixture.journaled(limited, 0, "waiting");
    // Still the latest turn: it may be parked on the person, so the report waits.
    await expect(fixture.deliver("74747474-7474-4474-8474-747474747403")).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "waiting" },
    });
    fixture.journaled(later, 0, "completed");

    await expect(fixture.deliver("74747474-7474-4474-8474-747474747404")).resolves.toMatchObject({
      kind: "provider-turn-state",
      delivery: { kind: "side-task-report" },
    });
  });

  it("marks a Code parent as having read a side-task report only once it takes the report, and before its provider does", async () => {
    let recorded = true;
    const fixture = sideTaskReportFixture(vi.fn(() => recorded));
    fixture.journaled(decodeCodeOperationId("74747474-7474-4474-8474-747474747401"), 0, "waiting");
    await fixture.deliver("74747474-7474-4474-8474-747474747402");
    expect(fixture.recordIngestion).not.toHaveBeenCalled();

    fixture.journaled(
      decodeCodeOperationId("74747474-7474-4474-8474-747474747403"),
      0,
      "completed",
    );
    recorded = false;
    await expect(fixture.deliver("74747474-7474-4474-8474-747474747404")).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unavailable" },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    // Neither a busy parent nor a refused mark touches the parent's rest.
    expect(fixture.onSideTaskReportAdmitted).not.toHaveBeenCalled();

    recorded = true;
    await expect(fixture.deliver("74747474-7474-4474-8474-747474747405")).resolves.toMatchObject({
      kind: "provider-turn-state",
    });
    expect(fixture.onSideTaskReportAdmitted).toHaveBeenCalledExactlyOnceWith(ids.thread);
    expect(fixture.recordIngestion).toHaveBeenCalledTimes(2);
    expect(fixture.recordIngestion.mock.invocationCallOrder[1]).toBeLessThan(
      fixture.turns.start.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("refuses a checkout turn that claims to deliver a subagent result the journal does not back", async () => {
    const fixture = providerTurnFixture();
    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        delivery: { kind: "agent-result", runId: "d6a1b000-0000-4000-8000-000000000099" },
      }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "invalid" },
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
    expect(fixture.events.append).not.toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ kind: "conversation-turn-started" }),
      }),
    );
  });

  it("replays the admitted group while deferring new siblings and admits the child's next generation separately", async () => {
    const first = codeRunFor(ids.thread);
    const second = codeRunFor(ids.thread, { id: "d6a1b000-0000-4000-8000-000000000005" });
    const third = codeRunFor(ids.thread, { id: "d6a1b000-0000-4000-8000-000000000006" });
    const runs = new Map([first, second, third].map((run) => [run.id, run]));
    const fixture = providerTurnFixture({
      recordEvents: true,
      agentRuns: { getById: (id) => runs.get(id) },
    });
    const delivery = { kind: "agent-result", runId: first.id, runIds: [first.id, second.id] };
    for (const invalid of [
      codeRunFor(String(third.id), { id: second.id }),
      { ...second, lifecycleStatus: "running" as const },
    ]) {
      runs.set(second.id, invalid);
      await expect(
        fixture.service.execute(ids.window, { ...startProviderTurn, delivery }),
      ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "invalid" } });
    }
    expect(fixture.turns.start).not.toHaveBeenCalled();
    runs.set(second.id, second);
    await expect(
      fixture.service.execute(ids.window, { ...startProviderTurn, delivery }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", delivery });
    runs.set(first.id, {
      ...first,
      resultDelivery: { outcome: "delivered", settledAt: first.updatedAt },
    });
    const next = {
      ...startProviderTurn,
      operationId: decodeCodeOperationId("74747474-7474-4474-8474-747474747474"),
    };
    await expect(
      fixture.service.execute(ids.window, {
        ...next,
        delivery: { kind: "agent-result", runId: second.id, runIds: [second.id, third.id] },
      }),
    ).resolves.toMatchObject({
      kind: "provider-turn-state",
      operationId: startProviderTurn.operationId,
      delivery,
    });
    expect(fixture.turns.start).toHaveBeenCalledTimes(1);
    await expect(
      fixture.service.execute(ids.window, {
        ...next,
        delivery: { kind: "agent-result", runId: third.id },
      }),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "waiting" } });
    fixture.events.append({
      threadId: ids.thread,
      operationId: startProviderTurn.operationId,
      expectedCursor: 3,
      event: { kind: "operation-state", state: "completed" },
    });
    const resumed = { ...first, generation: 2 };
    runs.set(first.id, resumed);
    await expect(
      fixture.service.execute(ids.window, { ...startProviderTurn, delivery }),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "invalid" } });
    const newDelivery = {
      kind: "agent-result",
      runId: first.id,
      runGenerations: [{ runId: first.id, generation: 2 }],
    };
    await expect(
      fixture.service.execute(ids.window, { ...next, delivery: newDelivery }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", delivery: newDelivery });
    expect(fixture.turns.start).toHaveBeenCalledTimes(2);
  });

  it("recovers an admitted delivery operation through the existing provider recovery path", async () => {
    const run = codeRunFor(ids.thread);
    const delivery = { kind: "agent-result" as const, runId: run.id };
    const fixture = providerTurnFixture({ recordEvents: true, agentRuns: { getById: () => run } });
    const parent = thread();
    fixture.events.append({
      threadId: ids.thread,
      operationId: startProviderTurn.operationId,
      expectedCursor: 0,
      event: {
        kind: "conversation-turn-started",
        providerInstanceId: parent.providerInstanceId,
        modelId: parent.modelId,
        sessionId: decodeProviderSessionId(startProviderTurn.sessionId),
        prompt: startProviderTurn.prompt,
        executionPolicy: parent.executionPolicy,
        delivery,
      },
    });
    fixture.events.append({
      threadId: ids.thread,
      operationId: startProviderTurn.operationId,
      expectedCursor: 1,
      event: {
        kind: "operation-result",
        result: {
          kind: "provider-turn-state",
          operationId: startProviderTurn.operationId,
          state: "running",
          delivery,
        },
      },
    });
    await expect(
      fixture.service.execute(ids.window, { ...startProviderTurn, delivery }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", delivery });
    expect(fixture.turns.start).toHaveBeenCalledTimes(1);
    expect(
      fixture.events
        .historyForThread()
        .frames.filter((frame) => frame.event.kind === "conversation-turn-started"),
    ).toHaveLength(1);
  });

  it("admits a delivery turn the journaled run backs and journals its mark", async () => {
    const run = codeRunFor(ids.thread);
    const fixture = providerTurnFixture({
      agentRuns: { getById: (runId) => (String(runId) === String(run.id) ? run : undefined) },
    });
    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        delivery: { kind: "agent-result", runId: run.id },
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "conversation-turn-started",
          delivery: { kind: "agent-result", runId: run.id },
        }),
      }),
    );
  });

  it("leaves a checkout turn without mentions untouched by the mention resolver", async () => {
    const resolveThreadMentionContext = vi.fn(async () => []);
    const fixture = providerTurnFixture({ resolveThreadMentionContext });

    await fixture.service.execute(ids.window, startProviderTurn);

    expect(resolveThreadMentionContext).not.toHaveBeenCalled();
    expect(fixture.turns.start).toHaveBeenCalledWith({
      command: startProviderTurn,
      windowId: ids.window,
      thread: thread(),
      operationId: startProviderTurn.operationId,
      sessionId: startProviderTurn.sessionId,
      checkoutRoot: "/private/exact-checkout",
      prompt: "does this still hold?",
      // Always present: stopping a turn that is still preparing refuses it here.
      admissionCurrent: expect.any(Function),
      exclusiveCheckpoint: expect.any(Function),
      foldersHeld: expect.any(Function),
    });
  });

  it("clamps a composer posture that exceeds the thread and records the posture the turn ran under", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });

    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        executionPolicy: "full-access",
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ executionPolicy: "approval-gated" }),
      }),
    );
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "conversation-turn-started",
          executionPolicy: "approval-gated",
        }),
      }),
    );
  });

  it("runs a routine's turn at the level the routine was given, above its thread's", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });

    await expect(
      fixture.service.execute(
        ids.window,
        { ...startProviderTurn, executionPolicy: "full-access" },
        {
          routineRun: Schema.decodeUnknownSync(AutomationRunReference)({
            automationId: "00000000-0000-4000-8000-000000000a01",
            runId: "00000000-0000-4000-8000-000000000a02",
          }),
        },
      ),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ executionPolicy: "full-access" }),
      }),
    );
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "conversation-turn-started",
          executionPolicy: "full-access",
        }),
      }),
    );
  });

  it("runs a routine's turn at Auto or Ask first as it was given, whatever its thread's Auto", async () => {
    const routineRun = Schema.decodeUnknownSync(AutomationRunReference)({
      automationId: "00000000-0000-4000-8000-000000000a01",
      runId: "00000000-0000-4000-8000-000000000a02",
    });
    for (const [threadAuto, routineAuto] of [
      [true, false],
      [false, true],
    ] as const) {
      const fixture = providerTurnFixture({
        thread: decodeThreadWithCheckout({
          ...thread(),
          executionPolicy: "approval-gated",
          autoApprove: threadAuto,
        }),
      });
      await expect(
        fixture.service.execute(
          ids.window,
          { ...startProviderTurn, executionPolicy: "approval-gated" },
          { routineRun: routineAuto ? { ...routineRun, autoApprove: true } : routineRun },
        ),
      ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
      expect(fixture.turns.start).toHaveBeenCalledWith(
        expect.objectContaining({
          thread: expect.objectContaining({
            executionPolicy: "approval-gated",
            autoApprove: routineAuto,
          }),
        }),
      );
    }
  });

  it("holds every turn to its Project's highest level, a routine's own level included, and records the level it ran at", async () => {
    const routineRun = Schema.decodeUnknownSync(AutomationRunReference)({
      automationId: "00000000-0000-4000-8000-000000000a01",
      runId: "00000000-0000-4000-8000-000000000a02",
    });
    const started = async (
      threadLevel: { readonly executionPolicy: string; readonly autoApprove?: boolean },
      executionPolicy: ThreadWithCheckout["executionPolicy"],
      limit: "no-full-access" | "ask-first",
      options: Parameters<CodeOperationService["execute"]>[2] = {},
    ) => {
      const fixture = providerTurnFixture({
        thread: decodeThreadWithCheckout({ ...thread(), ...threadLevel }),
        projectAccessLimit: () => limit,
      });
      await expect(
        fixture.service.execute(ids.window, { ...startProviderTurn, executionPolicy }, options),
      ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
      const ran = fixture.turns.start.mock.calls[0]?.[0].thread;
      const recorded = fixture.events.append.mock.calls
        .map(([input]) => input.event)
        .find((event) => event.kind === "conversation-turn-started");
      if (recorded?.kind !== "conversation-turn-started") throw new Error("no turn was recorded");
      expect(recorded.executionPolicy).toBe(ran?.executionPolicy);
      return [ran?.executionPolicy, ran?.autoApprove === true];
    };
    // A routine given Full access.
    expect(
      await started({ executionPolicy: "approval-gated" }, "full-access", "no-full-access", {
        routineRun,
      }),
    ).toEqual(["approval-gated", false]);
    // A thread that still stands above a limit set a moment ago.
    expect(
      await started(
        { executionPolicy: "full-access", autoApprove: true },
        "full-access",
        "no-full-access",
      ),
    ).toEqual(["approval-gated", false]);
    expect(
      await started({ executionPolicy: "auto-accept-edits" }, "auto-accept-edits", "ask-first"),
    ).toEqual(["approval-gated", false]);
    expect(
      await started(
        { executionPolicy: "approval-gated", autoApprove: true },
        "approval-gated",
        "ask-first",
      ),
    ).toEqual(["approval-gated", false]);
    // A level the Project allows is left as it was.
    expect(
      await started(
        { executionPolicy: "approval-gated", autoApprove: true },
        "approval-gated",
        "no-full-access",
      ),
    ).toEqual(["approval-gated", true]);
    expect(await started({ executionPolicy: "plan" }, "plan", "ask-first")).toEqual([
      "plan",
      false,
    ]);
  });

  it("records the Auto a turn ran with only when the turn was held apart from its thread", async () => {
    const routineRun = Schema.decodeUnknownSync(AutomationRunReference)({
      automationId: "00000000-0000-4000-8000-000000000a01",
      runId: "00000000-0000-4000-8000-000000000a02",
    });
    const cases = [
      // A window that sends the thread's own level follows its thread.
      { executionPolicy: "full-access", options: {}, recorded: undefined },
      // A level chosen for one message holds the turn.
      { executionPolicy: "approval-gated", options: {}, recorded: true },
      // A routine given Ask first in an Auto thread holds it without Auto.
      { executionPolicy: "approval-gated", options: { routineRun }, recorded: false },
    ] as const;
    for (const { executionPolicy, options, recorded } of cases) {
      const fixture = providerTurnFixture({
        thread: decodeThreadWithCheckout({
          ...thread(),
          executionPolicy: "full-access",
          autoApprove: true,
        }),
      });
      await expect(
        fixture.service.execute(ids.window, { ...startProviderTurn, executionPolicy }, options),
      ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
      const start = fixture.events.append.mock.calls
        .map(([input]) => (input as { readonly event: { readonly kind: string } }).event)
        .find((event) => event.kind === "conversation-turn-started") as
        | { readonly autoApprove?: boolean }
        | undefined;
      expect(start?.autoApprove).toBe(recorded);
    }
  });

  it("holds a usage-limit continuation of a held turn without the Auto it lacked, for its whole run, and records it as held", async () => {
    // The person turned Auto on, and set the thread to the stopped turn's
    // level, after the stop: the continuation is still held.
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        executionPolicy: "approval-gated",
        autoApprove: true,
      }),
    });
    await expect(
      fixture.service.execute(
        ids.window,
        { ...startProviderTurn, executionPolicy: "approval-gated" },
        { limitRecovery: true, continuesHeldTurn: { autoApprove: false } },
      ),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ autoApprove: false }),
        withoutAuto: true,
      }),
    );
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "conversation-turn-started",
          executionPolicy: "approval-gated",
          autoApprove: false,
        }),
      }),
    );
  });

  it("lets a continuation of a turn that followed its thread take up the Auto the person turned on", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        executionPolicy: "approval-gated",
        autoApprove: true,
      }),
    });
    await expect(
      fixture.service.execute(ids.window, startProviderTurn, { limitRecovery: true }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    const input = fixture.turns.start.mock.calls.at(-1)?.[0] as
      | { readonly thread: { readonly autoApprove?: boolean }; readonly withoutAuto?: true }
      | undefined;
    expect(input?.thread.autoApprove).toBe(true);
    expect(input?.withoutAuto).toBeUndefined();
  });

  it("runs a routine's turn in a Plan thread as a Plan turn, whatever level the routine was given", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "plan" }),
    });

    await expect(
      fixture.service.execute(
        ids.window,
        { ...startProviderTurn, executionPolicy: "full-access" },
        {
          routineRun: Schema.decodeUnknownSync(AutomationRunReference)({
            automationId: "00000000-0000-4000-8000-000000000a01",
            runId: "00000000-0000-4000-8000-000000000a02",
          }),
        },
      ),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ executionPolicy: "plan" }),
      }),
    );
  });

  it("keeps a Plan thread read-only even when the composer asks to write", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "plan" }),
    });

    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        executionPolicy: "auto-accept-edits",
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ executionPolicy: "plan" }),
      }),
    );
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "conversation-turn-started",
          executionPolicy: "plan",
        }),
      }),
    );
  });

  it("runs a coordinator's turn at Full access under Strict under Plan's read-only gate", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        executionPolicy: "full-access",
        coordinator: true,
      }),
      isCoordinatorThread: () => true,
      threadStrict: () => true,
    });

    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        executionPolicy: "full-access",
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({ thread: expect.objectContaining({ executionPolicy: "plan" }) }),
    );
  });

  it("runs a coordinator's turn at Full access at that level outside Strict, and carries its roster", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        executionPolicy: "full-access",
        coordinator: true,
      }),
      isCoordinatorThread: () => true,
      threadStrict: () => false,
      coordinatorContext: () => "Coordinator roster, written by Octant.",
    });

    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        executionPolicy: "full-access",
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ executionPolicy: "full-access" }),
        context: expect.arrayContaining([
          { kind: "user-message", text: "Coordinator roster, written by Octant." },
        ]),
      }),
    );
  });

  it("runs a coordinator's turn below Full access under Plan's read-only gate", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        executionPolicy: "auto-accept-edits",
        coordinator: true,
      }),
      isCoordinatorThread: () => true,
    });

    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        executionPolicy: "auto-accept-edits",
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({ thread: expect.objectContaining({ executionPolicy: "plan" }) }),
    );
  });

  it("lets a full-access thread run one turn under Accept edits without raising the thread", async () => {
    const fixture = providerTurnFixture();

    await expect(
      fixture.service.execute(ids.window, {
        ...startProviderTurn,
        executionPolicy: "auto-accept-edits",
      }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ executionPolicy: "auto-accept-edits" }),
      }),
    );
    expect(fixture.events.append).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          kind: "conversation-turn-started",
          executionPolicy: "auto-accept-edits",
        }),
      }),
    );
  });

  it("takes no restore point when a writing thread runs one Plan message", async () => {
    const checkpoint = vi.fn(async () => ({ status: "captured" as const, snapshot: {} }));
    const fixture = providerTurnFixture({ git: { checkpoint } as never });

    await expect(
      fixture.service.execute(ids.window, { ...startProviderTurn, executionPolicy: "plan" }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });

    expect(checkpoint).not.toHaveBeenCalled();
    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ executionPolicy: "plan" }),
      }),
    );
  });

  it("keeps a recorded start that ran without Auto without it when it is started again, whatever its thread's Auto", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({
        ...thread(),
        executionPolicy: "approval-gated",
        autoApprove: true,
      }),
    });
    fixture.events.replay.mockReturnValue({
      status: "ok" as const,
      frames: [
        {
          threadId: ids.thread,
          operationId: startProviderTurn.operationId,
          cursor: 1,
          occurredAt: "2026-07-21T10:00:00.000Z",
          event: {
            kind: "conversation-turn-started" as const,
            providerInstanceId: thread().providerInstanceId,
            modelId: thread().modelId,
            sessionId: startProviderTurn.sessionId,
            prompt: startProviderTurn.prompt,
            executionPolicy: "approval-gated" as const,
            autoApprove: false,
          },
        },
      ],
      nextCursor: 1,
    } as never);

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "running",
    });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ autoApprove: false }),
        withoutAuto: true,
      }),
    );
  });

  it("records no held fact for a Strict coordinator's Plan turn or a routine run at its thread's own level", async () => {
    const routineRun = Schema.decodeUnknownSync(AutomationRunReference)({
      automationId: "00000000-0000-4000-8000-000000000a01",
      runId: "00000000-0000-4000-8000-000000000a02",
    });
    for (const [fixture, options] of [
      [
        providerTurnFixture({
          thread: decodeThreadWithCheckout({
            ...thread(),
            executionPolicy: "full-access",
            coordinator: true,
          }),
          isCoordinatorThread: () => true,
          threadStrict: () => true,
        }),
        {},
      ],
      [
        providerTurnFixture({
          thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "full-access" }),
        }),
        { routineRun },
      ],
    ] as const) {
      await expect(
        fixture.service.execute(
          ids.window,
          { ...startProviderTurn, executionPolicy: "full-access" },
          options,
        ),
      ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
      const start = fixture.events.append.mock.calls
        .map(([input]) => (input as { readonly event: { readonly kind: string } }).event)
        .find((event) => event.kind === "conversation-turn-started") as
        | { readonly autoApprove?: boolean }
        | undefined;
      expect(start).toBeDefined();
      expect(start?.autoApprove).toBeUndefined();
    }
  });

  it("clamps a recorded Full-access turn to a later lower thread grant", async () => {
    const fixture = providerTurnFixture({
      thread: decodeThreadWithCheckout({ ...thread(), executionPolicy: "approval-gated" }),
    });
    fixture.events.replay.mockReturnValue({
      status: "ok" as const,
      frames: [
        {
          threadId: ids.thread,
          operationId: startProviderTurn.operationId,
          cursor: 1,
          occurredAt: "2026-07-21T10:00:00.000Z",
          event: {
            kind: "conversation-turn-started" as const,
            providerInstanceId: thread().providerInstanceId,
            modelId: thread().modelId,
            sessionId: startProviderTurn.sessionId,
            prompt: startProviderTurn.prompt,
            executionPolicy: "full-access" as const,
          },
        },
      ],
      nextCursor: 1,
    } as never);

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "running",
    });

    expect(fixture.turns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        thread: expect.objectContaining({ executionPolicy: "approval-gated" }),
      }),
    );
  });
});

const startProviderTurn = {
  kind: "start-provider-turn",
  operationId: decodeCodeOperationId("48484848-4848-4484-8484-484848484848"),
  threadId: ids.thread,
  checkoutId: ids.checkout,
  sessionId: "60606060-6060-4060-8060-606060606060",
  prompt: decodeCodeEvidenceReference({
    contentId: "61616161-6161-4161-8161-616161616161",
    digest: "e".repeat(64),
    byteLength: 21,
  }),
} as const;

const codeRunFor = (parentThreadId: string, overrides: Record<string, unknown> = {}): AgentRun =>
  decodeAgentRun({
    id: "d6a1b000-0000-4000-8000-000000000001",
    requestId: "d6a1b000-0000-4000-8000-000000000002",
    parentThreadId,
    depth: 0,
    role: "review",
    task: "Review the diff.",
    creationPosture: "automatic",
    executionKind: "octant-managed",
    lifecycleStatus: "completed",
    authority: {
      filesystem: true,
      shell: true,
      git: true,
      network: true,
      tools: true,
      subagents: false,
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
    },
    routingReceipt: {
      executionResolution: {
        providerInstanceId: "99999999-9999-4999-8999-999999999999",
        modelId: "model-id",
        hostId: "local",
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        effectivePermissions: {
          filesystem: true,
          shell: true,
          git: true,
          network: true,
          tools: true,
          subagents: false,
        },
        source: "project-default",
        fallbackChain: ["project-default"],
        downgradeReasons: [],
      },
      selectedExecutionKind: "octant-managed",
      attemptedExecutionKind: "provider-native",
      selectedProviderInstanceId: "99999999-9999-4999-8999-999999999999",
      selectedModelId: "model-id",
      fallbackCandidates: [],
      capabilityDegradations: [],
      contextSnapshotId: "d6a1b000-0000-4000-8000-000000000004",
      effectiveAuthorityDigest: "digest-1",
      usageQuality: "provider-reported",
      hostId: "local",
      mode: "code",
    },
    workspaceReceipt: {
      kind: "code-worktree",
      mode: "code",
      projectId: "66666666-6666-4666-8666-666666666666",
      checkoutRoot: "/private/exact-checkout",
      worktreeRoot: "/private/exact-checkout/.worktrees/d6a1",
      verified: true,
    },
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 4,
    createdAt: "2026-07-21T10:00:00.000Z",
    updatedAt: "2026-07-21T10:00:00.000Z",
    ...overrides,
  });

/**
 * A full-access checkout thread whose provider turns can be inspected: the fake
 * turn port records exactly what the host decided to send, so a test can say
 * what the provider saw and what the journal kept, separately.
 */
function providerTurnFixture(
  options: Partial<
    Pick<
      CodeOperationServiceOptions,
      | "admitPrompt"
      | "prepareWorktree"
      | "inspectMovedTurn"
      | "resolveSideChatReturns"
      | "resolveThreadMentionContext"
      | "resolveProfileSkills"
      | "resolveSelectedExtensions"
      | "pinnedExtensionIds"
      | "attachments"
      | "supportsAttachments"
      | "runtimeScratch"
      | "describeImages"
      | "git"
      | "modelRule"
      | "projectAccessLimit"
      | "agentRuns"
      | "onSideTaskReportAdmitted"
      | "sideTaskReports"
      | "helperQuestions"
      | "consumeIssueContextFramed"
      | "carryAgentMessages"
      | "confirmAgentMessagesDelivered"
      | "isCoordinatorThread"
      | "coordinatorContext"
      | "coordinatorScopeOriginOf"
      | "coordinatorScopeOriginOfTurn"
      | "threadStrict"
      | "takeProductFeedbackForTurn"
      | "holdsServerThread"
      | "transferServerAttachments"
      | "serverGit"
      | "serverRepositoryTests"
      | "repositoryTests"
      | "evidence"
      | "pullRequests"
      | "pullRequestLinks"
      | "onPullRequestOpened"
      | "projectForgeChoices"
      | "recordReviewContent"
      | "resolvePullRequestLineNotesAuthorship"
      | "projectForge"
      | "unconfirmedSteps"
      | "gitlabMergeRequests"
      | "threadReadOutsideContent"
      | "standingMergeAllowance"
      | "stoppedTurn"
      | "onScopedOperation"
      | "workerRequests"
    >
  > & {
    readonly thread?: ThreadWithCheckout;
    readonly recordEvents?: boolean;
    /** The thread's checkout is a remote root, a folder on another machine. */
    readonly remoteRoot?: boolean;
    /** The thread as the asking window holds it, with its session grants. */
    readonly effectiveThread?: (
      windowId: WindowId,
      thread: ThreadWithCheckout,
    ) => ThreadWithCheckout;
  } = {},
) {
  const {
    thread: threadOverride,
    recordEvents,
    remoteRoot,
    effectiveThread,
    ...serviceOptions
  } = options;
  const activeThread = threadOverride ?? thread();
  const turns = {
    start: vi.fn<CodeOperationServiceOptions["turns"]["start"]>(async (input) => {
      if (input.recordOutsideContent !== undefined && !input.recordOutsideContent()) {
        return {
          state: "failed",
          admission: "refused",
          failure: {
            category: "unavailable",
            message:
              "Could not record outside-content provenance for pull-request line notes. Nothing was sent.",
          },
        };
      }
      return { state: "running" };
    }),
    answerInput: vi.fn(),
    answerApproval: vi.fn(),
    cancel: vi.fn(),
  };
  const frames: CodeOperationEventFrame[] = [];
  const events = {
    replay: vi.fn((input: Parameters<CodeOperationServiceOptions["events"]["replay"]>[0]) => {
      const replay = frames.filter(
        (frame) =>
          String(frame.operationId) === String(input.operationId) &&
          frame.cursor > input.afterCursor,
      );
      return { status: "ok" as const, frames: replay, nextCursor: replay.at(-1)?.cursor ?? 0 };
    }),
    append: vi.fn((input: Parameters<CodeOperationServiceOptions["events"]["append"]>[0]) => {
      if (recordEvents)
        frames.push(
          decodeCodeOperationEventFrame({
            threadId: input.threadId,
            operationId: input.operationId,
            event: input.event,
            cursor: input.expectedCursor + 1,
            occurredAt: "2026-07-21T10:00:00.000Z",
          }),
        );
    }),
    historyForThread: vi.fn(() => ({ status: "ok" as const, frames })),
    summaryForThread: vi.fn(() => ({ status: "ok" as const, frames })),
    replayOperation: vi.fn((operationId: CodeOperationId) => ({
      status: "ok" as const,
      frames: frames.filter((frame) => String(frame.operationId) === String(operationId)),
    })),
  };
  const git = { checkpoint: vi.fn(async () => ({ status: "failed" as const })) };
  const evidence = { put: vi.fn(), read: vi.fn(async () => "does this still hold?") };
  const service = new CodeOperationService({
    coordinatorScopeOriginOfTurn: () => undefined,
    authority: {
      readThread: vi.fn(() => activeThread),
      ...(effectiveThread === undefined ? {} : { effectiveThread }),
      readCheckout: vi.fn((checkoutId: CodeCheckoutId) =>
        decodeCodeCheckoutIdentity({
          id: checkoutId,
          repositoryId:
            activeThread.linkedCheckouts?.find((link) => link.checkoutId === checkoutId)
              ?.repositoryId ?? activeThread.repositoryId,
          availability: "available",
          observedAt: "2026-07-21T10:00:00.000Z",
          ...(remoteRoot === true
            ? { kind: "remote-root", head: { kind: "none" } }
            : {
                kind: "existing-worktree",
                head: { kind: "branch", name: "feature/exact", oid: "b".repeat(40) },
              }),
        }),
      ),
      canAccessProject: vi.fn(async () => true),
      resolveCheckoutRoot: vi.fn(async () => ({
        checkoutRoot: "/private/exact-checkout",
        credentialReferences: [],
      })),
    } as never,
    terminals: {} as never,
    repositoryTests: {} as never,
    git: git as never,
    pullRequests: {} as never,
    reviewFindings: {} as never,
    turns: turns as never,
    evidence: evidence as never,
    events: events as never,
    ...serviceOptions,
  });
  return { service, turns, events, git, evidence };
}

describe("CodeOperationService answering a worker's request", () => {
  const requestId = "50505050-5050-4050-8050-505050505050";
  const command = (named: string = requestId) => ({
    kind: "answer-provider-input" as const,
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    requestId: named as never,
    response: decodeCodeEvidenceReference({
      contentId: "61616161-6161-4161-8161-616161616161",
      digest: "e".repeat(64),
      byteLength: 6,
    }),
  });
  type Requests = NonNullable<CodeOperationServiceOptions["workerRequests"]>;
  const answering = (outcome: Awaited<ReturnType<Requests["answer"]>> = { status: "answered" }) => {
    const answer = vi.fn<Requests["answer"]>(async () => outcome);
    const fixture = providerTurnFixture({
      evidence: { put: vi.fn(), read: vi.fn(async () => "Keep it") } as never,
      workerRequests: {
        names: (threadId, named) => String(threadId) === String(ids.thread) && named === requestId,
        answer,
      },
    });
    return { ...fixture, answer };
  };

  it("sends the person's answer to the worker, not into a turn", async () => {
    const { service, answer, turns } = answering();
    await expect(
      service.execute(ids.window, command(), { initiator: "user" }),
    ).resolves.toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(answer).toHaveBeenCalledExactlyOnceWith({
      windowId: ids.window,
      threadId: ids.thread,
      requestId,
      answer: "Keep it",
    });
    expect(turns.answerInput).not.toHaveBeenCalled();
  });

  it("takes no answer from an agent, or from a device whose access ended meanwhile", async () => {
    const { service, answer, turns } = answering();
    for (const options of [
      { initiator: "agent" as const },
      { initiator: "user" as const, admissionCurrent: () => false },
    ])
      await expect(service.execute(ids.window, command(), options)).resolves.toMatchObject({
        kind: "operation-failed",
        failure: { category: "unauthorized" },
      });
    expect(answer).not.toHaveBeenCalled();
    expect(turns.answerInput).not.toHaveBeenCalled();
  });

  it("says why an answer was not taken, and leaves a turn's own question to its turn", async () => {
    const { service, answer, turns } = answering({
      status: "refused",
      message: "This request is no longer waiting for an answer.",
    });
    await expect(
      service.execute(ids.window, command(), { initiator: "user" }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { message: "This request is no longer waiting for an answer." },
    });
    answer.mockClear();
    turns.answerInput.mockResolvedValue({ state: "running" });
    await expect(
      service.execute(ids.window, command("question-1"), { initiator: "user" }),
    ).resolves.toMatchObject({ kind: "provider-turn-state" });
    expect(answer).not.toHaveBeenCalled();
    expect(turns.answerInput).toHaveBeenCalledOnce();
  });
});

describe("CodeOperationService pull", () => {
  const pullCommand = {
    kind: "pull-git",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    gitOperationId: decodeCodeOperationId("54545454-5454-4545-8545-545454545454"),
    expectedStateToken: "f".repeat(64),
    expectedHeadOid: "a".repeat(40),
  } as const;

  function pullFixture(
    input: {
      readonly executionPolicy?: ThreadWithCheckout["executionPolicy"];
      readonly strict?: boolean;
      readonly approved?: boolean;
      readonly runningTurn?: boolean;
    } = {},
  ) {
    const activeThread = decodeThreadWithCheckout({
      ...thread(),
      executionPolicy: input.executionPolicy ?? "auto-accept-edits",
    });
    const pull = vi.fn(async () => ({ status: "applied" as const, oid: "b".repeat(40) }));
    const validate = vi.fn(async () => input.approved === true);
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: {
        readThread: vi.fn(() => activeThread),
        readCheckout: vi.fn(() =>
          decodeCodeCheckoutIdentity({
            id: ids.checkout,
            repositoryId: activeThread.repositoryId,
            kind: "existing-worktree",
            availability: "available",
            head: { kind: "branch", name: "development", oid: "a".repeat(40) },
            observedAt: "2026-07-21T10:00:00.000Z",
          }),
        ),
        canAccessProject: vi.fn(async () => true),
        approvalContextDigest: vi.fn(async () => "a".repeat(64)),
        resolveCheckoutRoot: vi.fn(async () => ({
          checkoutRoot: "/tmp/repo",
          credentialReferences: [],
        })),
      } as never,
      approvals: { validate },
      threadStrict: () => input.strict ?? true,
      terminals: {} as never,
      repositoryTests: {} as never,
      git: { observe: vi.fn(), pull } as never,
      pullRequests: {} as never,
      reviewFindings: {} as never,
      turns: {
        start: vi.fn(),
        answerInput: vi.fn(),
        answerApproval: vi.fn(),
        cancel: vi.fn(),
        holdsTurn: () => input.runningTurn === true,
        threadsWritingIn: () => [],
        turnRunningIn: () => input.runningTurn === true,
      },
      evidence: { put: vi.fn(), read: vi.fn(async () => "prompt") } as never,
      events: {
        replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
        append: vi.fn(),
      } as never,
    });
    return { service, pull, validate };
  }

  it("pulls on the person's click outside Strict with no card, while a turn runs, on the host's Git", async () => {
    const { service, pull, validate } = pullFixture({ strict: false, runningTurn: true });
    await expect(
      service.execute(ids.window, pullCommand, { initiator: "user" }),
    ).resolves.toMatchObject({
      kind: "git-mutation-state",
      mutation: "pull",
      state: "completed",
      headOid: "b".repeat(40),
    });
    expect(validate).not.toHaveBeenCalled();
    expect(pull).toHaveBeenCalledWith(
      expect.objectContaining({
        checkoutRoot: "/tmp/repo",
        remote: "origin",
        expectedHeadOid: "a".repeat(40),
        expectedStateToken: "f".repeat(64),
        git: "host",
      }),
    );
  });

  it("needs the bound approval under Strict below Full access and then pulls on confined Git", async () => {
    const waiting = pullFixture({ strict: true });
    await expect(
      waiting.service.execute(ids.window, pullCommand, { initiator: "user" }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "waiting", message: "Operation requires approval." },
    });
    expect(waiting.pull).not.toHaveBeenCalled();

    const approved = pullFixture({ strict: true, approved: true });
    await expect(
      approved.service.execute(ids.window, pullCommand, { initiator: "user" }),
    ).resolves.toMatchObject({ kind: "git-mutation-state", mutation: "pull", state: "completed" });
    expect(approved.pull).toHaveBeenCalledWith(expect.objectContaining({ git: "confined" }));
  });

  const folderPull = {
    checkoutId: String(ids.checkout),
    checkoutRoot: "/tmp/repo",
    remote: "origin",
    expectedHeadOid: "a".repeat(40),
    expectedStateToken: "f".repeat(64),
    git: "host" as const,
    timeoutMs: 1_000,
  };

  it("leaves the Project folder for the next fetch while any turn runs in it", async () => {
    const { service, pull } = pullFixture({ runningTurn: true, executionPolicy: "plan" });
    await expect(service.pullProjectFolder(folderPull)).resolves.toEqual({
      status: "turn-running",
    });
    expect(pull).not.toHaveBeenCalled();
  });

  it("takes the person's Pull queue without fetching again, and refuses the person's Pull while it runs", async () => {
    const { service, pull } = pullFixture({ strict: false });
    let finish: (() => void) | undefined;
    pull.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ status: "applied", oid: "b".repeat(40) });
        }),
    );
    const automatic = service.pullProjectFolder(folderPull);
    await Promise.resolve();
    expect(pull).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutId: String(ids.checkout), fetched: true }),
    );
    await expect(
      service.execute(ids.window, pullCommand, { initiator: "user" }),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "conflict" } });
    await expect(service.pullProjectFolder(folderPull)).resolves.toEqual({ status: "busy" });
    finish?.();
    await expect(automatic).resolves.toEqual({ status: "applied" });
  });

  it("refuses a pull an agent sends, and any pull in Plan", async () => {
    const agent = pullFixture({ strict: false });
    await expect(agent.service.execute(ids.window, pullCommand)).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    expect(agent.pull).not.toHaveBeenCalled();

    const plan = pullFixture({ strict: false, executionPolicy: "plan" });
    await expect(
      plan.service.execute(ids.window, pullCommand, { initiator: "user" }),
    ).resolves.toMatchObject({ kind: "operation-failed" });
    expect(plan.pull).not.toHaveBeenCalled();
  });
});

describe("CodeOperationService branch switch", () => {
  const switchCommand = {
    kind: "switch-git-branch",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    gitOperationId: decodeCodeOperationId("53535353-5353-4535-8535-535353535353"),
    branch: "feature/exact",
    expectedStateToken: "f".repeat(64),
    dirty: "refuse",
  } as const;

  function switchFixture(
    input: {
      readonly runningTurn?: boolean;
      readonly remoteRoot?: boolean;
      readonly executionPolicy?: ThreadWithCheckout["executionPolicy"];
      readonly approved?: boolean;
      readonly checkoutObserved?: () => Promise<void>;
      readonly writers?: ReadonlyArray<ThreadWithCheckout>;
    } = {},
  ) {
    const activeThread = decodeThreadWithCheckout({
      ...thread(),
      ...(input.executionPolicy === undefined ? {} : { executionPolicy: input.executionPolicy }),
    });
    const createBranch = vi.fn(async () => ({
      status: "applied" as const,
      oid: "a".repeat(40),
      branch: "feature/new",
    }));
    const push = vi.fn(async () => ({ status: "applied" as const }));
    const switchBranch = vi.fn(async () => ({
      status: "applied" as const,
      oid: "b".repeat(40),
      branch: "feature/exact",
    }));
    const append = vi.fn();
    const replay = vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 }));
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: {
        readThread: vi.fn(() => activeThread),
        readCheckout: vi.fn(() =>
          decodeCodeCheckoutIdentity(
            input.remoteRoot === true
              ? {
                  id: ids.checkout,
                  repositoryId: activeThread.repositoryId,
                  kind: "remote-root",
                  availability: "available",
                  head: { kind: "none" },
                  observedAt: "2026-07-21T10:00:00.000Z",
                }
              : {
                  id: ids.checkout,
                  repositoryId: activeThread.repositoryId,
                  kind: "existing-worktree",
                  availability: "available",
                  head: { kind: "branch", name: "development", oid: "a".repeat(40) },
                  observedAt: "2026-07-21T10:00:00.000Z",
                },
          ),
        ),
        canAccessProject: vi.fn(async () => true),
        approvalContextDigest: vi.fn(async () => "a".repeat(64)),
        resolveCheckoutRoot: vi.fn(async () => ({
          checkoutRoot: "/tmp/repo",
          credentialReferences: [],
        })),
      } as never,
      approvals: { validate: vi.fn(async () => input.approved !== false) },
      ...(input.checkoutObserved === undefined ? {} : { checkoutObserved: input.checkoutObserved }),
      terminals: {} as never,
      repositoryTests: {} as never,
      git: { observe: vi.fn(), switchBranch, createBranch, push } as never,
      pullRequests: {} as never,
      reviewFindings: {} as never,
      turns: {
        start: vi.fn(),
        answerInput: vi.fn(),
        answerApproval: vi.fn(),
        cancel: vi.fn(),
        holdsTurn: () => input.runningTurn === true,
        threadsWritingIn: () => input.writers ?? [],
      },
      evidence: { put: vi.fn(), read: vi.fn(async () => "prompt") } as never,
      events: { replay, append } as never,
    });
    return { service, switchBranch, createBranch, push, append, replay };
  }

  it("lets the person at the window switch and journals the outcome once", async () => {
    const { service, switchBranch, append } = switchFixture();
    await expect(
      service.execute(ids.window, switchCommand, { initiator: "user" }),
    ).resolves.toMatchObject({
      kind: "git-mutation-state",
      mutation: "switch-branch",
      state: "completed",
    });
    expect(switchBranch).toHaveBeenCalledWith({
      checkoutId: ids.checkout,
      checkoutRoot: "/tmp/repo",
      branch: "feature/exact",
      dirty: "refuse",
      expectedStateToken: "f".repeat(64),
      executionPolicy: "full-access",
    });
    expect(append).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({ event: expect.objectContaining({ kind: "operation-result" }) }),
    );
  });

  it("refuses the switch for an agent initiator", async () => {
    const { service, switchBranch, append } = switchFixture();
    await expect(service.execute(ids.window, switchCommand)).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    expect(switchBranch).not.toHaveBeenCalled();
    // The refusal itself is the operation's journaled answer; no switch ran.
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("refuses the switch while a turn runs", async () => {
    const { service, switchBranch } = switchFixture({ runningTurn: true });
    await expect(
      service.execute(ids.window, switchCommand, { initiator: "user" }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "conflict" },
    });
    expect(switchBranch).not.toHaveBeenCalled();
  });

  it("answers a repeated switch from the journal without switching again", async () => {
    const { service, switchBranch, replay } = switchFixture();
    const result = {
      kind: "git-mutation-state",
      operationId: ids.operation,
      gitOperationId: switchCommand.gitOperationId,
      mutation: "switch-branch",
      state: "completed",
    };
    replay.mockReturnValue({
      status: "ok" as const,
      frames: [
        {
          threadId: ids.thread,
          operationId: ids.operation,
          cursor: 1,
          occurredAt: "2026-07-21T10:00:00.000Z",
          event: { kind: "operation-result", result },
        },
      ] as never,
      nextCursor: 1,
    });
    await expect(
      service.execute(ids.window, switchCommand, { initiator: "user" }),
    ).resolves.toMatchObject({ kind: "git-mutation-state", mutation: "switch-branch" });
    expect(switchBranch).not.toHaveBeenCalled();
  });

  it("journals the branch Git reports after the switch, not the one requested", async () => {
    const { service } = switchFixture();
    const result = await service.execute(ids.window, switchCommand, { initiator: "user" });
    expect(result).toMatchObject({
      kind: "git-mutation-state",
      mutation: "switch-branch",
      state: "completed",
      headOid: "b".repeat(40),
      headBranch: "feature/exact",
    });
  });

  it("refuses the switch for a thread on a server", async () => {
    const { service, switchBranch } = switchFixture({ remoteRoot: true });
    await expect(
      service.execute(ids.window, switchCommand, { initiator: "user" }),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unavailable" },
    });
    expect(switchBranch).not.toHaveBeenCalled();
  });

  it("refuses the switch while another thread writes in the same checkout, naming it", async () => {
    const writer = decodeThreadWithCheckout({
      ...thread(),
      id: decodeThreadId("12121212-1212-4212-8212-121212121212"),
      projectId: "66666666-6666-4666-8666-666666666666",
      title: "Rewrite the parser",
    });
    const { service, switchBranch } = switchFixture({ writers: [writer] });
    const result = await service.execute(ids.window, switchCommand, { initiator: "user" });
    expect(result).toMatchObject({
      kind: "operation-failed",
      failure: { category: "conflict" },
    });
    if (result.kind !== "operation-failed") throw new Error("Expected a refusal.");
    expect(result.failure.message).toContain("Rewrite the parser");
    expect(result.failure.message).toContain("switch");
    expect(switchBranch).not.toHaveBeenCalled();
  });

  const createCommand = {
    kind: "create-git-branch",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    gitOperationId: decodeCodeOperationId("55555555-5353-4535-8535-535353535353"),
    branch: "feature/new",
    expectedStateToken: "f".repeat(64),
  } as const;

  it("lets the person make a branch and leaves the thread's checkout recorded on it, as a switch does", async () => {
    const checkoutObserved = vi.fn(async () => undefined);
    const { service, createBranch, append } = switchFixture({ checkoutObserved });
    await expect(
      service.execute(ids.window, createCommand, { initiator: "user" }),
    ).resolves.toMatchObject({
      kind: "git-mutation-state",
      mutation: "create-branch",
      state: "completed",
      headBranch: "feature/new",
    });
    expect(createBranch).toHaveBeenCalledWith({
      checkoutId: ids.checkout,
      checkoutRoot: "/tmp/repo",
      branch: "feature/new",
      expectedStateToken: "f".repeat(64),
      executionPolicy: "full-access",
    });
    expect(checkoutObserved).toHaveBeenCalledWith(ids.checkout, {
      kind: "branch",
      name: "feature/new",
      oid: "a".repeat(40),
    });
    expect(append).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an agent or a device that is not the person", {}, {}, "unauthorized"],
    ["a running turn", { runningTurn: true }, { initiator: "user" }, "conflict"],
    ["a server thread", { remoteRoot: true }, { initiator: "user" }, "unavailable"],
    ["Plan", { executionPolicy: "plan" }, { initiator: "user" }, "unauthorized"],
    [
      "a thread that asks first, without its approval",
      { executionPolicy: "approval-gated", approved: false },
      { initiator: "user" },
      "waiting",
    ],
  ] as const)("makes no branch for %s", async (_who, input, options, category) => {
    const { service, createBranch } = switchFixture(input);
    await expect(service.execute(ids.window, createCommand, options)).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category },
    });
    expect(createBranch).not.toHaveBeenCalled();
  });

  const pushCommand = {
    kind: "push-git",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    gitOperationId: decodeCodeOperationId("56565656-5353-4535-8535-535353535353"),
    remote: "origin",
    localRef: "refs/heads/feature/new",
    remoteRef: "refs/heads/feature/new",
    expectedHeadOid: "a".repeat(40),
    expectedStateToken: "f".repeat(64),
    confirmation: {
      remote: "origin",
      refspec: "refs/heads/feature/new:refs/heads/feature/new",
    },
    authorization: { kind: "full-access" },
  } as const;

  it("pushes the branch the person moved the checkout onto, held by Git to the branch it is on", async () => {
    const { service, push } = switchFixture();
    await expect(
      service.execute(ids.window, pushCommand, { initiator: "user" }),
    ).resolves.toMatchObject({ kind: "git-mutation-state", mutation: "push", state: "completed" });
    // No other worktree is named, so Git refuses unless this checkout is on the branch.
    expect(push).toHaveBeenCalledWith(
      expect.objectContaining({
        localRef: "refs/heads/feature/new",
        expectedHeadOid: "a".repeat(40),
        expectedStateToken: "f".repeat(64),
      }),
    );
    expect(push).toHaveBeenCalledWith(
      expect.not.objectContaining({ namedHead: expect.anything() }),
    );
  });

  it.each([
    ["an agent or a device that is not the person", {}, {}],
    [
      "a push that forces",
      { force: { mode: "with-lease", expectedRemoteOid: "d".repeat(40) } },
      { initiator: "user" },
    ],
    [
      "another remote name than the branch's own",
      {
        remoteRef: "refs/heads/someone-else",
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/feature/new:refs/heads/someone-else",
        },
      },
      { initiator: "user" },
    ],
  ] as const)("still refuses a branch the thread does not own for %s", async (_who, more, who) => {
    const { service, push } = switchFixture();
    await expect(
      service.execute(ids.window, { ...pushCommand, ...more }, who),
    ).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    expect(push).not.toHaveBeenCalled();
  });
});

describe("CodeOperationService terminal readers", () => {
  const second = decodeCodeOperationId("5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a");

  function readerFixture(
    evidenceOverrides: { readonly put?: (content: string) => undefined } = {},
    gates: { readonly access?: Promise<void> } = {},
  ) {
    let observer: ((emission: unknown) => void) | undefined;
    const removeObserver = vi.fn();
    const snapshot = (chunks: ReadonlyArray<string>) => ({
      terminalId: ids.terminal,
      status: "running" as const,
      canRerun: false,
      transcript: { chunks, byteLength: chunks.join("").length, truncated: false, characters: 0 },
    });
    const terminals = {
      launch: vi.fn(async () => snapshot(["boot"])),
      attach: vi.fn(() => snapshot(["boot"])),
      observe: vi.fn((_terminalId: unknown, listener: (emission: unknown) => void) => {
        observer = listener;
        return removeObserver;
      }),
      write: vi.fn(),
      resize: vi.fn(),
      terminate: vi.fn(),
    };
    const events = {
      replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
      append: vi.fn(),
      historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
    };
    const authority = {
      readThread: vi.fn((_threadId: ThreadId): ThreadWithCheckout | undefined => thread()),
      readCheckout: vi.fn((_checkoutId: CodeCheckoutId) =>
        decodeCodeCheckoutIdentity({
          id: ids.checkout,
          repositoryId: `repo_${"8".repeat(64)}`,
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "feature/exact", oid: "b".repeat(40) },
          observedAt: "2026-07-21T10:00:00.000Z",
        }),
      ),
      canAccessProject: vi.fn(async () => {
        await gates.access;
        return true;
      }),
      approvalContextDigest: vi.fn(async () => "a".repeat(64)),
      resolveCheckoutRoot: vi.fn(async () => ({
        checkoutRoot: "/private/exact-checkout",
        workingDirectory: "/private/exact-checkout",
        shell: "/bin/zsh",
        credentialReferences: [],
        environment: {},
      })),
    };
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: authority as never,
      approvals: { validate: vi.fn(async () => true) } as never,
      terminals: terminals as never,
      repositoryTests: {} as never,
      git: {} as never,
      pullRequests: {} as never,
      reviewFindings: {} as never,
      turns: {} as never,
      evidence: {
        put: vi.fn(
          (content: string) =>
            evidenceOverrides.put?.(content) ??
            decodeCodeEvidenceReference({
              contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              digest: "a".repeat(64),
              byteLength: Buffer.byteLength(content),
            }),
        ),
        read: vi.fn(async () => ""),
      } as never,
      events: events as never,
    } as CodeOperationServiceOptions);
    return {
      authority,
      removeObserver,
      emit: (text: string) => observer?.({ text, replace: false, snapshot: snapshot([text]) }),
      events,
      service,
      terminals,
    };
  }

  const scope = { threadId: ids.thread, checkoutId: ids.checkout, terminalId: ids.terminal };

  function outputCursorsFor(
    events: { append: { mock: { calls: ReadonlyArray<ReadonlyArray<any>> } } },
    operationId: string,
  ): ReadonlyArray<number> {
    return events.append.mock.calls
      .map(([entry]) => entry)
      .filter(
        (entry) => entry.operationId === operationId && entry.event.kind === "terminal-output",
      )
      .map((entry) => entry.expectedCursor);
  }

  it("counts a thread's terminal as work from before its checkout resolves until it has exited", async () => {
    let letThrough: () => void = () => undefined;
    const access = new Promise<void>((resolve) => {
      letThrough = resolve;
    });
    let finishLaunch: () => void = () => undefined;
    const launchGate = new Promise<void>((resolve) => {
      finishLaunch = resolve;
    });
    const { service, terminals } = readerFixture({}, { access });
    const baseLaunch = terminals.launch.getMockImplementation();
    terminals.launch.mockImplementation(async () => {
      await launchGate;
      if (baseLaunch !== undefined) return baseLaunch();
      return {
        terminalId: ids.terminal,
        status: "running",
        canRerun: false,
        transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
      };
    });
    expect(service.threadTerminalRunning(String(ids.thread))).toBe(false);
    expect(service.runningTerminalCounts().get(String(ids.thread))).toBeUndefined();
    const starting = service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    // Still resolving the thread's access: no owner exists yet.
    expect(service.threadTerminalRunning(String(ids.thread))).toBe(true);
    expect(service.runningTerminalCounts().get(String(ids.thread))).toBe(1);
    expect(service.threadTerminalRunning("12121212-1212-4212-8212-121212121212")).toBe(false);
    letThrough();
    await vi.waitFor(() => expect(terminals.launch).toHaveBeenCalledTimes(1));
    // Owner is registered while launch is still pending: must still count once, never twice.
    expect(service.runningTerminalCounts().get(String(ids.thread))).toBe(1);
    finishLaunch();
    await starting;
    expect(service.threadTerminalRunning(String(ids.thread))).toBe(true);
    expect(service.runningTerminalCounts().get(String(ids.thread))).toBe(1);
    terminals.attach.mockReturnValue({
      terminalId: ids.terminal,
      status: "exited",
      canRerun: false,
      transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
    } as never);
    expect(service.threadTerminalRunning(String(ids.thread))).toBe(false);
    expect(service.runningTerminalCounts().get(String(ids.thread))).toBeUndefined();
  });

  it("ends a thread's shells in a checkout it left and leaves every other shell running", async () => {
    const { authority, service, terminals } = readerFixture();
    const neighbour = decodeThreadId("12121212-1212-4212-8212-121212121212");
    const worktree = decodeCodeCheckoutId("34343434-3434-4434-8434-343434343434");
    const boundTo = new Map<string, CodeCheckoutId>();
    authority.readThread.mockImplementation((threadId) =>
      decodeThreadWithCheckout({
        ...thread(),
        id: threadId,
        checkoutId: boundTo.get(String(threadId)) ?? ids.checkout,
      }),
    );
    authority.readCheckout.mockImplementation((checkoutId) =>
      decodeCodeCheckoutIdentity({
        id: checkoutId,
        repositoryId: `repo_${"8".repeat(64)}`,
        kind: "existing-worktree",
        availability: "available",
        head: { kind: "branch", name: "feature/exact", oid: "b".repeat(40) },
        observedAt: "2026-07-21T10:00:00.000Z",
      }),
    );
    const start = (
      operationId: string,
      threadId: ThreadId,
      checkoutId: CodeCheckoutId,
      terminalId: string,
    ) =>
      service.execute(ids.window, {
        kind: "start-terminal",
        operationId,
        threadId,
        checkoutId,
        terminalId,
        columns: 80,
        rows: 24,
        credentialRefs: [],
      });
    const leftBehind = ids.terminal;
    const neighbours = "56565656-5656-4565-8565-565656565656";
    const replacement = "57575757-5757-4575-8575-575757575757";
    await start(ids.operation, ids.thread, ids.checkout, leftBehind);
    await start(second, neighbour, ids.checkout, neighbours);
    // The thread moves; its Terminal opens a fresh shell under the new checkout.
    boundTo.set(String(ids.thread), worktree);
    await start("5b5b5b5b-5b5b-4b5b-8b5b-5b5b5b5b5b5b", ids.thread, worktree, replacement);

    await service.endThreadTerminalsIn({ threadId: ids.thread, checkoutId: ids.checkout });

    expect(terminals.terminate.mock.calls).toEqual([[leftBehind]]);
    expect(service.threadTerminalRunning(String(neighbour))).toBe(true);
    expect(service.threadTerminalRunning(String(ids.thread))).toBe(true);
  });

  it("waits for a shell still starting in a checkout the thread left, then ends it", async () => {
    const { service, terminals } = readerFixture();
    let finishLaunch: () => void = () => undefined;
    terminals.launch.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishLaunch = () =>
            resolve({
              terminalId: ids.terminal,
              status: "running" as const,
              canRerun: false,
              transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
            });
        }),
    );
    const starting = service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    await vi.waitFor(() => expect(terminals.launch).toHaveBeenCalledOnce());

    const ending = service.endThreadTerminalsIn({
      threadId: ids.thread,
      checkoutId: ids.checkout,
    });
    await Promise.resolve();
    expect(terminals.terminate).not.toHaveBeenCalled();
    finishLaunch();
    await Promise.all([starting, ending]);

    expect(terminals.terminate).toHaveBeenCalledExactlyOnceWith(ids.terminal);
    // Nothing of the thread holds the folder it left, so its cleanup may go ahead.
    expect(service.threadTerminalRunning(String(ids.thread))).toBe(false);
  });

  it("ends the other shells a thread left behind when one of them cannot stop being followed", async () => {
    const { removeObserver, service, terminals } = readerFixture();
    for (const [operationId, terminalId] of [
      [ids.operation, ids.terminal],
      [second, "56565656-5656-4565-8565-565656565656"],
    ] as const) {
      await service.execute(ids.window, {
        kind: "start-terminal",
        operationId,
        ...scope,
        terminalId,
        columns: 80,
        rows: 24,
        credentialRefs: [],
      });
    }
    removeObserver.mockImplementationOnce(() => {
      throw new Error("the terminal port lost its observer");
    });

    await expect(
      service.endThreadTerminalsIn({ threadId: ids.thread, checkoutId: ids.checkout }),
    ).resolves.toBeUndefined();
    expect(terminals.terminate).toHaveBeenCalledWith("56565656-5656-4565-8565-565656565656");
  });

  it("refuses a shell whose thread moved off its checkout while the start was resolving the folder", async () => {
    const { authority, service, terminals } = readerFixture();
    let releaseRoot: () => void = () => undefined;
    const rootHeld = new Promise<void>((resolve) => {
      releaseRoot = resolve;
    });
    const root = await authority.resolveCheckoutRoot();
    authority.resolveCheckoutRoot.mockImplementation(async () => {
      await rootHeld;
      return root;
    });
    const starting = service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    await vi.waitFor(() => expect(authority.resolveCheckoutRoot).toHaveBeenCalledOnce());
    // The move commits, and finds no shell of the thread to end yet.
    authority.readThread.mockReturnValue(
      decodeThreadWithCheckout({
        ...thread(),
        checkoutId: decodeCodeCheckoutId("34343434-3434-4434-8434-343434343434"),
      }),
    );
    await service.endThreadTerminalsIn({ threadId: ids.thread, checkoutId: ids.checkout });
    releaseRoot();

    await expect(starting).resolves.toMatchObject({ kind: "operation-failed" });
    expect(terminals.launch).not.toHaveBeenCalled();
    expect(service.threadTerminalRunning(String(ids.thread))).toBe(false);
  });

  it("keeps sending a terminal's output to the reader that was already following it", async () => {
    const { emit, events, service } = readerFixture();
    await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    emit("first\n");

    await service.execute(ids.window, {
      kind: "attach-terminal",
      operationId: second,
      ...scope,
    });
    emit("second\n");

    // The first reader is still following its own operation, so the output
    // that arrived after the second surface opened reaches both of them.
    expect(outputCursorsFor(events, ids.operation)).toEqual([1, 2]);
    expect(outputCursorsFor(events, second)).toEqual([1]);
  });
  it("collects readers left behind by surfaces that stopped reading, keeping the ones still on screen", async () => {
    const { emit, events, service } = readerFixture();
    await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });

    // Four more surfaces open the same terminal and walk away without reading.
    const abandoned = [
      "6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a",
      "6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b",
      "6c6c6c6c-6c6c-4c6c-8c6c-6c6c6c6c6c6c",
      "6d6d6d6d-6d6d-4d6d-8d6d-6d6d6d6d6d6d",
    ].map((id) => decodeCodeOperationId(id));
    for (const operationId of abandoned) {
      // The surface that is still on screen keeps reading between each one.
      await service.subscribe(ids.window, ids.thread, ids.operation, 0, 16);
      await service.execute(ids.window, { kind: "attach-terminal", operationId, ...scope });
    }
    emit("still here\n");

    // The reader that kept reading survived; the ones that went quiet did not.
    expect(outputCursorsFor(events, ids.operation)).toEqual([1]);
    expect(outputCursorsFor(events, String(abandoned[0]))).toEqual([]);
    expect(outputCursorsFor(events, String(abandoned[3]))).toEqual([1]);
  });

  it("answers that a shell was never started without writing to the thread's journal", async () => {
    const { events, service } = readerFixture();
    const result = await service.execute(ids.window, {
      kind: "attach-terminal",
      operationId: ids.operation,
      ...scope,
    });
    // A window asks this when a thread opens and again while it stays in
    // front, before any shell exists. The answer is a state the surface can
    // act on. Nothing happened on the thread, so no row moves its activity
    // sequence: a row here sent a thread the person had just read back to
    // Ready for review.
    expect(result).toMatchObject({ kind: "terminal-state", state: "unavailable" });
    expect(events.append).not.toHaveBeenCalled();
  });

  it("waits for a starting shell to finish launching before attaching to it", async () => {
    const { service, terminals } = readerFixture();
    let release!: () => void;
    terminals.launch.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              terminalId: ids.terminal,
              status: "running" as const,
              canRerun: false,
              transcript: {
                chunks: ["boot"],
                byteLength: 4,
                truncated: false,
                characters: 4,
              },
            });
        }),
    );
    const start = service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    await vi.waitFor(() => expect(terminals.launch).toHaveBeenCalledOnce());
    const attach = service.execute(ids.window, {
      kind: "attach-terminal",
      operationId: second,
      ...scope,
    });
    release();
    await expect(start).resolves.toMatchObject({ kind: "terminal-state", state: "running" });
    await expect(attach).resolves.toMatchObject({ kind: "terminal-state", state: "running" });
    expect(terminals.attach).toHaveBeenCalledWith(ids.terminal);
  });

  it("refuses to start a shell whose identifier is already in use", async () => {
    const { service, terminals } = readerFixture();
    await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    const again = await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: second,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    expect(again).toMatchObject({
      kind: "operation-failed",
      failure: { category: "unavailable" },
    });
    expect(terminals.launch).toHaveBeenCalledOnce();
  });

  it("restarts a shell whose settled identifier still lingers in the owner record", async () => {
    const { service, terminals } = readerFixture();
    await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    // The process is already gone but the owner record has not caught up —
    // its exit emission is delayed, or no observer ever armed to deliver it.
    terminals.attach.mockReturnValue({
      terminalId: ids.terminal,
      status: "exited",
      canRerun: true,
      exitCode: 0,
      transcript: { chunks: ["boot"], byteLength: 4, truncated: false, characters: 4 },
    } as never);

    const restarted = await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: second,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    expect(restarted).toMatchObject({ kind: "terminal-state", state: "running" });
    expect(terminals.launch).toHaveBeenCalledTimes(2);
  });

  it("stops a terminal nothing can be journaled to any more", async () => {
    const { emit, events, service, terminals } = readerFixture();
    await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    events.append.mockImplementation(() => {
      throw new Error("journal is unavailable");
    });

    emit("unjournaled\n");

    expect(terminals.terminate).toHaveBeenCalledWith(ids.terminal);
  });
  it("stops a terminal whose output cannot be stored", async () => {
    // Only the streamed output fails to store; the terminal starts normally.
    const { emit, service, terminals } = readerFixture({
      put: (content) => {
        if (content.includes("unstorable")) throw new Error("evidence is unavailable");
        return undefined;
      },
    });
    await service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });

    emit("unstorable\n");

    expect(terminals.terminate).toHaveBeenCalledWith(ids.terminal);
  });
});

describe("CodeOperationService terminal Browser grant", () => {
  const granted = {
    status: "granted",
    grantId: "66666666-6666-4666-8666-666666666666",
    threadId: ids.thread,
    terminalId: ids.terminal,
    issuedAt: "2026-10-13T09:00:00.000Z",
  } as const;
  const references = [
    { environmentName: "OCTANT_BROWSER_MCP_URL", reference: "terminal-browser-grant:g:endpoint" },
    { environmentName: "OCTANT_BROWSER_MCP_TOKEN", reference: "terminal-browser-grant:g:token" },
  ];
  const startWithGrant = {
    kind: "start-terminal",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    terminalId: ids.terminal,
    columns: 80,
    rows: 24,
    credentialRefs: [],
    browserGrant: "on",
  } as const;

  const revokeCommand = {
    kind: "revoke-terminal-browser-grant",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    terminalId: ids.terminal,
  } as const;

  function grantsFixture(opening: unknown) {
    const grants = {
      open: vi.fn(async () => opening),
      abandon: vi.fn(),
      switchOff: vi.fn(),
      terminalClosed: vi.fn(),
      liveGrant: vi.fn((): unknown => undefined),
    };
    return grants;
  }

  function fixture(
    opening: unknown,
    withGrants = true,
    conditions: {
      readonly checkoutAvailability?: "available" | "unavailable";
      readonly canAccess?: boolean;
      readonly launchStatus?: "running" | "exited";
    } = {},
  ) {
    const grants = grantsFixture(opening);
    let listener: ((emission: unknown) => void) | undefined;
    const terminals = {
      launch: vi.fn(async () => ({
        terminalId: ids.terminal,
        status: conditions.launchStatus ?? ("running" as const),
        canRerun: false,
        transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
      })),
      attach: vi.fn(),
      observe: vi.fn((_id: unknown, next: (emission: unknown) => void) => {
        listener = next;
        return vi.fn();
      }),
      write: vi.fn(),
      resize: vi.fn(),
      terminate: vi.fn(),
    };
    const events = {
      replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
      append: vi.fn(),
      historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
    };
    const authority = {
      readThread: vi.fn(() => thread()),
      readCheckout: vi.fn(() =>
        decodeCodeCheckoutIdentity({
          id: ids.checkout,
          repositoryId: `repo_${"8".repeat(64)}`,
          kind: "existing-worktree",
          availability: conditions.checkoutAvailability ?? "available",
          head: { kind: "branch", name: "feature/exact", oid: "b".repeat(40) },
          observedAt: "2026-07-21T10:00:00.000Z",
        }),
      ),
      canAccessProject: vi.fn(async () => conditions.canAccess ?? true),
      approvalContextDigest: vi.fn(async () => "a".repeat(64)),
      resolveCheckoutRoot: vi.fn(async () => ({
        checkoutRoot: "/private/exact-checkout",
        workingDirectory: "/private/exact-checkout",
        shell: "/bin/zsh",
        credentialReferences: [],
        environment: {},
      })),
    };
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: authority as never,
      approvals: { validate: vi.fn(async () => true) } as never,
      terminals: terminals as never,
      ...(withGrants ? { terminalBrowserGrants: grants as never } : {}),
      repositoryTests: {} as never,
      git: {} as never,
      pullRequests: {} as never,
      reviewFindings: {} as never,
      turns: {} as never,
      evidence: {
        put: vi.fn(() =>
          decodeCodeEvidenceReference({
            contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            digest: "a".repeat(64),
            byteLength: 1,
          }),
        ),
        read: vi.fn(async () => ""),
      } as never,
      events: events as never,
    } as CodeOperationServiceOptions);
    return {
      service,
      grants,
      terminals,
      authority,
      exit: () =>
        listener?.({
          text: "",
          replace: false,
          snapshot: {
            terminalId: ids.terminal,
            status: "exited",
            exitCode: 0,
            canRerun: true,
            transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
          },
        }),
    };
  }

  it("starts the person's terminal with the grant's two variables and reports the grant", async () => {
    const { service, grants, terminals } = fixture({
      kind: "granted",
      outcome: granted,
      credentialReferences: references,
    });

    const result = await service.execute(ids.window, startWithGrant, { initiator: "user" });

    expect(grants.open).toHaveBeenCalledWith({
      caller: "local-window",
      windowId: ids.window,
      threadId: ids.thread,
      terminalId: ids.terminal,
    });
    expect(terminals.launch).toHaveBeenCalledWith(
      expect.objectContaining({ credentialReferences: references }),
    );
    expect(result).toMatchObject({
      kind: "terminal-state",
      state: "running",
      browserGrant: granted,
    });
    expect(JSON.stringify(result)).not.toContain("terminal-browser-grant:");
  });

  it("puts the app's launcher only on a terminal started with a grant", async () => {
    const launcher = {
      directory: "/Applications/Octant.app/Contents/Resources/terminal-launcher",
      readRoots: ["/Applications/Octant.app/Contents/Resources/terminal-launcher"],
    };
    const opening = {
      kind: "granted",
      outcome: granted,
      credentialReferences: references,
      launcher,
    };
    const granting = fixture(opening);
    await granting.service.execute(ids.window, startWithGrant, { initiator: "user" });
    expect(granting.terminals.launch).toHaveBeenCalledWith(expect.objectContaining({ launcher }));

    const plain = fixture(opening);
    const { browserGrant: _off, ...withoutGrant } = startWithGrant;
    await plain.service.execute(ids.window, withoutGrant, { initiator: "user" });
    expect(plain.terminals.launch).toHaveBeenCalledWith(
      expect.not.objectContaining({ launcher: expect.anything() }),
    );
  });

  it("starts no terminal when the host refuses the grant, so it never looks as if it has one", async () => {
    const refusal = { status: "refused", reason: "not-local-window" } as const;
    const { service, grants, terminals } = fixture({ kind: "refused", outcome: refusal });

    const result = await service.execute(ids.window, startWithGrant);

    expect(grants.open).toHaveBeenCalledWith(expect.objectContaining({ caller: "remote-device" }));
    expect(terminals.launch).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      kind: "terminal-state",
      state: "unavailable",
      browserGrant: refusal,
    });
  });

  it("refuses a grant on a host that lends no Browser and starts no terminal", async () => {
    const { service, terminals } = fixture(undefined, false);
    const result = await service.execute(ids.window, startWithGrant, { initiator: "user" });
    expect(terminals.launch).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      state: "unavailable",
      browserGrant: { status: "refused", reason: "browser-unavailable" },
    });
  });

  it("asks for no grant when the start does not ask for one", async () => {
    const { service, grants, terminals } = fixture({ kind: "refused", outcome: granted });
    const { browserGrant: _off, ...plain } = startWithGrant;
    await service.execute(ids.window, plain, { initiator: "user" });
    expect(grants.open).not.toHaveBeenCalled();
    expect(terminals.launch).toHaveBeenCalledWith(
      expect.objectContaining({ credentialReferences: [] }),
    );
  });

  it("gives the grant back when the shell fails to start", async () => {
    const { service, grants, terminals } = fixture({
      kind: "granted",
      outcome: granted,
      credentialReferences: references,
    });
    terminals.launch.mockRejectedValueOnce(new Error("no shell"));
    await service.execute(ids.window, startWithGrant, { initiator: "user" });
    expect(grants.abandon).toHaveBeenCalledWith(ids.terminal);
  });

  it("tells the person a Linux host without bubblewrap needs it installed, not that the operation failed", async () => {
    const { service, terminals } = fixture({
      kind: "granted",
      outcome: granted,
      credentialReferences: references,
    });
    let missing: unknown;
    try {
      requireLinuxConfinement("/nonexistent/bwrap");
    } catch (error) {
      missing = error;
    }
    terminals.launch.mockRejectedValueOnce(missing);

    const result = await service.execute(
      ids.window,
      {
        kind: "start-terminal",
        operationId: ids.operation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
        columns: 80,
        rows: 24,
        credentialRefs: [],
      },
      { initiator: "user" },
    );

    expect(result).toMatchObject({
      kind: "operation-failed",
      failure: {
        category: "unavailable",
        message: expect.stringContaining("sudo apt-get install -y bubblewrap"),
      },
    });
    const message = result.kind === "operation-failed" ? result.failure.message : "";
    expect(message).not.toContain("/nonexistent");
    expect(message).not.toBe("Operation failed.");
  });

  it("ends the grant when the terminal it was minted for stops being followed", async () => {
    const { service, grants, exit } = fixture({
      kind: "granted",
      outcome: granted,
      credentialReferences: references,
    });
    await service.execute(ids.window, startWithGrant, { initiator: "user" });
    exit();
    expect(grants.terminalClosed).toHaveBeenCalledWith(ids.terminal);
  });

  it("tells a window that attaches whether the running shell holds a grant", async () => {
    const { service, grants, terminals } = fixture({
      kind: "granted",
      outcome: granted,
      credentialReferences: references,
    });
    await service.execute(ids.window, startWithGrant, { initiator: "user" });
    const running = {
      terminalId: ids.terminal,
      status: "running" as const,
      canRerun: false,
      transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
    };
    terminals.attach.mockReturnValue(running);
    const attach = {
      kind: "attach-terminal",
      operationId: "77777777-7777-4777-8777-777777777777",
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: ids.terminal,
    } as const;

    grants.liveGrant.mockReturnValueOnce(granted);
    await expect(service.execute(ids.window, attach)).resolves.toMatchObject({
      kind: "terminal-state",
      state: "running",
      browserGrant: granted,
    });
    expect(grants.liveGrant).toHaveBeenCalledWith(ids.thread, ids.terminal);

    // Once the grant has ended the same attach says nothing about one.
    const after = await service.execute(ids.window, {
      ...attach,
      operationId: "88888888-8888-4888-8888-888888888888",
    });
    expect(after).toMatchObject({ kind: "terminal-state", state: "running" });
    expect(after).not.toHaveProperty("browserGrant");
  });

  it("switches a live grant off and reports it revoked", async () => {
    const outcome = {
      status: "revoked",
      grantId: granted.grantId,
      threadId: ids.thread,
      terminalId: ids.terminal,
      reason: "switched-off",
      revokedAt: "2026-10-13T09:01:00.000Z",
    } as const;
    const { service, grants, terminals } = fixture(undefined);
    grants.switchOff.mockResolvedValue(outcome);
    terminals.attach.mockReturnValue({
      terminalId: ids.terminal,
      status: "running",
      canRerun: false,
      transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
    });

    const result = await service.execute(ids.window, {
      kind: "revoke-terminal-browser-grant",
      operationId: ids.operation,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: ids.terminal,
    });

    expect(grants.switchOff).toHaveBeenCalledWith({
      windowId: ids.window,
      threadId: ids.thread,
      terminalId: ids.terminal,
    });
    expect(result).toMatchObject({
      kind: "terminal-state",
      state: "running",
      browserGrant: outcome,
    });
  });
  it("switches a grant off after the thread's checkout became unavailable", async () => {
    const outcome = {
      status: "revoked",
      grantId: granted.grantId,
      threadId: ids.thread,
      terminalId: ids.terminal,
      reason: "switched-off",
      revokedAt: "2026-10-13T09:01:00.000Z",
    } as const;
    const { service, grants, authority } = fixture(undefined, true, {
      checkoutAvailability: "unavailable",
    });
    grants.switchOff.mockResolvedValue(outcome);

    const result = await service.execute(ids.window, revokeCommand);

    expect(grants.switchOff).toHaveBeenCalledWith({
      windowId: ids.window,
      threadId: ids.thread,
      terminalId: ids.terminal,
    });
    expect(authority.resolveCheckoutRoot).not.toHaveBeenCalled();
    expect(result).toMatchObject({ kind: "terminal-state", browserGrant: outcome });
  });

  it("still refuses a window that cannot open the thread, and an unknown thread, when switching off", async () => {
    const blocked = fixture(undefined, true, {
      checkoutAvailability: "unavailable",
      canAccess: false,
    });
    expect(await blocked.service.execute(ids.window, revokeCommand)).toMatchObject({
      kind: "operation-failed",
      failure: { category: "unauthorized" },
    });
    expect(blocked.grants.switchOff).not.toHaveBeenCalled();

    const unknown = fixture(undefined);
    unknown.authority.readThread.mockReturnValue(undefined as never);
    expect(await unknown.service.execute(ids.window, revokeCommand)).toMatchObject({
      kind: "operation-failed",
      failure: { category: "invalid" },
    });
    expect(unknown.grants.switchOff).not.toHaveBeenCalled();
  });

  it("ends the grant and does not report it granted when the shell had already exited at launch", async () => {
    const revoked = {
      status: "revoked",
      grantId: granted.grantId,
      threadId: ids.thread,
      terminalId: ids.terminal,
      reason: "terminal-not-started",
      revokedAt: "2026-10-13T09:01:00.000Z",
    } as const;
    const { service, grants } = fixture(
      { kind: "granted", outcome: granted, credentialReferences: references },
      true,
      { launchStatus: "exited" },
    );
    grants.abandon.mockReturnValue(revoked);

    const result = await service.execute(ids.window, startWithGrant, { initiator: "user" });

    expect(grants.abandon).toHaveBeenCalledWith(ids.terminal);
    expect(result).toMatchObject({
      kind: "terminal-state",
      state: "exited",
      browserGrant: revoked,
    });
    expect(JSON.stringify(result)).not.toContain('"granted"');
  });
});

describe("CodeOperationService live terminal output", () => {
  const scope = { threadId: ids.thread, checkoutId: ids.checkout, terminalId: ids.terminal };
  const otherWindow = "99999999-9999-4999-8999-aaaaaaaaaaaa" as WindowId;

  function fakeShell(receiptReady: Promise<void> = Promise.resolve()) {
    let data: (value: string) => void = () => undefined;
    let exit: (event: { exitCode: number }) => void = () => undefined;
    return {
      write: vi.fn(),
      resize: vi.fn(),
      close: vi.fn(async () => undefined),
      onData: vi.fn((listener: (value: string) => void) => {
        data = listener;
        return () => undefined;
      }),
      onExit: vi.fn((listener: (event: { exitCode: number }) => void) => {
        exit = listener;
        return () => undefined;
      }),
      pause: vi.fn(),
      resume: vi.fn(),
      receiptReady,
      print: (value: string) => data(value),
      exit: (exitCode: number) => exit({ exitCode }),
    };
  }

  async function fixture(
    options: {
      readonly canAccessProject?: (windowId: WindowId) => boolean;
      readonly retainProjectAccess?: (
        windowId: WindowId,
      ) => ((projectId: ThreadWithCheckout["projectId"]) => boolean) | undefined;
      /** Hold the launch open until `finishLaunch` is called. */
      readonly deferLaunch?: boolean;
    } = {},
  ) {
    let finishLaunch = () => {};
    const shell = fakeShell(
      options.deferLaunch === true
        ? new Promise<void>((resolve) => {
            finishLaunch = resolve;
          })
        : Promise.resolve(),
    );
    const evidenceTexts: string[] = [];
    const terminals = new TerminalService({
      port: { start: () => shell },
      inheritedEnvironment: {},
      credentials: { resolve: async () => "" },
    });
    let puts = 0;
    const events = {
      replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
      append: vi.fn(),
      historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
    };
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: {
        readThread: vi.fn(() => thread()),
        readCheckout: vi.fn(() =>
          decodeCodeCheckoutIdentity({
            id: ids.checkout,
            repositoryId: `repo_${"8".repeat(64)}`,
            kind: "existing-worktree",
            availability: "available",
            head: { kind: "branch", name: "feature/exact", oid: "b".repeat(40) },
            observedAt: "2026-07-21T10:00:00.000Z",
          }),
        ),
        canAccessProject: vi.fn(
          async (windowId: WindowId) => options.canAccessProject?.(windowId) ?? true,
        ),
        ...(options.retainProjectAccess === undefined
          ? {}
          : { retainProjectAccess: options.retainProjectAccess }),
        approvalContextDigest: vi.fn(async () => "a".repeat(64)),
        resolveCheckoutRoot: vi.fn(async () => ({
          checkoutRoot: "/private/exact-checkout",
          workingDirectory: "/private/exact-checkout",
          shell: "/bin/zsh",
          credentialReferences: [],
          environment: {},
        })),
      } as never,
      approvals: { validate: vi.fn(async () => true) } as never,
      terminals: terminals as never,
      repositoryTests: {} as never,
      git: {} as never,
      pullRequests: {} as never,
      reviewFindings: {} as never,
      turns: {} as never,
      evidence: {
        put: vi.fn((content: string) => {
          puts += 1;
          evidenceTexts.push(content);
          return decodeCodeEvidenceReference({
            contentId: `00000000-0000-4000-8000-${String(puts).padStart(12, "0")}`,
            digest: "a".repeat(64),
            byteLength: Buffer.byteLength(content),
          });
        }),
        read: vi.fn(async () => ""),
      } as never,
      events: events as never,
    } as CodeOperationServiceOptions);
    const launched = service.execute(ids.window, {
      kind: "start-terminal",
      operationId: ids.operation,
      ...scope,
      columns: 80,
      rows: 24,
      credentialRefs: [],
    });
    if (options.deferLaunch !== true) await launched;
    return {
      service,
      shell,
      events,
      evidenceTexts,
      launched,
      finishLaunch: () => finishLaunch(),
      evidencePuts: () => puts,
    };
  }

  /** Collects frames in the background, the way the route's stream does. */
  function follow(frames: AsyncIterable<CodeTerminalLiveFrame>) {
    const received: CodeTerminalLiveFrame[] = [];
    const finished = (async () => {
      for await (const frame of frames) received.push(frame);
    })();
    return { received, finished };
  }

  /** What a window holds after applying frames the way the terminal pane does. */
  function applied(frames: ReadonlyArray<CodeTerminalLiveFrame>): string {
    return frames.reduce((held, frame) => (frame.replace ? frame.text : held + frame.text), "");
  }

  it("refuses a window, a thread, or a terminal that is not the one the shell was started for", async () => {
    const { service } = await fixture();

    await expect(service.watchTerminal(otherWindow, scope)).rejects.toMatchObject({
      category: "unauthorized",
    });
    await expect(
      service.watchTerminal(ids.window, {
        ...scope,
        threadId: decodeThreadId("22222222-2222-4222-8222-222222222223"),
      }),
    ).rejects.toMatchObject({ category: "invalid" });
    await expect(
      service.watchTerminal(ids.window, {
        ...scope,
        terminalId: "55555555-5555-4555-8555-555555555556" as CodeTerminalId,
      }),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("delivers output at frame rate while the store is written no faster than before", async () => {
    vi.useFakeTimers();
    try {
      const flood = async (watched: boolean) => {
        const { service, shell, evidencePuts } = await fixture();
        const live = watched
          ? follow(await service.watchTerminal(ids.window, scope))
          : { received: [], finished: Promise.resolve() };
        for (let ms = 0; ms < 1000; ms += 1) {
          shell.print("x");
          await vi.advanceTimersByTimeAsync(1);
        }
        const received = live.received.length;
        shell.exit(0);
        await vi.advanceTimersByTimeAsync(100);
        await live.finished;
        return { received, puts: evidencePuts() };
      };

      const unwatched = await flood(false);
      const watched = await flood(true);

      // One leading-edge write, then one per 50 ms window, with or without a
      // window reading live: a flooding shell reaches the evidence store's
      // 100,000-entry ceiling no sooner for being watched.
      expect(unwatched.puts).toBeLessThanOrEqual(23);
      expect(watched.puts).toBe(unwatched.puts);
      // Live frames arrive at the 16 ms window, so about three for each write.
      expect(watched.received).toBeGreaterThan(50);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts a window with no offset from where the shell is, and resumes one that has an offset from there", async () => {
    vi.useFakeTimers();
    try {
      const { service, shell } = await fixture();
      shell.print("one\n");
      await vi.advanceTimersByTimeAsync(100);

      const first = new AbortController();
      const live = follow(
        await service.watchTerminal(ids.window, { ...scope, signal: first.signal }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(live.received).toMatchObject([{ text: "one\n", replace: true, state: "running" }]);
      expect(live.received[0]?.live).toBeUndefined();
      const held = live.received[0]!.characters;

      shell.print("two\n");
      await vi.advanceTimersByTimeAsync(20);
      expect(applied(live.received)).toBe("one\ntwo\n");
      expect(live.received[1]?.live).toBe(true);

      // The stream drops; the shell keeps printing.
      first.abort();
      await live.finished;
      const resumedFrom = live.received.at(-1)!.characters;
      shell.print("three\n");
      await vi.advanceTimersByTimeAsync(100);

      const second = new AbortController();
      const resumed = follow(
        await service.watchTerminal(ids.window, {
          ...scope,
          afterCharacters: resumedFrom,
          signal: second.signal,
        }),
      );
      await vi.advanceTimersByTimeAsync(0);
      // Only what the window missed, appended, so it holds the same bytes the
      // journal holds.
      expect(resumed.received).toMatchObject([{ text: "three\n", replace: false }]);
      expect(resumed.received[0]?.live).toBeUndefined();
      expect(held).toBeLessThan(resumedFrom);
      second.abort();
      await resumed.finished;

      // An offset the host does not hold is answered with the current output.
      const stale = new AbortController();
      const behind = follow(
        await service.watchTerminal(ids.window, {
          ...scope,
          afterCharacters: 10_000_000,
          signal: stale.signal,
        }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(behind.received).toMatchObject([{ text: "one\ntwo\nthree\n", replace: true }]);
      stale.abort();
      await behind.finished;
    } finally {
      vi.useRealTimers();
    }
  });

  it("delivers a full 32 KiB clipboard request as live output in a single publish", async () => {
    vi.useFakeTimers();
    try {
      const { service, shell } = await fixture();
      const stream = (await service.watchTerminal(ids.window, scope))[Symbol.asyncIterator]();
      await stream.next();
      const copy = "\u001b]52;c;" + Buffer.alloc(32 * 1024, "x").toString("base64") + "\u001b\\";
      shell.print(copy);
      await vi.advanceTimersByTimeAsync(20);
      const next = await stream.next();
      expect(next.value).toMatchObject({ text: copy, live: true, replace: false });
      await stream.return?.(undefined);
    } finally {
      vi.useRealTimers();
    }
  });

  it("splits a burst of CJK output into frames that stay within the byte bound and add up to what was printed", async () => {
    vi.useFakeTimers();
    try {
      const { service, shell } = await fixture();
      const live = follow(await service.watchTerminal(ids.window, scope));
      await vi.advanceTimersByTimeAsync(0);

      // 40,000 characters is under the publish limit but about 120 KiB encoded.
      const burst = "界".repeat(40_000);
      shell.print(burst);
      await vi.advanceTimersByTimeAsync(20);

      const printed = live.received.filter((frame) => frame.text !== "");
      expect(printed.length).toBe(2);
      for (const frame of printed) {
        expect(frame.live).toBe(true);
        expect(Buffer.byteLength(frame.text, "utf8")).toBeLessThanOrEqual(64 * 1024);
      }
      expect(applied(live.received)).toBe(burst);
      expect(live.received.at(-1)?.characters).toBe(burst.length);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends a reader that falls behind where the shell is now instead of every step it missed", async () => {
    vi.useFakeTimers();
    try {
      const { service, shell } = await fixture();
      const frames = (await service.watchTerminal(ids.window, scope))[Symbol.asyncIterator]();
      const initial = await frames.next();
      expect(initial.value).toMatchObject({ replace: true });

      let printed = "";
      for (let step = 0; step < 20; step += 1) {
        const line = `line ${step}\n`;
        printed += line;
        shell.print(line);
        await vi.advanceTimersByTimeAsync(20);
      }
      shell.print("last\n");
      printed += "last\n";
      await vi.advanceTimersByTimeAsync(20);

      const received: CodeTerminalLiveFrame[] = [initial.value as CodeTerminalLiveFrame];
      for (;;) {
        const next = await frames.next();
        if (next.done === true) break;
        received.push(next.value);
        if (applied(received) === printed) break;
      }
      await frames.return?.(undefined);

      expect(applied(received)).toBe(printed);
      expect(received.length).toBeLessThan(12);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the stream with the shell's exit and with the window's revocation", async () => {
    vi.useFakeTimers();
    try {
      const ended = await fixture();
      const exited = follow(await ended.service.watchTerminal(ids.window, scope));
      await vi.advanceTimersByTimeAsync(0);
      ended.shell.exit(3);
      await vi.advanceTimersByTimeAsync(100);
      await exited.finished;
      expect(exited.received.at(-1)).toMatchObject({ state: "exited", exitCode: 3 });

      const revoked = await fixture();
      const open = follow(await revoked.service.watchTerminal(ids.window, scope));
      await vi.advanceTimersByTimeAsync(0);
      revoked.service.revokeTerminalStreams(ids.window);
      await vi.advanceTimersByTimeAsync(0);
      await open.finished;
      expect(open.received.at(-1)).toMatchObject({ state: "running" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the stream once the window can no longer open the thread's Project", async () => {
    vi.useFakeTimers();
    try {
      let allowed = true;
      const { service, shell } = await fixture({ canAccessProject: () => allowed });
      const live = follow(await service.watchTerminal(ids.window, scope));
      await vi.advanceTimersByTimeAsync(1_100);
      shell.print("while allowed\n");
      await vi.advanceTimersByTimeAsync(20);
      expect(applied(live.received)).toBe("while allowed\n");

      allowed = false;
      await vi.advanceTimersByTimeAsync(1_100);
      await live.finished;
      shell.print("after revocation\n");
      await vi.advanceTimersByTimeAsync(100);
      expect(applied(live.received)).toBe("while allowed\n");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a paired device's stream open past the first recheck, which no request still backs", async () => {
    vi.useFakeTimers();
    try {
      let strict = false;
      const access = new CodeProjectAccess({
        readWorkspace: () => undefined,
        hasActiveCheckoutProject: () => true,
        isWindowLive: () => true,
      });
      const { service, shell } = await fixture({
        canAccessProject: (windowId) =>
          !strict || access.canAccessProject(windowId, thread().projectId),
        retainProjectAccess: (windowId) => access.retain(windowId),
      });
      strict = true;
      const clientLeaves = new AbortController();
      const handler = createCheckoutThreadRouteHandler({
        service: {
          watchTerminal: (windowId: WindowId, input: never) =>
            service.watchTerminal(windowId, input),
        } as never,
        windowAuthorityStore: new WindowAuthorityStore(),
      });
      const dispatch = createAuthenticatedProductDispatch({
        dispatch: (request, context) => access.run(context, () => handler(request)),
      });
      const response = await dispatch({
        principal: {
          kind: "remote-device",
          deviceId: Schema.decodeUnknownSync(DeviceId)(String(ids.window)),
          hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-00000000c002"),
          credentialGeneration: 1,
          origin: "https://octant.example",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: Schema.decodeUnknownSync(RemoteSessionId)(
            "00000000-0000-4000-8000-00000000c003",
          ),
        },
        request: new Request(
          `https://octant.example/api/code/terminals/live?threadId=${ids.thread}&checkoutId=${ids.checkout}&terminalId=${ids.terminal}`,
          { signal: clientLeaves.signal },
        ),
      });
      expect(response?.status).toBe(200);
      const reader = response!.body!.getReader();
      const lines: string[] = [];
      let ended = false;
      const decoder = new TextDecoder();
      const pump = (async () => {
        for (;;) {
          const next = await reader.read();
          if (next.done) {
            ended = true;
            return;
          }
          lines.push(...decoder.decode(next.value).split("\n").filter(Boolean));
        }
      })();

      await vi.advanceTimersByTimeAsync(2_500);
      shell.print("still here\n");
      await vi.advanceTimersByTimeAsync(50);

      expect(ended).toBe(false);
      expect(lines.map((line) => JSON.parse(line).text).join("")).toContain("still here");
      clientLeaves.abort();
      await vi.advanceTimersByTimeAsync(0);
      await reader.cancel();
      await pump;
    } finally {
      vi.useRealTimers();
    }
  });

  it("journals only new output when two surfaces attach together", async () => {
    vi.useFakeTimers();
    try {
      const { service, shell, events, evidenceTexts } = await fixture();
      shell.print("one\n");
      await vi.advanceTimersByTimeAsync(100);
      const outputAppends = () =>
        events.append.mock.calls.filter(([entry]) => entry.event.kind === "terminal-output").length;
      const before = outputAppends();
      const attach = (operationId: string) =>
        service.execute(ids.window, {
          kind: "attach-terminal",
          operationId: decodeCodeOperationId(operationId),
          ...scope,
        });

      await Promise.all([
        attach("6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a"),
        attach("6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b"),
      ]);

      // Both surfaces were handed everything printed so far as their replay,
      // so attaching journals no output at all.
      expect(outputAppends()).toBe(before);
      evidenceTexts.length = 0;
      shell.print("two\n");
      await vi.advanceTimersByTimeAsync(100);
      expect(evidenceTexts).toEqual(["two\n"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps journaling the surface whose live stream is open when older readers are collected", async () => {
    vi.useFakeTimers();
    try {
      const { service, shell, events } = await fixture();
      const live = follow(
        await service.watchTerminal(ids.window, { ...scope, operationId: ids.operation }),
      );
      await vi.advanceTimersByTimeAsync(0);
      for (const id of [
        "6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a",
        "6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b",
        "6c6c6c6c-6c6c-4c6c-8c6c-6c6c6c6c6c6c",
        "6d6d6d6d-6d6d-4d6d-8d6d-6d6d6d6d6d6d",
      ]) {
        await service.execute(ids.window, {
          kind: "attach-terminal",
          operationId: decodeCodeOperationId(id),
          ...scope,
        });
      }
      shell.print("after\n");
      await vi.advanceTimersByTimeAsync(100);

      const journaled = events.append.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.event.kind === "terminal-output")
        .map((entry) => String(entry.operationId));
      expect(journaled).toContain(String(ids.operation));
      service.revokeTerminalStreams(ids.window);
      await live.finished;
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a stream whose window was revoked while the shell was still launching", async () => {
    const { service, finishLaunch, launched } = await fixture({ deferLaunch: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const opening = service.watchTerminal(ids.window, scope);
    await new Promise((resolve) => setTimeout(resolve, 0));

    service.revokeTerminalStreams(ids.window);
    finishLaunch();
    await launched;

    await expect(opening).rejects.toMatchObject({ category: "unauthorized" });
  });

  it("holds each terminal to four live streams and frees one the moment its window is revoked", async () => {
    vi.useFakeTimers();
    try {
      const { service } = await fixture();
      const open = async () => {
        const frames = (await service.watchTerminal(ids.window, scope))[Symbol.asyncIterator]();
        // Taking the first frame leaves the stream stalled at its yield.
        await frames.next();
        return frames;
      };
      const streams = [await open(), await open(), await open(), await open()];
      await expect(service.watchTerminal(ids.window, scope)).rejects.toMatchObject({
        category: "unavailable",
      });

      service.revokeTerminalStreams(ids.window);
      await vi.advanceTimersByTimeAsync(0);

      // No reader had to pull again for the streams to be released.
      await expect(open()).resolves.toBeDefined();
      for (const stream of streams) await stream.return?.(undefined);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("revalidates a returned Side Chat reference at the checkout turn boundary and refuses missing or purged provenance", async () => {
  const sideChatReturns = [
    {
      sidecarThreadId: ids.checkout,
      sourceThreadId: ids.thread,
      sourceMode: "code",
      turnId: ids.operation,
      attemptId: ids.operation,
      answerDigest: "a".repeat(64),
    },
  ];
  const missing = providerTurnFixture();
  expect(
    await missing.service.execute(ids.window, { ...startProviderTurn, sideChatReturns }),
  ).toMatchObject({ kind: "operation-failed", failure: { category: "unavailable" } });
  expect(missing.turns.start).not.toHaveBeenCalled();
  let allowed = true;
  const resolveSideChatReturns = vi.fn(async () => {
    if (!allowed) throw new Error("purged");
    return "Original reply/source digest; editable reference, not approval.";
  });
  const valid = providerTurnFixture({ resolveSideChatReturns });
  expect(
    await valid.service.execute(ids.window, { ...startProviderTurn, sideChatReturns }),
  ).toMatchObject({ kind: "provider-turn-state" });
  expect(resolveSideChatReturns).toHaveBeenCalledWith({
    references: sideChatReturns,
    readerThreadId: String(ids.thread),
    mode: "code",
    windowId: ids.window,
  });
  expect(valid.turns.start.mock.calls[0]![0].context).toContainEqual({
    kind: "user-message",
    text: "Original reply/source digest; editable reference, not approval.",
  });
  allowed = false;
  expect(
    await valid.service.execute(ids.window, {
      ...startProviderTurn,
      operationId: decodeCodeOperationId("49494949-4949-4494-8494-494949494949"),
      sideChatReturns,
    }),
  ).toMatchObject({ kind: "operation-failed", failure: { category: "unavailable" } });
  expect(valid.turns.start).toHaveBeenCalledTimes(1);
});

describe("pull request line notes outside-content marking", () => {
  const pullRequestLineNotesSource = {
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 12,
  } as const;
  const recordedOutsideContent = {
    kind: "recorded" as const,
    taint: { externalContentIngested: true, ingestedSources: ["pull-request-line-notes"] },
  };

  it("notes on another author's pull request are sent marked as outside content", async () => {
    const order: string[] = [];
    const recordReviewContent = vi.fn(() => {
      order.push("mark");
      return recordedOutsideContent;
    });
    const fixture = providerTurnFixture({
      recordReviewContent,
      resolvePullRequestLineNotesAuthorship: async () => ({
        pullRequestAuthor: "outside-contributor",
        viewerLogin: "octocat",
      }),
    });
    fixture.turns.start.mockImplementation(async (input) => {
      if (input.recordOutsideContent !== undefined && !input.recordOutsideContent()) {
        return { state: "failed", admission: "refused" };
      }
      order.push("start");
      return { state: "running" };
    });

    const result = await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      pullRequestLineNotesSource,
    });

    expect(result).toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(recordReviewContent).toHaveBeenCalledTimes(1);
    expect(recordReviewContent).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: ids.thread,
        provenance: { origin: "external-content", sourceLabel: "pull-request-line-notes" },
        correlationId: startProviderTurn.operationId,
        authorized: true,
      }),
    );
    expect(order).toEqual(["mark", "start"]);
  });

  it("line notes from a GitLab merge request are refused before anything is sent", async () => {
    const recordReviewContent = vi.fn(() => recordedOutsideContent);
    const resolvePullRequestLineNotesAuthorship = vi.fn(async () => ({
      pullRequestAuthor: "ada",
      viewerLogin: "ada",
    }));
    const fixture = providerTurnFixture({
      recordReviewContent,
      resolvePullRequestLineNotesAuthorship,
      projectForge: async () => "gitlab",
    });

    const result = await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      pullRequestLineNotesSource,
    });

    expect(result).toMatchObject({
      kind: "operation-failed",
      failure: {
        category: "unsupported",
        message: "Line notes from a GitLab merge request are not available yet. Nothing was sent.",
      },
    });
    expect(resolvePullRequestLineNotesAuthorship).not.toHaveBeenCalled();
    expect(recordReviewContent).not.toHaveBeenCalled();
    expect(fixture.turns.start).not.toHaveBeenCalled();
  });

  it("notes on the person's own pull request are sent as plain person text", async () => {
    const recordReviewContent = vi.fn(() => recordedOutsideContent);
    const fixture = providerTurnFixture({
      recordReviewContent,
      resolvePullRequestLineNotesAuthorship: async () => ({
        pullRequestAuthor: "OctoCat",
        viewerLogin: "octocat",
      }),
    });

    const result = await fixture.service.execute(ids.window, {
      ...startProviderTurn,
      pullRequestLineNotesSource,
    });

    expect(result).toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(recordReviewContent).not.toHaveBeenCalled();
    expect(fixture.turns.start).toHaveBeenCalledTimes(1);
  });

  it("notes when pull request authorship or signed-in user cannot be read are sent marked as outside content", async () => {
    const missingAuthorRecord = vi.fn(() => recordedOutsideContent);
    const missingAuthor = providerTurnFixture({
      recordReviewContent: missingAuthorRecord,
      resolvePullRequestLineNotesAuthorship: async () => ({
        pullRequestAuthor: undefined,
        viewerLogin: "octocat",
      }),
    });
    expect(
      await missingAuthor.service.execute(ids.window, {
        ...startProviderTurn,
        pullRequestLineNotesSource,
      }),
    ).toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(missingAuthorRecord).toHaveBeenCalledTimes(1);

    const missingViewerRecord = vi.fn(() => recordedOutsideContent);
    const missingViewer = providerTurnFixture({
      recordReviewContent: missingViewerRecord,
      resolvePullRequestLineNotesAuthorship: async () => ({
        pullRequestAuthor: "octocat",
        viewerLogin: undefined,
      }),
    });
    expect(
      await missingViewer.service.execute(ids.window, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("4a4a4a4a-4a4a-4a4a-8a4a-4a4a4a4a4a4a"),
        pullRequestLineNotesSource,
      }),
    ).toMatchObject({ kind: "provider-turn-state", state: "running" });
    expect(missingViewerRecord).toHaveBeenCalledTimes(1);

    const refusedMark = providerTurnFixture({
      recordReviewContent: () => ({ kind: "refused" as const, reason: "unauthorized" }),
      resolvePullRequestLineNotesAuthorship: async () => ({
        pullRequestAuthor: "outside-contributor",
        viewerLogin: "octocat",
      }),
    });
    expect(
      await refusedMark.service.execute(ids.window, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("4b4b4b4b-4b4b-4b4b-8b4b-4b4b4b4b4b4b"),
        pullRequestLineNotesSource,
      }),
    ).toMatchObject({ kind: "provider-turn-state", state: "failed" });

    // A start refused by the turn runtime (such as a busy thread) must not
    // permanently taint the thread.
    const busyRecord = vi.fn(() => recordedOutsideContent);
    const busy = providerTurnFixture({
      recordReviewContent: busyRecord,
      resolvePullRequestLineNotesAuthorship: async () => ({
        pullRequestAuthor: "outside-contributor",
        viewerLogin: "octocat",
      }),
    });
    busy.turns.start.mockResolvedValueOnce({ state: "failed" });
    expect(
      await busy.service.execute(ids.window, {
        ...startProviderTurn,
        operationId: decodeCodeOperationId("4c4c4c4c-4c4c-4c4c-8c4c-4c4c4c4c4c4c"),
        pullRequestLineNotesSource,
      }),
    ).toMatchObject({ kind: "provider-turn-state", state: "failed" });
    expect(busyRecord).not.toHaveBeenCalled();
  });
});

describe("CodeOperationService provider terminal", () => {
  function providerFixture(
    options: {
      readonly strict?: boolean;
      readonly thread?: Partial<ThreadWithCheckout>;
    } = {},
  ) {
    const terminals = {
      launch: vi.fn(async (_input: Readonly<Record<string, unknown>>) => ({
        terminalId: ids.terminal,
        status: "running" as const,
        canRerun: false,
        transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
      })),
      attach: vi.fn(),
      observe: vi.fn(() => vi.fn()),
      write: vi.fn(),
      resize: vi.fn(),
      terminate: vi.fn(),
    };
    const providerTerminal = vi.fn(
      (_input: {
        readonly thread: ThreadWithCheckout;
        readonly shell: string;
        readonly strict: boolean;
      }): ProviderTerminalLaunch => ({
        status: "resolved",
        name: "Claude Code",
        command: "exec '/opt/tools/claude'",
        environment: { CLAUDE_CONFIG_DIR: "/Users/person/.octant/claude-work" },
      }),
    );
    const service = new CodeOperationService({
      coordinatorScopeOriginOfTurn: () => undefined,
      authority: {
        readThread: vi.fn(() =>
          decodeThreadWithCheckout({
            ...thread(),
            executionPolicy: "approval-gated",
            ...options.thread,
          }),
        ),
        readCheckout: vi.fn(() =>
          decodeCodeCheckoutIdentity({
            id: ids.checkout,
            repositoryId: `repo_${"8".repeat(64)}`,
            kind: "existing-worktree",
            availability: "available",
            head: { kind: "branch", name: "feature/exact", oid: "b".repeat(40) },
            observedAt: "2026-07-21T10:00:00.000Z",
          }),
        ),
        canAccessProject: vi.fn(async () => true),
        approvalContextDigest: vi.fn(async () => "a".repeat(64)),
        resolveCheckoutRoot: vi.fn(async () => ({
          checkoutRoot: "/private/exact-checkout",
          workingDirectory: "/private/exact-checkout/packages/app",
          shell: "/bin/zsh",
          credentialReferences: [],
          environment: {},
        })),
      } as never,
      // Every approval would pass, so a refusal below is the person-only rule.
      approvals: { validate: vi.fn(async () => true) } as never,
      terminals: terminals as never,
      providerTerminal,
      ...(options.strict === undefined ? {} : { threadStrict: () => options.strict }),
      repositoryTests: {} as never,
      git: {} as never,
      pullRequests: {} as never,
      reviewFindings: {} as never,
      turns: {} as never,
      evidence: {
        put: vi.fn(() =>
          decodeCodeEvidenceReference({
            contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            digest: "a".repeat(64),
            byteLength: 0,
          }),
        ),
        read: vi.fn(async () => ""),
      } as never,
      events: {
        replay: vi.fn(() => ({ status: "ok" as const, frames: [], nextCursor: 0 })),
        append: vi.fn(),
        historyForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
        summaryForThread: vi.fn(() => ({ status: "ok" as const, frames: [] })),
      } as never,
    } as CodeOperationServiceOptions);
    return { providerTerminal, service, terminals };
  }

  const start = {
    kind: "start-terminal",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    terminalId: ids.terminal,
    columns: 100,
    rows: 30,
    credentialRefs: [],
    program: "provider",
  } as const;

  it("opens the thread's provider program with its account environment in the thread's folder, confined like its shell", async () => {
    const { providerTerminal, service, terminals } = providerFixture();
    await expect(service.execute(ids.window, start, { initiator: "user" })).resolves.toMatchObject({
      kind: "terminal-state",
      state: "running",
    });
    // No Strict value reads as Strict, so the program gets the guarded environment.
    expect(providerTerminal).toHaveBeenCalledWith({
      thread: expect.objectContaining({ id: ids.thread }),
      shell: "/bin/zsh",
      strict: true,
      sandboxPolicySelected: false,
    });
    expect(terminals.launch).toHaveBeenCalledWith({
      terminalId: ids.terminal,
      projectId: thread().projectId,
      shell: "/bin/zsh",
      command: "exec '/opt/tools/claude'",
      environment: { CLAUDE_CONFIG_DIR: "/Users/person/.octant/claude-work" },
      cwd: "/private/exact-checkout/packages/app",
      stateScope: `repo_${"8".repeat(64)}`,
      columns: 100,
      rows: 30,
      credentialReferences: [],
      executionPolicy: "approval-gated",
    });
  });

  it("runs the provider terminal unconfined outside Strict, as the thread's turns run, and confined under Strict", async () => {
    const outside = providerFixture({ strict: false });
    await outside.service.execute(ids.window, start, { initiator: "user" });
    expect(outside.terminals.launch).toHaveBeenCalledWith(
      expect.objectContaining({ command: "exec '/opt/tools/claude'", strict: false }),
    );

    // Under Strict the program gets the confinement an ordinary Code terminal
    // has: no Strict value is passed down, which the terminal reads as Strict.
    const strict = providerFixture({ strict: true });
    await strict.service.execute(ids.window, start, { initiator: "user" });
    expect(strict.terminals.launch).toHaveBeenCalledWith(
      expect.objectContaining({ command: "exec '/opt/tools/claude'" }),
    );
    expect(strict.terminals.launch.mock.calls[0]?.[0]).not.toHaveProperty("strict", false);

    // A Full access thread that kept its sandbox keeps it outside Strict too.
    const kept = providerFixture({
      strict: false,
      thread: { executionPolicy: "full-access", fullAccessSandbox: true },
    });
    await kept.service.execute(ids.window, start, { initiator: "user" });
    expect(kept.terminals.launch.mock.calls[0]?.[0]).not.toHaveProperty("strict", false);
  });

  it("never opens a Windows provider terminal unconfined for a thread that kept its sandbox", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      // Its turns are refused on Windows, which has no Octant sandbox to keep;
      // the terminal reads the missing Strict value as Strict and refuses too.
      const kept = providerFixture({
        strict: false,
        thread: { executionPolicy: "full-access", fullAccessSandbox: true },
      });
      await kept.service.execute(ids.window, start, { initiator: "user" });
      expect(kept.terminals.launch.mock.calls[0]?.[0]).not.toHaveProperty("strict");

      const open = providerFixture({ strict: false });
      await open.service.execute(ids.window, start, { initiator: "user" });
      expect(open.terminals.launch).toHaveBeenCalledWith(
        expect.objectContaining({ strict: false }),
      );
    } finally {
      if (platform !== undefined) Object.defineProperty(process, "platform", platform);
    }
  });

  it("refuses to open a provider terminal for an agent even when an approval would pass", async () => {
    const { providerTerminal, service, terminals } = providerFixture();
    await expect(service.execute(ids.window, start, { initiator: "agent" })).resolves.toMatchObject(
      { kind: "operation-failed", failure: { category: "unauthorized" } },
    );
    expect(providerTerminal).not.toHaveBeenCalled();
    expect(terminals.launch).not.toHaveBeenCalled();
  });

  it("refuses an agent's keystrokes to a provider terminal the person opened", async () => {
    const { service, terminals } = providerFixture();
    await service.execute(ids.window, start, { initiator: "user" });
    await expect(
      service.execute(
        ids.window,
        {
          kind: "write-terminal",
          operationId: decodeCodeOperationId("abababab-abab-4bab-8bab-abababababab"),
          threadId: ids.thread,
          checkoutId: ids.checkout,
          terminalId: ids.terminal,
          data: "/help\r",
        },
        { initiator: "agent" },
      ),
    ).resolves.toMatchObject({ kind: "operation-failed", failure: { category: "unauthorized" } });
    expect(terminals.write).not.toHaveBeenCalled();
  });

  it("starts no terminal when the thread's provider has no program to open", async () => {
    const { providerTerminal, service, terminals } = providerFixture();
    providerTerminal.mockReturnValueOnce({
      status: "refused",
      message: "This thread's provider has no command-line program Octant can open.",
    });
    await expect(service.execute(ids.window, start, { initiator: "user" })).resolves.toMatchObject({
      kind: "operation-failed",
      failure: { category: "unavailable" },
    });
    expect(terminals.launch).not.toHaveBeenCalled();
  });
});

describe("CodeOperationService claimed starts", () => {
  const stopOperation = decodeCodeOperationId("57575757-5757-4575-8575-575757575757");
  const startRecords = (fixture: ReturnType<typeof providerTurnFixture>) =>
    fixture.events.append.mock.calls
      .map(([input]) => input)
      .filter((input) => String(input.operationId) === String(startProviderTurn.operationId));
  const startResults = (fixture: ReturnType<typeof providerTurnFixture>) =>
    startRecords(fixture).flatMap((input) =>
      input.event.kind === "operation-result" ? [input.event.result] : [],
    );

  it("a fenced start whose check turns false after the controller took the turn records a refused result, not running, and dispatches nothing", async () => {
    const fixture = providerTurnFixture({ recordEvents: true });
    let current = true;
    fixture.turns.start.mockImplementationOnce(async () => {
      current = false;
      return { state: "running" };
    });

    const result = await fixture.service.execute(ids.window, startProviderTurn, {
      acceptanceCurrent: () => current,
    });

    // The runtime launches only a `running` answer, so a refusal dispatches nothing.
    expect(result).toMatchObject({
      kind: "operation-failed",
      admission: "refused",
      failure: { category: "unauthorized" },
    });
    expect(startResults(fixture)).toEqual([
      expect.objectContaining({ kind: "operation-failed", admission: "refused" }),
    ]);
    expect(startResults(fixture)).not.toContainEqual(
      expect.objectContaining({ kind: "provider-turn-state", state: "running" }),
    );
  });

  it("a Stop that reaches a fenced start after the controller took it on records the stopped start, never running", async () => {
    const fixture = providerTurnFixture({ recordEvents: true });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    fixture.turns.start.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return { state: "running" };
    });
    fixture.turns.cancel.mockResolvedValueOnce({
      state: "interrupted",
      stoppedOperationId: startProviderTurn.operationId,
    });

    const starting = fixture.service.execute(ids.window, startProviderTurn, {
      acceptanceCurrent: () => true,
    });
    await entered.promise;
    await fixture.service.execute(
      ids.window,
      {
        kind: "cancel-provider-turn",
        operationId: stopOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
      },
      { initiator: "user" },
    );
    release.resolve();

    await expect(starting).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "interrupted",
    });
    expect(startRecords(fixture).map((input) => input.event.kind)).toEqual([
      "conversation-turn-started",
      "conversation-turn-stop-requested",
      "operation-result",
    ]);
    expect(startResults(fixture)).toEqual([
      expect.objectContaining({ kind: "provider-turn-state", state: "interrupted" }),
    ]);
  });

  it("a start with no workflow options appends the same records as before", async () => {
    const fixture = providerTurnFixture({ recordEvents: true });

    await expect(fixture.service.execute(ids.window, startProviderTurn)).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "running",
    });
    expect(startRecords(fixture).map((input) => input.event.kind)).toEqual([
      "conversation-turn-started",
      "operation-result",
    ]);
    expect(startResults(fixture)).toEqual([
      expect.objectContaining({ kind: "provider-turn-state", state: "running" }),
    ]);
  });

  it("observeOperation returns a Stop's marker and interrupted result for an operation that never recorded its start", async () => {
    const fixture = providerTurnFixture({ recordEvents: true });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    fixture.git.checkpoint.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return { status: "failed" };
    });
    fixture.turns.cancel.mockResolvedValueOnce({ state: "failed" });

    const starting = fixture.service.execute(ids.window, startProviderTurn, {
      acceptanceCurrent: () => true,
    });
    await entered.promise;
    await fixture.service.execute(
      ids.window,
      {
        kind: "cancel-provider-turn",
        operationId: stopOperation,
        threadId: ids.thread,
        checkoutId: ids.checkout,
      },
      { initiator: "user" },
    );
    release.resolve();
    await starting;

    const observed = fixture.service.observeOperation(String(startProviderTurn.operationId));
    expect(observed).toMatchObject({
      status: "read",
      records: [
        { kind: "stop-requested" },
        { kind: "result", threadId: String(ids.thread), state: "interrupted" },
      ],
      openAsks: [],
    });
    expect(fixture.turns.start).not.toHaveBeenCalled();
  });

  it("observeOperation reports a turn that ended asking the person with its open ask, never as running", () => {
    const fixture = providerTurnFixture({ recordEvents: true });
    const operationId = startProviderTurn.operationId;
    const records = [
      {
        kind: "conversation-turn-started",
        providerInstanceId: thread().providerInstanceId,
        modelId: thread().modelId,
        sessionId: decodeProviderSessionId(startProviderTurn.sessionId),
        prompt: startProviderTurn.prompt,
      },
      {
        kind: "operation-result",
        result: { kind: "provider-turn-state", operationId, state: "running" },
      },
      {
        kind: "input-requested",
        requestId: "question-1",
        prompt: "Which branch?",
        options: [],
      },
      {
        kind: "input-requested",
        requestId: "question-2",
        prompt: "And the base?",
        options: [],
      },
      { kind: "input-settled", ask: "question", requestId: "question-2", resolution: "answered" },
      { kind: "operation-state", state: "waiting" },
    ] as const;
    records.forEach((event, cursor) =>
      fixture.events.append({
        threadId: ids.thread,
        operationId,
        expectedCursor: cursor,
        event: event as never,
      }),
    );

    const observed = fixture.service.observeOperation(String(operationId));

    expect(observed).toMatchObject({
      status: "read",
      records: [
        {
          kind: "started",
          threadId: String(ids.thread),
          sessionId: startProviderTurn.sessionId,
          promptDigest: startProviderTurn.prompt.digest,
        },
        { kind: "result", state: "running" },
        { kind: "state", state: "waiting" },
      ],
      openAsks: [{ ask: "question", requestId: "question-1" }],
    });
    const last = observed.status === "read" ? observed.records.at(-1) : undefined;
    expect(last).not.toHaveProperty("failure");
    expect(fixture.service.observeOperation(String(stopOperation))).toEqual({
      status: "read",
      records: [],
      openAsks: [],
    });
    fixture.events.replayOperation.mockReturnValueOnce({ status: "read-failed" } as never);
    expect(fixture.service.observeOperation(String(operationId))).toEqual({
      status: "read-failed",
    });
  });

  it("observeOperation reads through an event store whose replay reads the store's own journal", async () => {
    const fixture = providerTurnFixture({ recordEvents: true });
    await fixture.service.execute(ids.window, startProviderTurn);
    const replay = fixture.events.replayOperation.getMockImplementation();
    const events = fixture.events;
    // The host's store is a class: its replay works only when called on the store.
    fixture.events.replayOperation.mockImplementation(function (
      this: unknown,
      operationId: CodeOperationId,
    ) {
      if (this !== events || replay === undefined) throw new Error("The store was not bound.");
      return replay(operationId);
    });
    const observed = fixture.service.observeOperation(String(startProviderTurn.operationId));
    expect(observed.status).toBe("read");
    expect(observed.status === "read" ? observed.records.length : 0).toBeGreaterThan(0);
  });

  it("the host's interrupt of a preparing operation leaves no stop marker", async () => {
    const fixture = providerTurnFixture({ recordEvents: true });
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    fixture.git.checkpoint.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return { status: "failed" };
    });

    const starting = fixture.service.execute(ids.window, startProviderTurn, {
      acceptanceCurrent: () => true,
    });
    await entered.promise;
    await expect(
      fixture.service.interruptOperation({
        threadId: ids.thread,
        operationId: startProviderTurn.operationId,
      }),
    ).resolves.toBe("interrupted");
    release.resolve();

    await expect(starting).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "interrupted",
    });
    expect(startRecords(fixture).map((input) => input.event.kind)).toEqual(["operation-result"]);
    expect(startResults(fixture)).toEqual([
      expect.objectContaining({ kind: "provider-turn-state", state: "interrupted" }),
    ]);
    expect(fixture.turns.start).not.toHaveBeenCalled();
    await expect(
      fixture.service.interruptOperation({
        threadId: ids.thread,
        operationId: startProviderTurn.operationId,
      }),
    ).resolves.toBe("ended");
  });

  it("the host's interrupt stops a live turn without naming the person, and finds nothing for an unknown operation", async () => {
    const fixture = providerTurnFixture({ recordEvents: true });
    await fixture.service.execute(ids.window, startProviderTurn, {
      acceptanceCurrent: () => true,
    });
    fixture.turns.cancel.mockResolvedValueOnce({
      state: "interrupted",
      stoppedOperationId: startProviderTurn.operationId,
    });

    await expect(
      fixture.service.interruptOperation({
        threadId: ids.thread,
        operationId: startProviderTurn.operationId,
      }),
    ).resolves.toBe("interrupted");
    expect(fixture.turns.cancel).toHaveBeenCalledWith(
      expect.objectContaining({ turnOperationId: startProviderTurn.operationId }),
    );
    expect(fixture.turns.cancel.mock.calls[0]?.[0]).not.toHaveProperty("stopRequestedBy");
    expect(startRecords(fixture).map((input) => input.event.kind)).not.toContain(
      "conversation-turn-stop-requested",
    );

    fixture.turns.cancel.mockResolvedValueOnce({ state: "failed" });
    await expect(
      fixture.service.interruptOperation({ threadId: ids.thread, operationId: stopOperation }),
    ).resolves.toBe("not-found");
  });

  it("a claimed start whose extensions stopped being effective is refused after its refusal is recorded", async () => {
    const order: string[] = [];
    const resolveSelectedExtensions = vi.fn(async () => ({
      kind: "resolved" as const,
      context: [{ kind: "instructions" as const, text: "Use the checklist." }],
      stillEffective: () => false,
    }));
    const fixture = providerTurnFixture({ recordEvents: true, resolveSelectedExtensions });
    const selected = {
      ...startProviderTurn,
      extensionSelections: [
        {
          kind: "skill" as const,
          skillId: `agents-skills-directory:project:review:sha256:${"a".repeat(64)}`,
          packageDigest: `sha256:${"a".repeat(64)}`,
          catalogEpoch: `sha256:${"b".repeat(64)}`,
          origin: { kind: "draft" as const, reference: "review" },
        },
      ],
    };

    const result = await fixture.service.execute(ids.window, selected, {
      acceptanceCurrent: () => true,
      recordAuthorityRefusal: () => order.push("recorded"),
    });
    order.push("answered");

    expect(result).toMatchObject({
      kind: "operation-failed",
      admission: "refused",
      failure: { category: "unauthorized" },
    });
    expect(order).toEqual(["recorded", "answered"]);
    expect(fixture.turns.start).not.toHaveBeenCalled();

    // A start nobody claimed is admitted as before.
    const ordinary = providerTurnFixture({ resolveSelectedExtensions });
    await expect(ordinary.service.execute(ids.window, selected)).resolves.toMatchObject({
      kind: "provider-turn-state",
      state: "running",
    });
  });
});
