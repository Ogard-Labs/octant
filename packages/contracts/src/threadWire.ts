/**
 * Published spellings for installed clients, saved links and signed receipts.
 * Keep this vocabulary at the transport and replay boundaries. A route or
 * command name never grants access.
 */
export const THREAD_ROUTE = {
  text: "chat",
  folder: "work",
  checkout: "code",
} as const;

export const THREAD_ROUTES = [
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
] as const;

// These exact values identify the workspace on already signed receipts,
// saved Canvases and requests from paired clients.
export const THREAD_WORKSPACE = {
  text: "chat-virtual",
  folder: "work-root",
  checkout: "code-worktree",
} as const;

export const THREAD_WORKSPACES = [
  THREAD_WORKSPACE.text,
  THREAD_WORKSPACE.folder,
  THREAD_WORKSPACE.checkout,
] as const;

export const THREAD_WORKSPACE_BY_ROUTE = {
  [THREAD_ROUTE.text]: THREAD_WORKSPACE.text,
  [THREAD_ROUTE.folder]: THREAD_WORKSPACE.folder,
  [THREAD_ROUTE.checkout]: THREAD_WORKSPACE.checkout,
} as const;

// Routes remain stable for installed browsers, phones and command-line clients.
export const THREAD_COMMAND_PATH = {
  text: "/api/chat/commands",
  folder: "/api/work/threads/commands",
  checkout: "/api/code/commands",
  startFolderTurn: "/api/work/turns",
  cancelFolderTurn: "/api/work/turns/cancel",
  rewindFolderTurn: "/api/work/turns/rewind",
} as const;

export const THREAD_COMMAND_PATH_BY_ROUTE = {
  [THREAD_ROUTE.text]: THREAD_COMMAND_PATH.text,
  [THREAD_ROUTE.folder]: THREAD_COMMAND_PATH.folder,
  [THREAD_ROUTE.checkout]: THREAD_COMMAND_PATH.checkout,
} as const;

export const THREAD_NAVIGATION_TOPIC = {
  text: "chat-navigation",
  folder: "work-navigation",
  checkout: "code-navigation",
} as const;

// Earlier workspace tabs and signed source receipts retain these exact keys.
export const PREVIOUS_THREAD_KEY = {
  text: "chat-thread",
  folder: "work-thread",
  checkout: "code-thread",
} as const;

const { text, folder, checkout } = PREVIOUS_THREAD_KEY;

function threadCommands<const Key extends string, const Route extends string>(
  key: Key,
  route: Route,
) {
  return {
    scheduleUsageResume: `schedule-${route}-usage-resume`,
    cancelUsageResume: `cancel-${route}-usage-resume`,
    updateSettings: `update-${route}-settings`,
    create: `create-${key}`,
    rename: `rename-${key}`,
    changeLifecycle: `change-${key}-lifecycle`,
    pin: `pin-${key}`,
    complete: `complete-${key}`,
    setAutoSettle: `set-${key}-auto-settle`,
    reopen: `reopen-${key}`,
    snooze: `snooze-${key}`,
    snoozeAtUsageReset: `snooze-${key}-at-usage-reset`,
    wake: `wake-${key}`,
    move: `move-${key}`,
    moveAccount: `move-${key}-account`,
    rewind: `rewind-${key}`,
    setHelperModel: `set-${key}-helper-model`,
    setRestartContinuation: `set-${key}-restart-continuation`,
    setUsageLimitHandoff: `set-${key}-usage-limit-handoff`,
  } as const;
}

function workspaceCommands<const Key extends string, const Route extends string>(
  key: Key,
  route: Route,
) {
  return {
    ...threadCommands(key, route),
    openProjectConversation: `open-${route}-project-conversation`,
    fork: `fork-${key}`,
    changeAccess: `change-${key}-access`,
    changeBrowserProfile: `change-${key}-browser-profile`,
    changeDocumentDelivery: `change-${key}-document-delivery`,
    changeProvider: `change-${key}-provider`,
    changeWorkingDirectory: `change-${key}-working-directory`,
    setMessageWake: `set-${key}-message-wake`,
    setCoordinatorWake: `set-${key}-coordinator-wake`,
  } as const;
}

export const WIRE_THREAD_COMMAND = {
  text: {
    ...threadCommands(text, THREAD_ROUTE.text),
    sendTurn: "send-chat-turn",
    sendToolsOffTurn: "send-tools-off-chat-turn",
    retryTurn: "retry-chat-turn",
    resumeTurn: "resume-chat-turn",
    interruptTurn: "interrupt-chat-turn",
    forceStopTurn: "force-stop-chat-turn",
    answerTurnQuestion: "answer-chat-turn-question",
    changeProvider: "change-chat-provider",
    changeResearch: "change-chat-research",
    changeInstructions: "change-chat-instructions",
    selectMultiModelPool: "select-chat-multi-model-pool",
    deliverAgentResult: "deliver-chat-agent-result",
    deliverHelperQuestion: "deliver-chat-helper-question",
    deliverSideTaskReport: "deliver-chat-side-task-report",
    addWorkItem: "add-chat-work-item",
    editWorkItem: "edit-chat-work-item",
    completeWorkItem: "complete-chat-work-item",
    cancelWorkItem: "cancel-chat-work-item",
    reopenWorkItem: "reopen-chat-work-item",
    reorderWorkItems: "reorder-chat-work-items",
    openFollowUp: "open-chat-follow-up",
    completeFollowUp: "complete-chat-follow-up",
    branch: `branch-${text}`,
    createToolsOff: `create-tools-off-${text}`,
    delete: `delete-${text}`,
  },
  folder: {
    ...workspaceCommands(folder, THREAD_ROUTE.folder),
    cancelTurn: "cancel-work-turn",
    forceStopTurn: "force-stop-work-turn",
    confirmCompletion: `confirm-${folder}-completion`,
    startTurn: `start-${folder}-turn`,
  },
  checkout: {
    ...workspaceCommands(checkout, THREAD_ROUTE.checkout),
    mergeForkContext: "merge-code-fork-context",
    openFollowUp: "open-code-follow-up",
    completeFollowUp: "complete-code-follow-up",
    createManaged: `create-managed-${checkout}`,
    markDone: `mark-${checkout}-done`,
    moveToWorktree: `move-${checkout}-to-worktree`,
    rebindCheckout: `rebind-${checkout}-checkout`,
    snoozeUntilChecks: `snooze-${checkout}-until-checks`,
    linkIssue: `link-${checkout}-issue`,
    unlinkIssue: `unlink-${checkout}-issue`,
    linkPullRequest: `link-${checkout}-pull-request`,
    unlinkPullRequest: `unlink-${checkout}-pull-request`,
    stopPullRequestWait: `stop-${checkout}-pull-request-wait`,
    setCoordinator: `set-${checkout}-coordinator`,
    setCoordinatorBounds: `set-${checkout}-coordinator-bounds`,
    setCoordinatorChoices: `set-${checkout}-coordinator-choices`,
    setCoordinatorDoneWhen: `set-${checkout}-coordinator-done-when`,
    setCoordinatorScope: `set-${checkout}-coordinator-scope`,
    previewCoordinatorChange: `preview-${checkout}-coordinator-change`,
    previewDirection: `preview-${checkout}-direction`,
    directThreads: `direct-${checkout}s`,
    handBack: `hand-back-${checkout}`,
    selectFolder: `select-${checkout}-folder`,
    readRepositories: `read-${checkout}-repositories`,
    selectRepository: `select-${checkout}-repository`,
    removeRepository: `remove-${checkout}-repository`,
    setRepositoryAccess: `set-${checkout}-repository-access`,
    setRepositoryAgentAccess: `set-${checkout}-repository-agent-access`,
    updateRepositoryIndex: `update-${checkout}-repository-index`,
    openRepositoryFile: `open-${checkout}-repository-file`,
    saveRepositoryFile: `save-${checkout}-repository-file`,
    readRepositoryDiff: `read-${checkout}-repository-diff`,
  },
} as const;

const waitsSegment = `${checkout}-waits` as const;
const waits = `/api/${waitsSegment}` as const;

function headers<const Route extends string>(route: Route) {
  return {
    threadId: `x-octant-${route}-thread-id`,
    attachmentId: `x-octant-${route}-attachment-id`,
    displayName: `x-octant-${route}-display-name`,
  } as const;
}

export const THREAD_HEADERS = {
  text: headers(THREAD_ROUTE.text),
  folder: headers(THREAD_ROUTE.folder),
  checkout: headers(THREAD_ROUTE.checkout),
} as const;

export const THREAD_HEADERS_BY_ROUTE = {
  [THREAD_ROUTE.text]: THREAD_HEADERS.text,
  [THREAD_ROUTE.folder]: THREAD_HEADERS.folder,
  [THREAD_ROUTE.checkout]: THREAD_HEADERS.checkout,
} as const;

// Released action names are also the keys of the paired permission catalog.
export const THREAD_REMOTE_ACTION = {
  sendText: "chat.send-turn",
  interruptText: "chat.interrupt-turn",
  createArtifact: "work.create-artifact",
  updateDocument: "work.update-document",
  createCheckout: "code.create-thread",
  planCheckoutTurn: "code.plan-turn",
  listServers: "code.local-servers.list",
  openServer: "code.local-servers.open",
  stopOwnedServer: "code.local-servers.stop-owned",
  stopLeftoverServer: "code.local-servers.stop-leftover",
  readLanguage: "code.language.read",
  operateDesktop: "code.desktop.operate",
  approveOwnAction: "code.approve-own-action",
  rememberFullAccess: "code.remember-full-access",
  openExternalEditor: "code.open-external-editor",
} as const;

export const THREAD_REFUSAL = {
  implicitTextAuthority: "chat-implicit-authority",
  implicitFolderAuthority: "work-implicit-authority",
  worktreeRequired: "code-worktree-required",
  worktreeUnverified: "code-worktree-unverified",
  textRoleUnsupported: "chat-role-unsupported",
  checkoutRoleUnsupported: "code-role-unsupported",
  textThreadOnly: "chat-in-thread-only",
  textHasNoRoutines: "chat-has-no-routines",
  textUnsupported: "chat-not-supported",
} as const;

export const PROJECT_CREATION = {
  createMemory: "create-chat-project",
  createFolder: "create-work-project",
  createCheckout: "create-code-project",
  memoryCreated: "chat-project-created",
  folderCreated: "work-project-created",
  checkoutCreated: "code-project-created",
  checkoutAlreadyAdded: "code-project-already-added",
  folderAlreadyAdded: "work-project-already-added",
} as const;

export const THREAD_PROTOCOL = {
  textCitedFileResult: "chat-cited-file-result",
  folderCitedFileResult: "work-cited-file-result",
  checkoutCitedFileResult: "code-cited-file-result",
  textBranch: "chat-branch",
  textQuestionAnswer: "chat-question-answer",
  toolsOffTurn: "tools-off-chat-turn",
  toolsOffUsage: "tools-off-chat-usage",

  // Draft mentions, provider requests and journal events can predate a host upgrade.
  folderDraft: `${THREAD_ROUTE.folder}-draft`,
  checkoutDraft: `${THREAD_ROUTE.checkout}-draft`,
  textTurn: `${THREAD_ROUTE.text}-turn`,
  folderTurn: `${THREAD_ROUTE.folder}-turn`,
  checkoutOperation: `${THREAD_ROUTE.checkout}-operation`,
  // A provider session can outlive the turn that created it.
  folderSessionPrefix: `${THREAD_ROUTE.folder}:`,
  checkoutSessionPrefix: `${THREAD_ROUTE.checkout}:`,
  checkoutRuntime: `${THREAD_ROUTE.checkout}-runtime`,
  waitsSegment,
  waits,
  stopWait: `${waits}/stop`,
  pullRequestThread: `/api/code/project-pull-requests/${folder}`,
  pullRequestWaitStopped: `${checkout}-pull-request-wait-stopped`,
  everyCheckoutThread: `every-${checkout}`,
  checkoutRequired: `not-a-${checkout}`,
  managedFullAccess: `create-managed-${checkout}-full-access`,
} as const;
