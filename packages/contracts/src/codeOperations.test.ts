import { THREAD_COMMAND } from "./threadProtocol";
import {
  decodeCodeBranchConflictQuery,
  decodeCodeBranchConflicts,
  decodeCodeBranchPreview,
  decodeCodeBranchPreviewQuery,
} from "./codeBranchPreview";
import { describe, expect, it } from "vitest";
import {
  CODE_OPERATION_COMMAND_KINDS,
  decodeCodeConversationPage,
  decodeCheckoutTurnReviewPreview,
  decodeCodeConversationWindow,
  decodeCheckoutConversationTurnSteps,
  decodeCheckoutConversationTurnStepsRequest,
  decodeCodeConversationWindowRequest,
  MAX_CHECKOUT_TURN_STEPS_PAGE_SIZE,
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  MAX_CHECKOUT_TURN_CHANGED_PATHS,
  decodeCodeOperationCommand,
  decodeCodeEvidenceBatchRequest,
  decodeCodeOperationApprovalReceipt,
  decodeCodeOperationApprovalRequest,
  decodeCodeOperationResult,
  decodeCodeRepositoryTestStatus,
  decodeCodeReviewFinding,
  decodeCodeReviewTarget,
  decodeCodeReviewFindingReferences,
  decodeCodeReviewFindingUpdated,
  decodeCheckoutThreadOperationalMetadata,
  decodeCheckoutThreadOperationalMetadataView,
  decodeCodeBoardStatus,
  decodeCodeBoardStatusReason,
  decodeCodeBoardQuery,
  decodeCodeBoardCard,
  decodeCodeBoardView,
  decodeCodeFileOpenResultEnvelope,
  decodeCodeFollowUpCommand,
  decodeCheckoutThreadFollowUp,
  decodeCheckoutThreadFollowUpUpdated,
  decodePersistedCheckoutThreadFollowUpUpdated,
  decodeCheckoutThreadFollowUpView,
  decodeCodeTerminalInspection,
  decodeCodeTerminalInspectionRequest,
  decodeCodeTerminalLiveFrame,
  decodeCodeTerminalLiveRequest,
  MAX_CODE_EVIDENCE_BATCH_ITEMS,
  MAX_CODE_TERMINAL_LIVE_FRAME_BYTES,
} from "./codeOperations";
import {
  decodeCodeOperationEventFrame,
  decodeCodeOperationStreamFrame,
} from "./codeOperationEvents";
import { MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS } from "./canvasContext";
import { MAX_THREAD_MENTIONS_PER_TURN } from "./threadMentionIdentity";
import { MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS } from "./threadMessageQueue";

const ids = {
  operation: "10000000-0000-4000-8000-000000000001",
  resourceOperation: "10000000-0000-4000-8000-000000000002",
  thread: "20000000-0000-4000-8000-000000000001",
  checkout: "30000000-0000-4000-8000-000000000001",
  terminal: "40000000-0000-4000-8000-000000000001",
  testRun: "50000000-0000-4000-8000-000000000001",
  git: "60000000-0000-4000-8000-000000000001",
  finding: "70000000-0000-4000-8000-000000000001",
  content: "80000000-0000-4000-8000-000000000001",
  providerInstance: "90000000-0000-4000-8000-000000000001",
  providerSession: "a0000000-0000-4000-8000-000000000001",
  definition: "b0000000-0000-4000-8000-000000000001",
  approval: "c0000000-0000-4000-8000-000000000001",
  scaffoldRun: "d0000000-0000-4000-8000-000000000001",
} as const;

const scope = {
  operationId: ids.operation,
  threadId: ids.thread,
  checkoutId: ids.checkout,
} as const;

const definition = {
  id: ids.definition,
  name: "Unit tests",
  source: {
    kind: "package-script",
    packagePath: "package.json",
    packageManager: "bun",
    script: "test:unit",
  },
  argv: ["bun", "run", "test:unit"],
  cwd: ".",
  environmentRefs: ["TEST_DATABASE_URL"],
  timeoutMs: 60_000,
  artifactPaths: [],
} as const;

describe("Code operation contracts", () => {
  const observe = { ...scope, kind: "observe-git", gitOperationId: ids.git, maxDiffBytes: 262_144 };

  it("accepts an observe-git that names one or two paths for its diff", () => {
    for (const diffPaths of [["*.ts"], ["old name", "src/new.ts"]]) {
      const command = { ...observe, diffPaths };
      expect(decodeCodeOperationCommand(command)).toEqual(command);
    }
  });

  it("refuses empty, duplicate, excessive or invalid observe-git diff paths", () => {
    for (const diffPaths of [
      [],
      ["a", "a"],
      ["a", "b", "c"],
      ["a", "../x"],
      ["/x"],
      ["."],
      [""],
      ["x\\y"],
      ["a\0b"],
      ["e\u0301"],
    ]) {
      expect(() => decodeCodeOperationCommand({ ...observe, diffPaths })).toThrow();
    }
  });

  it("accepts an exact review head and base only when drafting a pull request", () => {
    const reviewedPullRequest = {
      headBranch: "feature/upper",
      baseBranch: "feature/lower",
      headSha: "a".repeat(40),
    };
    const command = {
      ...scope,
      kind: "draft-git-text",
      purpose: "pull-request",
      reviewedPullRequest,
    };
    expect(decodeCodeOperationCommand(command)).toEqual(command);
    expect(() => decodeCodeOperationCommand({ ...command, purpose: "commit-message" })).toThrow();
    for (const invalid of [{ headSha: "HEAD" }, { baseBranch: "main~1" }, { headBranch: "a...b" }])
      expect(() =>
        decodeCodeOperationCommand({
          ...command,
          reviewedPullRequest: { ...reviewedPullRequest, ...invalid },
        }),
      ).toThrow();
  });

  it.each(["stale-state", "unlisted-path", "untracked-path"] as const)(
    "preserves a discard refusal for %s through the result contract",
    (reason) => {
      const result = {
        kind: "git-mutation-state",
        operationId: ids.operation,
        gitOperationId: ids.git,
        mutation: "discard",
        state: "rejected",
        reason,
      };
      expect(decodeCodeOperationResult(result)).toEqual(result);
    },
  );

  it("keeps evidence batches below the authenticated remote response budget", () => {
    expect(MAX_CODE_EVIDENCE_BATCH_ITEMS).toBe(64);
    expect(() =>
      decodeCodeEvidenceBatchRequest({
        threadId: ids.thread,
        items: Array.from({ length: 65 }, () => ({
          operationId: ids.operation,
          contentId: ids.content,
        })),
      }),
    ).toThrow();
  });

  it("strictly decodes a non-mutating terminal inspection request and result", () => {
    const request = {
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: ids.terminal,
    } as const;
    expect(decodeCodeTerminalInspectionRequest(request)).toEqual(request);
    expect(decodeCodeTerminalInspection({ terminalId: ids.terminal, state: "running" })).toEqual({
      terminalId: ids.terminal,
      state: "running",
    });
    expect(() =>
      decodeCodeTerminalInspectionRequest({ ...request, operationId: ids.operation }),
    ).toThrow();
    expect(() =>
      decodeCodeTerminalInspection({ terminalId: ids.terminal, state: "missing" }),
    ).toThrow();
  });

  it("strictly decodes a live terminal request and frame, and refuses an unbounded frame", () => {
    const request = {
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: ids.terminal,
      afterCharacters: 12,
    } as const;
    expect(decodeCodeTerminalLiveRequest(request)).toEqual(request);
    expect(decodeCodeTerminalLiveRequest({ ...request, operationId: ids.operation })).toEqual({
      ...request,
      operationId: ids.operation,
    });
    expect(() => decodeCodeTerminalLiveRequest({ ...request, operationId: "x" })).toThrow();
    expect(() => decodeCodeTerminalLiveRequest({ ...request, afterCharacters: -1 })).toThrow();
    expect(() => decodeCodeTerminalLiveRequest({ ...request, windowId: ids.operation })).toThrow();

    const frame = {
      terminalId: ids.terminal,
      text: "ok\n",
      replace: false,
      characters: 15,
      state: "exited",
      exitCode: 0,
    } as const;
    expect(decodeCodeTerminalLiveFrame(frame)).toEqual(frame);
    const live = { ...frame, state: "running", live: true };
    expect(decodeCodeTerminalLiveFrame(live)).toEqual(live);
    expect(() => decodeCodeTerminalLiveFrame({ ...live, live: "yes" })).toThrow();
    expect(() => decodeCodeTerminalLiveFrame({ ...frame, state: "missing" })).toThrow();
    expect(() =>
      decodeCodeTerminalLiveFrame({
        ...frame,
        text: "x".repeat(MAX_CODE_TERMINAL_LIVE_FRAME_BYTES + 1),
      }),
    ).toThrow();
    // The bound is encoded bytes, not characters: the same number of CJK
    // characters is three times as many bytes, and an emoji is four.
    const cjkAtBound = "界".repeat(Math.floor(MAX_CODE_TERMINAL_LIVE_FRAME_BYTES / 3));
    expect(decodeCodeTerminalLiveFrame({ ...frame, text: cjkAtBound }).text).toBe(cjkAtBound);
    expect(() => decodeCodeTerminalLiveFrame({ ...frame, text: cjkAtBound + "界" })).toThrow();
    expect(() =>
      decodeCodeTerminalLiveFrame({
        ...frame,
        text: "😀".repeat(MAX_CODE_TERMINAL_LIVE_FRAME_BYTES / 4 + 1),
      }),
    ).toThrow();
  });

  it("strictly decodes a host-issued operation approval request and receipt", () => {
    const request = {
      effect: {
        kind: "operation",
        command: {
          kind: "start-terminal",
          ...scope,
          terminalId: ids.terminal,
          columns: 120,
          rows: 40,
          credentialRefs: [],
        },
      },
    } as const;
    expect(decodeCodeOperationApprovalRequest(request)).toEqual(request);
    expect(decodeCodeOperationApprovalReceipt({ approvalId: ids.approval })).toEqual({
      approvalId: ids.approval,
    });
    expect(() => decodeCodeOperationApprovalRequest({ ...request, summary: "spoofed" })).toThrow();
    expect(() =>
      decodeCodeOperationApprovalRequest({
        effect: { kind: "operation", command: { kind: "observe-git", ...scope } },
      }),
    ).toThrow();
  });

  it("decodes a core Apple action as a bounded one-shot approval effect", () => {
    const request = decodeCodeOperationApprovalRequest({
      effect: {
        kind: "apple-action",
        request: {
          actionId: "d0000000-0000-4000-8000-000000000001",
          correlationId: "d0000000-0000-4000-8000-000000000002",
          authority: {
            hostId: "d0000000-0000-4000-8000-000000000003",
            mode: "code",
            projectId: "d0000000-0000-4000-8000-000000000004",
            providerInstanceId: "d0000000-0000-4000-8000-000000000005",
            extension: { kind: "core" },
          },
          threadId: "d0000000-0000-4000-8000-000000000006",
          checkoutId: "d0000000-0000-4000-8000-000000000007",
          kind: "build",
          platform: "ios",
          scheme: "Fixture",
          simulatorId: "d0000000-0000-4000-8000-000000000008",
          projectPath: "Fixture.xcodeproj",
          timeoutMs: 120000,
          approval: {
            kind: "approved",
            approvalId: "d0000000-0000-4000-8000-000000000009",
          },
        },
      },
    });
    expect(request.effect.kind).toBe("apple-action");
  });

  it("decodes a core Android emulator action as a bounded one-shot approval effect", () => {
    const request = decodeCodeOperationApprovalRequest({
      effect: {
        kind: "android-action",
        request: {
          actionId: "d0000000-0000-4000-8000-000000000001",
          correlationId: "d0000000-0000-4000-8000-000000000002",
          authority: {
            hostId: "d0000000-0000-4000-8000-000000000003",
            mode: "code",
            projectId: "d0000000-0000-4000-8000-000000000004",
            providerInstanceId: "d0000000-0000-4000-8000-000000000005",
            extension: { kind: "core" },
          },
          threadId: "d0000000-0000-4000-8000-000000000006",
          checkoutId: "d0000000-0000-4000-8000-000000000007",
          kind: "open-input",
          emulatorId: "Pixel_8_API_34",
          requestedBy: {
            kind: "local-user",
            actorId: "d0000000-0000-4000-8000-000000000008",
          },
          timeoutMs: 30000,
          approval: {
            kind: "approved",
            approvalId: "d0000000-0000-4000-8000-000000000009",
          },
        },
      },
    });
    expect(request.effect.kind).toBe("android-action");
  });

  it("decodes labels, close, reopen, and both force modes as the commands they extend", () => {
    const push = {
      kind: "push-git",
      ...scope,
      gitOperationId: ids.git,
      remote: "origin",
      localRef: "refs/heads/feature/contracts",
      remoteRef: "refs/heads/feature/contracts",
      expectedHeadOid: "b".repeat(40),
      expectedStateToken: "a".repeat(64),
      confirmation: {
        remote: "origin",
        refspec: "refs/heads/feature/contracts:refs/heads/feature/contracts",
      },
      authorization: { kind: "approved", approvalId: ids.approval },
    };
    for (const force of [
      { mode: "with-lease", expectedRemoteOid: "c".repeat(40) },
      { mode: "plain" },
    ]) {
      expect(decodeCodeOperationCommand({ ...push, force })).toMatchObject({ force });
    }
    for (const update of [
      { addLabels: ["bug"], removeLabels: ["wip"] },
      { state: "closed" },
      { state: "open" },
    ]) {
      expect(
        decodeCodeOperationCommand({
          kind: "update-pull-request",
          ...scope,
          ...update,
          authorization: { kind: "full-access" },
        }),
      ).toMatchObject(update);
    }
  });

  it("decodes the complete closed command surface", () => {
    const commands = [
      {
        kind: "start-terminal",
        ...scope,
        terminalId: ids.terminal,
        columns: 120,
        rows: 40,
        credentialRefs: ["GITHUB_TOKEN"],
      },
      { kind: "attach-terminal", ...scope, terminalId: ids.terminal },
      { kind: "write-terminal", ...scope, terminalId: ids.terminal, data: "bun test\n" },
      { kind: "resize-terminal", ...scope, terminalId: ids.terminal, columns: 140, rows: 44 },
      { kind: "stop-terminal", ...scope, terminalId: ids.terminal },
      { kind: "run-repository-test", ...scope, testRunId: ids.testRun, definition },
      { kind: "cancel-repository-test", ...scope, testRunId: ids.testRun },
      {
        kind: "run-scaffold",
        ...scope,
        scaffoldRunId: ids.scaffoldRun,
        scaffoldId: "web-app",
        directoryName: "storefront",
      },
      { kind: "observe-git", ...scope, gitOperationId: ids.git, maxDiffBytes: 262_144 },
      { kind: "review-run", ...scope, gitOperationId: ids.git, maxDiffBytes: 262_144 },
      {
        kind: "merge-run",
        ...scope,
        gitOperationId: ids.git,
        confirmation: {
          branch: "octant/attempt-a",
          baseBranch: "main",
          expectedHeadOid: "b".repeat(40),
        },
        authorization: { kind: "full-access" },
      },
      { kind: "prepare-git-hunks", ...scope, gitOperationId: ids.git, scope: "unstaged" },
      ...(["stage-git-hunks", "unstage-git-hunks", "reverse-git-hunks"] as const).map((kind) => ({
        kind,
        ...scope,
        gitOperationId: ids.git,
        comparisonOperationId: ids.operation,
        selected: ["d".repeat(64)],
      })),
      {
        kind: "stage-git",
        ...scope,
        gitOperationId: ids.git,
        paths: ["src/index.ts"],
        expectedStateToken: "a".repeat(64),
      },
      {
        kind: "commit-git",
        ...scope,
        gitOperationId: ids.git,
        message: "Implement operation contracts",
        stagedSummary: [{ path: "src/index.ts", index: "M", worktree: " " }],
        expectedStateToken: "a".repeat(64),
      },
      {
        kind: "switch-git-branch",
        ...scope,
        gitOperationId: ids.git,
        branch: "feature/another-branch",
        expectedStateToken: "a".repeat(64),
        dirty: "refuse",
      },
      {
        kind: "create-git-branch",
        ...scope,
        gitOperationId: ids.git,
        branch: "feature/new-branch",
        expectedStateToken: "a".repeat(64),
      },
      {
        kind: "pull-git",
        ...scope,
        gitOperationId: ids.git,
        expectedStateToken: "a".repeat(64),
        expectedHeadOid: "b".repeat(40),
      },
      {
        kind: "push-git",
        ...scope,
        gitOperationId: ids.git,
        remote: "origin",
        localRef: "refs/heads/feature/contracts",
        remoteRef: "refs/heads/feature/contracts",
        expectedHeadOid: "b".repeat(40),
        expectedStateToken: "a".repeat(64),
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/feature/contracts:refs/heads/feature/contracts",
        },
        authorization: { kind: "approved", approvalId: ids.approval },
      },
      {
        kind: "create-pull-request",
        ...scope,
        title: "Add operation contracts",
        body: "Strict provider-neutral operation schemas.",
        authorization: { kind: "full-access" },
      },
      {
        kind: "update-pull-request",
        ...scope,
        draft: false,
        authorization: { kind: "full-access" },
      },
      {
        kind: "comment-pull-request",
        ...scope,
        body: "Fixed in the next commit.",
        reviewThreadId: "PRRT_kwDOabc123",
        authorization: { kind: "full-access" },
      },
      {
        kind: "merge-pull-request",
        ...scope,
        method: "squash",
        headSha: "a".repeat(40),
        authorization: { kind: "full-access" },
      },
      { kind: "observe-pull-request", ...scope, maxDiffBytes: 262_144 },
      {
        kind: "create-review-finding",
        ...scope,
        findingId: ids.finding,
        fileId: "d0000000-0000-4000-8000-000000000001",
        path: "src/index.ts",
        fileDigest: "d".repeat(64),
        location: { kind: "selection", startLine: 4, startColumn: 1, endLine: 4, endColumn: 12 },
        severity: "warning",
        summary: "Keep this boundary strict.",
      },
      {
        kind: "update-review-finding",
        ...scope,
        findingId: ids.finding,
        expectedVersion: 1,
        state: "resolved",
      },
      {
        kind: "prepare-review-target",
        ...scope,
        reviewOperationId: ids.operation,
        path: "src/index.ts",
        side: "original",
        line: 4,
      },
      { kind: "observe-turn-review", ...scope, turnOperationId: ids.operation, refresh: false },
      { kind: "list-review-findings", ...scope },
      {
        kind: "prepare-review-correction",
        ...scope,
        findings: [{ findingId: ids.finding, expectedVersion: 1 }],
      },
      {
        kind: "start-provider-turn",
        ...scope,
        sessionId: ids.providerSession,
        prompt: { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 },
      },
      {
        kind: "answer-provider-input",
        ...scope,
        requestId: "question-1",
        response: { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 },
      },
      {
        kind: "answer-provider-approval",
        ...scope,
        approvalId: ids.approval,
        decision: "approved",
      },
      { kind: "cancel-provider-turn", ...scope },
      { kind: "force-stop-provider-turn", ...scope, turnOperationId: ids.operation },
    ] as const;

    expect(commands.map((command) => decodeCodeOperationCommand(command))).toEqual(commands);
    expect(commands.map((command) => command.kind)).toEqual(CODE_OPERATION_COMMAND_KINDS);
  });

  it("refuses a reason on an approval, or one longer than a message may be", () => {
    const answer = (decision: "approved" | "denied", reason: string) => ({
      kind: "answer-provider-approval",
      ...scope,
      approvalId: ids.approval,
      decision,
      reason,
    });
    expect(decodeCodeOperationCommand(answer("denied", "Use the staging bucket."))).toMatchObject({
      reason: "Use the staging bucket.",
    });
    expect(() => decodeCodeOperationCommand(answer("approved", "Go ahead."))).toThrow();
    expect(() => decodeCodeOperationCommand(answer("denied", ""))).toThrow();
    expect(
      decodeCodeOperationCommand(
        answer("denied", "a".repeat(MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS)),
      ),
    ).toMatchObject({ decision: "denied" });
    expect(() =>
      decodeCodeOperationCommand(
        answer("denied", "a".repeat(MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS + 1)),
      ),
    ).toThrow();
  });

  it("keeps an answer for the session only on an allow", () => {
    const answer = (decision: "approved" | "denied") => ({
      kind: "answer-provider-approval",
      ...scope,
      approvalId: ids.approval,
      decision,
      keepForSession: true,
    });
    expect(decodeCodeOperationCommand(answer("approved"))).toMatchObject({ keepForSession: true });
    expect(() => decodeCodeOperationCommand(answer("denied"))).toThrow();
  });

  it("rejects authority escape hatches, secrets, absolute paths, and unbounded payloads", () => {
    const validStage = {
      kind: "stage-git",
      ...scope,
      gitOperationId: ids.git,
      paths: ["src/index.ts"],
      expectedStateToken: "a".repeat(64),
    };
    for (const invalid of [
      { ...validStage, paths: ["/private/repository/secret.ts"] },
      { ...validStage, paths: ["."] },
      { ...validStage, paths: ["--all"] },
      { ...validStage, force: true },
      {
        kind: "replay-code-operation",
        operationId: ids.operation,
        threadId: ids.thread,
        resourceOperationId: ids.resourceOperation,
        afterCursor: 4,
        limit: 100,
      },
      {
        kind: "start-terminal",
        ...scope,
        terminalId: ids.terminal,
        columns: 80,
        rows: 24,
        credentialRefs: [],
        environment: { TOKEN: "secret" },
      },
      {
        kind: "start-provider-turn",
        ...scope,
        providerInstanceId: ids.providerInstance,
        modelId: "provider/model",
        sessionId: ids.providerSession,
        prompt: { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 },
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        driverKind: "codex",
        providerPayload: { token: "secret" },
      },
      {
        kind: "create-pull-request",
        ...scope,
        title: "PR",
        body: "body",
        idempotencyKey: "pr-1",
        authorization: { kind: "full-access" },
        headRemote: "evil",
        headBranch: "evil",
        baseRepository: "other/repo",
        baseBranch: "main",
      },
      {
        kind: "push-git",
        ...scope,
        gitOperationId: ids.git,
        remote: "origin",
        localRef: "refs/heads/feature/contracts",
        remoteRef: "refs/heads/feature/contracts",
        expectedHeadOid: "b".repeat(40),
        expectedStateToken: "a".repeat(64),
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/feature/contracts:refs/heads/feature/contracts",
        },
        force: { mode: "with-lease" },
        authorization: { kind: "approved", approvalId: ids.approval },
      },
      {
        kind: "push-git",
        ...scope,
        gitOperationId: ids.git,
        remote: "origin",
        localRef: "refs/heads/feature/contracts",
        remoteRef: "refs/heads/feature/contracts",
        expectedHeadOid: "b".repeat(40),
        expectedStateToken: "a".repeat(64),
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/feature/contracts:refs/heads/feature/contracts",
        },
        force: { mode: "with-lease", expectedRemoteOid: "--force" },
        authorization: { kind: "approved", approvalId: ids.approval },
      },
      {
        kind: "push-git",
        ...scope,
        gitOperationId: ids.git,
        remote: "origin",
        localRef: "refs/heads/feature/contracts",
        remoteRef: "refs/heads/feature/contracts",
        expectedHeadOid: "b".repeat(40),
        expectedStateToken: "a".repeat(64),
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/feature/contracts:refs/heads/feature/contracts",
        },
        force: { mode: "plain", expectedRemoteOid: "c".repeat(40) },
        authorization: { kind: "approved", approvalId: ids.approval },
      },
      {
        kind: "push-git",
        ...scope,
        gitOperationId: ids.git,
        remote: "origin",
        localRef: "refs/heads/feature/contracts",
        remoteRef: "refs/heads/feature/contracts",
        expectedHeadOid: "b".repeat(40),
        expectedStateToken: "a".repeat(64),
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/feature/contracts:refs/heads/feature/contracts",
        },
        force: { mode: "mirror" },
        authorization: { kind: "approved", approvalId: ids.approval },
      },
      // The Project's own-branch choice covers a push with a lease and nothing else.
      ...[
        { authorization: { kind: "standing", allowedBy: "project" } },
        {
          force: { mode: "plain" },
          authorization: { kind: "standing", allowedBy: "project" },
        },
        {
          force: { mode: "with-lease", expectedRemoteOid: "c".repeat(40) },
          authorization: { kind: "standing", allowedBy: "routine" },
        },
      ].map((claim) => ({
        kind: "push-git",
        ...scope,
        gitOperationId: ids.git,
        remote: "origin",
        localRef: "refs/heads/feature/contracts",
        remoteRef: "refs/heads/feature/contracts",
        expectedHeadOid: "b".repeat(40),
        expectedStateToken: "a".repeat(64),
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/feature/contracts:refs/heads/feature/contracts",
        },
        ...claim,
      })),
      { kind: "update-pull-request", ...scope, authorization: { kind: "full-access" } },
      {
        kind: "update-pull-request",
        ...scope,
        addLabels: [],
        authorization: { kind: "full-access" },
      },
      {
        kind: "update-pull-request",
        ...scope,
        addLabels: ["a,b"],
        authorization: { kind: "full-access" },
      },
      {
        kind: "update-pull-request",
        ...scope,
        state: "closed",
        title: "Close and rename",
        authorization: { kind: "full-access" },
      },
      {
        kind: "update-pull-request",
        ...scope,
        state: "deleted",
        authorization: { kind: "full-access" },
      },
      { kind: "comment-pull-request", ...scope, body: "", authorization: { kind: "full-access" } },
      {
        kind: "comment-pull-request",
        ...scope,
        body: "x",
        reviewThreadId: "has spaces",
        authorization: { kind: "full-access" },
      },
      {
        kind: "merge-pull-request",
        ...scope,
        method: "fast-forward",
        headSha: "a".repeat(40),
        authorization: { kind: "full-access" },
      },
      {
        kind: "merge-pull-request",
        ...scope,
        method: "merge",
        headSha: "main",
        authorization: { kind: "full-access" },
      },
      {
        kind: "update-pull-request",
        ...scope,
        number: 12,
        title: "Another pull request",
        authorization: { kind: "full-access" },
      },
      {
        kind: "create-review-finding",
        ...scope,
        findingId: ids.finding,
        fileId: "d0000000-0000-4000-8000-000000000001",
        path: "src/index.ts",
        fileDigest: "d".repeat(64),
        location: { kind: "line", line: 1 },
        severity: "warning",
        summary: "Finding",
        author: {
          kind: "agent",
          providerInstanceId: ids.providerInstance,
          sessionId: "session-1",
        },
        provenance: { kind: "provider", sourceId: ids.operation },
      },
      { kind: "update-review-finding", ...scope, findingId: ids.finding, state: "resolved" },
      { kind: "write-terminal", ...scope, terminalId: ids.terminal, data: "x".repeat(65_537) },
    ])
      expect(() => decodeCodeOperationCommand(invalid)).toThrow();
  });

  it("binds a confirmed move message to a positive first thread version", () => {
    const turn = {
      kind: "start-provider-turn",
      ...scope,
      sessionId: ids.operation,
      typedByPerson: true,
      prompt: { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 },
      expectedFirstTurn: { threadVersion: 1 },
    };
    expect(decodeCodeOperationCommand(turn)).toEqual(turn);
    expect(() =>
      decodeCodeOperationCommand({ ...turn, expectedFirstTurn: { threadVersion: 0 } }),
    ).toThrow();
  });

  it("carries a checkout turn's `#thread` mentions as ids the host resolves itself", () => {
    const turn = {
      kind: "start-provider-turn",
      ...scope,
      sessionId: ids.providerSession,
      prompt: { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 },
    } as const;

    // A `#thread` mention travels as the id of a thread the server re-checks
    // at turn time, never as transcript text the browser resolved.
    expect(decodeCodeOperationCommand({ ...turn, threadMentionIds: [ids.thread] })).toMatchObject({
      threadMentionIds: [ids.thread],
    });

    expect(() =>
      decodeCodeOperationCommand({
        ...turn,
        threadMentionIds: Array.from(
          { length: MAX_THREAD_MENTIONS_PER_TURN + 1 },
          () => ids.thread,
        ),
      }),
    ).toThrow();
  });

  it("carries a checkout turn's `@file` mentions as paths the host re-checks itself", () => {
    const turn = {
      kind: "start-provider-turn",
      ...scope,
      sessionId: ids.providerSession,
      prompt: { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 },
    } as const;

    expect(
      decodeCodeOperationCommand({ ...turn, fileMentionPaths: ["src/index.ts", "../secret"] }),
    ).toMatchObject({
      fileMentionPaths: ["src/index.ts", "../secret"],
    });
  });

  it("carries a turn's requested access posture as an intent the host clamps", () => {
    const turn = {
      kind: "start-provider-turn",
      ...scope,
      sessionId: ids.providerSession,
      prompt: { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 },
    } as const;

    expect(decodeCodeOperationCommand({ ...turn, executionPolicy: "plan" })).toMatchObject({
      executionPolicy: "plan",
    });
    expect(decodeCodeOperationCommand(turn)).not.toHaveProperty("executionPolicy");
    expect(() =>
      decodeCodeOperationCommand({ ...turn, executionPolicy: "unrestricted" }),
    ).toThrow();
  });

  it("decodes typed results without exposing checkout paths or raw process output", () => {
    const observation = {
      kind: "git-observed",
      operationId: ids.operation,
      gitOperationId: ids.git,
      head: { kind: "branch", name: "feature/contracts", oid: "b".repeat(40) },
      stateToken: "a".repeat(64),
      status: [{ path: "src/index.ts", index: "M", worktree: " " }],
      changedPaths: ["src/index.ts"],
      diff: { contentId: ids.content, digest: "d".repeat(64), byteLength: 2048, truncated: false },
      remotes: [
        {
          name: "origin",
          fetch: {
            kind: "network",
            url: "https://github.com/octant/octant.git",
          },
          push: {
            kind: "network",
            url: "ssh://git@github.com/octant/octant.git",
          },
        },
      ],
      upstream: { remote: "origin", mergeRef: "refs/heads/feature/contracts" },
      worktrees: [
        {
          checkoutId: ids.checkout,
          head: { kind: "branch", name: "feature/contracts", oid: "b".repeat(40) },
          state: "active",
        },
      ],
    } as const;

    expect(decodeCodeOperationResult(observation)).toEqual(observation);
    expect(decodeCodeOperationResult({ ...observation, insertions: 12, deletions: 3 })).toEqual({
      ...observation,
      insertions: 12,
      deletions: 3,
    });
    expect(
      decodeCodeOperationResult({
        ...observation,
        remotes: [{ name: "local", fetch: { kind: "local" }, push: { kind: "local" } }],
      }),
    ).toMatchObject({ remotes: [{ name: "local", fetch: { kind: "local" } }] });
    expect(() =>
      decodeCodeOperationResult({ ...observation, insertions: -1, deletions: 0 }),
    ).toThrow();
    expect(() =>
      decodeCodeOperationResult({ ...observation, checkoutRoot: "/private/repository" }),
    ).toThrow();
    expect(() =>
      decodeCodeOperationResult({
        kind: "terminal-state",
        operationId: ids.operation,
        terminalId: ids.terminal,
        state: "running",
        output: "raw output",
      }),
    ).toThrow();
    expect(() =>
      decodeCodeOperationResult({
        ...observation,
        diff: { ...observation.diff, byteLength: 64 * 1024 * 1024 + 1 },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeOperationResult({
        ...observation,
        head: { kind: "branch", name: "x".repeat(256), oid: "b".repeat(40) },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeOperationResult({
        kind: "operation-failed",
        operationId: ids.operation,
        failure: { category: "failed", message: "x".repeat(8_193) },
      }),
    ).toThrow();
  });

  it("replays a created pull request with or without a recorded opener", () => {
    const created = {
      kind: "pull-request-state",
      operationId: ids.operation,
      state: "created",
      number: 7,
      url: "https://github.com/acme/app/pull/7",
      headRepository: "acme/app",
      headBranch: "feature/contracts",
      baseRepository: "acme/app",
      baseBranch: "main",
    };
    expect(decodeCodeOperationResult(created)).toEqual(created);
    for (const openedBy of ["agent", "person"]) {
      const result = { ...created, openedBy };
      expect(decodeCodeOperationResult(result)).toEqual(result);
      expect(() => decodeCodeOperationResult({ ...result, state: "existing" })).toThrow();
    }
  });

  it("a created or existing merge request result says it is GitLab's, and a GitHub one is unchanged", () => {
    const gitlabMergeRequest = {
      kind: "pull-request-state",
      operationId: ids.operation,
      forge: "gitlab",
      number: 7,
      url: "https://gitlab.com/acme/platform/app/-/merge_requests/7",
      headRepository: "acme/platform/app",
      headBranch: "feature/contracts",
      baseRepository: "acme/platform/app",
      baseBranch: "main",
    } as const;
    for (const state of ["created", "existing"] as const) {
      expect(decodeCodeOperationResult({ ...gitlabMergeRequest, state })).toEqual({
        ...gitlabMergeRequest,
        state,
      });
    }
    expect(() => decodeCodeOperationResult({ ...gitlabMergeRequest, state: "merged" })).toThrow();
    expect(() =>
      decodeCodeOperationResult({ ...gitlabMergeRequest, state: "created", forge: "github" }),
    ).toThrow();
  });

  it("enforces state-specific terminal, test, and pull-request results", () => {
    const terminal = {
      kind: "terminal-state",
      operationId: ids.operation,
      terminalId: ids.terminal,
    } as const;
    expect(decodeCodeOperationResult({ ...terminal, state: "running" })).toEqual({
      ...terminal,
      state: "running",
    });
    expect(decodeCodeOperationResult({ ...terminal, state: "exited", exitCode: 0 })).toEqual({
      ...terminal,
      state: "exited",
      exitCode: 0,
    });
    expect(decodeCodeOperationResult({ ...terminal, state: "exited", exitCode: null })).toEqual({
      ...terminal,
      state: "exited",
      exitCode: null,
    });
    expect(() =>
      decodeCodeOperationResult({ ...terminal, state: "running", exitCode: 0 }),
    ).toThrow();
    expect(() => decodeCodeOperationResult({ ...terminal, state: "exited" })).toThrow();

    const test = {
      kind: "repository-test-state",
      operationId: ids.operation,
      testRunId: ids.testRun,
      concerns: [],
    } as const;
    expect(
      decodeCodeOperationResult({ ...test, state: "completed", verdict: "passed" }),
    ).toMatchObject({ state: "completed", verdict: "passed" });
    expect(() => decodeCodeOperationResult({ ...test, state: "completed" })).toThrow();
    expect(() =>
      decodeCodeOperationResult({ ...test, state: "running", verdict: "passed" }),
    ).toThrow();

    // The Tests surface reads this back when it reopens. A thread with no run
    // yet carries no result; the decoder must reject a result that is not a
    // repository-test-state rather than pass it through.
    expect(
      decodeCodeRepositoryTestStatus({
        kind: "code-repository-test-status",
        threadId: ids.thread,
        checkoutId: ids.checkout,
      }),
    ).toEqual({
      kind: "code-repository-test-status",
      threadId: ids.thread,
      checkoutId: ids.checkout,
    });
    expect(
      decodeCodeRepositoryTestStatus({
        kind: "code-repository-test-status",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        result: { ...test, state: "interrupted" },
      }),
    ).toMatchObject({ result: { state: "interrupted" } });
    expect(() =>
      decodeCodeRepositoryTestStatus({
        kind: "code-repository-test-status",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        result: { ...test, state: "interrupted", verdict: "passed" },
      }),
    ).toThrow();

    const pullRequestIdentity = {
      number: 42,
      url: "https://github.com/octant/octant/pull/42",
      headRepository: "octocat/octant",
      headBranch: "feature/contracts",
      baseRepository: "octant/octant",
      baseBranch: "development",
    } as const;
    expect(
      decodeCodeOperationResult({
        kind: "pull-request-state",
        operationId: ids.operation,
        state: "created",
        ...pullRequestIdentity,
      }),
    ).toMatchObject({ state: "created", number: 42 });
    expect(() =>
      decodeCodeOperationResult({
        kind: "pull-request-state",
        operationId: ids.operation,
        state: "created",
      }),
    ).toThrow();
    expect(() =>
      decodeCodeOperationResult({
        kind: "pull-request-state",
        operationId: ids.operation,
        state: "unavailable",
        ...pullRequestIdentity,
      }),
    ).toThrow();

    const evidence = { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 } as const;
    const observedReview = {
      kind: "pull-request-review",
      operationId: ids.operation,
      state: "observed",
      freshness: "stale",
      ambiguous: true,
      staleSections: ["checks", "reviews"],
      number: 182,
      url: "https://github.com/octant/octant/pull/182",
      title: "Deliver Code panes",
      pullRequestState: "open",
      baseRepository: "octant/octant",
      baseBranch: "development",
      headRepository: "octocat",
      headBranch: "feature/delivery",
      author: "octocat",
      matchesDeliveryBranch: true,
      description: evidence,
      diff: evidence,
      commits: [{ oid: "a".repeat(40), messageHeadline: "feat: deliver", author: "octocat" }],
      files: [
        { path: "apps/web/src/checkout/CodePullRequestPane.tsx", additions: 12, deletions: 3 },
      ],
      checks: [{ name: "web tests", state: "pending" }],
      reviews: [{ author: "reviewer", state: "changes-requested", body: "Tighten the guardrail." }],
      comments: [{ author: "octocat", body: "Ready for review." }],
    } as const;
    expect(decodeCodeOperationResult(observedReview)).toMatchObject({
      kind: "pull-request-review",
      state: "observed",
      ambiguous: true,
      staleSections: ["checks", "reviews"],
    });
    expect(
      decodeCodeOperationResult({
        kind: "pull-request-review",
        operationId: ids.operation,
        state: "none",
        freshness: "fresh",
      }),
    ).toMatchObject({ state: "none" });
    expect(() =>
      decodeCodeOperationResult({ ...observedReview, staleSections: ["checks", "checks"] }),
    ).toThrow();
  });

  it("distinguishes a host refusal before launch from an admitted provider failure", () => {
    const refused = {
      kind: "provider-turn-state",
      operationId: ids.operation,
      state: "failed",
      admission: "refused",
      failure: { category: "unauthorized", message: "Admission was revoked." },
    };
    expect(decodeCodeOperationResult(refused)).toEqual(refused);
    expect(() => decodeCodeOperationResult({ ...refused, state: "running" })).toThrow();
    expect(() => decodeCodeOperationResult({ ...refused, admission: "accepted" })).toThrow();
    expect(
      decodeCodeOperationResult({
        kind: "operation-failed",
        operationId: ids.operation,
        admission: "refused",
        failure: refused.failure,
      }),
    ).toMatchObject({ admission: "refused" });
  });

  it("records what fills the window on a usage frame, so a reopened thread shows the same parts", () => {
    const frame = {
      threadId: ids.thread,
      operationId: ids.operation,
      cursor: 5,
      occurredAt: "2026-07-21T12:00:00.000Z",
      event: {
        kind: "usage",
        inputTokens: 10,
        outputTokens: 4,
        contextTokens: 36_000,
        contextBreakdown: {
          parts: [
            { kind: "messages", tokens: 10, accuracy: "provider-reported" },
            { kind: "octant-tools", tokens: 410, accuracy: "conservative-heuristic", count: 5 },
          ],
        },
      },
    } as const;
    expect(decodeCodeOperationEventFrame(frame)).toEqual(frame);
    expect(() =>
      decodeCodeOperationEventFrame({
        ...frame,
        event: { ...frame.event, contextBreakdown: { parts: [{ kind: "messages", tokens: 10 }] } },
      }),
    ).toThrow();
  });

  it("records where the runtime compacts by itself on a usage frame, only as a whole token count", () => {
    const frame = {
      threadId: ids.thread,
      operationId: ids.operation,
      cursor: 5,
      occurredAt: "2026-07-21T12:00:00.000Z",
      event: {
        kind: "usage",
        inputTokens: 10,
        outputTokens: 4,
        contextTokens: 120_000,
        autoCompactThreshold: 167_000,
      },
    } as const;
    expect(decodeCodeOperationEventFrame(frame)).toEqual(frame);
    for (const autoCompactThreshold of [0, 0.835]) {
      expect(() =>
        decodeCodeOperationEventFrame({
          ...frame,
          event: { ...frame.event, autoCompactThreshold },
        }),
      ).toThrow();
    }
  });

  it("uses monotonically increasing resource cursors and opaque evidence in events", () => {
    const frame = {
      threadId: ids.thread,
      operationId: ids.operation,
      cursor: 5,
      occurredAt: "2026-07-21T12:00:00.000Z",
      event: {
        kind: "provider-content",
        channel: "reasoning",
        content: { contentId: ids.content, digest: "d".repeat(64), byteLength: 123 },
      },
    } as const;
    expect(decodeCodeOperationEventFrame(frame)).toEqual(frame);
    expect(decodeCodeOperationStreamFrame({ ...frame, displayText: "Visible reasoning" })).toEqual({
      ...frame,
      displayText: "Visible reasoning",
    });
    expect(() => decodeCodeOperationEventFrame({ ...frame, displayText: "not durable" })).toThrow();
    expect(() => decodeCodeOperationEventFrame({ ...frame, cursor: 0 })).toThrow();
    expect(() =>
      decodeCodeOperationEventFrame({ ...frame, event: { ...frame.event, text: "raw reasoning" } }),
    ).toThrow();
    expect(
      decodeCodeOperationEventFrame({
        ...frame,
        event: { kind: "terminal-output", terminalId: ids.terminal, content: frame.event.content },
      }).event,
    ).toMatchObject({ kind: "terminal-output", replace: false });
    expect(
      decodeCodeOperationEventFrame({
        ...frame,
        event: {
          kind: "terminal-state-changed",
          terminalId: ids.terminal,
          state: "exited",
          exitCode: 0,
        },
      }).event,
    ).toMatchObject({ kind: "terminal-state-changed", state: "exited", exitCode: 0 });
  });

  it("still replays an approval journaled with the retired local-window mark", () => {
    const asked = {
      threadId: ids.thread,
      operationId: ids.operation,
      cursor: 7,
      occurredAt: "2026-10-27T12:00:00.000Z",
      event: {
        kind: "approval-requested",
        approvalId: ids.approval,
        action: "provider-tool",
        summary: "Let this thread use the device?",
      },
    } as const;
    expect(decodeCodeOperationEventFrame(asked)).toEqual(asked);
    const localOnly = { ...asked, event: { ...asked.event, localPersonOnly: true } } as const;
    expect(decodeCodeOperationEventFrame(localOnly)).toEqual(localOnly);
    // The mark is present or absent; it never says "anyone may answer".
    expect(() =>
      decodeCodeOperationEventFrame({
        ...asked,
        event: { ...asked.event, localPersonOnly: false },
      }),
    ).toThrow();
  });

  it("decodes a versioned conversation page without raw provider payloads", () => {
    const prompt = { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 };
    const started = {
      threadId: ids.thread,
      operationId: ids.operation,
      cursor: 1,
      occurredAt: "2026-07-21T12:00:00.000Z",
      event: {
        kind: "conversation-turn-started",
        providerInstanceId: ids.providerInstance,
        modelId: "model-one",
        sessionId: ids.providerSession,
        prompt,
      },
    } as const;
    expect(decodeCodeOperationEventFrame(started)).toEqual(started);
    expect(
      decodeCodeOperationEventFrame({
        ...started,
        event: { ...started.event, executionPolicy: "auto-accept-edits" },
      }).event,
    ).toMatchObject({ executionPolicy: "auto-accept-edits" });

    const page = {
      version: 3,
      threadId: ids.thread,
      turns: [
        {
          operationId: ids.operation,
          providerInstanceId: ids.providerInstance,
          modelId: "model-one",
          sessionId: ids.providerSession,
          prompt,
          assistant: [prompt],
          status: "completed",
          startedAt: "2026-07-21T12:00:00.000Z",
          updatedAt: "2026-07-21T12:01:00.000Z",
        },
      ],
      nextCursor: 81,
      hasMore: false,
    } as const;
    expect(decodeCodeConversationPage(page)).toEqual(page);
    expect(
      decodeCodeConversationPage({ ...page, rewoundAfterSession: true }).rewoundAfterSession,
    ).toBe(true);
    expect(
      decodeCodeConversationPage({
        ...page,
        turns: [{ ...page.turns[0]!, executionPolicy: "plan" }],
      }).turns[0],
    ).toMatchObject({ executionPolicy: "plan" });
    // A cut reply is named on the turn; a turn that was not cut carries nothing.
    expect(
      decodeCodeConversationPage({
        ...page,
        turns: [{ ...page.turns[0]!, assistantTruncated: true }],
      }).turns[0],
    ).toMatchObject({ assistantTruncated: true });
    expect(() =>
      decodeCodeConversationPage({
        ...page,
        turns: [{ ...page.turns[0]!, assistantTruncated: false }],
      }),
    ).toThrow();
    expect(() =>
      decodeCodeConversationPage({ ...page, turns: [{ ...page.turns[0], providerPayload: {} }] }),
    ).toThrow();
    // A page is read at exactly the version this build knows. Version 2 had no
    // turn posture, so accepting one would render a message while dropping the
    // access the turn actually ran under.
    expect(() => decodeCodeConversationPage({ ...page, version: 2 })).toThrow();
    expect(() => decodeCodeConversationPage({ ...page, version: 4 })).toThrow();
  });

  it("decodes a conversation window with its bounds and the usage of the turns before it", () => {
    const window = {
      version: 1,
      threadId: ids.thread,
      turns: [],
      hasEarlier: true,
      hasLater: false,
      earlierUsage: {
        reportedTurns: 2,
        inputTokens: 30,
        outputTokens: 7,
        cacheRead: { measuredTurns: 1, measuredTokens: 5 },
        cacheWrite: { measuredTurns: 0, measuredTokens: 0 },
        costUsd: 0.25,
      },
    } as const;
    expect(decodeCodeConversationWindow(window)).toEqual(window);
    // Thread state on the newest page: the conversation was rewound after its
    // latest session was recorded.
    expect(
      decodeCodeConversationWindow({ ...window, rewoundAfterSession: true }).rewoundAfterSession,
    ).toBe(true);
    expect(() => decodeCodeConversationWindow({ ...window, rewoundAfterSession: false })).toThrow();
    // Every wire struct is strict: an older client refuses a field it does not
    // know, so the window carries no cursor and the forward page no bounds.
    for (const excess of [{ nextCursor: 3 }, { hasMore: true }]) {
      expect(() => decodeCodeConversationWindow({ ...window, ...excess })).toThrow();
    }
    expect(() =>
      decodeCodeConversationWindow({
        ...window,
        earlierUsage: { ...window.earlierUsage, reportedTurns: 0 },
      }),
    ).toThrow();
    expect(() => decodeCodeConversationWindow({ ...window, version: 2 })).toThrow();
  });

  it("bounds a conversation window request to one page and at most one anchor", () => {
    expect(decodeCodeConversationWindowRequest({ limit: 20 })).toEqual({ limit: 20 });
    expect(
      decodeCodeConversationWindowRequest({
        limit: MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
        through: ids.operation,
      }).through,
    ).toBe(ids.operation);
    for (const invalid of [
      { limit: 0 },
      { limit: MAX_CHECKOUT_CONVERSATION_PAGE_SIZE + 1 },
      { limit: 2.5 },
      { limit: 20, before: "not-an-operation" },
      { limit: 20, before: ids.operation, through: ids.operation },
      { limit: 20, after: ids.operation },
    ]) {
      expect(() => decodeCodeConversationWindowRequest(invalid)).toThrow();
    }
  });

  it("bounds one page of a turn's steps and the request for it", () => {
    const step = {
      kind: "tool",
      toolCallId: ids.content,
      toolName: "Read",
      state: "completed",
    } as const;
    expect(
      decodeCheckoutConversationTurnSteps({ steps: [step], nextCursor: 1, truncated: true }),
    ).toEqual({ steps: [step], nextCursor: 1, truncated: true });
    expect(() =>
      decodeCheckoutConversationTurnSteps({
        steps: Array.from({ length: MAX_CHECKOUT_TURN_STEPS_PAGE_SIZE + 1 }, () => step),
        truncated: false,
      }),
    ).toThrow();
    expect(decodeCheckoutConversationTurnStepsRequest({ after: 0, limit: 256 })).toEqual({
      after: 0,
      limit: 256,
    });
    for (const invalid of [
      { after: -1, limit: 10 },
      { after: 0, limit: 0 },
      { after: 0, limit: MAX_CHECKOUT_TURN_STEPS_PAGE_SIZE + 1 },
    ]) {
      expect(() => decodeCheckoutConversationTurnStepsRequest(invalid)).toThrow();
    }
  });

  it("carries what changed while a turn ran as a bounded, relative, honest record", () => {
    const turn = {
      operationId: ids.operation,
      providerInstanceId: ids.providerInstance,
      modelId: "model-one",
      sessionId: ids.providerSession,
      prompt: { contentId: ids.content, digest: "d".repeat(64), byteLength: 42 },
      assistant: [],
      status: "failed",
      startedAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:01:00.000Z",
    } as const;
    const page = { version: 3, threadId: ids.thread, turns: [turn], nextCursor: 1, hasMore: false };
    const changedFiles = {
      files: [
        { path: "src/app.ts", insertions: 12, deletions: 3 },
        { path: "assets/logo.png", insertions: 0, deletions: 0, binary: true },
      ],
      total: 2,
      truncated: false,
    } as const;
    const withRecord = (record: unknown) => ({
      ...page,
      turns: [{ ...turn, changedFiles: record }],
    });

    // A failed turn keeps its record: it may still have changed files.
    expect(decodeCodeConversationPage(withRecord(changedFiles)).turns[0]?.changedFiles).toEqual(
      changedFiles,
    );
    expect(
      decodeCodeOperationEventFrame({
        threadId: ids.thread,
        operationId: ids.operation,
        cursor: 9,
        occurredAt: "2026-07-21T12:01:00.000Z",
        event: { kind: "conversation-turn-changed-files", changedFiles },
      }).event,
    ).toEqual({ kind: "conversation-turn-changed-files", changedFiles });

    const file = changedFiles.files[0];
    expect(() =>
      decodeCodeConversationPage(
        withRecord({ ...changedFiles, files: [{ ...file, deletions: -1 }] }),
      ),
    ).toThrow();
    // A path that leaves the checkout is refused, never normalized.
    expect(() =>
      decodeCodeConversationPage(
        withRecord({ ...changedFiles, files: [{ ...file, path: "../outside.ts" }] }),
      ),
    ).toThrow();
    expect(() =>
      decodeCodeConversationPage(
        withRecord({
          ...changedFiles,
          files: Array.from({ length: MAX_CHECKOUT_TURN_CHANGED_PATHS + 1 }, (_, index) => ({
            ...file,
            path: `src/file-${index}.ts`,
          })),
        }),
      ),
    ).toThrow();
  });

  it("owns the strict durable review-finding entity and journal event", () => {
    const finding = {
      id: ids.finding,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      fileId: "d0000000-0000-4000-8000-000000000001",
      path: "src/index.ts",
      fileDigest: "d".repeat(64),
      location: {
        kind: "selection",
        startLine: 4,
        startColumn: 1,
        endLine: 4,
        endColumn: 12,
      },
      severity: "warning",
      author: { kind: "agent", providerInstanceId: ids.providerInstance, sessionId: "session-1" },
      provenance: { kind: "provider", sourceId: ids.operation },
      summary: "Keep this boundary strict.",
      state: "open",
      version: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
    } as const;

    expect(decodeCodeReviewFinding(finding)).toEqual(finding);
    expect(decodeCodeReviewFindingUpdated({ kind: "review-finding-updated", finding })).toEqual({
      kind: "review-finding-updated",
      finding,
    });
    expect(() =>
      decodeCodeReviewFinding({ ...finding, path: "/private/repository/file" }),
    ).toThrow();
    expect(() =>
      decodeCodeReviewFinding({
        ...finding,
        author: { ...finding.author, token: "secret" },
      }),
    ).toThrow();
  });

  it("strictly decodes the journal-rebuildable thread operational metadata view", () => {
    const metadata = {
      threadId: ids.thread,
      checkoutId: ids.checkout,
      outcomeKind: "opened-pr",
      worktree: {
        kind: "available",
        checkoutId: ids.checkout,
        path: "/home/ubuntu/wt/thread",
        head: { kind: "branch", name: "feature/x", oid: "a".repeat(40) },
      },
      changedFiles: {
        kind: "observed",
        freshness: "fresh",
        changedPathCount: 2,
        stagedCount: 1,
        committedAhead: 3,
        workingTreeClean: false,
        insertions: 12,
        deletions: 3,
      },
      linkedPullRequest: {
        kind: "linked",
        freshness: "stale",
        number: 42,
        url: "https://github.com/acme/repo/pull/42",
        baseRepository: "acme/repo",
        baseBranch: "development",
        headBranch: "feature/x",
        state: "open",
        matchesDeliveryBranch: true,
      },
      checks: { freshness: "stale", state: "unknown" },
      reviewState: { freshness: "stale", state: "unknown" },
      childAgents: {
        active: 1,
        completed: 2,
        failed: 0,
        unacknowledgedResults: 0,
        latestSummary: "Refactoring parser",
        latestActivityAt: "2026-07-21T12:05:00.000Z",
      },
      lastMeaningfulActivityAt: "2026-07-21T12:05:00.000Z",
      githubFreshness: "stale",
      deliverySatisfaction: "waiting",
      recovery: {
        kind: "recovering",
        reasons: ["project-projection-missing"],
      },
      rebuiltFromJournal: true,
    } as const;

    expect(decodeCheckoutThreadOperationalMetadata(metadata)).toEqual(metadata);

    const view = {
      version: 1,
      threads: [
        metadata,
        {
          ...metadata,
          threadId: ids.resourceOperation,
          worktree: { kind: "unavailable", checkoutId: ids.checkout },
          changedFiles: { kind: "unavailable" },
          linkedPullRequest: { kind: "none", freshness: "fresh" },
          checks: { freshness: "fresh", state: "passing" },
          reviewState: { freshness: "fresh", state: "approved" },
          childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
          lastMeaningfulActivityAt: null,
          githubFreshness: "fresh",
          deliverySatisfaction: "pending",
          recovery: { kind: "ok" },
          rebuiltFromJournal: false,
        },
      ],
    } as const;
    expect(decodeCheckoutThreadOperationalMetadataView(view)).toEqual(view);

    // Duplicate thread ids are rejected.
    expect(() =>
      decodeCheckoutThreadOperationalMetadataView({ ...view, threads: [metadata, metadata] }),
    ).toThrow();
    // Stale must be a known freshness literal.
    expect(() =>
      decodeCheckoutThreadOperationalMetadata({ ...metadata, githubFreshness: "unknown" }),
    ).toThrow();
    // Recovery reasons must be non-empty and unique.
    expect(() =>
      decodeCheckoutThreadOperationalMetadata({
        ...metadata,
        recovery: { kind: "recovering", reasons: [] },
      }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadOperationalMetadata({
        ...metadata,
        recovery: {
          kind: "recovering",
          reasons: ["project-projection-missing", "project-projection-missing"],
        },
      }),
    ).toThrow();
    // Excess properties are rejected.
    expect(() =>
      decodeCheckoutThreadOperationalMetadata({ ...metadata, unexpected: true }),
    ).toThrow();
    // Observed changed-file state requires insertion and deletion totals.
    expect(() =>
      decodeCheckoutThreadOperationalMetadata({
        ...metadata,
        changedFiles: {
          kind: "observed",
          freshness: "fresh",
          changedPathCount: 2,
          stagedCount: 1,
          committedAhead: 3,
          workingTreeClean: false,
        },
      }),
    ).toThrow();
    expect(() =>
      decodeCheckoutThreadOperationalMetadata({
        ...metadata,
        changedFiles: { ...metadata.changedFiles, insertions: -1 },
      }),
    ).toThrow();
    // Unavailable carries no partial numbers.
    expect(() =>
      decodeCheckoutThreadOperationalMetadata({
        ...metadata,
        changedFiles: { kind: "unavailable", insertions: 1, deletions: 0 },
      }),
    ).toThrow();
  });
});

const boardIds = {
  thread: "20000000-0000-4000-8000-0000000000a1",
  other: "20000000-0000-4000-8000-0000000000a2",
  project: "20000000-0000-4000-8000-0000000000a3",
  checkout: "20000000-0000-4000-8000-0000000000a4",
  provider: "20000000-0000-4000-8000-0000000000a5",
} as const;

function boardCard(overrides: Record<string, unknown> = {}) {
  return {
    threadId: boardIds.thread,
    projectId: boardIds.project,
    checkoutId: boardIds.checkout,
    checkoutKind: "managed-worktree",
    title: "Board thread",
    status: "waiting",
    statusReason: "awaiting-input",
    outcomeKind: "opened-pr",
    deliverySatisfaction: "waiting",
    providerInstanceId: boardIds.provider,
    modelId: "model-a",
    executing: false,
    worktree: {
      kind: "available",
      checkoutId: boardIds.checkout,
      path: "/home/ubuntu/wt/thread",
      head: { kind: "branch", name: "feature/x", oid: "a".repeat(40) },
    },
    changedFiles: { kind: "unavailable" },
    linkedPullRequest: { kind: "none", freshness: "fresh" },
    pullRequestSummaries: { items: [], hiddenCount: 0 },
    checks: { freshness: "fresh", state: "unknown" },
    reviewState: { freshness: "fresh", state: "unknown" },
    childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
    planProgress: { kind: "none" },
    recovery: { kind: "ok" },
    githubFreshness: "fresh",
    followUp: false,
    lastMeaningfulActivityAt: null,
    ...overrides,
  } as const;
}

describe("Code file open contracts", () => {
  const fileId = "e0000000-0000-4000-8000-000000000001";
  const metadata = {
    identity: { device: "16777234", inode: "123456" },
    byteLength: 7,
    modifiedNanoseconds: "123000000000",
    digest: "d".repeat(64),
  };

  it("decodes every strict open result variant with the resolved file identity", () => {
    for (const result of [
      {
        status: "editable",
        fileId,
        metadata,
        content: { contentId: ids.content, digest: "e".repeat(64), byteLength: 7 },
      },
      { status: "read-only", fileId, metadata, reason: "oversized" },
      { status: "interrupted", fileId, rescanRequired: true },
      { status: "failed", fileId, failure: { category: "unavailable", code: "helper-failed" } },
    ] as const) {
      expect(decodeCodeFileOpenResultEnvelope({ kind: "code-file-open-result", result })).toEqual({
        kind: "code-file-open-result",
        result,
      });
    }
  });

  it("rejects excess fields, private paths, and unknown read-only reasons", () => {
    expect(() =>
      decodeCodeFileOpenResultEnvelope({
        kind: "code-file-open-result",
        result: { status: "read-only", fileId, metadata, reason: "too-large" },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeFileOpenResultEnvelope({
        kind: "code-file-open-result",
        result: {
          status: "editable",
          fileId,
          metadata,
          content: { contentId: ids.content, digest: "e".repeat(64), byteLength: 7 },
          rootPath: "/private/repo",
        },
      }),
    ).toThrow();
  });
});

describe("Code board contracts", () => {
  it("bounds ordered branch requests and never accepts commands, paths or worktree claims", () => {
    const sources = [
      { threadId: boardIds.thread, checkoutId: boardIds.checkout, branch: "feature/one" },
      { threadId: boardIds.other, checkoutId: ids.checkout, branch: "feature/two" },
    ];
    const query = {
      projectId: boardIds.project,
      baseBranch: "main",
      acceptanceCriteria: "Verify both changes.",
      sources,
    };
    expect(decodeCodeBranchPreviewQuery(query)).toEqual(query);
    for (const change of [
      { sources: sources.slice(1) },
      { sources: [...sources, ...sources, ...sources, ...sources] },
      { sources: sources.map((source) => ({ ...source, clean: true })) },
      { expectedRevision: "short" },
      { acceptanceCriteria: " " },
      { acceptanceCriteria: "ø".repeat(2049) },
      { checkoutRoot: "/elsewhere" },
      { execute: true },
    ]) {
      expect(() => decodeCodeBranchPreviewQuery({ ...query, ...change })).toThrow();
    }
    const preview = {
      kind: "preview",
      revision: "a".repeat(64),
      projectId: boardIds.project,
      bindingRevisionId: ids.thread,
      repositoryId: `repo_${"b".repeat(64)}`,
      base: { branch: "main", commit: "c".repeat(40) },
      acceptanceCriteria: query.acceptanceCriteria,
      sources: sources.map((source) => ({
        ...source,
        state: "clean",
        commit: "d".repeat(40),
        dependsOn: [],
      })),
    };
    expect(decodeCodeBranchPreview(preview)).toEqual(preview);
    expect(() => decodeCodeBranchPreview({ ...preview, authorization: true })).toThrow();
    expect(() =>
      decodeCodeBranchPreview({ ...preview, base: { branch: "main", commit: "abc" } }),
    ).toThrow();
  });

  it("allows only Board choices in a conflict check and bounded pairs with relative paths in the answer", () => {
    const query = {
      projectId: boardIds.project,
      sources: [
        { threadId: boardIds.thread, checkoutId: boardIds.checkout, branch: "feature/one" },
        { threadId: boardIds.other, checkoutId: ids.checkout, branch: "feature/two" },
      ],
    };
    expect(decodeCodeBranchConflictQuery(query)).toEqual(query);
    for (const fields of [
      { baseBranch: "main" },
      { execute: true },
      { sources: query.sources.slice(1) },
    ]) {
      expect(() => decodeCodeBranchConflictQuery({ ...query, ...fields })).toThrow();
    }
    const pair = {
      baseBranch: "main",
      threads: [boardIds.thread, boardIds.other],
      paths: ["shared.ts"],
    };
    expect(decodeCodeBranchConflicts([pair])).toEqual([pair]);
    expect(() => decodeCodeBranchConflicts(Array(4).fill(pair))).toThrow();
    for (const paths of [["/private"], ["../elsewhere"], Array(6).fill("shared.ts")])
      expect(() => decodeCodeBranchConflicts([{ ...pair, paths }])).toThrow();
  });

  it("decodes the four board statuses and rejects unknown ones", () => {
    for (const status of ["ready", "in-progress", "waiting", "done"] as const) {
      expect(decodeCodeBoardStatus(status)).toBe(status);
    }
    expect(() => decodeCodeBoardStatus("blocked")).toThrow();
  });

  it("decodes the shared status reasons and rejects unknown ones", () => {
    for (const reason of [
      "delivery-satisfied",
      "executing",
      "awaiting-input",
      "interrupted",
      "recovering",
      "delivery-waiting",
      "idle-unmet-delivery",
    ] as const) {
      expect(decodeCodeBoardStatusReason(reason)).toBe(reason);
    }
    expect(() => decodeCodeBoardStatusReason("blocked")).toThrow();
  });

  it("decodes a minimal default query (all statuses implied) and a fully specified query", () => {
    expect(decodeCodeBoardQuery({ version: 1 })).toEqual({ version: 1 });

    const full = {
      version: 1,
      text: "parser",
      statuses: ["ready", "in-progress", "waiting", "done"],
      projectIds: [boardIds.project],
      providerInstanceIds: [boardIds.provider],
      deliveryTargets: ["opened-pr", "merged-pr"],
      pullRequest: "open",
      checks: "passing",
      followUp: "only",
    } as const;
    expect(decodeCodeBoardQuery(full)).toEqual(full);
  });

  it("rejects duplicate or unknown query filter values and excess properties", () => {
    expect(() => decodeCodeBoardQuery({ version: 1, statuses: ["ready", "ready"] })).toThrow();
    expect(() => decodeCodeBoardQuery({ version: 1, statuses: ["blocked"] })).toThrow();
    expect(() => decodeCodeBoardQuery({ version: 1, pullRequest: "reopened" })).toThrow();
    expect(() => decodeCodeBoardQuery({ version: 1, checks: "green" })).toThrow();
    expect(() => decodeCodeBoardQuery({ version: 1, followUp: "maybe" })).toThrow();
    expect(() => decodeCodeBoardQuery({ version: 1, unexpected: true })).toThrow();
  });

  it("strictly decodes a board card composed of runtime-derived metadata", () => {
    const card = boardCard({
      status: "done",
      statusReason: "delivery-satisfied",
      deliverySatisfaction: "done",
      blockingReason: "Waiting on CI",
      followUp: true,
      lastMeaningfulActivityAt: "2026-07-21T12:05:00.000Z",
    });
    expect(decodeCodeBoardCard(card)).toEqual(card);

    // Client-specific unread is not part of the server card.
    expect(() => decodeCodeBoardCard({ ...boardCard(), unread: true })).toThrow();
    // Status must be a known board status.
    expect(() => decodeCodeBoardCard({ ...boardCard(), status: "blocked" })).toThrow();
    expect(() => decodeCodeBoardCard({ ...boardCard(), statusReason: "blocked" })).toThrow();
    // Excess properties are rejected.
    expect(() => decodeCodeBoardCard({ ...boardCard(), extra: 1 })).toThrow();
  });

  it("strictly decodes a board view and rejects duplicate cards", () => {
    const view = {
      version: 1,
      query: { version: 1, statuses: ["ready", "in-progress", "waiting", "done"] },
      cards: [boardCard(), boardCard({ threadId: boardIds.other })],
      generatedAt: "2026-07-21T12:05:00.000Z",
    } as const;
    expect(decodeCodeBoardView(view)).toEqual(view);

    expect(() => decodeCodeBoardView({ ...view, cards: [boardCard(), boardCard()] })).toThrow();
  });
});

describe("Checkout thread follow-up contracts", () => {
  const openFollowUp = {
    threadId: ids.thread,
    state: "open",
    origin: "automatic",
    reason: "Approval requested: git-push",
    triggerSequence: 7,
    acknowledgedThroughSequence: 0,
    createdAt: "2026-07-21T12:05:00.000Z",
  } as const;

  it("strictly decodes an open and a completed follow-up marker", () => {
    expect(decodeCheckoutThreadFollowUp(openFollowUp)).toEqual(openFollowUp);

    const completed = {
      ...openFollowUp,
      state: "completed",
      acknowledgedThroughSequence: 7,
      completedAt: "2026-07-21T12:10:00.000Z",
    } as const;
    expect(decodeCheckoutThreadFollowUp(completed)).toEqual(completed);

    // Reason cannot be empty; excess properties are rejected.
    expect(() => decodeCheckoutThreadFollowUp({ ...openFollowUp, reason: "  " })).toThrow();
    expect(() => decodeCheckoutThreadFollowUp({ ...openFollowUp, extra: 1 })).toThrow();
  });

  it("decodes manual and automatic open commands and completion commands", () => {
    const open = {
      kind: THREAD_COMMAND.checkout.openFollowUp,
      threadId: ids.thread,
      expectedVersion: 0,
      reason: "Revisit after review",
      origin: "manual",
      triggerSequence: 3,
    } as const;
    expect(decodeCodeFollowUpCommand(open)).toEqual(open);

    const complete = {
      kind: THREAD_COMMAND.checkout.completeFollowUp,
      threadId: ids.thread,
      expectedVersion: 1,
      acknowledgedThroughSequence: 3,
    } as const;
    expect(decodeCodeFollowUpCommand(complete)).toEqual(complete);

    expect(() => decodeCodeFollowUpCommand({ ...open, origin: "provider" })).toThrow();
  });

  it("decodes the follow-up updated event and per-thread view", () => {
    expect(
      decodeCheckoutThreadFollowUpUpdated({ kind: "follow-up-updated", followUp: openFollowUp }),
    ).toEqual({ kind: "follow-up-updated", followUp: openFollowUp });
    expect(
      decodePersistedCheckoutThreadFollowUpUpdated({
        kind: "code-follow-up-updated",
        followUp: openFollowUp,
      }),
    ).toEqual({ kind: "code-follow-up-updated", followUp: openFollowUp });

    const view = { threadId: ids.thread, followUpVersion: 2, followUp: openFollowUp } as const;
    expect(decodeCheckoutThreadFollowUpView(view)).toEqual(view);

    // The marker is absent until first opened.
    const empty = { threadId: ids.thread, followUpVersion: 0 } as const;
    expect(decodeCheckoutThreadFollowUpView(empty)).toEqual(empty);
  });
});

it("decodes scoped local review selection and bounded original finding references without execution authority", () => {
  const command = {
    kind: "prepare-review-target",
    ...scope,
    reviewOperationId: ids.resourceOperation,
    path: "src/file.ts",
    side: "original",
    line: 4,
  };
  expect(decodeCodeOperationCommand(command)).toEqual(command);
  expect(() => decodeCodeOperationCommand({ ...command, side: "left" })).toThrow();
  expect(() => decodeCodeOperationCommand({ ...command, line: 0 })).toThrow();
  expect(() => decodeCodeOperationCommand({ ...command, path: "../outside" })).toThrow();
  const reference = {
    threadId: ids.thread,
    checkoutId: ids.checkout,
    findingId: ids.finding,
    version: 1,
    anchorDigest: "a".repeat(64),
  };
  expect(decodeCodeReviewFindingReferences([reference])).toEqual([reference]);
  expect(() =>
    decodeCodeReviewFindingReferences([{ ...reference, anchorDigest: "damaged" }]),
  ).toThrow();
  expect(() =>
    decodeCodeReviewFindingReferences(Array.from({ length: 17 }, () => reference)),
  ).toThrow();
  expect(() =>
    decodeCodeReviewTarget({
      fileId: ids.finding,
      path: "src/file.ts",
      fileDigest: "a".repeat(64),
      location: { kind: "line", line: 4 },
    }),
  ).toThrow();
});

it("decodes bounded live capture identity and refuses an apparently ready preview without evidence", () => {
  const capture = {
    checkoutId: ids.checkout,
    version: 1,
    cursor: 301,
    baseline: "a".repeat(40),
    tree: "b".repeat(40),
    diff: { contentId: ids.content, digest: "c".repeat(64), byteLength: 90 },
    changedFiles: {
      files: [{ path: "src/app.ts", insertions: 1, deletions: 1 }],
      total: 1,
      truncated: false,
    },
    capturedAt: "2026-11-03T00:00:00.000Z",
    final: false,
  };
  const ready = {
    status: "ready",
    capture,
    explanation: "Compared captured checkout trees; later writes may be uncaptured.",
  };
  expect(decodeCheckoutTurnReviewPreview(ready)).toEqual(ready);
  expect(decodeCheckoutTurnReviewPreview({ ...ready, status: "unavailable" }).capture).toEqual(
    capture,
  );
  expect(() =>
    decodeCheckoutTurnReviewPreview({ status: "ready", explanation: "No evidence" }),
  ).toThrow();
  expect(() =>
    decodeCheckoutTurnReviewPreview({ ...ready, capture: { ...capture, cursor: 0 } }),
  ).toThrow();
  expect(() =>
    decodeCheckoutTurnReviewPreview({ ...ready, capture: { ...capture, version: 0 } }),
  ).toThrow();
  expect(() =>
    decodeCheckoutTurnReviewPreview({
      ...ready,
      capture: { ...capture, label: "untrusted extra identity" },
    }),
  ).toThrow();
  const frame = {
    threadId: ids.thread,
    operationId: ids.operation,
    cursor: 301,
    occurredAt: capture.capturedAt,
    event: { kind: "conversation-turn-review-preview", preview: ready },
  };
  expect(decodeCodeOperationEventFrame(frame)).toEqual(frame);
});

it("decodes optional pullRequestLineNotesSource on start-provider-turn and rejects invalid or unknown fields", () => {
  const base = {
    kind: "start-provider-turn",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    sessionId: ids.providerSession,
    prompt: { contentId: ids.content, digest: "a".repeat(64), byteLength: 18 },
  };
  const withSource = {
    ...base,
    pullRequestLineNotesSource: {
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 42,
    },
  };
  expect(decodeCodeOperationCommand(withSource)).toEqual(withSource);
  expect(() =>
    decodeCodeOperationCommand({
      ...base,
      pullRequestLineNotesSource: {
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 0,
      },
    }),
  ).toThrow();
  expect(() =>
    decodeCodeOperationCommand({
      ...base,
      pullRequestLineNotesSource: {
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 42,
        author: "forged-by-client",
      },
    }),
  ).toThrow();
});

it("carries the Canvas parts a Code message points at, within the limit Chat and Work share", () => {
  const base = {
    kind: "start-provider-turn",
    operationId: ids.operation,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    sessionId: ids.providerSession,
    prompt: { contentId: ids.content, digest: "a".repeat(64), byteLength: 18 },
  };
  const selection = {
    id: ids.approval,
    canvasId: ids.resourceOperation,
    versionId: ids.git,
    sequence: 3,
    displayName: "Launch board",
    scope: "element",
    target: { kind: "node", blockId: "diagram-1", nodeId: "b", label: "Report" },
  };
  const withCanvas = { ...base, canvasSelections: [selection] };
  expect(decodeCodeOperationCommand(withCanvas)).toEqual(withCanvas);
  const many = (length: number) => ({
    ...base,
    canvasSelections: Array.from({ length }, () => selection),
  });
  expect(() =>
    decodeCodeOperationCommand(many(MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS)),
  ).not.toThrow();
  expect(() =>
    decodeCodeOperationCommand(many(MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS + 1)),
  ).toThrow();
  expect(() => decodeCodeOperationCommand({ ...base, canvasText: "Report" })).toThrow();
  expect(() =>
    decodeCodeOperationCommand({
      ...base,
      canvasSelections: [{ ...selection, text: "Text the browser read itself" }],
    }),
  ).toThrow();
});

it("lets Rewind name a preview and a scope, never supply paths", () => {
  const command = {
    ...scope,
    kind: THREAD_COMMAND.checkout.rewind,
    scope: "files",
    fromOperationId: ids.resourceOperation,
    previewOperationId: ids.approval,
    filesOperationId: ids.content,
    gitOperationId: ids.git,
  };
  for (const fileScope of ["thread", "folder"]) {
    expect(decodeCodeOperationCommand({ ...command, fileScope })).toEqual({
      ...command,
      fileScope,
    });
  }
  expect(() => decodeCodeOperationCommand({ ...command, fileScope: "all" })).toThrow();
  expect(() => decodeCodeOperationCommand({ ...command, paths: ["other"] })).toThrow();
  const preview = {
    kind: "rewind-preview",
    operationId: ids.operation,
    fromOperationId: ids.resourceOperation,
    removedTurns: 1,
    rollback: "handoff",
    files: { kind: "changes", changes: { files: [], total: 1, truncated: true } },
  };
  expect(decodeCodeOperationResult(preview)).toEqual(preview);
  for (const threadPaths of [
    ["../other"],
    Array(MAX_CHECKOUT_TURN_CHANGED_PATHS + 1).fill("path"),
  ]) {
    expect(() =>
      decodeCodeOperationResult({
        ...preview,
        files: { ...preview.files, selection: { threadPaths, stateToken: "a".repeat(64) } },
      }),
    ).toThrow();
  }
});
