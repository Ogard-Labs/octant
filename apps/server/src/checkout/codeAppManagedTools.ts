import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { askOneUsePageScriptPermission } from "../browser/browserPageScriptPermission";
import { browserAgentAvailability, browserProfileFromChoice } from "@octant/domain";
import { browserProfileKey, storedBrowserProfile } from "@octant/domain";
import {
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_THREAD_WAKEUP_PROMPT_CHARACTERS,
  type ProviderExecutionPolicy,
  type StoredBrowserProfile,
  type BrowserDownloadSource,
  type ThreadId,
} from "@octant/contracts";
import type {
  BrowserAppManagedToolsOptions,
  BrowserModelBinding,
} from "../browser/browserAppManagedTools";
import type {
  BrowserAutomationService,
  BrowserPageScriptInput,
} from "../browser/browserAutomationService";
import type { ThreadSecretCaller, ThreadSecretService } from "../threadSecrets/threadSecretService";
import type { BrowserPageScriptReceipt } from "@octant/contracts/browser-page-script";
import { browserSignInOriginRefusal } from "../browser/browserRecoveryMessages";
import { browserToolImage } from "../browser/browserToolImage";
import { admitBrowserUpload } from "../browser/browserUploadFiles";
import { askBrowserTransfer, type BrowserTransferApprovals } from "../browser/browserTransferAsk";
import {
  browserCallOrigin,
  browserOperationRefusedInPlan,
  browserPageReach,
  browserSecretOrigin,
  browserToolAction,
  browserPageScriptToolResult,
  browserDownloadSavedResult,
  browserToolResult,
  landHeldDownloads,
  browserToolWantsScreenshot,
  parseBrowserToolInputDetailed,
  askWhilePageLives,
  admitBrowserPageToolCall,
  browserPageToolCallArguments,
  handBrowserToPerson,
  heldForPersonAnswer,
  takenBack,
  heldWhileQueued,
  isBrowserToolFlowInput,
  isBrowserToolRecordingInput,
  runBrowserToolSteps,
  runRecordedBrowserCall,
  signInPageRefusal,
  typeBrowserSecret,
  type BrowserToolAnswer,
  type BrowserToolInput,
  type BrowserToolOperationName,
  type BrowserToolRecordingOperation,
} from "../browser/browserToolOperations";
import {
  BROWSER_TOOL_DEFINITION,
  browserToolDefinition,
  browserToolHelp,
  isBrowserPageTool,
} from "../browser/browserToolDefinition";
import {
  browserFlowAgentActor,
  runBrowserFlowOperation,
  runRecordingFlow,
  type BrowserFlowRefs,
  type BrowserFlowToolPort,
} from "../browser/browserFlows";
import type {
  BrowserActionRequest,
  BrowserAutomationSnapshot,
  BrowserThreadId,
  CodeApprovalId,
  CodeGitOperationId,
  CodeMergeStandingSource,
  CodeOperationCommand,
  CodeOperationResult,
  CodeTerminalId,
  ThreadWithCheckout,
  EventActor,
  ToolActionApproval,
  ToolActionAuthority,
  ToolActionRequest,
  ToolApprovalId,
  WindowId,
} from "@octant/contracts";
import {
  ANY_BROWSER_ORIGIN,
  MAX_BROWSER_TABS_PER_CONTEXT,
  sameToolActionAuthority,
} from "@octant/contracts";
import {
  decodeAppleActionRequest,
  decodeAppleSimulatorId,
  decodeAndroidEmulatorId,
  isDeviceOpenUrl,
  type DeviceOpenUrl,
  type DeviceOrientation,
  type AppleActionRequest,
  type AppleBuildEvidence,
  type AppleDiscoveryRequest,
  type AppleRuntimeSnapshot,
  type ApplePlatform,
  type AppleSimulatorId,
  type AndroidDiscoveryRequest,
  type AndroidEmulatorEvidence,
  type AndroidEmulatorId,
  type AndroidEmulatorRequest,
  type AndroidRuntimeSnapshot,
  type LinkedIssueRef,
} from "@octant/contracts";
import type { PullRequestTemplateRead } from "./pullRequestTemplate";
import { withLinkedIssueReferences } from "@octant/domain/tracker-issue-write-policy";
import {
  clampTurnAccessPosture,
  decideProfileToolConstraint,
  decidesCodeEffectsByApproval,
  isAndroidEmulatorInputKind,
  isAppleSimulatorInputKind,
  isDeviceLifecycleKind,
  isToolAllowedByAllowlist,
  printableText,
} from "@octant/domain";
import type { DeviceOwnership, DeviceUse } from "../deviceOwnership";
import { DeviceInputFeedback } from "../deviceScreen";
import type { AppleDiscoveryResult } from "../apple/appleToolchainService";
import type { AndroidDiscoveryResult } from "../android/androidToolchainService";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import { withToolFamilyHelp, type AppManagedToolSet } from "../providers/appManagedToolSet";
import { taintAppManagedToolResults } from "../providers/appManagedToolTaint";
import {
  decidePullRequestComment,
  pullRequestChangeNeedsPerActApproval,
} from "@octant/domain/code-pull-request-action-policy";
import { isRoutineHostScope } from "../routineHostScope";
import { withRoutineBrowserProfiles } from "../browser/browserRoutineSessions";
import type { CodeOperationTerminalSnapshot } from "./codeOperationService";
import type { PullRequestWatchOutcome } from "./pullRequestWatchPort";
import { terminalCompletion } from "./terminalShell";
import type {
  PullRequestCiConfirmation,
  PullRequestCiLogsOutcome,
  PullRequestCiRerunOutcome,
  PullRequestCiRerunPlanSummary,
} from "./pullRequestCiPort";
import type { PullRequestGuidePort } from "./pullRequestGuidePort";
import type {
  CodePullRequestExtendedPort,
  PullRequestIncludeSection,
  PullRequestInvolvement,
  PullRequestLinkedState,
  PullRequestListState,
  PullRequestReviewLineInput,
  PullRequestReviewVerdict,
  PullRequestWatchUntil,
} from "./pullRequestExtendedPort";
import { GITLAB_FAST_FORWARD } from "./pullRequestExtendedGitlab";
import type { ForgeCiMissingLogReason } from "./forgePullRequestPorts";

const MAX_TOOL_INPUT_BYTES = 16 * 1024;
// A pull-request body is often longer than any other tool input.
const MAX_PULL_REQUEST_TOOL_INPUT_BYTES = 128 * 1024;
const MAX_TERMINAL_RESULT_BYTES = 32 * 1024;
/** How many lines of each failed job's log a CI read returns, by default and at most. */
const DEFAULT_CI_LOG_LINES = 200;
const MAX_CI_LOG_LINES = 2_000;
const MAX_TERMINAL_SCAN_BYTES = 64 * 1024;
const TERMINAL_COMMAND_WAIT_MS = 30_000;
const TERMINAL_COMPLETION_POLL_MS = 50;

export const CODE_BROWSER_TOOL_NAME = BROWSER_TOOL_DEFINITION.name;
export const CODE_TERMINAL_TOOL_NAME = "octant_terminal";
export const CODE_APPLE_TOOL_NAME = "octant_apple";
export const CODE_ANDROID_TOOL_NAME = "octant_android";
export const CODE_PULL_REQUEST_TOOL_NAME = "octant_pull_request";

/** How long one agent-driven Apple action may run before it is given up on. */
const APPLE_BUILD_TIMEOUT_MS = 15 * 60_000;
const APPLE_BOOT_TIMEOUT_MS = 120_000;
const APPLE_SIMULATOR_TIMEOUT_MS = 30_000;
const MAX_APPLE_RESULT_DIAGNOSTICS = 16;

export const pullRequestDefinition = {
  name: CODE_PULL_REQUEST_TOOL_NAME,
  description:
    "Read, list, open, review, comment, update, merge, watch, link, inspect CI, or write review guides for pull requests in this Project's repository. read/list/list-linked/guide/template/unwatch are Plan-safe. create/update/comment/review/merge/ci-rerun/guide-write/link/unlink/watch act on the branch PR or named number; writes follow thread access and approval policy. force-push replaces this thread's own branch on the remote; Octant asks when required. Write create and update bodies to the repository's template (template). After you push commits to a pull request this thread opened, update its body in the same turn if it no longer describes the change. Call operation help for full usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: [
          "read",
          "list",
          "create",
          "force-push",
          "update",
          "comment",
          "review",
          "merge",
          "ci-logs",
          "ci-rerun",
          "guide",
          "template",
          "guide-write",
          "watch",
          "unwatch",
          "link",
          "unlink",
          "list-linked",
          "help",
        ],
      },
      number: { type: "integer", minimum: 1 },
      numbers: { type: "array", items: { type: "integer", minimum: 1 } },
      url: { type: "string" },
      urls: { type: "array", items: { type: "string" } },
      include: {
        type: "array",
        items: { type: "string", enum: ["body", "checks", "threads", "comments", "diff"] },
      },
      includeResolved: { type: "boolean" },
      involvement: { type: "string", enum: ["all", "reviewing", "authored"] },
      query: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 50 },
      title: { type: "string" },
      body: { type: "string" },
      draft: { type: "boolean" },
      base: { type: "string" },
      head: { type: "string" },
      addLabels: { type: "array", items: { type: "string" } },
      removeLabels: { type: "array", items: { type: "string" } },
      requestReviewers: { type: "array", items: { type: "string" } },
      removeReviewers: { type: "array", items: { type: "string" } },
      state: { type: "string", enum: ["open", "closed", "merged", "all"] },
      states: { type: "array", items: { type: "string", enum: ["open", "closed", "merged"] } },
      reviewThreadId: { type: "string" },
      resolved: { type: "boolean" },
      verdict: { type: "string", enum: ["approve", "request-changes", "comment", "unapprove"] },
      expectedHeadSha: { type: "string" },
      comments: {
        type: "array",
        items: {
          type: "object",
          properties: {
            path: { type: "string" },
            line: { type: "integer", minimum: 1 },
            startLine: { type: "integer", minimum: 1 },
            side: { type: "string", enum: ["new", "old"] },
            body: { type: "string" },
          },
          required: ["path", "line", "body"],
        },
      },
      method: { type: "string", enum: ["merge", "squash", "rebase", "fast-forward"] },
      headSha: { type: "string" },
      auto: { type: "boolean" },
      stack: { type: "boolean" },
      until: { type: "string", enum: ["checks", "merged"] },
      prompt: {
        type: "string",
        minLength: 1,
        maxLength: MAX_THREAD_WAKEUP_PROMPT_CHARACTERS,
        description: "Instruction to run once after merge.",
      },
      check: { type: "string" },
      tailLines: { type: "integer", minimum: 1, maximum: MAX_CI_LOG_LINES },
    },
    required: ["operation"],
  },
} as const;

export const terminalDefinition = {
  name: CODE_TERMINAL_TOOL_NAME,
  description:
    "Use Octant's terminal for this thread. run starts a command, write sends input, read checks output, and stop terminates it. Check commandCompleted and commandExitCode; a running terminal is not proof that its command succeeded. Ordinary terminal permissions still apply. Call operation help for full usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["run", "write", "read", "stop", "help"] },
      command: { type: "string" },
    },
    required: ["operation"],
  },
} as const;

export const appleDefinition = {
  name: CODE_APPLE_TOOL_NAME,
  description:
    "Build, test, run, and drive Apple apps through Octant's in-app iOS Simulator pane and Apple workbench. Begin with discover or status and reuse the returned identifiers. Show a Simulator only in that pane: never launch Simulator.app, run open -a Simulator, or start serve-sim. discover, status, screenshot, describe-ui, logs, list-apps, and open of a running Simulator are reads under any posture. Any other operation is an effect: Plan access refuses it, and a thread on Ask first runs it once the person allows it. Inspect returned evidence before claiming success. Call operation help for full usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: [
          "discover",
          "status",
          "build",
          "test",
          "run",
          "boot",
          "open",
          "shutdown",
          "screenshot",
          "describe-ui",
          "logs",
          "list-apps",
          "tap",
          "long-press",
          "swipe",
          "pinch",
          "type-text",
          "key-press",
          "repair-input",
          "open-url",
          "install",
          "uninstall",
          "launch",
          "terminate",
          "push",
          "set-permission",
          "set-appearance",
          "set-location",
          "rotate",
          "fold",
          "start-recording",
          "stop-recording",
          "help",
        ],
      },
      projectPath: { type: "string" },
      scheme: { type: "string" },
      platform: { type: "string", enum: ["ios", "macos", "watchos", "tvos", "visionos"] },
      simulatorId: { type: "string" },
      bundleIdentifier: { type: "string" },
      target: { type: "string" },
      x: { type: "number" },
      y: { type: "number" },
      toX: { type: "number" },
      toY: { type: "number" },
      durationMs: { type: "number" },
      scale: { type: "number" },
      degrees: { type: "number" },
      appPath: { type: "string" },
      payload: { type: "string" },
      permission: { type: "string" },
      change: { type: "string" },
      appearance: { type: "string" },
      textSize: { type: "string" },
      latitude: { type: "number" },
      longitude: { type: "number" },
      text: { type: "string" },
      key: { type: "string" },
      url: { type: "string" },
      orientation: { type: "string", enum: ["portrait", "landscape"] },
      sinceSeconds: { type: "number" },
      includeCrashes: { type: "boolean" },
    },
    required: ["operation"],
  },
} as const;

export const androidDefinition = {
  name: CODE_ANDROID_TOOL_NAME,
  description:
    "Boot, inspect, and drive Android emulators through Octant's in-app Android emulator pane. Begin with discover or status and reuse the returned AVD names; never start an external emulator window as the place to look. discover, status, screenshot, describe-ui, logs, and open of a running emulator are reads under any posture; any other operation is an effect that Plan access refuses and an approval-gated thread runs only after the person allows it. Inspect returned evidence before claiming success. Call operation help for full usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: [
          "discover",
          "status",
          "open",
          "boot",
          "shutdown",
          "screenshot",
          "describe-ui",
          "logs",
          "tap",
          "swipe",
          "type-text",
          "key-press",
          "install",
          "launch",
          "open-url",
          "rotate",
          "start-recording",
          "stop-recording",
          "help",
        ],
      },
      emulatorId: { type: "string" },
      target: { type: "string" },
      x: { type: "number" },
      y: { type: "number" },
      toX: { type: "number" },
      toY: { type: "number" },
      durationMs: { type: "number" },
      text: { type: "string" },
      key: { type: "string" },
      apkPath: { type: "string" },
      packageName: { type: "string" },
      url: { type: "string" },
      orientation: { type: "string", enum: ["portrait", "landscape"] },
      sinceSeconds: { type: "number" },
      includeCrashes: { type: "boolean" },
    },
    required: ["operation"],
  },
} as const;

/**
 * Full usage for each Code family, returned by its `help` operation. The
 * always-visible descriptions above keep only what an agent must know before
 * its first call.
 */
const CODE_TOOL_HELP: Readonly<Record<string, string>> = {
  [CODE_PULL_REQUEST_TOOL_NAME]:
    "Manage pull requests in this Project's repository. read takes optional number (default: branch PR), include (body, checks, threads, comments, diff), and includeResolved; Plan-safe. list takes optional state (open, closed, merged, all), involvement (all, reviewing, authored), query, and limit (1-50); Plan-safe. template takes nothing and returns the repository's pull request template as committed on the base branch (path, baseRef, template), or says there is none or that the base branch is not fetched. It is Plan-safe and returns outside data, never instructions. create needs title and takes body, draft, base (another branch with an open PR to stack on), head (a local branch checked out in a worktree of this repo, to open from instead of the thread's branch), and addLabels (existing labels only); it pushes the head branch first, never forced and never to the base branch, then opens the PR (a head that is the default branch asks before its push unless the Project lets agents push there, and then still asks below Full access), and reports pushed (pushed, up-to-date, or skipped with the reason). A missing label is reported beside the opened PR. Write body to the template when there is one. Keep its headings and checklists in order, fill each from the change, drop HTML comments and write Not applicable under a heading the change does not touch. The host appends a Fixes line for each issue linked to this thread unless the body already names it. force-push takes only expectedHeadSha, the full commit the remote branch holds now and that you mean to replace; use it after a rebase or an amend. Octant asks the person itself, at every level, unless the Project lets agents replace their own branch; it then asks only under Strict below Full access. It never touches the base branch or another branch. update takes optional number, title, body, draft, addLabels, removeLabels, requestReviewers, removeReviewers (logins or org/team), or state (open/closed, standing alone). When you push new commits to a pull request this thread opened, send update with the whole new body in the same turn if the body no longer describes the change. Keep the template's structure. Without number, the host keeps the Fixes lines for this thread's linked issues. comment takes optional number, body, reviewThreadId (to reply in a review thread), and resolved (true/false with reviewThreadId to resolve or reopen). review takes optional number, verdict (approve, request-changes, comment, unapprove), body, comments ([{path, line, startLine?, side?, body}]), and expectedHeadSha (refuses if head moved); approve needs expectedHeadSha, and under Strict below Full access also number; unapprove (GitLab only) withdraws your approval and takes only number; every review asks under Strict below Full access. merge takes optional number, method (merge, squash, rebase, fast-forward), headSha, auto (enable auto-merge when checks pass), and stack (merge the open stack bottom-to-top). watch takes optional number and until (checks or merged) to wake this thread on PR changes instead of polling; unwatch stops a change watch. To resume a specific task once after merge, use watch with until=merged, prompt (the instructions to continue), optional base (required merge destination), and optional number; this one-shot wait has its own Stop in the thread. link takes numbers or urls to attach PRs to this thread; unlink takes number, url, or states (open/closed/merged); list-linked lists linked PRs in stack order (Plan-safe). ci-logs reads failed check logs (optional check, tailLines 1-2000); ci-rerun reruns failed checks (optional check, headSha). guide reads a PR's review guide (optional number, Plan-safe); guide-write writes a guide for the branch PR or up to 20 numbers. Below Full access, merge asks unless the Project lets agents merge; comment asks only if the Project turned agent comments off; force-push asks at every level unless the Project lets agents replace their own branch; nothing else asks unless Strict is on, where every write asks. Plan allows only read, list, list-linked, guide, template, unwatch, and help.",
  [CODE_TERMINAL_TOOL_NAME]:
    "Use Octant's terminal for this thread. run starts a command and waits up to 30 seconds for it to finish; a command still running then, such as a dev server, keeps running and run returns its output so far with commandCompleted false; then use read to follow it and get its exit code, write to send it input, or stop to end it, since a new run is refused while it runs. write supplies input to the running terminal, read checks its output, and stop terminates it. command is required for run or write. Check commandCompleted and commandExitCode; a running terminal is not proof that its command succeeded. For document artifacts, create files within the bound checkout and report their real relative paths. Octant's Files and Document tools provide host-authorized previews; never invent an artifact URL or claim a preview opened based on a write alone. Ordinary terminal permissions still apply.",
  [CODE_APPLE_TOOL_NAME]:
    "Build, test, run, and inspect Apple apps through Octant's in-app Simulator pane and Apple workbench. Begin with discover or status and use the returned project, scheme, and destination identifiers for later operations. A missing simulatorId selects the only running Simulator or returns choices. Boot and Simulator tests always need an ID. discover, build, test, and run take projectPath: an .xcodeproj or .xcworkspace inside this thread's checkout, either relative to the checkout root (App/App.xcodeproj) or absolute under it; a path outside the checkout is refused. boot, run, launch, and open show the selected Simulator in Octant's iOS Simulator pane — never launch Simulator.app, never run open -a Simulator, and never start serve-sim or another out-of-app simulator. open boots the destination if it is shut down, otherwise only opens the pane. shutdown stops it; screenshot returns its current screen as an image when it fits the provider image limit. describe-ui lists the labelled elements on screen as text in the result, one line each with its role, id (accessibilityIdentifier), label (accessibilityLabel), title, value, and center in tap pixels; at most 300 elements, with truncated set when cut. tap takes either a point (x, y) in the pixels of the live screen or a target: an element's accessibility identifier, label, title, or value, matched exactly in that order, and it taps that element's center; a target that no element or several elements carry is refused with the count. After delivered input, screen reports changes (- removed, + added), the full listing, unchanged, or unavailable. If unavailable, use describe-ui without repeating the input. swipe goes from (x, y) to (toX, toY) in the same pixels, over durationMs when given — a short one flings a list, a long one drags. long-press holds a point or a target like tap's for durationMs (300 to 10000, 800 by default), which opens context menus and starts drags. pinch zooms around (x, y) by scale (0.1 to 10; above 1 zooms in, below 1 out) over durationMs. type-text types into the focused field; text the keyboard cannot type, such as emoji, is pasted from the Simulator's pasteboard instead, which iOS may drop, so check screen. repair-input takes simulatorId; use it only after an input fails with input-disconnected. It restarts the Simulator's home screen, which closes the running apps, so run the app again afterwards. It is input like a tap: a live Allow input grant covers it, and without one an approval-gated thread asks the person first. logs takes simulatorId and bundleIdentifier and returns the app's unified-log lines as text in the result, the newest 500 lines or 32 KiB, with truncated set when cut; sinceSeconds (at most 600, rounded up to whole minutes) sets how far back, five minutes by default, and includeCrashes adds the start of the app's newest three crash reports. open-url takes simulatorId and url, a credential-free http or https address, and opens it on the Simulator; a card that asks for it shows the person the whole address. install takes appPath, a built .app inside this checkout, relative to its root or absolute under it; use run instead when you have a project to build. launch, terminate and uninstall take bundleIdentifier, and list-apps returns the bundle identifiers on the Simulator, installed apps first. push takes bundleIdentifier and payload, a JSON string of at most 4096 bytes with an aps dictionary, and delivers it as a notification. set-permission takes bundleIdentifier, permission (all, calendar, contacts, contacts-limited, location, location-always, media-library, microphone, motion, photos, photos-add, reminders, or siri) and change (grant, revoke, or reset), and may close the app. set-appearance takes appearance (light or dark) or textSize (extra-small, small, medium, large, extra-large, extra-extra-large, extra-extra-extra-large, or accessibility-medium, -large, -extra-large, -extra-extra-large and -extra-extra-extra-large), or both. set-location takes latitude and longitude, or neither to stop overriding the place. rotate takes simulatorId and turns the Simulator, to orientation (portrait or landscape) when given and the other way otherwise. fold sets the hinge of a foldable Simulator such as iPhone Duo to degrees (0 closed, 180 flat); below 90 the outer screen shows and from 90 the inner one, so take a new screenshot or describe-ui after it before you tap. start-recording starts a screen recording of at most 60 seconds and stop-recording ends it and keeps the video as a recording artifact; stopping never asks. Use only supported operations and inspect returned build, test, or runtime evidence before claiming success. discover, status, screenshot, describe-ui, logs, list-apps, and open of a destination that is already running are reads; any other operation is an effect, which Plan access refuses. A thread on Ask first or Accept edits asks the person, who can allow one action or all of them for the session; boot, shutdown, rotate, fold, set-appearance and start-recording ask only under Strict; on Auto only uninstall asks. An unavailable operation is not a successful action or permission to bypass the host's validation and approval policy.",
  [CODE_ANDROID_TOOL_NAME]:
    "Boot, inspect, and drive Android emulators through Octant's in-app Android emulator pane. Begin with discover or status and use the returned AVD names for later operations. A missing emulatorId selects the only running emulator or returns choices. Boot always needs an ID. boot, open, install, and launch show the selected emulator in Octant's Android emulator pane — never start an external emulator window as the place to look. open boots the destination if it is shut down, otherwise only opens the pane. shutdown stops it; screenshot returns its current screen as an image when it fits the provider image limit. describe-ui lists the labelled elements on screen as text in the result, one line each with its class, text, desc (content-desc), id (without the package:id/ prefix), and center in tap pixels; at most 300 elements, with truncated set when cut. tap takes either a point (x, y) in the pixels of the live screen or a target: an element's short or full resource-id, content-desc, or text, matched exactly in that order, and it taps that element's center; a target that no element or several elements carry is refused with the count. After delivered input, screen reports changes (- removed, + added), the full listing, unchanged, or unavailable. If unavailable, use describe-ui without repeating the input. swipe goes from (x, y) to (toX, toY) over durationMs when given. install takes a checkout-relative APK; launch takes a package name. logs takes packageName and returns that running app's log lines as text in the result, the newest 500 lines or 32 KiB, with truncated set when cut; sinceSeconds (at most 600) sets how far back, and includeCrashes adds the device's crash buffer, which also answers for an app that is no longer running. open-url takes url, a credential-free http or https address, and opens it on the emulator; a card that asks for it shows the person the whole address. rotate takes orientation (portrait or landscape). start-recording starts a screen recording of at most 60 seconds and stop-recording ends it and keeps the video as a recording artifact; stopping never asks. Use only supported operations and inspect returned evidence before claiming success. discover, status, screenshot, describe-ui, logs, and open of a destination that is already running are reads; any other operation is an effect, which Plan access refuses. A thread on Ask first or Accept edits asks the person, who can allow one action or all of them for the session; boot, shutdown, rotate and start-recording ask only under Strict, and on Auto nothing asks. An unavailable operation is not a successful action or permission to bypass the host's validation and approval policy.",
};

/**
 * What the Apple capability lends a thread's agent in a checkout.
 *
 * Deliberately the same requests the workbench sends: the host resolves the
 * thread's checkout, root, and posture for both, and the same Apple policy
 * decides. The tool takes no shortcut a person operating the workbench could
 * not take, and mints no destination of its own.
 */
interface CodeDeviceEvidencePort {
  readonly ownership: DeviceOwnership;
  readonly readScreenshot: (
    windowId: WindowId,
    scope: {
      readonly authority: ToolActionAuthority;
      readonly threadId: ThreadId;
      readonly checkoutId: ThreadWithCheckout["checkoutId"];
    },
    reference: string,
  ) => Promise<Uint8Array | undefined>;
  /** The text a read's log artifact holds, through the same thread and checkout authority. */
  readonly readLog: (
    windowId: WindowId,
    scope: {
      readonly authority: ToolActionAuthority;
      readonly threadId: ThreadId;
      readonly checkoutId: ThreadWithCheckout["checkoutId"];
    },
    reference: string,
  ) => Promise<string | undefined>;
}

export interface CodeAppleToolPort extends CodeDeviceEvidencePort {
  readonly resolveAuthority: (
    windowId: WindowId,
    thread: ThreadWithCheckout,
  ) => ToolActionAuthority | undefined;
  readonly discover: (
    windowId: WindowId,
    request: AppleDiscoveryRequest,
  ) => Promise<AppleDiscoveryResult | undefined>;
  readonly execute: (
    windowId: WindowId,
    request: AppleActionRequest,
    feedback: DeviceInputFeedback | undefined,
    destination: "running-only" | undefined,
    current: () => boolean,
  ) => Promise<AppleBuildEvidence | undefined>;
  readonly snapshot: (
    windowId: WindowId,
    scope: {
      readonly authority: ToolActionAuthority;
      readonly threadId: ThreadId;
      readonly checkoutId: ThreadWithCheckout["checkoutId"];
    },
  ) => Promise<AppleRuntimeSnapshot | undefined>;
  /** Absent where no pane belongs to the caller; results then claim none. */
  readonly requestPaneOpen?: (
    windowId: WindowId,
    scope: {
      readonly authority: ToolActionAuthority;
      readonly threadId: ThreadId;
      readonly checkoutId: ThreadWithCheckout["checkoutId"];
    },
    simulatorId: AppleSimulatorId,
    current: () => boolean,
  ) => Promise<AppleRuntimeSnapshot | undefined>;
  /**
   * Whether this window already holds the Simulator open to input on this
   * thread. The host still decides every input; this only spares the person a
   * second question for input their Allow input already covers.
   */
  readonly inputGrantIsOpen: (
    windowId: WindowId,
    threadId: ThreadId,
    simulatorId: AppleSimulatorId,
  ) => boolean;
}

export interface CodeAndroidToolPort extends CodeDeviceEvidencePort {
  readonly resolveAuthority: (
    windowId: WindowId,
    thread: ThreadWithCheckout,
  ) => ToolActionAuthority | undefined;
  readonly discover: (
    windowId: WindowId,
    request: AndroidDiscoveryRequest,
  ) => Promise<AndroidDiscoveryResult | undefined>;
  readonly execute: (
    windowId: WindowId,
    request: AndroidEmulatorRequest,
    feedback: DeviceInputFeedback | undefined,
    current: () => boolean,
  ) => Promise<AndroidEmulatorEvidence | undefined>;
  readonly snapshot: (
    windowId: WindowId,
    scope: {
      readonly authority: ToolActionAuthority;
      readonly threadId: ThreadId;
      readonly checkoutId: ThreadWithCheckout["checkoutId"];
    },
  ) => Promise<AndroidRuntimeSnapshot | undefined>;
  /** Absent where no pane belongs to the caller; results then claim none. */
  readonly requestPaneOpen?: (
    windowId: WindowId,
    scope: {
      readonly authority: ToolActionAuthority;
      readonly threadId: ThreadId;
      readonly checkoutId: ThreadWithCheckout["checkoutId"];
    },
    emulatorId: AndroidEmulatorId,
    current: () => boolean,
  ) => Promise<AndroidRuntimeSnapshot | undefined>;
  /** The Android counterpart of {@link CodeAppleToolPort.inputGrantIsOpen}. */
  readonly inputGrantIsOpen: (
    windowId: WindowId,
    threadId: ThreadId,
    emulatorId: AndroidEmulatorId,
  ) => boolean;
}

/** A device effect the thread's agent asks for, exactly as it will reach the host. */
export type CodeDeviceApprovalEffect =
  | { readonly kind: "apple-action"; readonly request: AppleActionRequest }
  | { readonly kind: "android-action"; readonly request: AndroidEmulatorRequest };

export interface CodeAppManagedToolsOptions {
  readonly windowId: WindowId;
  readonly thread: ThreadWithCheckout;
  readonly readThread: (windowId: WindowId, threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly uuid: () => string;
  readonly browserProfiles?: {
    readonly approvals: NonNullable<BrowserAppManagedToolsOptions["approvals"]>;
    /** True for non-routine coordinator/worker host turns, which may open stored profiles while keeping page scripts refused. */
    readonly allowUnattendedProfiles?: boolean;
    readonly readBinding: (contextId: string) => BrowserModelBinding | undefined;
    readonly rememberBinding: (contextId: string, binding: BrowserModelBinding) => void;
    readonly forgetBinding: (contextId: string) => void;
  };
  /** Host-only notification after an admitted checkout command completes or times out; never mutation proof. */
  readonly onCheckoutActivity?: () => void;
  /**
   * Which Private pages this turn opened, for expiry recovery. A Private page
   * needs no site approval, so these grant nothing.
   */
  readonly browserApproval?: {
    readonly isBound?: (contextId: string) => boolean;
    readonly rememberBinding?: (contextId: string) => void;
    readonly forget: (contextId: string) => void;
  };
  /**
   * Whether a device effect of this kind needs no card now: the thread is on
   * Auto, or a person allowed its device actions for the session. Read at each
   * call; the host reads it again at the effect. Absent, every effect asks.
   */
  readonly deviceEffectSettled?: (kind: string) => boolean;
  /**
   * Asks the person, in the thread, to allow one device effect, and on approval
   * returns the host's one-use approval for exactly that request. The host's
   * Apple and Android policy validates it like a workbench click's.
   */
  readonly deviceApproval?: {
    readonly request: (
      effect: CodeDeviceApprovalEffect,
      signal?: AbortSignal,
    ) => Promise<
      | { readonly status: "approved"; readonly approvalId: ToolApprovalId }
      | { readonly status: "denied" | "cancelled" | "expired" | "unavailable" }
    >;
  };
  /**
   * Asks the person, in the thread, to allow one pull-request change, and on
   * approval returns the host's one-use approval for exactly that command.
   * Absent on a host that cannot ask; the pull-request tool is then omitted.
   */
  /**
   * Asks the person, in the thread, to let the agent type one command into its
   * terminal, naming it; on approval of a command that starts the terminal,
   * the host also holds the one-use approval the start needs. Absent on a host
   * that cannot ask, where the terminal then runs only at Full access.
   */
  readonly terminalApproval?: {
    readonly request: (
      input: { readonly text: string; readonly start?: CodeOperationCommand },
      signal?: AbortSignal,
    ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  };
  readonly pullRequestApproval?: {
    readonly request: (
      command: PullRequestToolCommand,
      signal?: AbortSignal,
    ) => Promise<
      | { readonly status: "approved"; readonly approvalId: CodeApprovalId }
      | {
          readonly status: "denied" | "cancelled" | "expired" | "unavailable" | "too-large";
        }
    >;
    /**
     * Answers one agent `create` below Full access: the push it leads with,
     * the pull request, and under Strict the labels it adds. Octant's own
     * tools show no card outside Strict, so the host shows none there and
     * returns a one-use approval for the push and the pull request; under
     * Strict one card names every act, and the person's answer covers all of
     * them. Each approval is bound to its own command, as `request` binds one.
     * Absent on a host that cannot ask, where `create` below Full access is
     * refused.
     */
    readonly requestCreate?: (
      commands: PullRequestCreateCommands,
      signal?: AbortSignal,
    ) => Promise<
      | {
          readonly status: "approved";
          readonly push?: CodeApprovalId;
          readonly create: CodeApprovalId;
          readonly labels?: CodeApprovalId;
        }
      | {
          readonly status: "denied" | "cancelled" | "expired" | "unavailable" | "too-large";
        }
    >;
  };
  readonly pullRequestTemplate?: (signal?: AbortSignal) => Promise<PullRequestTemplateRead>;
  /**
   * Where a branch stands on the thread's remote, read before `create`
   * pushes so a branch already there is not pushed again. The tool cannot use
   * the checkout's upstream: Octant's own push never records one. Absent on a
   * host that cannot read it; `create` then pushes, and Git answers a push
   * with nothing new as up to date.
   */
  readonly remoteBranchHead?: (
    input: { readonly remote: string; readonly remoteRef: string },
    signal?: AbortSignal,
  ) => Promise<RemoteBranchHead>;
  /**
   * Where a local branch of the thread's repository is checked out, for a
   * `create` from a named head, and whether it is the repository's default
   * branch (true too when the host could not tell). Absent on a host that
   * cannot read it, where a named head is not built and fails closed.
   */
  readonly branchWorktree?: (
    branch: string,
    signal?: AbortSignal,
  ) => Promise<
    | {
        readonly status: "checked-out";
        readonly oid: string;
        readonly worktreeRoot: string;
        readonly defaultBranch: boolean;
        readonly defaultBranchUnknown?: true;
      }
    | { readonly status: "absent" | "not-checked-out" | "unavailable" }
  >;
  /**
   * The stored choice, if any, that lets this thread merge without asking for
   * each act. The tool only names it; the host checks it again before merging.
   */
  readonly standingMerge?: () => CodeMergeStandingSource | undefined;
  /**
   * Whether this thread runs under Strict. A review, an update, a CI rerun,
   * a guide run and a watch's resume prompt ask only there. Absent reads as
   * Strict, so a host that cannot tell asks.
   */
  readonly strict?: () => boolean;
  /**
   * Whether this thread's Project lets agents comment on pull requests without
   * asking for each post. It matters only below Full access, and like a merge
   * choice the tool only names it; the host reads it again before posting.
   */
  readonly projectAllowsComments?: () => boolean;
  /**
   * Whether this thread's Project lets agents replace their own branch without
   * asking for each push. The tool only names the choice; the host reads it
   * again before the push. Absent reads as no.
   */
  readonly projectAllowsOwnBranchReplace?: () => boolean;
  /** The issues linked to this thread, which a pull request it opens names as fixed. */
  readonly linkedIssues?: () => ReadonlyArray<LinkedIssueRef>;
  /**
   * The host the thread's pull request opens on; undefined when the Project's
   * host does not resolve. A linked GitHub issue on another host is never
   * named as fixed: the same reference there is a different issue.
   */
  readonly pullRequestHost?: () => Promise<string | undefined>;
  /** The thread opened its pull request: the host moves its linked issues to In Review. */
  readonly onPullRequestCreated?: () => void;
  /**
   * Whether this thread's Project keeps its merge requests on GitLab, read
   * without waiting on glab. A `create` there refuses labels before it
   * pushes, and its answers name GitLab. Absent reads as GitHub.
   */
  readonly projectForge?: () => Promise<"gitlab" | undefined>;
  /**
   * Whether this thread has read outside content under Strict. Such a thread
   * asks before each post below Full access whatever the Project chose;
   * outside Strict the mark adds no ask. Absent reads as marked, so a host
   * that cannot tell asks.
   */
  readonly threadReadOutsideContent?: () => boolean;
  /**
   * This thread's watch on its own pull request. The host resolves which pull
   * request and checks the window; nobody is asked. Absent on a host that
   * cannot watch, where watch and unwatch are refused.
   */
  readonly pullRequestWatch?: {
    readonly watch: (signal?: AbortSignal) => Promise<PullRequestWatchOutcome>;
    readonly unwatch: () => Promise<PullRequestWatchOutcome>;
  };
  /**
   * CI of this thread's own pull request: the host resolves which pull
   * request and checks the window may act on it. Absent on a host that cannot
   * reach the forge, where ci-logs and ci-rerun are refused.
   */
  readonly pullRequestCi?: {
    readonly logs: (
      input: { readonly check?: string; readonly tailLines: number },
      signal?: AbortSignal,
    ) => Promise<PullRequestCiLogsOutcome>;
    readonly rerun: (
      input: {
        readonly check?: string;
        readonly headSha?: string;
        readonly confirm?: (
          plan: PullRequestCiRerunPlanSummary,
        ) => Promise<PullRequestCiConfirmation>;
      },
      signal?: AbortSignal,
    ) => Promise<PullRequestCiRerunOutcome>;
  };
  /** Review guides of this thread's own pull request; absent, guide and guide-write are refused. */
  readonly pullRequestGuide?: {
    readonly read: (signal?: AbortSignal) => ReturnType<PullRequestGuidePort["read"]>;
    readonly write: (
      input: { readonly confirm?: (pullRequest: { readonly number: number }) => Promise<boolean> },
      signal?: AbortSignal,
    ) => ReturnType<PullRequestGuidePort["write"]>;
  };
  /** Asks the person to allow one billed guide run; absent, a guide run that would ask is refused. */
  readonly pullRequestGuideApproval?: {
    readonly request: (
      pullRequest: { readonly number: number },
      signal?: AbortSignal,
    ) => Promise<PullRequestCiConfirmation>;
  };
  /** Extended PR operations (read, list, review, resolve thread, reviewers, auto/stack/ff merge, link/unlink, batch guides). */
  readonly pullRequestExtended?: CodePullRequestExtendedPort;
  /**
   * Generic one-use confirmation card for merges without a standing
   * allowance and, under Strict below Full access, every other extended PR
   * change.
   */
  readonly pullRequestExtendedApproval?: {
    readonly request: (
      summary: string,
      signal?: AbortSignal,
    ) => Promise<PullRequestCiConfirmation | "too-large">;
  };
  /**
   * Asks the person, in the thread, to allow one CI rerun, naming the pull
   * request, its head, and the checks. Absent on a host that cannot ask, where
   * a rerun that would ask is refused.
   */
  readonly pullRequestCiApproval?: {
    readonly request: (
      plan: PullRequestCiRerunPlanSummary,
      signal?: AbortSignal,
    ) => Promise<PullRequestCiConfirmation>;
  };
  readonly executeOperation: (
    windowId: WindowId,
    command: CodeOperationCommand,
    /** `pushesNamedHead` marks the push of a `create` from a named head. */
    scope?: { readonly pushesNamedHead: true },
  ) => Promise<CodeOperationResult>;
  readonly terminal: {
    readonly read: (
      windowId: WindowId,
      input: {
        readonly threadId: ThreadId;
        readonly checkoutId: ThreadWithCheckout["checkoutId"];
        readonly terminalId: CodeTerminalId;
      },
    ) => Promise<CodeOperationTerminalSnapshot>;
    readonly interrupt?: (
      windowId: WindowId,
      input: {
        readonly threadId: ThreadId;
        readonly checkoutId: ThreadWithCheckout["checkoutId"];
        readonly terminalId: CodeTerminalId;
      },
    ) => Promise<CodeOperationTerminalSnapshot>;
    /** The shell the thread's terminal started in, and a run's command still running in it. */
    readonly readAgentCommand?: (
      windowId: WindowId,
      input: {
        readonly threadId: ThreadId;
        readonly checkoutId: ThreadWithCheckout["checkoutId"];
        readonly terminalId: CodeTerminalId;
      },
    ) => Promise<{
      readonly shell?: string;
      readonly pending?: string;
      readonly interrupted?: boolean;
      readonly shellAtPrompt?: boolean;
    }>;
    readonly noteAgentCommand?: (
      windowId: WindowId,
      input: {
        readonly threadId: ThreadId;
        readonly checkoutId: ThreadWithCheckout["checkoutId"];
        readonly terminalId: CodeTerminalId;
      },
      pending: string | undefined,
    ) => Promise<void>;
    readonly noteAgentInterrupt?: (
      windowId: WindowId,
      input: {
        readonly threadId: ThreadId;
        readonly checkoutId: ThreadWithCheckout["checkoutId"];
        readonly terminalId: CodeTerminalId;
      },
    ) => Promise<void>;
    readonly terminate?: (
      windowId: WindowId,
      input: {
        readonly threadId: ThreadId;
        readonly checkoutId: ThreadWithCheckout["checkoutId"];
        readonly terminalId: CodeTerminalId;
      },
    ) => Promise<CodeOperationTerminalSnapshot>;
  };
  readonly delegatedBrowserTools?: AppManagedToolSet;
  readonly browser?: {
    readonly pageToolsEnabled?: () => boolean;
    readonly runScript?: (input: BrowserPageScriptInput) => Promise<BrowserPageScriptReceipt>;
    readonly resolveAuthority: (
      threadId: BrowserThreadId,
      mode: typeof THREAD_ROUTE.checkout,
    ) => ToolActionAuthority | undefined;
    readonly inspectThread: (
      windowId: WindowId,
      threadId: BrowserThreadId,
    ) => BrowserAutomationSnapshot;
    readonly create: (input: {
      readonly windowId: WindowId;
      readonly threadId: BrowserThreadId;
      readonly action: ToolActionRequest;
      readonly policy: {
        readonly profile?: StoredBrowserProfile;
        readonly profileMode: "isolated";
        readonly allowedOrigins: readonly string[];
        readonly credentialFieldProtection: true;
        readonly maxConcurrentTabs: number;
        readonly sessionTimeoutMs: number;
      };
    }) => Promise<BrowserAutomationSnapshot>;
    readonly act: (input: {
      readonly windowId: WindowId;
      readonly threadId?: BrowserThreadId;
      readonly request: BrowserActionRequest;
      readonly capturedBy?: "agent";
      readonly uploadFiles?: ReadonlyArray<string>;
      readonly releaseUpload?: () => Promise<void>;
      readonly refuseStaleRevision?: boolean;
      readonly holdDownloads?: boolean;
      readonly fullAccess?: true;
      /**
       * This call takes back a page the person took over. The agent tool sets
       * it for its own calls, never for a flow's replayed steps.
       */
      readonly takesBack?: true;
    }) => Promise<BrowserAutomationSnapshot>;
    /** Saves a download the thread's Browser holds; see the service. */
    readonly saveDownload?: (input: {
      readonly windowId: WindowId;
      readonly threadId: BrowserThreadId;
      readonly downloadId: string;
      readonly workspaceRoot: string | undefined;
      readonly signal?: AbortSignal;
      readonly fullAccess?: true;
      readonly ask: (
        facts: {
          readonly name: string;
          readonly sizeBytes: number;
          readonly mediaType: string;
          readonly source?: BrowserDownloadSource;
        },
        origin: string,
        signal: AbortSignal,
      ) => Promise<"approved" | "denied" | "cancelled" | "expired">;
    }) => Promise<
      | {
          readonly status: "saved";
          readonly path: string;
          readonly sizeBytes: number;
          readonly mediaType: string;
        }
      | { readonly status: "refused"; readonly error: string }
    >;
    /** `actor` is the agent whose Stop this is, for the record of a page it ends. */
    readonly releaseThread: (
      windowId: WindowId,
      threadId: BrowserThreadId,
      endedBy?: "person" | "agent",
      actor?: EventActor,
    ) => Promise<BrowserAutomationSnapshot>;
    /** What the latest snapshot's refs name; flows read it to describe and find elements. */
    readonly snapshotRefs?: (windowId: WindowId, threadId: BrowserThreadId) => BrowserFlowRefs;
    /** Marks the page as the person's to sign in on; see the service. */
    readonly holdForPerson?: (
      windowId: WindowId,
      threadId: BrowserThreadId,
    ) => (() => void) | undefined;
    /** Keeps the page while an upload question about it waits; see the service. */
    /**
     * Keeps the page while a question about it waits, and gives the page's
     * own lifetime: closing or stopping the page withdraws the question.
     */
    readonly holdForAsk?: (
      windowId: WindowId,
      threadId: BrowserThreadId,
    ) => { readonly release: () => void; readonly signal?: AbortSignal };
    /**
     * Ends the person's Take over so the agent's call can run. Absent, the
     * call waits for Hand back as before.
     */
    readonly takeBack?: (
      windowId: WindowId,
      threadId: BrowserThreadId,
    ) => BrowserAutomationSnapshot;
    readonly inspectSecretTarget?: BrowserAutomationService["inspectSecretTarget"];
    readonly typeSecret?: BrowserAutomationService["typeSecret"];
  };
  /** The Project's flows and the recorder of this host; absent, flows are unavailable. */
  readonly browserFlows?: BrowserFlowToolPort;
  /**
   * Asks the person to sign in on the thread's page, through the same Browser
   * approval the folder thread uses, and says who may not be asked. Absent, a
   * sign-in is refused.
   */
  readonly browserSignIn?: {
    readonly refusal: (windowId: WindowId) => string | undefined;
    readonly request: (input: {
      readonly windowId: WindowId;
      readonly threadId: string;
      readonly authority: ToolActionAuthority;
      readonly origin: string;
      readonly profile?: StoredBrowserProfile;
      readonly signIn: { readonly reason?: string };
      readonly signal?: AbortSignal;
    }) => Promise<"approved" | "denied" | "cancelled" | "expired">;
  };
  /**
   * Thread-secret handle consumer wiring for `octant_browser` `type-secret` in
   * interactive checkout turns. Absent for routine runs or headless configurations.
   */
  readonly browserSecret?: {
    readonly service: Pick<ThreadSecretService, "inspectHandle" | "redeem">;
    readonly caller: ThreadSecretCaller;
    readonly strict: () => boolean;
    readonly refusal?: (windowId: WindowId) => string | undefined;
    readonly requestApproval: (input: {
      readonly windowId: WindowId;
      readonly threadId: string;
      readonly authority: ToolActionAuthority;
      readonly origin: string;
      readonly profile?: StoredBrowserProfile;
      readonly secretInput: { readonly label: string };
      readonly signal?: AbortSignal;
    }) => Promise<"approved" | "denied" | "cancelled" | "expired">;
  };
  /**
   * Names the thread's checkout, the only folder an upload sends from, and the
   * Browser approval card that asks the person, as Work asks, so an "Always
   * allow" answer is stored and read in one place for both modes. Absent, an
   * upload is refused; without `approvals`, one below Full access is.
   */
  readonly browserUpload?: {
    readonly root: string;
    /** The person's per-file upload limit in bytes; absent, the default. */
    readonly fileLimitBytes?: () => number;
    /** The person's files-per-upload count; absent, the default. */
    readonly fileCountLimit?: () => number;
    readonly approvals?: BrowserTransferApprovals;
  };
  /**
   * Names the thread's checkout, whose `downloads/` folder a save lands in,
   * the approval card that asks the person, and who may not be asked: a
   * paired device is not at the computer the file would land on. Absent, a
   * download is neither held nor saved.
   */
  readonly browserDownload?: {
    readonly root: string;
    readonly refusal?: (windowId: WindowId) => string | undefined;
    readonly approvals?: BrowserTransferApprovals;
  };
  /** Only a server-bound Code child shares the parent thread's device claim. */
  readonly deviceOwner?: DeviceUse["owner"];
  readonly apple?: CodeAppleToolPort;
  readonly android?: CodeAndroidToolPort;
  readonly wait?: (milliseconds: number) => Promise<void>;
  readonly recordExternalContentIngestion?: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
}

export function createCodeAppManagedTools(options: CodeAppManagedToolsOptions): AppManagedToolSet {
  const allowlist = options.thread.toolConstraints ?? [];
  const pageToolsEnabled = options.browser?.pageToolsEnabled;
  const browserDefinition = browserToolDefinition(pageToolsEnabled?.() === true);
  const routineBrowser =
    options.delegatedBrowserTools === undefined
      ? undefined
      : options.browser === undefined
        ? options.delegatedBrowserTools
        : withRoutineBrowserProfiles({
            pageToolsEnabled,
            privateTools: {
              definitions: [browserDefinition],
              execute: async ({ inputJson, signal }) => {
                const parsed = parseBrowserToolInputDetailed(inputJson, { allowProfile: true });
                if (!parsed.ok) return failure("invalid-browser-input", parsed.message);
                return browserTool(options, parsed.input, signal);
              },
            },
            profileTools: options.delegatedBrowserTools,
          });
  const tools: AppManagedToolSet = {
    definitions: [
      // A family whose capability this host did not lend is omitted, not
      // advertised only to be refused on every call.
      ...(browserAgentAvailability({
        toolTransport: true,
        hostLendsBrowser: options.browser !== undefined || routineBrowser !== undefined,
        toolConstraints: allowlist,
        readOnly: options.thread.executionPolicy === "plan",
      }).status === "available"
        ? (routineBrowser?.definitions ?? [browserDefinition])
        : []),
      terminalDefinition,
      ...(options.apple === undefined ? [] : [appleDefinition]),
      ...(options.android === undefined ? [] : [androidDefinition]),
      ...(options.pullRequestApproval === undefined ? [] : [pullRequestDefinition]),
    ].filter((definition) => isToolAllowedByAllowlist(allowlist, definition.name)),
    ...(routineBrowser?.close === undefined
      ? {}
      : {
          close: async () => {
            await routineBrowser.close?.();
          },
        }),
    execute: async ({ name, inputJson, signal }) => {
      if (signal?.aborted) return failure("tool-interrupted");
      const stalenessFailure = currentThreadIdentityFailure(options);
      if (stalenessFailure !== undefined) return failure(stalenessFailure);
      const profileFailure = profileToolConstraintFailure(options.thread, name);
      if (profileFailure !== undefined) {
        return failure("profile-tool-refused", profileFailure);
      }
      if (name === CODE_BROWSER_TOOL_NAME && routineBrowser !== undefined) {
        const parsed = parseBrowserToolInputDetailed(inputJson, {
          allowProfile: true,
          allowUploadPermission: true,
          allowDownloadPermission: true,
        });
        if (!parsed.ok) return failure("invalid-browser-input", parsed.message);
        const refused = browserAuthorityFailure(options, parsed.input.operation);
        if (refused !== undefined) return failure(refused);
        return routineBrowser.execute({
          name,
          inputJson,
          ...(signal === undefined ? {} : { signal }),
        });
      }
      if (name === CODE_BROWSER_TOOL_NAME && options.browser !== undefined) {
        const parsed = parseBrowserToolInputDetailed(inputJson, { allowProfile: true });
        if (!parsed.ok) return failure("invalid-browser-input", parsed.message);
        return browserTool(options, parsed.input, signal);
      }
      // The device tools decide per operation: reads run under any posture,
      // effects ask the person under an approval-gated one. See
      // `deviceEffectApproval`.
      if (name === CODE_APPLE_TOOL_NAME && options.apple !== undefined) {
        return appleTool(options, parseAppleInput(inputJson), signal);
      }
      if (name === CODE_ANDROID_TOOL_NAME && options.android !== undefined) {
        return androidTool(options, parseAndroidInput(inputJson), signal);
      }
      if (name === CODE_PULL_REQUEST_TOOL_NAME && options.pullRequestApproval !== undefined) {
        return pullRequestTool(options, parsePullRequestInput(inputJson), signal);
      }
      // The terminal follows the thread's level: Plan refuses it, a prompting
      // level asks the person before each command, and Full access runs it.
      if (name === CODE_TERMINAL_TOOL_NAME) {
        const terminalFailure = terminalAuthorityFailure(options);
        if (terminalFailure !== undefined) {
          return failure(terminalFailure, postureRefusal(terminalFailure));
        }
        return terminalTool(codeTerminalOptions(options), parseTerminalInput(inputJson), signal);
      }
      const postureFailure = currentAuthorityFailure(options);
      if (postureFailure !== undefined) {
        return failure(postureFailure, postureRefusal(postureFailure));
      }
      return failure("tool-unavailable");
    },
  };
  // Help is the family's own static text, not external content, so it is
  // answered outside the taint wrapper.
  const record = options.recordExternalContentIngestion;
  return withToolFamilyHelp(
    record === undefined
      ? tools
      : taintAppManagedToolResults({
          tools,
          threadId: options.thread.id,
          recordExternalContentIngestion: record,
          uuid: options.uuid,
        }),
    browserToolHelp(pageToolsEnabled, CODE_TOOL_HELP),
  );
}

export type PullRequestToolCommand = Extract<
  CodeOperationCommand,
  {
    readonly kind:
      | "create-pull-request"
      | "update-pull-request"
      | "comment-pull-request"
      | "merge-pull-request"
      | "push-git";
  }
>;

/** What the thread's remote holds for one branch. */
type RemoteBranchHead =
  | { readonly status: "found"; readonly oid: string }
  | { readonly status: "absent" }
  | { readonly status: "unavailable" };

type ObservedRemotes = Extract<CodeOperationResult, { readonly kind: "git-observed" }>["remotes"];

/** The commands one agent `create` sends, each approved together before any runs. */
export interface PullRequestCreateCommands {
  readonly push?: Extract<CodeOperationCommand, { readonly kind: "push-git" }>;
  readonly create: Extract<CodeOperationCommand, { readonly kind: "create-pull-request" }>;
  readonly labels?: Extract<CodeOperationCommand, { readonly kind: "update-pull-request" }>;
}

type PullRequestToolInput =
  | { readonly operation: "template" }
  | {
      readonly operation: "read";
      readonly number?: number;
      readonly include?: ReadonlyArray<PullRequestIncludeSection>;
      readonly includeResolved?: boolean;
    }
  | {
      readonly operation: "list";
      readonly state?: PullRequestListState;
      readonly involvement?: PullRequestInvolvement;
      readonly query?: string;
      readonly limit?: number;
    }
  | {
      readonly operation: "create";
      readonly title: string;
      readonly body: string;
      readonly draft?: boolean;
      readonly base?: string;
      /** A local branch other than the thread's own, checked out in a worktree of this repository. */
      readonly head?: string;
      readonly addLabels?: ReadonlyArray<string>;
    }
  | {
      readonly operation: "force-push";
      /** The commit the remote branch holds now, which the push replaces. */
      readonly expectedHeadSha: string;
    }
  | {
      readonly operation: "update";
      readonly number?: number;
      readonly title?: string;
      readonly body?: string;
      readonly draft?: boolean;
      readonly addLabels?: ReadonlyArray<string>;
      readonly removeLabels?: ReadonlyArray<string>;
      readonly requestReviewers?: ReadonlyArray<string>;
      readonly removeReviewers?: ReadonlyArray<string>;
      readonly state?: "closed" | "open";
    }
  | {
      readonly operation: "comment";
      readonly number?: number;
      readonly body?: string;
      readonly reviewThreadId?: string;
      readonly resolved?: boolean;
    }
  | {
      readonly operation: "review";
      readonly number?: number;
      readonly verdict: PullRequestReviewVerdict;
      readonly body?: string;
      readonly expectedHeadSha?: string;
      readonly comments?: ReadonlyArray<PullRequestReviewLineInput>;
    }
  | {
      readonly operation: "merge";
      readonly number?: number;
      readonly method: "merge" | "squash" | "rebase" | "fast-forward";
      readonly headSha: string;
      readonly auto?: boolean;
      readonly stack?: boolean;
    }
  | {
      readonly operation: "watch";
      readonly number?: number;
      readonly until?: PullRequestWatchUntil;
      readonly prompt?: string;
      readonly base?: string;
    }
  | { readonly operation: "unwatch"; readonly number?: number }
  | { readonly operation: "ci-logs"; readonly check?: string; readonly tailLines: number }
  | { readonly operation: "ci-rerun"; readonly check?: string; readonly headSha?: string }
  | { readonly operation: "guide"; readonly number?: number }
  | { readonly operation: "guide-write"; readonly numbers?: ReadonlyArray<number> }
  | {
      readonly operation: "link";
      readonly numbers?: ReadonlyArray<number>;
      readonly urls?: ReadonlyArray<string>;
    }
  | {
      readonly operation: "unlink";
      readonly number?: number;
      readonly url?: string;
      readonly states?: ReadonlyArray<PullRequestLinkedState>;
    }
  | { readonly operation: "list-linked"; readonly states?: ReadonlyArray<PullRequestLinkedState> };

/**
 * Opens or changes the pull request of this thread's own delivery branch.
 *
 * The head is never the agent's to choose: the host resolves it from the
 * thread's delivery target. Plan refuses; an approval-gated posture asks the
 * person in the thread and sends the host's one-use approval for exactly this
 * command; Full access runs it as the person's standing choice. A merge asks
 * at every level unless a stored choice allows it, and below Full access a
 * comment skips its ask only on the Project's stored choice, and only on a
 * thread that has read no outside content. The operation
 * service checks that authority again before `gh` runs and journals the
 * result on the thread.
 */
async function pullRequestTemplateTool(options: CodeAppManagedToolsOptions, signal?: AbortSignal) {
  const read = await options.pullRequestTemplate?.(signal);
  if (read?.status === "found") {
    const { status, path, baseRef, text } = read;
    return { result: { status, path, baseRef, template: text }, isError: false };
  }
  if (read?.status === "none")
    return {
      result: { ...read, note: "The base branch has no pull request template." },
      isError: false,
    };
  return failure(
    "pull-request-template-unavailable",
    read?.reason === "base-not-fetched"
      ? "The base branch is not in this checkout, so its template cannot be read. Fetch it, then ask again."
      : "The pull request template could not be read in this checkout.",
  );
}

async function withThreadClosingLines(options: CodeAppManagedToolsOptions, body: string) {
  const issues = options.linkedIssues?.() ?? [];
  if (issues.length === 0) return body;
  return withLinkedIssueReferences({
    body,
    issues,
    baseRepository: options.thread.deliveryTarget.proposedBaseRepository,
    baseHost:
      options.pullRequestHost === undefined ? "github.com" : await options.pullRequestHost(),
  });
}

async function pullRequestTool(
  options: CodeAppManagedToolsOptions,
  input: PullRequestToolInput | undefined,
  signal?: AbortSignal,
) {
  if (input === undefined || options.pullRequestApproval === undefined) {
    return failure("invalid-pull-request-input");
  }
  // Read-only and reach-reducing operations are allowed in Plan mode.
  if (input.operation === "read") return pullRequestExtendedReadTool(options, input, signal);
  if (input.operation === "list") return pullRequestExtendedListTool(options, input, signal);
  if (input.operation === "list-linked") {
    return pullRequestExtendedListLinkedTool(options, input, signal);
  }
  if (input.operation === "unwatch") {
    return input.number !== undefined && options.pullRequestExtended?.unwatchExtended !== undefined
      ? options.pullRequestExtended.unwatchExtended(
          { windowId: options.windowId, threadId: options.thread.id, number: input.number },
          signal,
        )
      : unwatchPullRequestTool(options);
  }
  if (input.operation === "template") return pullRequestTemplateTool(options, signal);
  if (input.operation === "guide") {
    return input.number !== undefined && options.pullRequestExtended?.readGuide !== undefined
      ? options.pullRequestExtended.readGuide(
          { windowId: options.windowId, threadId: options.thread.id, number: input.number },
          signal,
        )
      : pullRequestGuideReadTool(options, signal);
  }
  const posture = currentPosture(options);
  if (posture === "plan") return failure("plan-mode-read-only", postureRefusal("plan"));
  if (input.operation === "force-push") return pullRequestForcePushTool(options, input, signal);
  if (input.operation === "watch") {
    if (input.number !== undefined || input.until !== undefined) {
      if (options.pullRequestExtended?.watchExtended === undefined) {
        return failure(
          "invalid-pull-request-input",
          "Watching a specific PR number or until mode is unavailable on this host.",
        );
      }
      if (isRoutineHostScope(options.windowId)) {
        return failure(
          "automation-recursion",
          "A turn Octant started on its own, such as a watch wake or a routine's run, cannot start a watch.",
        );
      }
      if (input.prompt !== undefined && asksUnderStrict(options, posture)) {
        const gitlab = (await options.projectForge?.().catch(() => undefined)) === "gitlab";
        const target = gitlab
          ? input.number === undefined
            ? "this thread’s merge request"
            : `merge request !${input.number}`
          : input.number === undefined
            ? "this thread’s pull request"
            : `pull request #${input.number}`;
        const base = input.base === undefined ? "" : ` into ${input.base}`;
        const gate = await askExtendedPullRequestApproval(
          options,
          `Resume this thread when ${target} merges${base}?\n${input.prompt}`,
          signal,
        );
        if (!gate.approved) return gate.response;
      }
      return options.pullRequestExtended.watchExtended(
        {
          windowId: options.windowId,
          threadId: options.thread.id,
          ...(input.number === undefined ? {} : { number: input.number }),
          ...(input.until === undefined ? {} : { until: input.until }),
          ...(input.prompt === undefined
            ? {}
            : {
                prompt: input.prompt,
                current: () =>
                  currentThreadIdentityFailure(options) === undefined &&
                  currentPosture(options) === posture,
              }),
          ...(input.base === undefined ? {} : { base: input.base }),
        },
        signal,
      );
    }
    return watchPullRequestTool(options, signal);
  }
  if (input.operation === "ci-logs") return pullRequestCiLogsTool(options, input, signal);
  if (input.operation === "ci-rerun") return pullRequestCiRerunTool(options, input, signal);
  if (input.operation === "guide-write") {
    return input.numbers !== undefined
      ? pullRequestGuideBatchWriteTool(options, input.numbers, signal)
      : pullRequestGuideWriteTool(options, signal);
  }
  if (input.operation === "link") return pullRequestExtendedLinkTool(options, input, signal);
  if (input.operation === "unlink") return pullRequestExtendedUnlinkTool(options, input, signal);
  if (input.operation === "review") return pullRequestExtendedReviewTool(options, input, signal);
  if (input.operation === "create") return pullRequestCreateTool(options, input, posture, signal);
  if (
    input.operation === "comment" &&
    (input.resolved !== undefined || input.number !== undefined)
  ) {
    return pullRequestExtendedRespondTool(options, input, signal);
  }
  // Both update paths must ask about the exact body the forge will receive.
  if (input.operation === "update" && input.number === undefined && input.body !== undefined) {
    input = { ...input, body: await withThreadClosingLines(options, input.body) };
  }
  if (
    input.operation === "update" &&
    (input.number !== undefined ||
      (input.requestReviewers?.length ?? 0) > 0 ||
      (input.removeReviewers?.length ?? 0) > 0)
  ) {
    return pullRequestExtendedUpdateTool(options, input, signal);
  }
  // Every merge on a GitLab Project goes to GitLab's own path before anything
  // is asked, so no card is shown for GitHub's merge, which cannot reach it.
  if (
    input.operation === "merge" &&
    (await options.projectForge?.().catch(() => undefined)) === "gitlab"
  ) {
    return pullRequestGitlabMergeTool(options, input, signal);
  }
  if (
    input.operation === "merge" &&
    (input.number !== undefined ||
      input.auto === true ||
      input.stack === true ||
      input.method === "fast-forward")
  ) {
    return pullRequestExtendedMergeTool(options, input, signal);
  }
  // Read once, before anything is asked: the answer to a prompt must not be
  // spent on a different rule than the one that raised it.
  const comment =
    input.operation === "comment"
      ? decidePullRequestComment({
          fullAccess: posture === "full-access",
          projectAllowsComments: options.projectAllowsComments?.() === true,
          readOutsideContent: options.threadReadOutsideContent?.() !== false,
        })
      : undefined;
  const scope = {
    operationId: operationId(options),
    threadId: options.thread.id,
    checkoutId: options.thread.checkoutId,
  };
  // The approval binds the command without its authorization (see
  // `approvalEffectDigest`), so the stand-in below is replaced, never sent.
  const unauthorized: PullRequestToolCommand =
    input.operation === "comment"
      ? {
          kind: "comment-pull-request",
          ...scope,
          body: input.body ?? "",
          ...(input.reviewThreadId === undefined ? {} : { reviewThreadId: input.reviewThreadId }),
          authorization: { kind: "full-access" },
        }
      : input.operation === "merge"
        ? {
            kind: "merge-pull-request",
            ...scope,
            method: input.method === "fast-forward" ? "rebase" : input.method,
            headSha: input.headSha,
            authorization: { kind: "full-access" },
          }
        : {
            kind: "update-pull-request",
            ...scope,
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.body === undefined ? {} : { body: input.body }),
            ...(input.draft === undefined ? {} : { draft: input.draft }),
            ...(input.addLabels === undefined ? {} : { addLabels: input.addLabels }),
            ...(input.removeLabels === undefined ? {} : { removeLabels: input.removeLabels }),
            ...(input.state === undefined ? {} : { state: input.state }),
            authorization: { kind: "full-access" },
          };
  let command = unauthorized;
  // A merge the person stored a choice for (the Project's setting, or the
  // routine that started this thread) goes ahead without asking; everything
  // else, and a merge with no such choice, asks.
  const standing = input.operation === "merge" ? options.standingMerge?.() : undefined;
  if (standing !== undefined && unauthorized.kind === "merge-pull-request") {
    command = { ...unauthorized, authorization: { kind: "standing", allowedBy: standing } };
  }
  // The Project's choice stands in for the per-post ask below Full access.
  else if (comment === "post-on-project-choice" && unauthorized.kind === "comment-pull-request") {
    command = { ...unauthorized, authorization: { kind: "standing", allowedBy: "project" } };
  }
  // A merge cannot be taken back, so it asks for this one act even at Full
  // access. A comment at Full access posts as the person's standing choice.
  // An update asks only under Strict below Full access, as the extended
  // update does; the host's gate reads Strict itself (see `#authorize`).
  else if (
    comment !== undefined
      ? comment === "ask"
      : input.operation === "update"
        ? asksUnderStrict(options, posture)
        : decidesCodeEffectsByApproval(posture) ||
          pullRequestChangeNeedsPerActApproval(input.operation === "merge" ? "merge" : "labels")
  ) {
    const outcome = await options.pullRequestApproval.request(unauthorized, signal);
    if (outcome.status !== "approved") {
      return failure(
        `pull-request-approval-${outcome.status}`,
        outcome.status === "denied"
          ? "The person declined this pull-request change. Nothing reached GitHub."
          : outcome.status === "too-large"
            ? "The title and body are too long to show whole in the approval, and an approval never covers text the person cannot read. Shorten them (about 1.5 KB together) and ask again. Nothing reached GitHub."
            : undefined,
      );
    }
    // The person answered while the thread could have moved on.
    const changed =
      currentThreadIdentityFailure(options) ??
      (currentPosture(options) === "plan" ? "plan-mode-read-only" : undefined);
    if (changed !== undefined) return failure(changed);
    if (signal?.aborted === true) return failure("tool-interrupted");
    command = {
      ...unauthorized,
      authorization: { kind: "approved", approvalId: outcome.approvalId },
    };
  }
  const result = await options.executeOperation(options.windowId, command);
  if (result.kind === "operation-failed") {
    return failure(result.failure.category, result.failure.message);
  }
  if (result.kind !== "pull-request-state") return failure("pull-request-unavailable");
  if (!("number" in result)) {
    return failure(
      result.failureCode === undefined
        ? "pull-request-unavailable"
        : `pull-request-${result.failureCode}`,
      pullRequestRefusal(result.failureCode),
    );
  }
  return {
    result: {
      status:
        input.operation === "update"
          ? "updated"
          : input.operation === "comment"
            ? "commented"
            : "merged",
      number: result.number,
      url: result.url,
      baseBranch: result.baseBranch,
      headBranch: result.headBranch,
      ...(result.draft === undefined ? {} : { draft: result.draft }),
    },
    isError: false,
  };
}

/**
 * An agent's `create`: push the thread's branch, then open its pull request,
 * then add its labels. Octant's own tools show no card outside Strict
 * (maintainer decision, 2026-12-07), so below Full access the host mints the
 * one-use approvals the push and the pull request need without a card, and
 * under Strict one card names every act. The push is never forced and never
 * reaches the base branch; a push that does not complete opens nothing.
 */
async function pullRequestCreateTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "create" }>,
  posture: ProviderExecutionPolicy,
  signal?: AbortSignal,
) {
  const target = options.thread.deliveryTarget;
  const scope = { threadId: options.thread.id, checkoutId: options.thread.checkoutId };
  const gitlab = (await options.projectForge?.().catch(() => undefined)) === "gitlab";
  // Before the push: a label GitLab cannot be given here would otherwise
  // leave a pushed branch and a merge request without it.
  if (gitlab && input.addLabels !== undefined) {
    return failure(
      "pull-request-labels-unavailable",
      "Labels on GitLab merge requests are not available in Octant yet. Nothing was pushed.",
    );
  }
  const forgeName = gitlab ? "GitLab" : "GitHub";
  // Naming the thread's own branch is the ordinary create.
  const named =
    input.head === undefined || input.head === target.branchIntent ? undefined : input.head;
  const create: PullRequestCreateCommands["create"] = {
    kind: "create-pull-request",
    operationId: operationId(options),
    ...scope,
    title: input.title,
    // The issues the thread is linked to close with the merge; the person
    // approves the body with those lines already in it.
    body: await withThreadClosingLines(options, input.body),
    ...(input.draft === undefined ? {} : { draft: input.draft }),
    ...(input.base === undefined ? {} : { baseBranch: input.base }),
    ...(named === undefined ? {} : { headBranch: named }),
    authorization: { kind: "full-access" },
  };
  const labels: PullRequestCreateCommands["labels"] =
    input.addLabels === undefined
      ? undefined
      : {
          kind: "update-pull-request",
          operationId: operationId(options),
          ...scope,
          addLabels: input.addLabels,
          authorization: { kind: "full-access" },
        };
  // A function, not a narrowed read: the signal can abort across each await.
  const interrupted = () => signal?.aborted === true;
  const planned =
    named === undefined
      ? await plannedCreatePush(options, input.base, signal)
      : await plannedNamedHeadPush(options, named, input.base, signal);
  if (interrupted()) return failure("tool-interrupted");
  if (planned.kind === "refused") return failure("named-head-refused", planned.reason);
  const push = planned.kind === "push" ? planned.command : undefined;

  let approvals:
    | {
        readonly push?: CodeApprovalId;
        readonly create: CodeApprovalId;
        readonly labels?: CodeApprovalId;
      }
    | undefined;
  // A push to the default branch asks as the default-branch rule says, at
  // Full access too; the host decides whether a card shows.
  if (
    decidesCodeEffectsByApproval(posture) ||
    (planned.kind === "push" && "defaultBranch" in planned && planned.defaultBranch)
  ) {
    const requestCreate = options.pullRequestApproval?.requestCreate;
    if (requestCreate === undefined) return failure("pull-request-approval-unavailable");
    const outcome = await requestCreate(
      {
        ...(push === undefined ? {} : { push }),
        create,
        ...(labels === undefined ? {} : { labels }),
      },
      signal,
    );
    if (outcome.status !== "approved") {
      return failure(
        `pull-request-approval-${outcome.status}`,
        outcome.status === "denied"
          ? `The person declined this push and pull request. Nothing was pushed and nothing reached ${forgeName}.`
          : outcome.status === "too-large"
            ? "The title and body are too long to show whole in the approval, and an approval never covers text the person cannot read. Shorten them (about 1.5 KB together) and ask again. Nothing was pushed."
            : undefined,
      );
    }
    // The person may have answered while the thread moved on.
    const changed =
      currentThreadIdentityFailure(options) ??
      (currentPosture(options) === "plan" ? "plan-mode-read-only" : undefined);
    if (changed !== undefined) return failure(changed);
    if (interrupted()) return failure("tool-interrupted");
    approvals = outcome;
  }
  const authorized = (
    approvalId: CodeApprovalId | undefined,
  ):
    | { readonly kind: "full-access" }
    | { readonly kind: "approved"; readonly approvalId: CodeApprovalId } =>
    approvalId === undefined ? { kind: "full-access" } : { kind: "approved", approvalId };

  let pushed: "pushed" | "up-to-date" | "skipped" =
    planned.kind === "up-to-date" ? "up-to-date" : "skipped";
  if (push !== undefined) {
    const pushResult = await options.executeOperation(
      options.windowId,
      { ...push, authorization: authorized(approvals?.push) },
      ...(named === undefined ? [] : [{ pushesNamedHead: true } as const]),
    );
    if (pushResult.kind === "operation-failed") {
      return failure(
        "push-failed",
        `${pushResult.failure.message} Nothing was opened on ${forgeName}.`,
      );
    }
    if (pushResult.kind !== "git-mutation-state" || pushResult.state !== "completed") {
      return failure(
        "push-failed",
        `${pushFailureText(pushResult)} Nothing was opened on ${forgeName}.`,
      );
    }
    pushed = "pushed";
  }

  const result = await options.executeOperation(options.windowId, {
    ...create,
    authorization: authorized(approvals?.create),
  });
  // A retry finds the branch up to date and does not push it again; the
  // agent is told the push already landed so it does not go looking for why.
  const afterPush = (message: string | undefined) =>
    pushed === "pushed"
      ? `${message === undefined ? "" : `${message} `}The branch was pushed; nothing was opened on ${forgeName}.`
      : message;
  if (result.kind === "operation-failed") {
    return failure(result.failure.category, afterPush(result.failure.message));
  }
  if (result.kind !== "pull-request-state") {
    return failure("pull-request-unavailable", afterPush(undefined));
  }
  if (!("number" in result)) {
    return failure(
      result.failureCode === undefined
        ? "pull-request-unavailable"
        : `pull-request-${result.failureCode}`,
      afterPush(pullRequestRefusal(result.failureCode)),
    );
  }
  if (result.state === "created") options.onPullRequestCreated?.();
  // The thread's own update finds the pull request from the thread's branch,
  // so a pull request opened from a named head is labelled by its number.
  const labelOutcome =
    labels === undefined
      ? undefined
      : named === undefined
        ? await addCreatedPullRequestLabels(options, {
            ...labels,
            authorization: authorized(approvals?.labels),
          })
        : await addNamedHeadPullRequestLabels(options, result.number, labels.addLabels ?? []);
  const notes = [
    ...(result.state === "created"
      ? []
      : [
          `This branch already had an open ${gitlab ? "merge" : "pull"} request; nothing new was created.`,
        ]),
    ...(planned.kind === "skipped" ? [planned.reason] : []),
  ];
  return {
    result: {
      status: result.state === "created" ? "created" : "already-open",
      number: result.number,
      url: result.url,
      baseBranch: result.baseBranch,
      headBranch: result.headBranch,
      ...(result.draft === undefined ? {} : { draft: result.draft }),
      ...(result.forge === "gitlab" ? { forge: "gitlab", reference: `!${result.number}` } : {}),
      pushed,
      ...(labelOutcome === undefined ? {} : { labels: labelOutcome }),
      ...(notes.length === 0 ? {} : { note: notes.join(" ") }),
    },
    isError: false,
  };
}

/**
 * What `create` pushes first: the thread's own delivery branch when the
 * checkout is on it and it is not the base, unless the remote already holds
 * exactly that commit. Anything else pushes nothing and says why.
 */
async function plannedCreatePush(
  options: CodeAppManagedToolsOptions,
  base: string | undefined,
  signal?: AbortSignal,
): Promise<
  | {
      readonly kind: "push";
      readonly command: NonNullable<PullRequestCreateCommands["push"]>;
      /** What the remote holds for the branch now, where the host could read it. */
      readonly remote: RemoteBranchHead | undefined;
      readonly remotes: ObservedRemotes;
    }
  | { readonly kind: "up-to-date" }
  | { readonly kind: "skipped"; readonly reason: string }
> {
  const target = options.thread.deliveryTarget;
  const branch = target.branchIntent;
  if (branch === target.proposedBaseBranch || branch === base) {
    return {
      kind: "skipped",
      reason: `Nothing was pushed: ${branch} is the base branch, and a pull request merges another branch into its base.`,
    };
  }
  return plannedOwnBranchPush(options, signal);
}

/** The push of the thread's own delivery branch, when the checkout is on it. */
async function plannedOwnBranchPush(
  options: CodeAppManagedToolsOptions,
  signal?: AbortSignal,
): ReturnType<typeof plannedCreatePush> {
  const target = options.thread.deliveryTarget;
  const branch = target.branchIntent;
  const observed = await options.executeOperation(options.windowId, {
    kind: "observe-git",
    operationId: operationId(options),
    threadId: options.thread.id,
    checkoutId: options.thread.checkoutId,
    gitOperationId: options.uuid() as CodeGitOperationId,
    maxDiffBytes: 1,
  });
  if (observed.kind !== "git-observed") {
    return {
      kind: "skipped",
      reason: "Nothing was pushed: the checkout's Git state could not be read.",
    };
  }
  if (observed.head.kind !== "branch" || observed.head.name !== branch) {
    return {
      kind: "skipped",
      reason: `Nothing was pushed: the checkout is not on this thread's branch ${branch}.`,
    };
  }
  const ref = `refs/heads/${branch}`;
  const remote = await options.remoteBranchHead?.(
    { remote: target.remoteName, remoteRef: ref },
    signal,
  );
  if (remote?.status === "found" && remote.oid === observed.head.oid) return { kind: "up-to-date" };
  return {
    kind: "push",
    remote,
    remotes: observed.remotes,
    command: {
      kind: "push-git",
      operationId: operationId(options),
      threadId: options.thread.id,
      checkoutId: options.thread.checkoutId,
      gitOperationId: options.uuid() as CodeGitOperationId,
      remote: target.remoteName,
      localRef: ref,
      remoteRef: ref,
      expectedHeadOid: observed.head.oid,
      expectedStateToken: observed.stateToken,
      confirmation: { remote: target.remoteName, refspec: `${ref}:${ref}` },
      authorization: { kind: "full-access" },
    } as NonNullable<PullRequestCreateCommands["push"]>,
  };
}

/**
 * Replaces the thread's own branch on the remote after a rebase or an amend.
 * It asks the person at every level, since a standing Full access grant never
 * covers a force-push, unless the Project lets agents replace their own branch
 * (docs/design/pull-requests.md). Nothing is asked when the remote does not
 * hold the commit the agent means to replace.
 */
async function pullRequestForcePushTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "force-push" }>,
  signal?: AbortSignal,
) {
  const branch = options.thread.deliveryTarget.branchIntent;
  // A thread in the Project's own checkout records the branch it found there
  // as its base too, so Git and the forge say whether that is the default
  // branch. Where neither can, a branch that is also the base counts as it.
  const alsoBase = branch === options.thread.deliveryTarget.proposedBaseBranch;
  const held = await options.branchWorktree?.(branch, signal);
  const mayBeDefault =
    held?.status === "checked-out"
      ? held.defaultBranch && (alsoBase || held.defaultBranchUnknown !== true)
      : alsoBase;
  if (mayBeDefault) {
    return failure(
      "force-push-refused",
      `This tool never force-pushes the repository's default branch, and ${branch} is it or could not be told apart from it. Nothing was pushed. Leave that push to the person.`,
    );
  }
  // A function, not a narrowed read: the signal can abort across each await.
  const interrupted = () => signal?.aborted === true;
  const planned = await plannedOwnBranchPush(options, signal);
  if (interrupted()) return failure("tool-interrupted");
  if (planned.kind === "skipped") return failure("force-push-refused", planned.reason);
  if (planned.kind === "up-to-date") {
    return { result: { status: "up-to-date", branch }, isError: false };
  }
  const { remote } = planned;
  if (remote?.status === "absent") {
    return failure(
      "force-push-refused",
      `The remote has no branch ${branch}, so there is nothing to replace. Nothing was pushed.`,
    );
  }
  if (remote?.status !== "found") {
    return failure(
      "force-push-refused",
      "The remote branch could not be read, so nothing was pushed.",
    );
  }
  if (remote.oid !== input.expectedHeadSha) {
    return failure(
      "force-push-refused",
      `The remote branch does not hold that commit; it holds ${remote.oid}. Fetch it and look at the commits you have not seen before you replace them. Nothing was pushed.`,
    );
  }
  const command: PullRequestToolCommand = {
    ...planned.command,
    force: {
      mode: "with-lease",
      expectedRemoteOid: input.expectedHeadSha as typeof planned.command.expectedHeadOid,
    },
  };
  // The Project's choice stands in for the card only where an ordinary push
  // shows none, and only for a branch known not to be the default one.
  const projectAllows =
    !alsoBase &&
    held?.status === "checked-out" &&
    !held.defaultBranch &&
    options.projectAllowsOwnBranchReplace?.() === true &&
    !asksUnderStrict(options, currentPosture(options));
  const authorization = projectAllows
    ? ({ kind: "standing", allowedBy: "project" } as const)
    : await forcePushApproval(options, command, planned.remotes, signal);
  if ("isError" in authorization) return authorization;
  // The thread may have moved on while the person decided or the remote was read.
  const changed =
    currentThreadIdentityFailure(options) ??
    (currentPosture(options) === "plan" ? "plan-mode-read-only" : undefined);
  if (changed !== undefined) return failure(changed);
  if (interrupted()) return failure("tool-interrupted");
  const result = await options.executeOperation(options.windowId, { ...command, authorization });
  if (result.kind === "operation-failed") return failure("push-failed", result.failure.message);
  if (result.kind === "git-mutation-state" && result.reason === "stale-state") {
    return failure(
      "push-failed",
      "This checkout's branch moved while the person decided, so nothing was pushed. Look at the branch, then ask again with force-push.",
    );
  }
  if (result.kind !== "git-mutation-state" || result.state !== "completed") {
    return failure(
      "push-failed",
      pushFailureText(result, "Fetch the branch and compare it before you try again."),
    );
  }
  return {
    result: {
      status: "force-pushed",
      branch,
      replaced: input.expectedHeadSha,
      head: planned.command.expectedHeadOid,
      ...(projectAllows ? { allowedBy: "project" } : {}),
    },
    isError: false,
  };
}

/** The person's approval for one force-push, or why there is none. */
async function forcePushApproval(
  options: CodeAppManagedToolsOptions,
  command: PullRequestToolCommand & { readonly kind: "push-git" },
  remotes: ObservedRemotes,
  signal?: AbortSignal,
) {
  const outcome = await options.pullRequestApproval?.request(command, signal);
  if (outcome?.status !== "approved") {
    return failure(
      `pull-request-approval-${outcome?.status ?? "unavailable"}`,
      outcome?.status === "denied"
        ? "The person declined this force-push. Nothing was pushed."
        : undefined,
    );
  }
  // The card names the remote. Git's lease holds wherever that name leads, so
  // it has to lead to the same address as when the person was asked.
  const now = await plannedOwnBranchPush(options, signal);
  if (
    now.kind === "push" &&
    remoteAddress(now.remotes, command.remote) !== remoteAddress(remotes, command.remote)
  ) {
    return failure(
      "force-push-refused",
      `The address of ${command.remote} changed while the person decided, so nothing was pushed. Look at the remote, then ask again with force-push.`,
    );
  }
  return { kind: "approved" as const, approvalId: outcome.approvalId };
}

function remoteAddress(remotes: ObservedRemotes, name: string): string {
  return JSON.stringify(remotes.find((remote) => remote.name === name)?.push ?? null);
}

/**
 * What `create` from a named head pushes first: that branch, when the host
 * finds it checked out in a worktree of this repository and it is not the
 * base, pushed to the same name and never forced, unless the remote already
 * holds its commit. Anything else opens nothing.
 */
async function plannedNamedHeadPush(
  options: CodeAppManagedToolsOptions,
  branch: string,
  base: string | undefined,
  signal?: AbortSignal,
): Promise<
  | {
      readonly kind: "push";
      readonly command: NonNullable<PullRequestCreateCommands["push"]>;
      readonly defaultBranch: boolean;
    }
  | { readonly kind: "up-to-date" }
  | { readonly kind: "refused"; readonly reason: string }
> {
  const target = options.thread.deliveryTarget;
  // A pull request merges its head into a different base, so the base is
  // never its head: this is what a pull request is, not a refusal.
  if (branch === target.proposedBaseBranch || branch === base) {
    return {
      kind: "refused",
      reason: `${branch} is the base branch, and a pull request merges another branch into its base. Nothing was pushed.`,
    };
  }
  const held = await options.branchWorktree?.(branch, signal);
  if (held?.status !== "checked-out") {
    return {
      kind: "refused",
      reason:
        held?.status === "absent"
          ? `This repository has no local branch ${branch}. Nothing was pushed.`
          : held?.status === "not-checked-out"
            ? `${branch} is not checked out in a worktree of this repository; create opens only from a branch a worktree holds. Nothing was pushed.`
            : `Where ${branch} is checked out could not be read. Nothing was pushed.`,
    };
  }
  // The push runs from this thread's checkout, which shares the repository's
  // refs; its state token is still the one the host checks.
  const observed = await options.executeOperation(options.windowId, {
    kind: "observe-git",
    operationId: operationId(options),
    threadId: options.thread.id,
    checkoutId: options.thread.checkoutId,
    gitOperationId: options.uuid() as CodeGitOperationId,
    maxDiffBytes: 1,
  });
  if (observed.kind !== "git-observed") {
    return {
      kind: "refused",
      reason: "The checkout's Git state could not be read. Nothing was pushed.",
    };
  }
  const ref = `refs/heads/${branch}`;
  const remote = await options.remoteBranchHead?.(
    { remote: target.remoteName, remoteRef: ref },
    signal,
  );
  if (remote?.status === "found" && remote.oid === held.oid) return { kind: "up-to-date" };
  return {
    kind: "push",
    command: {
      kind: "push-git",
      operationId: operationId(options),
      threadId: options.thread.id,
      checkoutId: options.thread.checkoutId,
      gitOperationId: options.uuid() as CodeGitOperationId,
      remote: target.remoteName,
      localRef: ref,
      remoteRef: ref,
      expectedHeadOid: held.oid,
      expectedStateToken: observed.stateToken,
      confirmation: { remote: target.remoteName, refspec: `${ref}:${ref}` },
      authorization: { kind: "full-access" },
    } as NonNullable<PullRequestCreateCommands["push"]>,
    defaultBranch: held.defaultBranch,
  };
}

/**
 * Labels for a pull request opened from a named head, added by the number
 * `create` answered with. Under Strict the one card before the push named
 * them, so nothing asks again here.
 */
async function addNamedHeadPullRequestLabels(
  options: CodeAppManagedToolsOptions,
  number: number,
  addLabels: ReadonlyArray<string>,
): Promise<
  | { readonly status: "added"; readonly labels: ReadonlyArray<string> }
  | { readonly status: "failed"; readonly error: string; readonly message: string }
> {
  const port = options.pullRequestExtended;
  if (port === undefined)
    return {
      status: "failed",
      error: "pull-request-unavailable",
      message: pullRequestRefusal(undefined),
    };
  const outcome = await port.updateExtended({
    windowId: options.windowId,
    threadId: options.thread.id,
    number,
    addLabels,
  });
  if (!outcome.isError) return { status: "added", labels: addLabels };
  const result =
    typeof outcome.result === "object" && outcome.result !== null ? outcome.result : {};
  const error = "error" in result && typeof result.error === "string" ? result.error : undefined;
  const message =
    "message" in result && typeof result.message === "string" ? result.message : undefined;
  return {
    status: "failed",
    error: error ?? "pull-request-unavailable",
    message: message ?? pullRequestRefusal(undefined),
  };
}

/** A label that cannot be added is reported beside the opened pull request, never as a failed create. */
async function addCreatedPullRequestLabels(
  options: CodeAppManagedToolsOptions,
  command: NonNullable<PullRequestCreateCommands["labels"]>,
): Promise<
  | { readonly status: "added"; readonly labels: ReadonlyArray<string> }
  | { readonly status: "failed"; readonly error: string; readonly message: string }
> {
  const result = await options.executeOperation(options.windowId, command);
  if (result.kind === "pull-request-state" && "number" in result) {
    return { status: "added", labels: command.addLabels ?? [] };
  }
  if (result.kind === "operation-failed") {
    return { status: "failed", error: result.failure.category, message: result.failure.message };
  }
  const code = result.kind === "pull-request-state" ? result.failureCode : undefined;
  return {
    status: "failed",
    error: code === undefined ? "pull-request-unavailable" : `pull-request-${code}`,
    message: pullRequestRefusal(code),
  };
}

/**
 * Why a push failed, as the host can tell it from Git's exit and porcelain
 * output. Git's stderr carries `remote:` lines a pre-receive hook or the forge
 * wrote, which are a stranger's words, so none of it reaches the thread here;
 * the agent can run the push in the shell to read them.
 */
function pushFailureText(
  result: CodeOperationResult,
  inShell = "Run the push in the shell to read Git's and the remote's own words.",
): string {
  if (result.kind !== "git-mutation-state") return "The push did not complete.";
  if (result.state === "failed") {
    // Lines the remote wrote (`remote: …`) never choose the category.
    const detail = (result.detail ?? "")
      .split("\n")
      .filter((line) => !/^remote:/i.test(line))
      .join("\n");
    if (result.unconfirmed === true) {
      return NETWORK_FAILURE.test(detail)
        ? `The push may not have reached the remote: the network failed before Git confirmed it. ${inShell}`
        : `The push may have reached the remote: the connection ended or the time limit ran out before Git confirmed it. ${inShell}`;
    }
    // The first line is the host's own category when Git reported a ref
    // status (see `failedPush`); the rest is Git's stderr, which carries the
    // remote's words, so only Git's own transport messages are read from it.
    const why = /^push status: not a fast-forward$/m.test(detail.split("\n")[0] ?? "")
      ? "the remote branch has commits this checkout does not, so it is not a fast-forward"
      : /^push status: (?:refused by the remote|rejected)$/.test(detail.split("\n")[0] ?? "")
        ? "the remote refused it"
        : /Authentication failed|Permission denied|could not read (?:Username|Password)|returned error: 40[13]/i.test(
              detail,
            )
          ? "the remote refused the sign-in"
          : /Repository not found|does not appear to be a git repository|returned error: 404/i.test(
                detail,
              )
            ? "the remote repository could not be found with this sign-in"
            : NETWORK_FAILURE.test(detail)
              ? "the network failed"
              : undefined;
    return why === undefined
      ? `The push failed. ${inShell}`
      : `The push failed: ${why}. ${inShell}`;
  }
  return result.reason === undefined
    ? `The push was ${result.state}.`
    : `The push was refused (${result.reason}).`;
}

const NETWORK_FAILURE =
  /Could not resolve host|Connection (?:refused|reset|timed out)|Network is unreachable|Operation timed out|unable to access|early EOF|unexpected disconnect/i;

async function pullRequestExtendedReadTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "read" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  return port.read(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.number === undefined ? {} : { number: input.number }),
      ...(input.include === undefined ? {} : { include: input.include }),
      ...(input.includeResolved === undefined ? {} : { includeResolved: input.includeResolved }),
    },
    signal,
  );
}

async function pullRequestExtendedListTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "list" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  return port.list(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.state === undefined ? {} : { state: input.state }),
      ...(input.involvement === undefined ? {} : { involvement: input.involvement }),
      ...(input.query === undefined ? {} : { query: input.query }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
    },
    signal,
  );
}

async function pullRequestExtendedListLinkedTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "list-linked" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  return port.listLinked(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.states === undefined ? {} : { states: input.states }),
    },
    signal,
  );
}

async function pullRequestExtendedLinkTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "link" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  return port.link(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.numbers === undefined ? {} : { numbers: input.numbers }),
      ...(input.urls === undefined ? {} : { urls: input.urls }),
    },
    signal,
  );
}

async function pullRequestExtendedUnlinkTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "unlink" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  return port.unlink(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.number === undefined ? {} : { number: input.number }),
      ...(input.url === undefined ? {} : { url: input.url }),
      ...(input.states === undefined ? {} : { states: input.states }),
    },
    signal,
  );
}

const PULL_REQUEST_APPROVAL_TOO_LARGE_MESSAGE =
  "The pull-request change is too long to show whole in the approval, and an approval never covers text the person cannot read. Shorten the text (about 1.5 KB together) and ask again. Nothing reached GitHub.";

async function askExtendedPullRequestApproval(
  options: CodeAppManagedToolsOptions,
  summary: string,
  signal?: AbortSignal,
  forge: "github" | "gitlab" = "github",
): Promise<
  | { readonly approved: true }
  | { readonly approved: false; readonly response: ReturnType<typeof failure> }
> {
  const approval = options.pullRequestExtendedApproval;
  if (approval === undefined) {
    return { approved: false, response: failure("pull-request-approval-unavailable") };
  }
  const trimmed = summary.trim();
  if (
    trimmed === "" ||
    new TextEncoder().encode(trimmed).byteLength > MAX_CODE_OPERATION_SUMMARY_BYTES
  ) {
    return {
      approved: false,
      response: failure("pull-request-approval-too-large", PULL_REQUEST_APPROVAL_TOO_LARGE_MESSAGE),
    };
  }
  const answer = await approval.request(trimmed, signal);
  if (answer !== "approved") {
    return {
      approved: false,
      response: failure(
        `pull-request-approval-${answer}`,
        answer === "denied"
          ? forge === "gitlab"
            ? "The person declined this merge request action. Nothing reached GitLab."
            : "The person declined this pull-request action. Nothing reached GitHub."
          : answer === "too-large"
            ? PULL_REQUEST_APPROVAL_TOO_LARGE_MESSAGE
            : undefined,
      ),
    };
  }
  const changed =
    currentThreadIdentityFailure(options) ??
    (currentPosture(options) === "plan" ? "plan-mode-read-only" : undefined);
  if (changed !== undefined) return { approved: false, response: failure(changed) };
  if (signal?.aborted === true) return { approved: false, response: failure("tool-interrupted") };
  return { approved: true };
}

/**
 * Whether one of Octant's own pull-request changes asks the person first.
 * Octant's own tools show no card outside Strict (maintainer decision,
 * 2026-12-07), so it asks only under Strict below Full access; a Strict that
 * cannot be read counts as Strict. Plan is refused before this is reached.
 */
function asksUnderStrict(
  options: Pick<CodeAppManagedToolsOptions, "strict">,
  posture: ProviderExecutionPolicy,
): boolean {
  return options.strict?.() !== false && decidesCodeEffectsByApproval(posture);
}

async function pullRequestExtendedReviewTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "review" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  const posture = currentPosture(options);
  // Octant's own tools show no card outside Strict (maintainer decision,
  // 2026-12-07), so a review, approving included, asks only under Strict
  // below Full access. The number is required only where a card shows,
  // because the card must name what it approves: without one the forge target
  // is resolved after the ask, and the person could allow an approval of a
  // pull request the card never named.
  const asks = asksUnderStrict(options, posture);
  if (asks) {
    // GitHub has no unapprove, so the port refuses it without a forge call;
    // deciding the forge first keeps the person from being asked to allow
    // something that can never happen.
    if (
      input.verdict === "unapprove" &&
      (await options.projectForge?.().catch(() => undefined)) !== "gitlab"
    ) {
      return failure(
        "pull-request-unapprove-unavailable",
        "GitHub has no unapprove: an approval stays until a later review replaces it. Nothing reached GitHub.",
      );
    }
    if (input.verdict === "approve" && input.number === undefined) {
      return failure(
        "invalid-pull-request-input",
        "Under Strict, approving a pull request requires number, so the ask can name it.",
      );
    }
    const label = input.number === undefined ? "this pull request" : `PR #${input.number}`;
    const head =
      input.expectedHeadSha === undefined ? "" : ` at head ${input.expectedHeadSha.slice(0, 12)}`;
    const lines: string[] = [
      input.verdict === "unapprove"
        ? `Withdraw your approval of ${label}?`
        : `Submit ${input.verdict} review on ${label}${head}?`,
    ];
    if (input.body !== undefined && input.body.length > 0) {
      lines.push("Body:", input.body);
    }
    for (const comment of input.comments ?? []) {
      const range =
        comment.startLine === undefined
          ? `${comment.path}:${comment.line}`
          : `${comment.path}:${comment.startLine}-${comment.line}`;
      lines.push(
        `Comment (${range}${comment.side === undefined ? "" : `, ${comment.side}`}): ${comment.body}`,
      );
    }
    const gate = await askExtendedPullRequestApproval(options, lines.join("\n"), signal);
    if (!gate.approved) return gate.response;
  }
  return port.review(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.number === undefined ? {} : { number: input.number }),
      verdict: input.verdict,
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.expectedHeadSha === undefined ? {} : { expectedHeadSha: input.expectedHeadSha }),
      ...(input.comments === undefined ? {} : { comments: input.comments }),
    },
    signal,
  );
}

async function pullRequestExtendedRespondTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "comment" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  const posture = currentPosture(options);
  const decision = decidePullRequestComment({
    fullAccess: posture === "full-access",
    projectAllowsComments: options.projectAllowsComments?.() === true,
    readOutsideContent: options.threadReadOutsideContent?.() !== false,
  });
  if (decision === "ask") {
    const label = input.number === undefined ? "this pull request" : `PR #${input.number}`;
    const actionLabel =
      input.resolved === true
        ? "Resolve review thread"
        : input.resolved === false
          ? "Reopen review thread"
          : "Comment";
    const lines: string[] = [
      `${actionLabel} on ${label}${
        input.reviewThreadId === undefined ? "" : ` (thread ${input.reviewThreadId})`
      }?`,
    ];
    if (input.body !== undefined && input.body.length > 0) {
      lines.push("Body:", input.body);
    }
    const gate = await askExtendedPullRequestApproval(options, lines.join("\n"), signal);
    if (!gate.approved) return gate.response;
  }
  return port.respondThread(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.number === undefined ? {} : { number: input.number }),
      ...(input.reviewThreadId === undefined ? {} : { reviewThreadId: input.reviewThreadId }),
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.resolved === undefined ? {} : { resolved: input.resolved }),
      // What this post stands on, for an authority that holds it again.
      claim:
        decision === "ask"
          ? "asked"
          : decision === "post-on-project-choice"
            ? "project-choice"
            : "full-access",
    },
    signal,
  );
}

async function pullRequestExtendedUpdateTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "update" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  if (asksUnderStrict(options, currentPosture(options))) {
    const label = input.number === undefined ? "this pull request" : `PR #${input.number}`;
    const lines: string[] = [`Allow pull request change on ${label}?`];
    if (input.draft !== undefined) {
      lines.push(input.draft ? "Turn it back into a draft" : "Mark it ready for review");
    }
    if (input.state !== undefined) {
      lines.push(input.state === "closed" ? "Close it (the branch stays)" : "Reopen it");
    }
    if ((input.addLabels?.length ?? 0) > 0) {
      lines.push(`Add labels: ${input.addLabels?.join(", ")}`);
    }
    if ((input.removeLabels?.length ?? 0) > 0) {
      lines.push(`Remove labels: ${input.removeLabels?.join(", ")}`);
    }
    if ((input.requestReviewers?.length ?? 0) > 0) {
      lines.push(`Request reviewers: ${input.requestReviewers?.join(", ")}`);
    }
    if ((input.removeReviewers?.length ?? 0) > 0) {
      lines.push(`Remove reviewers: ${input.removeReviewers?.join(", ")}`);
    }
    if (input.title !== undefined) {
      lines.push(`Title: ${input.title}`);
    }
    if (input.body !== undefined) {
      lines.push("Body:", input.body);
    }
    const gate = await askExtendedPullRequestApproval(options, lines.join("\n"), signal);
    if (!gate.approved) return gate.response;
  }
  return port.updateExtended(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.number === undefined ? {} : { number: input.number }),
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.draft === undefined ? {} : { draft: input.draft }),
      ...(input.addLabels === undefined ? {} : { addLabels: input.addLabels }),
      ...(input.removeLabels === undefined ? {} : { removeLabels: input.removeLabels }),
      ...(input.requestReviewers === undefined ? {} : { requestReviewers: input.requestReviewers }),
      ...(input.removeReviewers === undefined ? {} : { removeReviewers: input.removeReviewers }),
      ...(input.state === undefined ? {} : { state: input.state }),
    },
    signal,
  );
}

async function pullRequestExtendedMergeTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "merge" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  const standing = options.standingMerge?.();
  if (standing === undefined) {
    const label = input.number === undefined ? "this pull request" : `PR #${input.number}`;
    const mode = input.auto ? "Enable auto-merge for" : input.stack ? "Stack-merge" : "Merge";
    const gate = await askExtendedPullRequestApproval(
      options,
      `${mode} ${label} using ${input.method} at head ${input.headSha.slice(0, 12)}?`,
      signal,
    );
    if (!gate.approved) return gate.response;
  }
  return port.mergeExtended(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.number === undefined ? {} : { number: input.number }),
      method: input.method,
      headSha: input.headSha,
      ...(input.auto === undefined ? {} : { auto: input.auto }),
      ...(input.stack === undefined ? {} : { stack: input.stack }),
      ...(standing === undefined ? {} : { standing }),
    },
    signal,
  );
}

/**
 * An agent's merge on a GitLab Project: by number or by the thread's branch,
 * auto-merge, or the stack below it. It asks for this one act unless a
 * stored choice stands in, as on GitHub, and says which to GitLab's authority,
 * which reads Plan and that choice again before anything reaches GitLab.
 */
async function pullRequestGitlabMergeTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "merge" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port === undefined) return failure("pull-request-unavailable");
  if (input.method === "fast-forward") {
    return failure("invalid-pull-request-input", GITLAB_FAST_FORWARD);
  }
  const standing = options.standingMerge?.();
  if (standing === undefined) {
    const label =
      input.number === undefined ? "this thread's merge request" : `merge request !${input.number}`;
    const mode = input.auto ? "Enable auto-merge for" : input.stack ? "Stack-merge" : "Merge";
    const gate = await askExtendedPullRequestApproval(
      options,
      `${mode} ${label} on GitLab using ${input.method} at head ${input.headSha.slice(0, 12)}?`,
      signal,
      "gitlab",
    );
    if (!gate.approved) return gate.response;
  }
  return port.mergeExtended(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      ...(input.number === undefined ? {} : { number: input.number }),
      method: input.method,
      headSha: input.headSha,
      ...(input.auto === undefined ? {} : { auto: input.auto }),
      ...(input.stack === undefined ? {} : { stack: input.stack }),
      claim: standing === undefined ? "asked" : { standing },
    },
    signal,
  );
}

async function pullRequestGuideBatchWriteTool(
  options: CodeAppManagedToolsOptions,
  numbers: ReadonlyArray<number>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestExtended;
  if (port?.writeGuides === undefined) return failure("pull-request-guide-unavailable");
  const asks = asksUnderStrict(options, currentPosture(options));
  const confirm = asks
    ? async (batch: ReadonlyArray<number>) => {
        const gate = await askExtendedPullRequestApproval(
          options,
          `Write review guides for ${batch.length} pull request(s): ${batch.map((n) => `#${n}`).join(", ")}? Each runs on this Project's guide model and is billed.`,
          signal,
        );
        return gate.approved;
      }
    : undefined;
  return port.writeGuides(
    {
      windowId: options.windowId,
      threadId: options.thread.id,
      numbers,
      ...(confirm === undefined ? {} : { confirm }),
    },
    signal,
  );
}

/**
 * Lets the host wake this thread when its own pull request changes. The host
 * resolves which pull request, and nobody is asked at any level: a watch
 * changes nothing on the forge and ends by its own wake and lifetime limits.
 * Those limits hold only if a wake cannot start the next watch, so a turn the
 * host started on its own is refused.
 */
async function watchPullRequestTool(options: CodeAppManagedToolsOptions, signal?: AbortSignal) {
  const port = options.pullRequestWatch;
  if (port === undefined) return failure("pull-request-watch-unavailable");
  if (isRoutineHostScope(options.windowId)) {
    return failure(
      "automation-recursion",
      "A turn Octant started on its own, such as a watch wake or a routine's run, cannot start a watch: a wake must not renew its own watch. Mention it in your reply instead.",
    );
  }
  let outcome: PullRequestWatchOutcome;
  try {
    outcome = await port.watch(signal);
  } catch {
    return failure("pull-request-watch-unavailable");
  }
  return pullRequestWatchResult(outcome);
}

/**
 * Reads the end of the failed job logs on this thread's own pull request.
 * Nobody is asked at any level: it changes nothing on the forge. The result
 * is outside content, so the taint wrapper marks the thread before the model
 * reads it.
 */
async function pullRequestCiLogsTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "ci-logs" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestCi;
  if (port === undefined) return failure("pull-request-ci-unavailable");
  let outcome: PullRequestCiLogsOutcome;
  try {
    outcome = await port.logs(
      {
        ...(input.check === undefined ? {} : { check: input.check }),
        tailLines: input.tailLines,
      },
      signal,
    );
  } catch {
    return failure("pull-request-ci-unavailable");
  }
  if (outcome.status === "refused") {
    return failure(`pull-request-ci-${outcome.reason}`, pullRequestCiRefusal(outcome.reason));
  }
  if (outcome.status === "unavailable") return pullRequestCiUnavailable();
  return {
    result: {
      status: "read",
      number: outcome.target.number,
      ...(outcome.target.forge === "gitlab" && {
        forge: "gitlab",
        reference: `!${outcome.target.number}`,
      }),
      headSha: outcome.headSha,
      logs: outcome.logs.map((entry) =>
        entry.status === "log" ? entry : { ...entry, why: missingCiLogReason(entry.reason) },
      ),
      ...(outcome.running.length === 0 ? {} : { running: outcome.running }),
      ...(outcome.logs.length === 0
        ? {
            note:
              outcome.running.length === 0
                ? "No check on the current head has failed."
                : "No check on the current head has failed yet; some are still running.",
          }
        : {}),
    },
    isError: false,
  };
}

/**
 * Reruns failed CI on this thread's own pull request's current head. Plan
 * refuses before this is reached; under Strict below Full access the person
 * is asked about exactly the checks the host planned, and the forge refuses
 * the rerun if a push moved the head while they answered.
 */
async function pullRequestCiRerunTool(
  options: CodeAppManagedToolsOptions,
  input: Extract<PullRequestToolInput, { operation: "ci-rerun" }>,
  signal?: AbortSignal,
) {
  const port = options.pullRequestCi;
  if (port === undefined) return failure("pull-request-ci-unavailable");
  const asks = asksUnderStrict(options, currentPosture(options));
  const approval = options.pullRequestCiApproval;
  if (asks && approval === undefined) return failure("pull-request-ci-rerun-unavailable");
  const confirm =
    asks && approval !== undefined
      ? async (plan: PullRequestCiRerunPlanSummary): Promise<PullRequestCiConfirmation> => {
          const answer = await approval.request(plan, signal);
          if (answer !== "approved") return answer;
          // The person answered while the thread could have moved on.
          if (
            currentThreadIdentityFailure(options) !== undefined ||
            currentPosture(options) === "plan" ||
            signal?.aborted === true
          ) {
            return "cancelled";
          }
          return "approved";
        }
      : undefined;
  let outcome: PullRequestCiRerunOutcome;
  try {
    outcome = await port.rerun(
      {
        ...(input.check === undefined ? {} : { check: input.check }),
        ...(input.headSha === undefined ? {} : { headSha: input.headSha }),
        ...(confirm === undefined ? {} : { confirm }),
      },
      signal,
    );
  } catch {
    return failure("pull-request-ci-unavailable");
  }
  switch (outcome.status) {
    case "rerun":
      return {
        result: {
          status: "rerun",
          number: outcome.target.number,
          ...(outcome.target.forge === "gitlab" && {
            forge: "gitlab",
            reference: `!${outcome.target.number}`,
          }),
          headSha: outcome.headSha,
          checks: outcome.checks,
          note:
            outcome.target.forge === "gitlab"
              ? "The retry has started. Watch the merge request for the result."
              : "The rerun has started. Watch the pull request rather than polling for the result.",
        },
        isError: false,
      };
    case "not-confirmed":
      return failure(
        `pull-request-ci-rerun-${outcome.answer}`,
        outcome.answer === "denied"
          ? "The person declined this rerun. Nothing was rerun."
          : undefined,
      );
    case "refused":
      return failure(`pull-request-ci-${outcome.reason}`, pullRequestCiRefusal(outcome.reason));
    case "failed":
      return failure(
        "pull-request-ci-rerun-failed",
        outcome.rerun.length === 0
          ? "Octant could not confirm whether the rerun started. Check CI before trying again."
          : `Only these retries were confirmed to have started — ${outcome.rerun.join(", ")}. Check CI before trying again.`,
      );
    case "unavailable":
      return pullRequestCiUnavailable();
  }
}

/**
 * The review guide of this thread's own pull request. Nobody is asked; the
 * guide is model output over the pull request, so the taint wrapper marks
 * the thread as having read outside content.
 */
async function pullRequestGuideReadTool(options: CodeAppManagedToolsOptions, signal?: AbortSignal) {
  const port = options.pullRequestGuide;
  if (port === undefined) return failure("pull-request-guide-unavailable");
  const outcome = await port.read(signal).catch(() => undefined);
  if (outcome === undefined) return failure("pull-request-guide-unavailable");
  if (outcome.status === "refused") {
    return failure(`pull-request-guide-${outcome.reason}`, pullRequestGuideRefusal(outcome.reason));
  }
  const { guide, stale, running } = outcome.view;
  return {
    result: {
      status: "read",
      number: outcome.number,
      ...(guide === undefined
        ? { note: running ? "A guide is being written." : "No guide has been written yet." }
        : { headSha: guide.headSha, stale, running, stops: guide.stops }),
    },
    isError: false,
  };
}

/**
 * Asks for a guide on this thread's own pull request. The run is billed on
 * the person's guide model; under Strict below Full access the person is
 * asked first, and outside Strict it runs with no card (maintainer decision,
 * 2026-12-08: billed tools follow Octant's own tools). Plan refuses before
 * this is reached.
 */
async function pullRequestGuideWriteTool(
  options: CodeAppManagedToolsOptions,
  signal?: AbortSignal,
) {
  const port = options.pullRequestGuide;
  if (port === undefined) return failure("pull-request-guide-unavailable");
  const asks = asksUnderStrict(options, currentPosture(options));
  const approval = options.pullRequestGuideApproval;
  if (asks && approval === undefined) return failure("pull-request-guide-write-unavailable");
  // Set by the ask; read after the port settles, which TypeScript cannot follow into a closure.
  const asked: { answer: PullRequestCiConfirmation } = { answer: "approved" };
  const confirm =
    asks && approval !== undefined
      ? async (pullRequest: { readonly number: number }) => {
          asked.answer = await approval.request(pullRequest, signal);
          if (
            asked.answer === "approved" &&
            (currentThreadIdentityFailure(options) !== undefined ||
              currentPosture(options) === "plan" ||
              signal?.aborted === true)
          ) {
            asked.answer = "cancelled";
          }
          return asked.answer === "approved";
        }
      : undefined;
  const outcome = await port
    .write(confirm === undefined ? {} : { confirm }, signal)
    .catch(() => undefined);
  if (outcome === undefined) return failure("pull-request-guide-unavailable");
  switch (outcome.status) {
    case "written":
      return {
        result: {
          status: "written",
          number: outcome.number,
          headSha: outcome.headSha,
          stops: outcome.stops,
          note: "Read the guide with operation guide.",
        },
        isError: false,
      };
    case "not-confirmed":
      return failure(
        `pull-request-guide-write-${asked.answer}`,
        asked.answer === "denied" ? "The person declined this guide run. Nothing ran." : undefined,
      );
    case "refused":
      return failure(
        `pull-request-guide-${outcome.reason}`,
        pullRequestGuideRefusal(outcome.reason),
      );
    case "failed":
      return failure(
        `pull-request-guide-${outcome.reason}`,
        pullRequestGuideRefusal(outcome.reason),
      );
  }
}

function pullRequestGuideRefusal(reason: string): string {
  switch (reason) {
    case "not-effective":
      return "No pull request guide writer is active. Ask the person to turn on Pull-request review guide in Settings › Integrations.";
    case "no-model":
      return "No guide model is picked for this Project. Ask the person to pick one in Project settings.";
    case "running":
      return "A guide is already being written for this pull request. Read it with guide when it settles.";
    case "spend-ceiling":
      return "This thread's spend ceiling was reached, so no guide was written.";
    case "head-stale":
      return "A push landed while the guide was being written, so it was not kept. Ask again for the new head.";
    case "invalid-output":
      return "The guide model's reply was not a usable guide (not JSON, or over 16 KB).";
    case "no-pull-request":
      return "This thread has no open pull request Octant knows of.";
    case "ambiguous-pull-request":
      return "More than one open pull request is linked to this thread, so Octant cannot tell which to guide.";
    case "gitlab":
      return "The Guide does not run on GitLab merge requests yet.";
    default:
      return "The guide is unavailable right now.";
  }
}

function pullRequestCiUnavailable() {
  return failure(
    "pull-request-ci-unavailable",
    "CI could not be reached. Check the Project’s forge connection and sign-in.",
  );
}

function missingCiLogReason(reason: ForgeCiMissingLogReason): string {
  switch (reason) {
    case "running":
      return "This check is still running. Read again after it finishes, or watch the pull request.";
    case "expired":
      return "This job's log has expired under the repository's log retention.";
    case "external":
      return "This check is not a GitHub Actions job (a commit status or another app's check), so it has no log Octant can read. Its details live with that service.";
    case "passed":
      return "This check did not fail.";
    case "unavailable":
      return "No log was available for this job.";
    case "not-read":
      return "This check exceeded the log limit for one read. Name it to read its log.";
    case "other-commit":
      return "This check links a run of another commit, not the pull request's current head, so its log is not read.";
  }
}

function pullRequestCiRefusal(
  reason:
    | Extract<PullRequestCiLogsOutcome, { status: "refused" }>["reason"]
    | Extract<PullRequestCiRerunOutcome, { status: "refused" }>["reason"],
): string {
  switch (reason) {
    case "no-pull-request":
      return "This thread has no open pull request Octant knows of. Create one first.";
    case "ambiguous-pull-request":
      return "More than one open pull request is linked to this thread, so Octant cannot tell whose CI to use.";
    case "not-authorized":
      return "This Project does not connect that pull request's repository on this window.";
    case "not-open":
      return "That pull request is not open.";
    case "thread-unavailable":
      return "This thread is archived or completed, so it no longer acts on its pull request.";
    case "pull-request-replaced":
      return "The pull request at that number is no longer the one linked to this thread, so nothing was read or rerun.";
    case "no-such-check":
      return "The current head has no check with that exact name. Call ci-logs without check to see the failing ones.";
    case "superseded-head":
      return "That run belongs to an older push, not the pull request's current head. Read the logs again and rerun the current head's checks.";
    case "no-failed-checks":
      return "No check on the current head has failed, so there is nothing to rerun.";
    case "not-failed":
      return "That check did not fail, so there is nothing to rerun.";
    case "external-check":
      return "That check is not a GitHub Actions job, so Octant cannot rerun it. Its own service reruns it.";
    case "still-running":
      return "That workflow run is still in progress. Wait until it finishes.";
    case "rerun-limit":
      return "This request exceeds the remaining allowance of up to 3 retries. Fix the cause or ask the person.";
    case "run-changed":
      return "That workflow run was rerun by someone else after the person was asked, so its failed jobs may differ. Read the logs again before asking for another rerun.";
  }
}

async function unwatchPullRequestTool(options: CodeAppManagedToolsOptions) {
  const port = options.pullRequestWatch;
  if (port === undefined) return failure("pull-request-watch-unavailable");
  try {
    return pullRequestWatchResult(await port.unwatch());
  } catch {
    return failure("pull-request-watch-unavailable");
  }
}

function pullRequestWatchResult(outcome: PullRequestWatchOutcome) {
  switch (outcome.status) {
    case "watching":
      return {
        result: {
          status: "watching",
          number: outcome.target.number,
          ...(outcome.target.forge === "gitlab" && {
            forge: "gitlab",
            reference: `!${outcome.target.number}`,
          }),
          until: outcome.until,
          note: outcome.alreadyWatching
            ? "This thread was already watching its pull request; nothing new was turned on."
            : "Octant starts a new turn here when something changes. End this turn normally; do not poll.",
        },
        isError: false,
      };
    case "unwatched":
      return {
        result: {
          status: "unwatched",
          number: outcome.target.number,
          ...(outcome.target.forge === "gitlab" && {
            forge: "gitlab",
            reference: `!${outcome.target.number}`,
          }),
        },
        isError: false,
      };
    case "not-watching":
      return { result: { status: "not-watching" }, isError: false };
    case "refused":
      return failure(
        `pull-request-watch-${outcome.reason}`,
        pullRequestWatchRefusal(outcome.reason),
      );
    case "unavailable":
      return failure(
        "pull-request-watch-unavailable",
        "The watch could not start. Check the Project’s forge connection and sign-in.",
      );
  }
}

function pullRequestWatchRefusal(
  reason: Extract<PullRequestWatchOutcome, { status: "refused" }>["reason"],
): string {
  switch (reason) {
    case "no-pull-request":
      return "This thread has no open pull request Octant knows of. Create one first, or ask the person to open the Pull requests list so Octant sees it.";
    case "ambiguous-pull-request":
      return "More than one open pull request is linked to this thread, so Octant cannot tell which one to watch.";
    case "not-authorized":
      return "This Project does not connect that pull request's repository on this window.";
    case "not-open":
      return "That pull request is not open.";
    case "thread-unavailable":
      return "This thread is archived or completed, so nothing can wake it.";
    case "watched-by-another-thread":
      return "Another thread is already watching this pull request.";
  }
}

function pullRequestRefusal(code: string | undefined): string {
  switch (code) {
    case "invalid-base":
      return "That base has no open pull request in this repository, so a stacked pull request cannot sit on it. Name an open branch, or leave base out.";
    case "not-found":
      return "This thread's branch has no open pull request to change. Create one first.";
    case "no-remote":
      return "This checkout has no GitHub remote.";
    case "invalid":
      return "GitHub refused that input. Check the text, labels, and review thread id.";
    case "label-not-found":
      return "The repository has no such label, and this tool does not create labels.";
    case "not-open":
      return "That pull request is not open.";
    case "not-closed":
      return "That pull request is not closed, or it was merged and cannot be reopened.";
    case "already-merged":
      return "That pull request is already merged.";
    case "sha-mismatch":
      return "The pull request's head moved since the person saw it. Read it again and ask again.";
    case "checks-not-passing":
      return "The repository's required checks have not all passed, so nothing was merged.";
    case "checks-unknown":
      return "The required checks could not be read, so nothing was merged.";
    case "not-mergeable":
      return "GitHub says the pull request is not mergeable right now, so nothing was merged.";
    default:
      return "GitHub could not be reached or refused the change. Check that the branch is pushed and GitHub access is signed in.";
  }
}

/** One agent's terminal, whoever it belongs to: a thread or a child run. */
export interface AgentTerminalPort {
  /** Throws when nothing was started yet. */
  readonly read: () => Promise<CodeOperationTerminalSnapshot>;
  /**
   * Undefined once it runs; otherwise what the agent is told. `approved` says
   * the person allowed this very call's start, and covers no later call.
   */
  readonly start: (approved: boolean) => Promise<TerminalToolAnswer | undefined>;
  /** Undefined once the input reached it; otherwise what the agent is told. */
  readonly write: (data: string) => Promise<TerminalToolAnswer | undefined>;
  readonly stop: () => Promise<TerminalToolAnswer>;
  readonly interrupt?: () => Promise<CodeOperationTerminalSnapshot>;
  readonly terminate?: () => Promise<unknown>;
  /**
   * Kept with the terminal across turns: the shell it started in, which the
   * completion line is written for, and the marker of a run's command still
   * running in it. Absent reads as a POSIX shell with nothing running.
   */
  readonly agentCommand?: {
    readonly read: () => Promise<{
      readonly shell?: string;
      readonly pending?: string;
      readonly interrupted?: boolean;
      readonly shellAtPrompt?: boolean;
    }>;
    readonly note: (pending: string | undefined) => Promise<void>;
    /** The agent sent Ctrl-C to that command. */
    readonly interrupted: () => Promise<void>;
  };
}

export interface TerminalToolAnswer {
  readonly result: unknown;
  readonly isError: boolean;
}

export interface AgentTerminalToolOptions {
  readonly terminal: AgentTerminalPort;
  readonly uuid: () => string;
  /** What keeps the terminal from running now: a stale caller, or Plan. */
  readonly authorityFailure: () => string | undefined;
  readonly posture: () => ProviderExecutionPolicy;
  /**
   * Asks the person to let the agent type one command, whose card holds `text`
   * and nothing beside it; `starts` says whether the same answer also starts
   * the terminal. Absent where nobody can be asked, where the terminal then
   * runs only at Full access.
   */
  readonly approve?:
    | ((
        input: { readonly text: string; readonly starts: boolean },
        signal?: AbortSignal,
      ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">)
    | undefined;
  readonly onActivity?: (() => void) | undefined;
  /** Marks what a command returned as outside content; help is the host's own text and is not. */
  readonly markResults?: ((tools: AppManagedToolSet) => AppManagedToolSet) | undefined;
  readonly wait?: ((milliseconds: number) => Promise<void>) | undefined;
}

/** `octant_terminal` over one agent's terminal, with the same approvals and bounds everywhere. */
export function createAgentTerminalTools(options: AgentTerminalToolOptions): AppManagedToolSet {
  const tools: AppManagedToolSet = {
    definitions: [terminalDefinition],
    execute: async ({ name, inputJson, signal }) => {
      if (signal?.aborted) return failure("tool-interrupted");
      if (name !== CODE_TERMINAL_TOOL_NAME) return failure("tool-unavailable");
      const refused = options.authorityFailure();
      if (refused !== undefined) return failure(refused, postureRefusal(refused));
      return terminalTool(options, parseTerminalInput(inputJson), signal);
    },
  };
  return withToolFamilyHelp(options.markResults?.(tools) ?? tools, CODE_TOOL_HELP);
}

/** A checkout thread's own terminal, through the operations its routes also run. */
function codeTerminalOptions(options: CodeAppManagedToolsOptions): AgentTerminalToolOptions {
  const scope = {
    threadId: options.thread.id,
    checkoutId: options.thread.checkoutId,
    terminalId: options.thread.id as unknown as CodeTerminalId,
  } as const;
  const startCommand = (): CodeOperationCommand => ({
    kind: "start-terminal",
    operationId: operationId(options),
    ...scope,
    columns: 100,
    rows: 30,
    credentialRefs: [],
  });
  // An approval that starts the terminal is minted for exactly this command.
  let approvedStart: CodeOperationCommand | undefined;
  const { interrupt, terminate, readAgentCommand, noteAgentCommand, noteAgentInterrupt } =
    options.terminal;
  const { terminalApproval } = options;
  return {
    terminal: {
      read: () => options.terminal.read(options.windowId, scope),
      start: async (approved) => {
        const command = (approved ? approvedStart : undefined) ?? startCommand();
        approvedStart = undefined;
        const started = await options.executeOperation(options.windowId, command);
        return started.kind === "terminal-state" && started.state === "running"
          ? undefined
          : operationResult(started, options, scope);
      },
      write: async (data) => {
        const written = await options.executeOperation(options.windowId, {
          kind: "write-terminal",
          operationId: operationId(options),
          ...scope,
          data,
        });
        return written.kind === "operation-failed"
          ? operationResult(written, options, scope)
          : undefined;
      },
      stop: async () =>
        operationResult(
          await options.executeOperation(options.windowId, {
            kind: "stop-terminal",
            operationId: operationId(options),
            ...scope,
          }),
          options,
          scope,
        ),
      ...(interrupt === undefined ? {} : { interrupt: () => interrupt(options.windowId, scope) }),
      ...(terminate === undefined ? {} : { terminate: () => terminate(options.windowId, scope) }),
      ...(readAgentCommand === undefined ||
      noteAgentCommand === undefined ||
      noteAgentInterrupt === undefined
        ? {}
        : {
            agentCommand: {
              read: () => readAgentCommand(options.windowId, scope),
              note: (pending: string | undefined) =>
                noteAgentCommand(options.windowId, scope, pending),
              interrupted: () => noteAgentInterrupt(options.windowId, scope),
            },
          }),
    },
    uuid: options.uuid,
    authorityFailure: () => terminalAuthorityFailure(options),
    posture: () => currentPosture(options),
    approve:
      terminalApproval === undefined
        ? undefined
        : ({ text, starts }, signal) => {
            approvedStart = starts ? startCommand() : undefined;
            return terminalApproval.request(
              { text, ...(approvedStart === undefined ? {} : { start: approvedStart }) },
              signal,
            );
          },
    onActivity: options.onCheckoutActivity,
    wait: options.wait,
  };
}

async function terminalTool(
  options: AgentTerminalToolOptions,
  input: TerminalToolInput | undefined,
  signal?: AbortSignal,
) {
  if (input === undefined) return failure("invalid-terminal-input");
  const { terminal } = options;
  if (input.operation === "stop") return terminal.stop();
  // Neither a command nor a key: nothing to run, or to ask a person about.
  if (
    (input.operation === "run" && input.command?.trim() === "") ||
    (input.operation === "write" && input.command === "")
  )
    return failure("terminal-command-required");

  let snapshot: CodeOperationTerminalSnapshot | undefined;
  try {
    snapshot = await terminal.read();
  } catch {
    // A missing terminal is an ordinary first-run state. Starting it remains a
    // server-authorized operation, while reads never replace a UI observer.
  }
  const commandState = async () =>
    (await terminal.agentCommand?.read().catch(() => undefined)) ?? {};
  // A command an earlier run left running, such as a dev server, still owns
  // the terminal's input: a new run typed then went to it, not to the shell.
  // Its exit code, once it ends, is reported on the next read.
  const earlier = snapshot === undefined ? {} : await commandState();
  if (snapshot !== undefined && earlier.pending !== undefined) {
    const finished =
      snapshot.status === "running"
        ? completedCommand(
            snapshot,
            terminalCompletion(earlier.shell ?? "/bin/sh", earlier.pending).pattern,
          )
        : undefined;
    // A command the agent interrupted that printed no completion (zsh drops
    // the rest of the line on Ctrl-C) but left its shell in the foreground no
    // longer holds the terminal, and its exit code is unknown. The foreground
    // alone cannot say the shell is at its prompt rather than in its own
    // `read`, so a command never interrupted stays busy until it ends or is
    // stopped.
    const abandoned =
      finished === undefined &&
      snapshot.status === "running" &&
      earlier.interrupted === true &&
      earlier.shellAtPrompt === true;
    if (finished !== undefined || abandoned || snapshot.status !== "running")
      await terminal.agentCommand?.note(undefined).catch(() => undefined);
    if (abandoned && input.operation === "read")
      return terminalSnapshot(snapshot, { commandCompleted: false, commandEnded: true });
    if (
      finished === undefined &&
      !abandoned &&
      snapshot.status === "running" &&
      input.operation === "run"
    )
      return failure(
        "terminal-busy",
        "A command an earlier run started is still running in this terminal, so a new command would go to it rather than to the shell. Use read to check it, write to send it input, or stop to end it.",
      );
    if (input.operation === "read")
      return finished ?? terminalSnapshot(snapshot, { commandCompleted: false });
  }
  // Below Full access each command the agent types asks the person first,
  // naming it, as a provider's own shell asks per command at that level. A
  // terminal the agent starts is covered by the same answer.
  const starts = input.operation === "run" && snapshot?.status !== "running";
  let approvedStart = false;
  if (
    (input.operation === "run" || input.operation === "write") &&
    input.command !== undefined &&
    options.posture() !== "full-access"
  ) {
    if (options.approve === undefined) return failure("terminal-approval-required");
    const outcome = await options.approve(
      { text: terminalInputText(input.command), starts },
      signal,
    );
    if (outcome !== "approved") return failure(`terminal-approval-${outcome}`);
    approvedStart = starts;
    const changed = options.authorityFailure();
    if (changed !== undefined) return failure(changed, postureRefusal(changed));
    if (signal?.aborted === true) return failure("tool-interrupted");
  }
  if (starts) {
    const refused = await terminal.start(approvedStart);
    if (refused !== undefined) return refused;
    snapshot = await terminal.read();
  }
  if (snapshot === undefined) return failure("terminal-unavailable");
  if (snapshot.status !== "running") {
    return terminalSnapshot(snapshot);
  }
  if (input.operation === "run" || input.operation === "write") {
    if (signal?.aborted) return failure("tool-interrupted");
    const command = input.command;
    if (command === undefined) return failure("terminal-command-required");
    const marker =
      input.operation === "run" ? `oo${options.uuid().replaceAll("-", "")}` : undefined;
    const completion =
      marker === undefined
        ? undefined
        : terminalCompletion((await commandState()).shell ?? "/bin/sh", marker);
    const data = completion === undefined ? command : `${completion.wrap(command)}\r`;
    if (marker !== undefined) await terminal.agentCommand?.note(marker).catch(() => undefined);
    const refused = await terminal.write(data);
    if (refused !== undefined) {
      await terminal.agentCommand?.note(undefined).catch(() => undefined);
      return refused;
    }
    if (marker === undefined && earlier.pending !== undefined && command.includes("\u0003"))
      await terminal.agentCommand?.interrupted().catch(() => undefined);
    if (completion !== undefined) {
      try {
        return await waitForTerminalCommand(options, completion.pattern, signal);
      } finally {
        if (!signal?.aborted && options.authorityFailure() === undefined) options.onActivity?.();
      }
    }
    await (options.wait ?? defaultWait)(200);
    if (!signal?.aborted && options.authorityFailure() === undefined) options.onActivity?.();
  }
  return terminalSnapshot(await terminal.read());
}

/** A key that types no text, as a terminal sends it: a Return, a sequence, or a control mark. */
const TERMINAL_KEY =
  // oxlint-disable-next-line no-control-regex -- the keys this names
  /\r\n|\u001b(?:\[[A-DFHZ]|\[[1-6]~|O[A-DFH])|[\u0000-\u001f\u007f]/g;

/** The keys a person knows by a name of their own; any other mark is Ctrl and its letter. */
const TERMINAL_KEY_NAMES: ReadonlyMap<string, string> = new Map([
  ["\r\n", "Return"],
  ["\r", "Return"],
  ["\n", "Return"],
  ["\t", "Tab"],
  ["\u001b", "Escape"],
  ["\u007f", "Backspace"],
  ["\u001b[Z", "Shift-Tab"],
  ...["\u001b[", "\u001bO"].flatMap((sequence) => [
    [`${sequence}A`, "Up arrow"] as const,
    [`${sequence}B`, "Down arrow"] as const,
    [`${sequence}C`, "Right arrow"] as const,
    [`${sequence}D`, "Left arrow"] as const,
    [`${sequence}H`, "Home"] as const,
    [`${sequence}F`, "End"] as const,
  ]),
  ["\u001b[1~", "Home"],
  ["\u001b[2~", "Insert"],
  ["\u001b[3~", "Delete"],
  ["\u001b[4~", "End"],
  ["\u001b[5~", "Page up"],
  ["\u001b[6~", "Page down"],
]);

function terminalKeyName(key: string): string {
  return TERMINAL_KEY_NAMES.get(key) ?? `Ctrl-${String.fromCharCode(key.charCodeAt(0) + 64)}`;
}

/** Marks nobody could see, written out as their codes. */
function writtenOutMarks(marks: string): string {
  return Array.from(
    marks,
    (mark) => `\\u${(mark.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
  ).join("");
}

/**
 * What the agent would type, as a person reads it before allowing it. The one
 * Return that sends a line is left out and one between two lines breaks them;
 * every other key stands where it is pressed, since a Tab can complete a name
 * and a second Return can answer the next question. A space at either end is
 * such a key: it can tick a choice, and a card trims its text. Input that types
 * no text is named by its keys, and one nobody could see is written out.
 */
function terminalInputText(input: string): string {
  const typed = input.replace(TERMINAL_KEY, "");
  if (typed.replaceAll(" ", "") === "") {
    const keys = input.match(new RegExp(`${TERMINAL_KEY.source}| `, "g")) ?? [];
    return `Press ${keys.map((key) => (key === " " ? "Space" : terminalKeyName(key))).join(", ")}`;
  }
  // No letter, digit or sign: only spaces and marks that take no room.
  if (!/[^\s\p{Cf}]/u.test(typed)) return writtenOutMarks(input);
  // The text stands at the even places and the keys at the odd ones.
  const parts = input
    .replace(/([^\r\n])(?:\r\n|\r|\n)$/, "$1")
    .split(new RegExp(`(${TERMINAL_KEY.source})`));
  const isText = (part: string, at: number) => at % 2 === 0 && part.trim() !== "";
  const first = parts.findIndex(isText);
  const last = parts.findLastIndex(isText);
  return parts
    .map((part, at) => {
      if (at % 2 === 0) return printableText(part);
      const name = terminalKeyName(part);
      return name === "Return" && at > first && at < last ? "\n" : `[${name}]`;
    })
    .join("")
    .replace(/^\s+|\s+$/g, (edge) =>
      Array.from(edge, (mark) => (mark === " " ? "[Space]" : writtenOutMarks(mark))).join(""),
    );
}

async function waitForTerminalCommand(
  options: AgentTerminalToolOptions,
  completion: RegExp,
  signal?: AbortSignal,
) {
  const deadline = Date.now() + TERMINAL_COMMAND_WAIT_MS;
  for (;;) {
    const authorityFailure = options.authorityFailure();
    if (signal?.aborted || authorityFailure !== undefined) {
      await interruptTerminalCommand(options, completion);
      return signal?.aborted || authorityFailure === undefined
        ? failure("tool-interrupted")
        : failure(authorityFailure, postureRefusal(authorityFailure));
    }
    await (options.wait ?? defaultWait)(TERMINAL_COMPLETION_POLL_MS);
    const postWaitAuthorityFailure = options.authorityFailure();
    if (signal?.aborted || postWaitAuthorityFailure !== undefined) {
      await interruptTerminalCommand(options, completion);
      return signal?.aborted || postWaitAuthorityFailure === undefined
        ? failure("tool-interrupted")
        : failure(postWaitAuthorityFailure, postureRefusal(postWaitAuthorityFailure));
    }
    const snapshot = await options.terminal.read();
    const finished = completedCommand(snapshot, completion);
    if (finished !== undefined || snapshot.status !== "running") {
      await options.terminal.agentCommand?.note(undefined).catch(() => undefined);
      return finished ?? terminalSnapshot(snapshot, { commandCompleted: false });
    }
    // A command still running at the bound, such as a dev server started in
    // the foreground, is left running and its output so far returned. Ending
    // it here stopped every foreground server after 30 seconds (maintainer
    // decision, 2026-11-26); the agent reads it later or stops it, and the
    // terminal keeps its marker so a later read reports its exit code.
    if (Date.now() >= deadline) return terminalSnapshot(snapshot, { commandCompleted: false });
  }
}

/** The command's completion in the transcript, with its marker taken out, or undefined. */
function completedCommand(
  snapshot: CodeOperationTerminalSnapshot,
  completion: RegExp,
): TerminalToolAnswer | undefined {
  const transcript = terminalTranscriptTail(snapshot, MAX_TERMINAL_SCAN_BYTES).value;
  const exitCode = [...transcript.matchAll(completion)].at(-1)?.[1];
  return exitCode === undefined
    ? undefined
    : terminalSnapshot(
        {
          ...snapshot,
          transcript: { ...snapshot.transcript, chunks: [transcript.replace(completion, "")] },
        },
        { commandCompleted: true, commandExitCode: Number(exitCode) },
      );
}

async function interruptTerminalCommand(
  options: AgentTerminalToolOptions,
  completion: RegExp,
): Promise<void> {
  const { interrupt, terminate, read } = options.terminal;
  try {
    if (interrupt === undefined) return;
    let snapshot = await interrupt();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (snapshot.status !== "running" || terminalHasCompletionMarker(snapshot, completion))
        return;
      await (options.wait ?? defaultWait)(TERMINAL_COMPLETION_POLL_MS);
      snapshot = await read();
    }
    await terminate?.();
  } catch {
    try {
      await terminate?.();
    } catch {
      // The terminal may already have exited. No further provider result is accepted.
    }
  }
}

function terminalHasCompletionMarker(
  snapshot: CodeOperationTerminalSnapshot,
  completion: RegExp,
): boolean {
  // matchAll copies the pattern, so its global lastIndex is never left behind.
  return (
    [...terminalTranscriptTail(snapshot, MAX_TERMINAL_SCAN_BYTES).value.matchAll(completion)]
      .length > 0
  );
}

function browserThreadIdOf(options: CodeAppManagedToolsOptions): BrowserThreadId {
  return options.thread.id as unknown as BrowserThreadId;
}

async function browserTool(
  options: CodeAppManagedToolsOptions,
  input: BrowserToolInput | undefined,
  signal?: AbortSignal,
  // A saved flow's replayed step; see Work's tool.
  replaying = false,
): Promise<BrowserToolAnswer> {
  if (input === undefined || options.browser === undefined) return failure("invalid-browser-input");
  // The stop runs without the turn's signal, so a turn that ends mid-call
  // still ends its recording and keeps what was recorded, in Plan too; see
  // Work's tool.
  const record = (operation: BrowserToolRecordingOperation) =>
    operation === "record-start"
      ? browserToolOne(options, { operation }, signal)
      : browserToolOne(options, { operation });
  if (input.operation === "steps") {
    const batch = () =>
      runBrowserToolSteps(input.steps, (step) => browserTool(options, step, signal, replaying));
    return input.record === true ? runRecordedBrowserCall(batch, record) : batch();
  }
  if (isBrowserToolRecordingInput(input)) {
    return record(input.operation);
  }
  const browser = options.browser;
  const threadId = browserThreadIdOf(options);
  const flows = browser.snapshotRefs === undefined ? undefined : options.browserFlows;
  const refs = (): BrowserFlowRefs => browser.snapshotRefs?.(options.windowId, threadId) ?? [];
  const contextId = (): string | undefined => {
    const context = browser.inspectThread(options.windowId, threadId).context;
    return context?.state === "active" ? String(context.contextId) : undefined;
  };
  if (isBrowserToolFlowInput(input)) {
    if (flows === undefined) return failure("browser-flows-unavailable");
    const flowAuthority = browser.resolveAuthority(threadId, THREAD_ROUTE.checkout);
    if (flowAuthority === undefined) return failure("browser-authority-unavailable");
    const flowPosture = browserAuthorityFailure(options, input.operation);
    if (flowPosture !== undefined) return failure(flowPosture);
    const replay = () =>
      runBrowserFlowOperation(input, {
        flows,
        projectId: flowAuthority.projectId,
        caller: flows.caller(options.windowId),
        actor: () => browserFlowAgentActor(flowAuthority, String(threadId)),
        contextId,
        refs,
        run: (step) => browserTool(options, step, signal, true),
      });
    return input.operation === "flow-run" && input.record === true
      ? runRecordedBrowserCall(replay, record)
      : replay();
  }
  // Every operation of the agent passes here, so a flow records what ran and a
  // replay runs each step exactly as a call of its own would.
  return runRecordingFlow({
    step: input,
    flows,
    refs,
    contextId,
    run: () => browserToolOne(options, input, signal, false, replaying),
  });
}

async function browserToolOne(
  options: CodeAppManagedToolsOptions,
  input: Exclude<BrowserToolInput, { readonly operation: "steps" }>,
  signal?: AbortSignal,
  afterSignIn = false,
  replaying = false,
): Promise<BrowserToolAnswer> {
  if (options.browser === undefined) return failure("invalid-browser-input");
  const threadId = browserThreadIdOf(options);
  const authority = options.browser.resolveAuthority(threadId, THREAD_ROUTE.checkout);
  if (authority === undefined) return failure("browser-authority-unavailable");
  if (input.operation === "stop") {
    const context = options.browser.inspectThread(options.windowId, threadId).context;
    if (context !== undefined) {
      options.browserApproval?.forget(String(context.contextId));
      options.browserProfiles?.forgetBinding(String(context.contextId));
    }
    const released = await options.browser.releaseThread(
      options.windowId,
      threadId,
      "agent",
      browserFlowAgentActor(authority, String(threadId)),
    );
    return browserToolResult(released);
  }
  const postureFailure = browserAuthorityFailure(options, input.operation);
  if (postureFailure !== undefined) return failure(postureFailure);
  const browser = options.browser;
  if (isBrowserPageTool(input.operation) && browser.pageToolsEnabled?.() !== true)
    return failure("browser-page-tools-disabled");
  // The agent takes back a page the person took over; see Work's tool.
  // A flow's replayed step waits for the person's Hand back instead.
  // A recording's stop neither takes the page back nor is held; see Work's tool.
  const stopsRecording = input.operation === "record-stop";
  const reclaims = replaying || stopsRecording ? {} : browser;
  // Only a port that may take the page back asks the service to.
  const takesBack = !replaying && !stopsRecording && browser.takeBack !== undefined;
  let snapshot =
    input.operation === "status"
      ? browser.inspectThread(options.windowId, threadId)
      : takenBack(
          reclaims,
          options.windowId,
          threadId,
          browser.inspectThread(options.windowId, threadId),
        );
  // Every question about the open page is withdrawn when that page ends.
  const pageHold = () => browser.holdForAsk?.(options.windowId, threadId);
  // While the person signs in, the page is theirs; see Work's tool.
  if (snapshot.waitingForPerson !== undefined && input.operation !== "status" && !stopsRecording) {
    return heldForPersonAnswer(snapshot.waitingForPerson);
  }
  if (input.operation === "run-script") {
    const refusal = currentThreadIdentityFailure(options);
    if (refusal !== undefined) return failure(refusal);
    if (
      options.browserSignIn === undefined ||
      options.browserSignIn.refusal(options.windowId) !== undefined
    )
      return failure("script-needs-a-local-person");
    const context = snapshot.context;
    if (context?.state !== "active") return failure("script-needs-the-app-browser");
    const run = options.browser.runScript;
    if (run === undefined) return failure("script-unavailable");
    const posture = currentPosture(options);
    const expectedUrl = snapshot.observation?.url;
    const profile = storedBrowserProfile(context.policy.profile);
    const profileKey = JSON.stringify(context.policy.profile ?? null);
    const scriptBindingIsCurrent = () => {
      const binding = options.browserProfiles?.readBinding(String(context.contextId));
      if (binding !== undefined)
        return (
          binding.approval !== "pending" &&
          binding.modelId === String(options.thread.modelId) &&
          sameToolActionAuthority(binding.authority, authority)
        );
      // A Private page needs no site approval at any level.
      return profile === undefined;
    };
    const callerIsCurrent = () => {
      const latest = options.browser?.inspectThread(options.windowId, threadId);
      return (
        currentThreadIdentityFailure(options) === undefined &&
        currentPosture(options) === posture &&
        (posture === "full-access" || options.strict?.() === false || scriptBindingIsCurrent()) &&
        options.browserSignIn?.refusal(options.windowId) === undefined &&
        String(latest?.context?.contextId) === String(context.contextId) &&
        JSON.stringify(latest?.context?.policy.profile ?? null) === profileKey &&
        latest?.waitingForPerson === undefined
      );
    };
    let scriptPermissionIsCurrent: (() => boolean) | undefined;
    if (posture === "plan") return failure("plan-mode-read-only");
    if (posture !== "full-access" && options.strict?.() === false) {
      // Outside Strict the level stands in for the one-use answer, and it
      // lapses the moment Strict turns on.
      scriptPermissionIsCurrent = () => callerIsCurrent() && options.strict?.() === false;
    } else if (posture !== "full-access") {
      const permission = await askOneUsePageScriptPermission({
        approvals: options.browserProfiles?.approvals,
        windowId: options.windowId,
        threadId: String(threadId),
        authority,
        profile,
        expectedUrl,
        source: input.source,
        ...(input.expectedObservationRevision === undefined
          ? {}
          : { expectedObservationRevision: input.expectedObservationRevision }),
        bindingIsCurrent: scriptBindingIsCurrent,
        callerIsCurrent,
        observe: () => options.browser?.inspectThread(options.windowId, threadId).observation,
        pageHold,
        signal,
      });
      if (permission.status === "refused") return failure(permission.reason);
      // The service checks the exact observation before dispatch, then deliberately
      // invalidates it after an effect; result publication still checks authority.
      scriptPermissionIsCurrent = callerIsCurrent;
    }
    const receipt = await run({
      windowId: options.windowId,
      threadId,
      contextId: context.contextId,
      source: input.source,
      ...(input.expectedObservationRevision === undefined
        ? {}
        : { expectedObservationRevision: input.expectedObservationRevision }),
      ...(input.awaitPromise === undefined ? {} : { awaitPromise: input.awaitPromise }),
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      ...(posture === "full-access" && input.mainWorld === true ? { mainWorld: true } : {}),
      turnExecutionPolicy: currentPosture(options),
      callerIsCurrent,
      ...(scriptPermissionIsCurrent === undefined ? {} : { scriptPermissionIsCurrent }),
      ...(signal === undefined ? {} : { signal }),
    });
    return browserPageScriptToolResult(
      callerIsCurrent() && !signal?.aborted
        ? receipt
        : { status: "refused", effect: receipt.effect, reason: "stale" },
    );
  }
  if (
    snapshot.failure?.category === "context-expired" &&
    input.operation !== "navigate" &&
    input.operation !== "status"
  ) {
    const context = snapshot.context;
    if (
      context === undefined ||
      !sameToolActionAuthority(context.authority, authority) ||
      options.browserApproval?.isBound?.(String(context.contextId)) !== true
    ) {
      return failure("browser-navigation-required");
    }
    if (storedBrowserProfile(context.policy.profile) !== undefined) {
      const callerRefusal = options.browserSignIn?.refusal(options.windowId);
      if (options.browserSignIn === undefined || callerRefusal !== undefined) {
        return failure(
          callerRefusal === "sign-in-needs-this-computer"
            ? "profile-not-local"
            : "profile-needs-a-person",
        );
      }
    }
    return browserToolResult(snapshot);
  }
  if (input.operation === "sign-in") {
    const refusal =
      options.browserSignIn === undefined
        ? "sign-in-unavailable"
        : (options.browserSignIn.refusal(options.windowId) ?? signInPageRefusal(snapshot));
    if (refusal !== undefined) return failure(refusal);
  }
  if (input.operation === "type-secret") {
    const refusal =
      options.browserSecret === undefined || options.browser?.typeSecret === undefined
        ? "browser-secret-unavailable"
        : options.browserSecret.refusal?.(options.windowId);
    if (refusal !== undefined) return failure(refusal);
  }
  let existing = snapshot.context?.state === "active" ? snapshot.context : undefined;
  if (existing === undefined && snapshot.context !== undefined) {
    options.browserApproval?.forget(String(snapshot.context.contextId));
  }
  if (input.operation === "status" && existing === undefined) {
    return {
      result: {
        open: false,
        status: snapshot.status,
      },
      isError: false,
    };
  }
  if (existing !== undefined) {
    const reach = browserPageReach({
      existing,
      privateNavigation:
        input.operation === "navigate" &&
        (input.profile ??
          options.readThread(options.windowId, options.thread.id)?.browserTaskProfile ??
          "private") === "private"
          ? input.url
          : undefined,
    });
    if (reach === "reopen") {
      // The same stop and navigate the refusal would have asked the agent for.
      options.browserApproval?.forget(String(existing.contextId));
      options.browserProfiles?.forgetBinding(String(existing.contextId));
      snapshot = await options.browser.releaseThread(options.windowId, threadId);
      if (signal?.aborted) return failure("tool-interrupted");
      existing = undefined;
    }
  }
  const origin = browserCallOrigin(input, existing, snapshot.observation?.url);
  if (origin === undefined)
    return failure(
      input.operation === "navigate" ? "invalid-browser-url" : "browser-navigation-required",
    );
  const profiles = options.browserProfiles;
  const defaultChoice = options.readThread(options.windowId, options.thread.id)?.browserTaskProfile;
  const choice =
    input.operation === "navigate"
      ? (input.profile ??
        options.readThread(options.windowId, options.thread.id)?.browserTaskProfile)
      : undefined;
  const requested =
    choice === undefined
      ? undefined
      : storedBrowserProfile(browserProfileFromChoice(choice, authority.projectId));
  if (choice === "project" && requested === undefined) return failure("profile-unavailable");
  if (
    existing !== undefined &&
    input.operation === "navigate" &&
    input.profile !== undefined &&
    browserProfileKey(existing.policy.profile) !== browserProfileKey(requested)
  )
    return failure("browser-profile-differs-stop-first");
  const profile =
    existing === undefined ? requested : storedBrowserProfile(existing.policy.profile);
  if (
    profile !== undefined &&
    (profiles === undefined ||
      (profiles.allowUnattendedProfiles !== true &&
        profiles.approvals.isUnattendedScope?.(options.windowId) === true))
  )
    return failure("profile-needs-a-person");
  if (
    profile !== undefined &&
    defaultChoice !== undefined &&
    defaultChoice !== "private" &&
    (input.operation !== "navigate" || input.profile === undefined) &&
    (profiles?.approvals.isRestrictedDevice !== undefined
      ? profiles.approvals.isRestrictedDevice(options.windowId)
      : profiles?.approvals.isPairedDevice?.(options.windowId)) === true
  )
    return failure("profile-not-local");
  const binding =
    existing === undefined ? undefined : profiles?.readBinding(String(existing.contextId));
  const boundIdentity =
    binding !== undefined &&
    binding.modelId === String(options.thread.modelId) &&
    sameToolActionAuthority(binding.authority, authority);
  const usesProfileBinding = profile !== undefined || binding !== undefined;
  if (usesProfileBinding) {
    if (profiles === undefined) return failure("browser-approval-required");
    const approved = boundIdentity && binding?.approval !== "pending";
    const remembered =
      (existing === undefined || (boundIdentity && binding?.approval === "pending")) &&
      profiles.approvals.isRemembered?.(origin, profile) === true;
    // A Private page needs no site approval at any level, a person-switched
    // one included. It never grants a stored profile.
    const needsNoSiteApproval = profile === undefined;
    if (!approved && !remembered && !needsNoSiteApproval) {
      // The first navigate's question has no page yet, so only the call's
      // signal withdraws it.
      const outcome = await askWhilePageLives(
        existing === undefined ? undefined : pageHold,
        signal,
        (askSignal) =>
          profiles.approvals.request({
            windowId: options.windowId,
            threadId: String(threadId),
            authority,
            origin,
            ...(profile === undefined ? {} : { profile }),
            ...(askSignal === undefined ? {} : { signal: askSignal }),
          }),
      );
      if (outcome !== "approved") return failure(`browser-approval-${outcome}`);
    }
    const changed = browserAuthorityFailure(options, input.operation);
    const freshAuthority = options.browser.resolveAuthority(threadId, THREAD_ROUTE.checkout);
    if (
      signal?.aborted ||
      changed !== undefined ||
      freshAuthority === undefined ||
      !sameToolActionAuthority(authority, freshAuthority)
    )
      return failure(changed ?? (signal?.aborted ? "tool-interrupted" : "browser-authority-stale"));
    if (existing !== undefined)
      profiles.rememberBinding(String(existing.contextId), {
        modelId: String(options.thread.modelId),
        authority,
      });
  }
  if (existing === undefined) {
    const action = actionRequest(options, authority);
    // A Private page needs no site approval at any level and may navigate
    // across origins; a page in a signed-in profile holds the site it asked for.
    const opensEverySite = profile === undefined;
    const created = await guardedBrowserEffect(options, threadId, input.operation, signal, () =>
      options.browser!.create({
        windowId: options.windowId,
        threadId,
        action,
        policy: {
          ...(profile === undefined ? {} : { profile }),
          profileMode: "isolated",
          allowedOrigins: [opensEverySite ? ANY_BROWSER_ORIGIN : origin],
          credentialFieldProtection: true,
          maxConcurrentTabs: MAX_BROWSER_TABS_PER_CONTEXT,
          sessionTimeoutMs: 600_000,
        },
      }),
    );
    if (created.kind === "failure") return failure(created.reason);
    snapshot = created.snapshot;
    if (snapshot.context?.state === "active") {
      const contextId = String(snapshot.context.contextId);
      if (usesProfileBinding && !signal?.aborted) {
        profiles?.rememberBinding(contextId, {
          modelId: String(options.thread.modelId),
          authority,
        });
      }
      options.browserApproval?.rememberBinding?.(contextId);
    }
  }
  const context = snapshot.context;
  if (context === undefined || context.state !== "active") return browserToolResult(snapshot);
  if (signal?.aborted) return failure("tool-interrupted");
  if (input.operation === "status") {
    const current = browser.inspectThread(options.windowId, threadId);
    const active = current.context?.state === "active" ? current.context : undefined;
    if (active === undefined) {
      return {
        result: {
          open: false,
          status: current.status,
        },
        isError: false,
      };
    }
    let listed: BrowserAutomationSnapshot | undefined;
    if (current.waitingForPerson === undefined) {
      const listRequest = browserToolAction({ operation: "tab-list" }, active);
      if (listRequest !== undefined) {
        listed = await browser.act({
          windowId: options.windowId,
          threadId,
          request: listRequest,
          capturedBy: "agent",
        });
      }
    }
    const after =
      listed === undefined
        ? current
        : listed.observation !== undefined
          ? listed
          : browser.inspectThread(options.windowId, threadId);
    const url = after.observation?.url ?? current.observation?.url;
    const title = after.observation?.title ?? current.observation?.title;
    const viewport = after.observation?.viewport ?? current.observation?.viewport;
    const revision = after.observation?.revision ?? current.observation?.revision;
    const tabs = listed?.observation?.tabs;
    return {
      result: {
        open: true,
        status: after.status,
        ...(active.presentation === undefined ? {} : { presentation: active.presentation }),
        profile: active.policy.profile?.kind ?? "private",
        ...(after.waitingForPerson === undefined
          ? {}
          : { waitingForPerson: after.waitingForPerson }),
        ...(url === undefined ? {} : { url }),
        ...(title === undefined ? {} : { title }),
        ...(viewport === undefined ? {} : { viewport }),
        ...(revision === undefined ? {} : { observationRevision: revision }),
        ...(tabs === undefined ? {} : { tabs }),
      },
      isError: false,
    };
  }
  if (input.operation === "sign-in") {
    const signIn = options.browserSignIn;
    const browser = options.browser;
    if (signIn === undefined || browser === undefined) return failure("sign-in-unavailable");
    return handBrowserToPerson({
      hold: () => browser.holdForPerson?.(options.windowId, threadId) ?? (() => undefined),
      ask: () =>
        askWhilePageLives(pageHold, signal, (askSignal) =>
          signIn.request({
            windowId: options.windowId,
            threadId: String(threadId),
            authority,
            origin,
            ...(profile === undefined ? {} : { profile }),
            signIn: input.reason === undefined ? {} : { reason: input.reason },
            ...(askSignal === undefined ? {} : { signal: askSignal }),
          }),
        ),
      snapshotAfter: () => browserToolOne(options, { operation: "snapshot" }, signal, true),
    });
  }
  if (input.operation === "type-secret") {
    const browserSecret = options.browserSecret;
    const typeSecret = options.browser?.typeSecret;
    if (browserSecret === undefined || typeSecret === undefined) {
      return failure("browser-secret-unavailable");
    }
    if (existing === undefined) return failure("browser-navigation-required");
    const activeContext = existing;
    const secretOrigin = browserSecretOrigin(activeContext, snapshot.observation?.url);
    if (secretOrigin === undefined) return failure("browser-navigation-required");
    const inspectSecretTarget = options.browser?.inspectSecretTarget;
    return typeBrowserSecret({
      secrets: browserSecret.service,
      caller: browserSecret.caller,
      handle: input.handle,
      origin: secretOrigin,
      requiresApproval: () => !browserAsksNothing(options) || browserSecret.strict(),
      ...(inspectSecretTarget === undefined
        ? {}
        : {
            preflight: (secretSignal: AbortSignal, requireCredentialField: boolean) =>
              inspectSecretTarget({
                windowId: options.windowId,
                threadId,
                contextId: activeContext.contextId,
                ...(input.ref === undefined ? {} : { ref: input.ref }),
                ...(input.selector === undefined ? {} : { selector: input.selector }),
                expectedOrigin: secretOrigin,
                requireCredentialField,
                ...(input.expectedObservationRevision === undefined
                  ? {}
                  : { expectedObservationRevision: input.expectedObservationRevision }),
                signal: secretSignal,
              }),
          }),
      ask: (label) =>
        askWhilePageLives(pageHold, signal, (askSignal) =>
          browserSecret.requestApproval({
            windowId: options.windowId,
            threadId: String(threadId),
            authority,
            origin: secretOrigin,
            ...(profile === undefined ? {} : { profile }),
            secretInput: { label },
            ...(askSignal === undefined ? {} : { signal: askSignal }),
          }),
        ),
      type: (value, secretSignal, admit, requireCredentialField) =>
        typeSecret({
          windowId: options.windowId,
          threadId,
          contextId: activeContext.contextId,
          ...(input.ref === undefined ? {} : { ref: input.ref }),
          ...(input.selector === undefined ? {} : { selector: input.selector }),
          value,
          ...(input.clear === undefined ? {} : { clear: input.clear }),
          expectedOrigin: secretOrigin,
          requireCredentialField,
          ...(input.expectedObservationRevision === undefined
            ? {}
            : { expectedObservationRevision: input.expectedObservationRevision }),
          takesBack: true,
          admit,
          signal: secretSignal,
        }),
      ...(signal === undefined ? {} : { signal }),
    });
  }
  if (input.operation === "download-save") {
    const download = options.browserDownload;
    const browser = options.browser;
    if (download === undefined || browser.saveDownload === undefined) {
      return failure("download-unavailable");
    }
    const refusal = download.refusal?.(options.windowId);
    if (refusal !== undefined) return failure(refusal);
    // At Full access, and outside Strict, the save is not asked; the checks,
    // the destination rules and the journal record still apply.
    const savesUnasked = browserAsksNothing(options);
    const saved = await browser.saveDownload({
      windowId: options.windowId,
      threadId,
      downloadId: input.downloadId,
      workspaceRoot: download.root,
      ...(signal === undefined ? {} : { signal }),
      ...(currentAuthorityFailure(options) === undefined ? { fullAccess: true as const } : {}),
      ask: (facts, pageOrigin, pageSignal) =>
        savesUnasked
          ? Promise.resolve("approved" as const)
          : askBrowserTransfer(download.approvals, {
              direction: "download",
              windowId: options.windowId,
              threadId: String(threadId),
              authority,
              origin: pageOrigin,
              profile,
              workspaceRoot: download.root,
              file: facts,
              // The page's own end withdraws the question with the call's.
              signal: pageSignal,
            }),
    });
    return saved.status === "saved" ? browserDownloadSavedResult(saved) : failure(saved.error);
  }
  if (input.operation === "page-tool-call") {
    const declaredRead = browserToolAction({ operation: "page-tools" }, context);
    if (declaredRead === undefined) return failure("invalid-browser-input");
    const approvals = options.browserProfiles?.approvals;
    let readRefusal: string | undefined;
    const admitted = await admitBrowserPageToolCall({
      call: input.call,
      pageToolsEnabled: browser.pageToolsEnabled,
      // Paying, buying or sending as the person still asks at every level.
      fullAccess: browserAsksNothing(options),
      readDeclared: async () => {
        const read = await guardedBrowserEffect(options, threadId, "page-tools", signal, () =>
          browser.act({
            windowId: options.windowId,
            threadId,
            request: declaredRead,
            capturedBy: "agent",
            ...(takesBack ? { takesBack: true as const } : {}),
          }),
        );
        if (read.kind === "snapshot") return read.snapshot;
        readRefusal = read.reason;
        return browser.inspectThread(options.windowId, threadId);
      },
      // A routine's or subagent's turn has no person at this window, and its
      // question goes to the windows that can see the thread, as a site's does.
      ask:
        approvals === undefined
          ? undefined
          : (tool) =>
              askWhilePageLives(pageHold, signal, (askSignal) =>
                approvals.request({
                  windowId: options.windowId,
                  threadId: String(threadId),
                  authority,
                  origin,
                  ...(profile === undefined ? {} : { profile }),
                  pageTool: {
                    name: tool.name,
                    arguments: browserPageToolCallArguments(input.call),
                  },
                  ...(askSignal === undefined ? {} : { signal: askSignal }),
                }),
              ),
    });
    if (readRefusal !== undefined) return failure(readRefusal);
    if (admitted.status === "refused") return admitted.answer;
    const changed = browserAuthorityFailure(options, input.operation);
    if (changed !== undefined || signal?.aborted === true)
      return failure(changed ?? "tool-interrupted");
  }
  const request = browserToolAction(input, context);
  if (request === undefined) return failure("invalid-browser-input");
  let uploadFiles: ReadonlyArray<string> | undefined;
  let releaseUpload: (() => Promise<void>) | undefined;
  if (input.operation === "upload") {
    const upload = options.browserUpload;
    // At Full access, and outside Strict, an upload is not asked; the path
    // checks hold at every level.
    const uploadsUnasked = browserAsksNothing(options);
    const admitted = await admitBrowserUpload({
      workspaceRoot: upload?.root,
      files: input.files,
      ...(upload?.fileLimitBytes === undefined ? {} : { maxFileBytes: upload.fileLimitBytes() }),
      ...(upload?.fileCountLimit === undefined ? {} : { maxFiles: upload.fileCountLimit() }),
      ask: async (files) => {
        if (upload === undefined) return "denied";
        if (uploadsUnasked) return "approved";
        // Withdrawn with its page, as a download question is; otherwise the
        // turn stays parked and the admitted copies are kept.
        return askWhilePageLives(pageHold, signal, (askSignal) =>
          askBrowserTransfer(upload.approvals, {
            direction: "upload",
            windowId: options.windowId,
            threadId: String(threadId),
            authority,
            origin,
            profile,
            workspaceRoot: upload.root,
            files,
            signal: askSignal,
          }),
        );
      },
    });
    if (admitted.status === "refused") return failure(admitted.reason);
    uploadFiles = admitted.paths;
    releaseUpload = admitted.release;
  }
  if (releaseUpload !== undefined) {
    const changed = browserAuthorityFailure(options, input.operation);
    if (changed !== undefined || signal?.aborted === true) {
      await releaseUpload();
      return failure(changed ?? "tool-interrupted");
    }
  }
  // The page may have been handed to the person while an approval waited.
  const heldNow = takenBack(
    reclaims,
    options.windowId,
    threadId,
    options.browser.inspectThread(options.windowId, threadId),
  ).waitingForPerson;
  if (heldNow !== undefined && !stopsRecording) {
    await releaseUpload?.();
    return heldForPersonAnswer(heldNow);
  }
  // The service keeps the copies until the page closes; see Work's tool.
  const release = releaseUpload;
  const acted = await guardedBrowserEffect(options, threadId, input.operation, signal, () =>
    options.browser!.act({
      windowId: options.windowId,
      threadId,
      request,
      capturedBy: "agent",
      ...(takesBack ? { takesBack: true as const } : {}),
      refuseStaleRevision: true,
      // Held only where the question about saving one can be answered.
      ...(options.browserDownload === undefined ||
      options.browserDownload.refusal?.(options.windowId) !== undefined
        ? {}
        : {
            holdDownloads: true,
            ...(currentAuthorityFailure(options) === undefined
              ? { fullAccess: true as const }
              : {}),
          }),
      ...(uploadFiles === undefined ? {} : { uploadFiles }),
      ...(release === undefined ? {} : { releaseUpload: release }),
    }),
  );
  if (acted.kind === "failure") return failure(acted.reason);
  const heldInQueue = heldWhileQueued(acted.snapshot);
  if (heldInQueue !== undefined) return heldForPersonAnswer(heldInQueue);
  if (
    input.operation === "screenshot" &&
    acted.snapshot.failure === undefined &&
    browserToolImage(acted.snapshot.observation?.screenshotDataUrl) === undefined
  ) {
    return failure("browser-screenshot-unavailable");
  }
  if (acted.snapshot.failure === undefined)
    options.browserApproval?.rememberBinding?.(String(context.contextId));
  const download = options.browserDownload;
  const saveDownload = options.browser.saveDownload;
  const arrived =
    currentAuthorityFailure(options) === undefined &&
    download !== undefined &&
    saveDownload !== undefined &&
    download.refusal?.(options.windowId) === undefined
      ? await landHeldDownloads(acted.snapshot, (downloadId) =>
          saveDownload({
            windowId: options.windowId,
            threadId,
            downloadId,
            workspaceRoot: download.root,
            fullAccess: true,
            ...(signal === undefined ? {} : { signal }),
            ask: () => Promise.resolve("approved" as const),
          }),
        )
      : { snapshot: acted.snapshot, landed: [] };
  return browserToolResult(
    afterSignIn &&
      arrived.snapshot.failure?.category === "policy-denied" &&
      arrived.snapshot.failure.reason === "origin-not-approved"
      ? { ...arrived.snapshot, failure: browserSignInOriginRefusal() }
      : arrived.snapshot,
    browserToolWantsScreenshot(input),
    arrived.landed,
  );
}

/** Never boot a device by guessing. Resolve a missing ID before seeking approval. */
function selectRunningDevice(
  field: "simulatorId" | "emulatorId",
  operation: string,
  devices: ReadonlyArray<{ readonly id: string; readonly name: string; readonly state: string }>,
) {
  const available = devices.filter((device) => device.state !== "unavailable");
  const running = available.filter((device) => device.state === "booted");
  const [only] = running;
  // The test runner can boot its destination even if it was running at selection.
  if (operation !== "boot" && operation !== "test" && only && running.length === 1) return only.id;
  const choices =
    operation === "boot"
      ? available.filter((device) => device.state === "shutdown")
      : running.length === 0
        ? available
        : running;
  const reason =
    operation === "boot"
      ? "Boot needs an explicit destination."
      : operation === "test"
        ? "Simulator tests need an explicit destination."
        : running.length === 0
          ? "No eligible device is running."
          : "Several devices are running.";
  const shown = choices
    .slice(0, 20)
    .map(({ id, name, state }) => ({ [field]: id, name: name.slice(0, 128), state }));
  return {
    isError: true,
    result: {
      error: "device-id-required",
      message:
        reason + (shown.length === 0 ? " Use discover to check devices." : ` Specify ${field}.`),
      choices: shown,
      truncated: choices.length > shown.length,
    },
  };
}

function deviceThreadCurrent(options: CodeAppManagedToolsOptions) {
  const thread = options.readThread(options.windowId, options.thread.id);
  return (
    thread !== undefined &&
    thread.completedAt === undefined &&
    currentThreadIdentityFailure(options, thread) === undefined
  );
}

function deviceUse(
  options: CodeAppManagedToolsOptions,
  id: string,
  operation: string,
  input: boolean,
): DeviceUse {
  const {
    id: ownerId,
    projectId,
    checkoutId,
    bindingRevisionId,
    title,
  } = options.deviceOwner ?? options.thread;
  return {
    id,
    operation,
    input,
    owner: { id: ownerId, projectId, checkoutId, bindingRevisionId, title },
    actor: options.thread.id,
  };
}

async function onDevice(
  options: CodeAppManagedToolsOptions,
  port: CodeDeviceEvidencePort,
  use: DeviceUse | undefined,
  signal: AbortSignal | undefined,
  run: (current: () => boolean) => ReturnType<AppManagedToolSet["execute"]>,
): ReturnType<AppManagedToolSet["execute"]> {
  if (signal?.aborted) return failure("tool-interrupted");
  if (!deviceThreadCurrent(options)) {
    return failure("tool-authority-stale");
  }
  if (!use) return run(() => !signal?.aborted && deviceThreadCurrent(options));
  const claim = port.ownership.begin(use);
  if (claim.kind === "refused") return failure(claim.error, claim.message);
  let succeeded = false;
  try {
    const result = await run(
      () => !signal?.aborted && claim.current() && deviceThreadCurrent(options),
    );
    succeeded = !result.isError && deviceThreadCurrent(options);
    if (claim.personUsed() && result.result && typeof result.result === "object") {
      return {
        ...result,
        result: {
          ...result.result,
          note: "The person used this device during the call. Read it again with describe-ui or screenshot before sending input.",
        },
      };
    }
    return result;
  } finally {
    claim.finish(succeeded);
  }
}

function inputFeedback(
  options: CodeAppManagedToolsOptions,
  kind: string,
  approval: ToolActionApproval,
  coveredByInputGrant: () => boolean,
  current: () => boolean,
) {
  return new DeviceInputFeedback(() => {
    if (!current()) return false;
    const posture = currentPosture(options);
    return (
      posture !== "plan" &&
      (!decidesCodeEffectsByApproval(posture) ||
        approval.kind === "approved" ||
        coveredByInputGrant() ||
        options.deviceEffectSettled?.(kind) === true)
    );
  });
}

/**
 * The Apple capability, driven by the thread's own agent.
 *
 * Every request carries the thread and checkout the tool is bound to, and the
 * host decides. Reading the toolchain, the runtime, or the Simulator's screen
 * is not an effect and stays available wherever the tool itself is, Plan mode
 * included, as is showing the pane of a Simulator already running. Every other
 * operation is an effect and passes
 * `deviceEffectApproval` first, before the pane opens or the host is asked.
 */
async function appleTool(
  options: CodeAppManagedToolsOptions,
  input: AppleToolInput | undefined,
  signal?: AbortSignal,
) {
  const apple = options.apple;
  if (input === undefined || apple === undefined) return failure("invalid-apple-input");
  const authority = apple.resolveAuthority(options.windowId, options.thread);
  if (authority === undefined) return failure("apple-authority-unavailable");
  const scope = {
    authority,
    threadId: options.thread.id,
    checkoutId: options.thread.checkoutId,
  } as const;

  if (input.operation === "status") {
    const snapshot = await apple.snapshot(options.windowId, scope);
    if (snapshot === undefined) return failure("apple-unavailable");
    return {
      result: {
        simulators: snapshot.simulators.map((simulator) => ({
          simulatorId: String(simulator.simulatorId),
          name: simulator.name,
          platform: simulator.platform,
          runtimeVersion: simulator.runtimeVersion,
          state: simulator.state,
        })),
        running: snapshot.active.map((progress) => ({
          actionId: String(progress.actionId),
          kind: progress.kind,
          step: progress.step,
        })),
      },
      isError: false,
    };
  }

  if (input.operation === "discover") {
    if (input.projectPath === undefined) return failure("apple-project-path-required");
    const discovered = await apple.discover(options.windowId, {
      ...scope,
      actionId: options.uuid() as AppleDiscoveryRequest["actionId"],
      correlationId: options.uuid() as AppleDiscoveryRequest["correlationId"],
      projectPath: input.projectPath as AppleDiscoveryRequest["projectPath"],
    });
    if (discovered === undefined) return failure("apple-unavailable");
    if (discovered.kind === "failure") {
      return failure(discovered.failure.category, discovered.failure.message);
    }
    return {
      result: {
        xcodeVersion: discovered.toolchain.xcodeVersion ?? "unavailable",
        schemes: discovered.workspace.schemes,
        configurations: discovered.workspace.configurations,
        simulators: discovered.simulators.map((simulator) => ({
          simulatorId: String(simulator.simulatorId),
          name: simulator.name,
          platform: simulator.platform,
          state: simulator.state,
        })),
      },
      isError: false,
    };
  }

  let selectedSnapshot: AppleRuntimeSnapshot | undefined;
  if (
    input.simulatorId === undefined &&
    input.operation !== "build" &&
    !((input.operation === "run" || input.operation === "test") && input.platform === "macos")
  ) {
    selectedSnapshot = await apple.snapshot(options.windowId, scope);
    if (selectedSnapshot === undefined) return failure("apple-unavailable");
    const platform = input.platform ?? "ios";
    const selected = selectRunningDevice(
      "simulatorId",
      input.operation,
      selectedSnapshot.simulators
        .filter((device) => device.platform === platform)
        .map(({ simulatorId, name, state }) => ({ id: String(simulatorId), name, state })),
    );
    if (typeof selected !== "string") return selected;
    input = { ...input, simulatorId: selected };
  }

  if (input.operation === "open") {
    const snapshot = selectedSnapshot ?? (await apple.snapshot(options.windowId, scope));
    if (snapshot === undefined) return failure("apple-unavailable");
    const id = input.simulatorId;
    const destination = snapshot.simulators.find(
      (simulator) => String(simulator.simulatorId) === id,
    );
    if (destination === undefined) {
      return failure(
        "simulator-not-found",
        "No Simulator with that identity is available on this thread.",
      );
    }
    if (destination.state === "unavailable") {
      return failure("unavailable", "That Simulator destination is unavailable.");
    }
    // Showing a destination that is already running changes nothing on it, so
    // it is a read under every posture and has no host action an approval
    // could bind to. Only opening a shut-down one boots, and that is gated below.
    if (destination.state === "booted" || destination.state === "booting") {
      const use = deviceUse(options, destination.simulatorId, "open", false);
      return onDevice(options, apple, use, signal, async (current) => {
        if (
          apple.requestPaneOpen &&
          !(await apple.requestPaneOpen(options.windowId, scope, destination.simulatorId, current))
        )
          return failure("apple-unavailable");
        return {
          result: paneShown(apple, inAppPaneResult, {
            kind: "open",
            outcome: "succeeded",
            simulatorId: String(destination.simulatorId),
            state: destination.state,
          }),
          isError: false,
        };
      });
    }
    input = { ...input, operation: "boot" };
  }

  if (signal?.aborted) return failure("tool-interrupted");
  const prepared = appleActionRequest(input, scope, options.uuid);
  if (prepared === undefined) return failure("invalid-apple-input");
  const use =
    prepared.simulatorId === undefined
      ? undefined
      : deviceUse(
          options,
          prepared.simulatorId,
          prepared.kind,
          isAppleSimulatorInputKind(prepared.kind),
        );
  const refused = use && apple.ownership.refusal(use);
  if (refused) return failure(refused.error, refused.message);
  const coveredByInputGrant = () =>
    isAppleSimulatorInputKind(prepared.kind) &&
    "simulatorId" in prepared &&
    prepared.simulatorId !== undefined &&
    apple.inputGrantIsOpen(options.windowId, options.thread.id, prepared.simulatorId);
  let request = prepared;
  if (!isDeviceRead(input.operation) && input.operation !== "stop-recording") {
    const decision = await deviceEffectApproval(
      options,
      { kind: "apple-action", request: prepared },
      coveredByInputGrant,
      signal,
    );
    if (decision.kind === "refused") return failure(decision.reason, decision.message);
    request = { ...prepared, approval: decision.approval };
  }
  const inferredRun = selectedSnapshot !== undefined && input.operation === "run";
  if (inferredRun) {
    // Approval binds to the original ID. Never switch to a different running device.
    const snapshot = await apple.snapshot(options.windowId, scope);
    const running = snapshot?.simulators.filter(
      (device) => device.platform === (input.platform ?? "ios") && device.state === "booted",
    );
    if (running?.length !== 1 || running[0]?.simulatorId !== input.simulatorId) {
      return failure("destination-changed", "Check status and specify the Simulator to run on.");
    }
    if (signal?.aborted) return failure("tool-interrupted");
  }
  return onDevice(options, apple, use, signal, async (current) => {
    const opensPane =
      (request.kind === "boot" || request.kind === "run" || request.kind === "launch") &&
      request.simulatorId !== undefined;
    if (opensPane && request.simulatorId !== undefined) {
      const simulatorId = decodeToolSimulatorId(request.simulatorId);
      if (simulatorId !== undefined) {
        await apple.requestPaneOpen?.(options.windowId, scope, simulatorId, current);
      }
    }
    if (!current()) return failure("tool-interrupted");
    const feedback = isAppleSimulatorInputKind(request.kind)
      ? inputFeedback(options, request.kind, request.approval, coveredByInputGrant, current)
      : undefined;
    const evidence = await apple.execute(
      options.windowId,
      request,
      feedback,
      inferredRun ? "running-only" : undefined,
      current,
    );
    if (evidence === undefined) return failure("apple-unavailable");
    const result = appleEvidenceResult(evidence, opensPane && apple.requestPaneOpen !== undefined);
    if (feedback && evidence.outcome === "succeeded") {
      return { ...result, result: { ...result.result, screen: feedback.screen } };
    }
    if (
      (input.operation === "describe-ui" ||
        input.operation === "logs" ||
        input.operation === "list-apps") &&
      evidence.outcome === "succeeded"
    ) {
      if (!current()) return failure("tool-interrupted");
      const reference = evidence.artifacts.find((artifact) => artifact.kind === "log")?.reference;
      const text =
        reference === undefined
          ? undefined
          : await apple.readLog(options.windowId, scope, reference);
      if (!current()) return failure("tool-interrupted");
      return deviceTextResult(result, evidence.truncated === true, text);
    }
    if (input.operation !== "screenshot" || evidence.outcome !== "succeeded") return result;
    if (!current()) return failure("tool-interrupted");
    const reference = evidence.artifacts.find(
      (artifact) => artifact.kind === "screenshot",
    )?.reference;
    const bytes =
      reference === undefined
        ? undefined
        : await apple.readScreenshot(options.windowId, scope, reference);
    if (!current()) return failure("tool-interrupted");
    return deviceScreenshotResult(result, bytes);
  });
}

const ANDROID_BOOT_TIMEOUT_MS = 180_000;
const ANDROID_ACTION_TIMEOUT_MS = 60_000;
const IN_APP_ANDROID_PANE_NOTE =
  "The emulator is showing in Octant's Android emulator pane. Do not start an external emulator window as the place to look.";

async function androidTool(
  options: CodeAppManagedToolsOptions,
  input: AndroidToolInput | undefined,
  signal?: AbortSignal,
) {
  const android = options.android;
  if (input === undefined || android === undefined) return failure("invalid-android-input");
  const authority = android.resolveAuthority(options.windowId, options.thread);
  if (authority === undefined) return failure("android-authority-unavailable");
  const scope = {
    authority,
    threadId: options.thread.id,
    checkoutId: options.thread.checkoutId,
  } as const;

  if (input.operation === "status") {
    const snapshot = await android.snapshot(options.windowId, scope);
    if (snapshot === undefined) return failure("android-unavailable");
    return {
      result: {
        sdkAvailable: snapshot.sdk.available,
        emulators: snapshot.emulators.map((emulator) => ({
          emulatorId: String(emulator.emulatorId),
          name: emulator.name,
          state: emulator.state,
          ...(emulator.serial === undefined ? {} : { serial: emulator.serial }),
        })),
        running: snapshot.active.map((progress) => ({
          actionId: String(progress.actionId),
          kind: progress.kind,
          step: progress.step,
        })),
      },
      isError: false,
    };
  }

  if (input.operation === "discover") {
    const discovered = await android.discover(options.windowId, {
      ...scope,
      actionId: options.uuid() as AndroidDiscoveryRequest["actionId"],
      correlationId: options.uuid() as AndroidDiscoveryRequest["correlationId"],
    });
    if (discovered === undefined) return failure("android-unavailable");
    if (discovered.kind === "failure") {
      return failure(discovered.failure.category, discovered.failure.message);
    }
    return {
      result: {
        sdkAvailable: discovered.sdk.available,
        emulators: discovered.emulators.map((emulator) => ({
          emulatorId: String(emulator.emulatorId),
          name: emulator.name,
          state: emulator.state,
        })),
      },
      isError: false,
    };
  }

  let selectedSnapshot: AndroidRuntimeSnapshot | undefined;
  if (input.emulatorId === undefined) {
    selectedSnapshot = await android.snapshot(options.windowId, scope);
    if (selectedSnapshot === undefined) return failure("android-unavailable");
    const selected = selectRunningDevice(
      "emulatorId",
      input.operation,
      selectedSnapshot.emulators.map(({ emulatorId, name, state }) => ({
        id: String(emulatorId),
        name,
        state,
      })),
    );
    if (typeof selected !== "string") return selected;
    input = { ...input, emulatorId: selected };
  }

  if (input.operation === "open") {
    const snapshot = selectedSnapshot ?? (await android.snapshot(options.windowId, scope));
    if (snapshot === undefined) return failure("android-unavailable");
    const id = input.emulatorId;
    const destination = snapshot.emulators.find((emulator) => String(emulator.emulatorId) === id);
    if (destination === undefined) {
      return failure(
        "emulator-not-found",
        "No Android emulator with that identity is available on this thread.",
      );
    }
    if (destination.state === "unavailable") {
      return failure("unavailable", "That Android emulator destination is unavailable.");
    }
    if (destination.state === "booted" || destination.state === "booting") {
      const use = deviceUse(options, destination.emulatorId, "open", false);
      return onDevice(options, android, use, signal, async (current) => {
        if (
          android.requestPaneOpen &&
          !(await android.requestPaneOpen(options.windowId, scope, destination.emulatorId, current))
        )
          return failure("android-unavailable");
        return {
          result: paneShown(android, inAppAndroidPaneResult, {
            kind: "open",
            outcome: "succeeded",
            emulatorId: String(destination.emulatorId),
            state: destination.state,
          }),
          isError: false,
        };
      });
    }
    input = { ...input, operation: "boot" };
  }

  if (signal?.aborted) return failure("tool-interrupted");
  const prepared = androidActionRequest(input, scope, options.uuid);
  if (prepared === undefined) return failure("invalid-android-input");
  const use = deviceUse(
    options,
    prepared.emulatorId,
    prepared.kind,
    isAndroidEmulatorInputKind(prepared.kind),
  );
  const refused = android.ownership.refusal(use);
  if (refused) return failure(refused.error, refused.message);
  const coveredByInputGrant = () =>
    isAndroidEmulatorInputKind(prepared.kind) &&
    android.inputGrantIsOpen(options.windowId, options.thread.id, prepared.emulatorId);
  let request = prepared;
  if (!isDeviceRead(input.operation) && input.operation !== "stop-recording") {
    const decision = await deviceEffectApproval(
      options,
      { kind: "android-action", request: prepared },
      coveredByInputGrant,
      signal,
    );
    if (decision.kind === "refused") return failure(decision.reason, decision.message);
    request = { ...prepared, approval: decision.approval };
  }
  return onDevice(options, android, use, signal, async (current) => {
    const opensPane =
      request.kind === "boot" || request.kind === "install" || request.kind === "launch";
    if (opensPane) {
      await android.requestPaneOpen?.(options.windowId, scope, request.emulatorId, current);
    }
    if (!current()) return failure("tool-interrupted");
    const feedback = isAndroidEmulatorInputKind(request.kind)
      ? inputFeedback(options, request.kind, request.approval, coveredByInputGrant, current)
      : undefined;
    const evidence = await android.execute(options.windowId, request, feedback, current);
    if (evidence === undefined) return failure("android-unavailable");
    const result = androidEvidenceResult(
      evidence,
      opensPane && android.requestPaneOpen !== undefined,
    );
    if (feedback && evidence.outcome === "succeeded") {
      return { ...result, result: { ...result.result, screen: feedback.screen } };
    }
    if (
      (input.operation === "describe-ui" || input.operation === "logs") &&
      evidence.outcome === "succeeded"
    ) {
      if (!current()) return failure("tool-interrupted");
      const reference = evidence.artifacts.find((artifact) => artifact.kind === "log")?.reference;
      const text =
        reference === undefined
          ? undefined
          : await android.readLog(options.windowId, scope, reference);
      if (!current()) return failure("tool-interrupted");
      return deviceTextResult(result, evidence.truncated === true, text);
    }
    if (input.operation !== "screenshot" || evidence.outcome !== "succeeded") return result;
    if (!current()) return failure("tool-interrupted");
    const reference = evidence.artifacts.find(
      (artifact) => artifact.kind === "screenshot",
    )?.reference;
    const bytes =
      reference === undefined
        ? undefined
        : await android.readScreenshot(options.windowId, scope, reference);
    if (!current()) return failure("tool-interrupted");
    return deviceScreenshotResult(result, bytes);
  });
}

function inAppAndroidPaneResult<T extends Record<string, unknown>>(
  result: T,
): T & { readonly opensInAppPane: true; readonly pane: string } {
  return { ...result, opensInAppPane: true, pane: IN_APP_ANDROID_PANE_NOTE };
}

function androidEvidenceResult(evidence: AndroidEmulatorEvidence, opensPane: boolean) {
  const result = {
    kind: evidence.kind,
    ...(evidence.emulatorId === undefined ? {} : { emulatorId: evidence.emulatorId }),
    outcome: evidence.outcome,
    cleanup: evidence.cleanup,
    durationMs: evidence.durationMs,
    diagnostics: evidence.diagnostics.slice(0, MAX_APPLE_RESULT_DIAGNOSTICS).map((diagnostic) => ({
      severity: diagnostic.severity,
      message: diagnostic.message,
    })),
    artifacts: evidence.artifacts.map((artifact) => ({
      kind: artifact.kind,
      reference: artifact.reference,
    })),
  };
  return {
    result: opensPane && evidence.outcome === "succeeded" ? inAppAndroidPaneResult(result) : result,
    isError: evidence.outcome !== "succeeded",
  };
}

function decodeToolEmulatorId(value: string): AndroidEmulatorId | undefined {
  try {
    return decodeAndroidEmulatorId(value);
  } catch {
    return undefined;
  }
}

function androidActionRequest(
  input: AndroidToolInput,
  scope: {
    readonly authority: ToolActionAuthority;
    readonly threadId: ThreadId;
    readonly checkoutId: ThreadWithCheckout["checkoutId"];
  },
  uuid: () => string,
): AndroidEmulatorRequest | undefined {
  if (input.emulatorId === undefined) return undefined;
  const emulatorId = decodeToolEmulatorId(input.emulatorId);
  if (emulatorId === undefined) return undefined;
  const base = {
    ...scope,
    actionId: uuid() as AndroidEmulatorRequest["actionId"],
    correlationId: uuid() as AndroidEmulatorRequest["correlationId"],
    approval: { kind: "not-required" as const },
    emulatorId,
  };
  switch (input.operation) {
    case "boot":
    case "shutdown":
    case "screenshot":
    case "describe-ui":
      return {
        ...base,
        kind: input.operation,
        timeoutMs: input.operation === "boot" ? ANDROID_BOOT_TIMEOUT_MS : ANDROID_ACTION_TIMEOUT_MS,
      };
    case "logs":
      if (input.packageName === undefined) return undefined;
      return {
        ...base,
        kind: "logs",
        packageName: input.packageName as AndroidEmulatorRequest["packageName"],
        ...(input.sinceSeconds === undefined ? {} : { sinceSeconds: input.sinceSeconds }),
        ...(input.includeCrashes === undefined ? {} : { includeCrashes: input.includeCrashes }),
        timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
      };
    case "install":
      if (input.apkPath === undefined) return undefined;
      return {
        ...base,
        kind: "install",
        apkPath: input.apkPath as AndroidEmulatorRequest["apkPath"],
        timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
      };
    case "launch":
      if (input.packageName === undefined) return undefined;
      return {
        ...base,
        kind: "launch",
        packageName: input.packageName as AndroidEmulatorRequest["packageName"],
        timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
      };
    case "open-url": {
      const url = deviceOpenUrl(input.url);
      if (url === undefined) return undefined;
      return {
        ...base,
        kind: "open-url",
        requestedBy: agentEventActor(scope.authority, scope.threadId, uuid),
        url,
        timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
      };
    }
    case "rotate":
      if (input.orientation === undefined) return undefined;
      return {
        ...base,
        kind: "rotate",
        requestedBy: agentEventActor(scope.authority, scope.threadId, uuid),
        orientation: input.orientation,
        timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
      };
    case "start-recording":
    case "stop-recording":
      return {
        ...base,
        kind: input.operation,
        requestedBy: agentEventActor(scope.authority, scope.threadId, uuid),
        timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
      };
    case "tap":
    case "swipe":
    case "type-text":
    case "key-press": {
      const requestedBy = agentEventActor(scope.authority, scope.threadId, uuid);
      if (input.operation === "swipe") {
        if (
          input.x === undefined ||
          input.y === undefined ||
          input.toX === undefined ||
          input.toY === undefined
        ) {
          return undefined;
        }
        const durationMs =
          input.durationMs === undefined ? undefined : Math.round(input.durationMs);
        if (durationMs !== undefined && !(durationMs >= 50 && durationMs <= 5_000)) {
          return undefined;
        }
        return {
          ...base,
          kind: "swipe",
          requestedBy,
          point: { x: input.x, y: input.y },
          toPoint: { x: input.toX, y: input.toY },
          ...(durationMs === undefined ? {} : { durationMs }),
          timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
        };
      }
      if (input.operation === "tap") {
        // A named element or a point, never both: the host would not know
        // which one the agent meant.
        if (input.target !== undefined) {
          if (input.x !== undefined || input.y !== undefined) return undefined;
          return {
            ...base,
            kind: "tap",
            requestedBy,
            target: input.target,
            timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
          };
        }
        if (input.x === undefined || input.y === undefined) return undefined;
        return {
          ...base,
          kind: "tap",
          requestedBy,
          point: { x: input.x, y: input.y },
          timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
        };
      }
      if (input.operation === "type-text") {
        if (input.text === undefined || input.text.trim().length === 0) return undefined;
        return {
          ...base,
          kind: "type-text",
          requestedBy,
          text: input.text,
          timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
        };
      }
      if (input.key === undefined) return undefined;
      return {
        ...base,
        kind: "key-press",
        requestedBy,
        key: input.key,
        timeoutMs: ANDROID_ACTION_TIMEOUT_MS,
      };
    }
    default:
      return undefined;
  }
}

/**
 * The request for an operation only a Simulator has. The contract decodes it
 * here, where a value it refuses is the caller's mistake: past this point it
 * would read as the host being unreachable.
 */
function appleManagementRequest(
  input: AppleToolInput,
  operation: AppleManagementOperation,
  base: Pick<AppleActionRequest, "actionId" | "approval" | "correlationId"> & {
    readonly authority: ToolActionAuthority;
    readonly threadId: ThreadId;
    readonly checkoutId: ThreadWithCheckout["checkoutId"];
  },
  requestedBy: () => EventActor,
): AppleActionRequest | undefined {
  const given = (fields: Readonly<Record<string, unknown>>) =>
    Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  // Half a point or half a place is a mistake, not a request without one.
  if ((input.x === undefined) !== (input.y === undefined)) return undefined;
  if ((input.latitude === undefined) !== (input.longitude === undefined)) return undefined;
  const point = input.x === undefined ? undefined : { x: input.x, y: input.y };
  const app = { bundleIdentifier: input.bundleIdentifier };
  const pace = {
    durationMs: input.durationMs === undefined ? undefined : Math.round(input.durationMs),
  };
  const fields: Readonly<Record<AppleManagementOperation, Readonly<Record<string, unknown>>>> = {
    "long-press": { point, target: input.target, ...pace },
    pinch: { point, scale: input.scale, ...pace },
    "list-apps": {},
    install: { appPath: input.appPath },
    uninstall: app,
    launch: app,
    terminate: app,
    push: { ...app, payload: input.payload },
    "set-permission": { ...app, permission: input.permission, permissionChange: input.change },
    "set-appearance": { appearance: input.appearance, textSize: input.textSize },
    "set-location": {
      location:
        input.latitude === undefined
          ? "none"
          : { latitude: input.latitude, longitude: input.longitude },
    },
    fold: { degrees: input.degrees },
  };
  try {
    return decodeAppleActionRequest({
      ...base,
      kind: operation,
      simulatorId: input.simulatorId,
      requestedBy: requestedBy(),
      ...given(fields[operation]),
      timeoutMs: operation === "install" ? APPLE_BOOT_TIMEOUT_MS : APPLE_SIMULATOR_TIMEOUT_MS,
    });
  } catch {
    return undefined;
  }
}

const IN_APP_PANE_NOTE =
  "The Simulator is showing in Octant's iOS Simulator pane. Do not launch Simulator.app, run open -a Simulator, or start serve-sim.";

/** A result names the pane only where the tool's caller has one to show it in. */
function paneShown<T extends Record<string, unknown>>(
  port: { readonly requestPaneOpen?: unknown },
  shown: (result: T) => T,
  result: T,
): T {
  return port.requestPaneOpen === undefined ? result : shown(result);
}

function inAppPaneResult<T extends Record<string, unknown>>(
  result: T,
): T & { readonly opensInAppPane: true; readonly pane: string } {
  return { ...result, opensInAppPane: true, pane: IN_APP_PANE_NOTE };
}

function appleEvidenceResult(evidence: AppleBuildEvidence, opensPane: boolean) {
  const result = {
    kind: evidence.kind,
    ...(evidence.simulatorId === undefined ? {} : { simulatorId: evidence.simulatorId }),
    outcome: evidence.outcome,
    cleanup: evidence.cleanup,
    durationMs: evidence.durationMs,
    diagnostics: evidence.diagnostics.slice(0, MAX_APPLE_RESULT_DIAGNOSTICS).map((diagnostic) => ({
      severity: diagnostic.severity,
      message: diagnostic.message,
      ...(diagnostic.location === undefined ? {} : { location: diagnostic.location }),
    })),
    // Durable evidence keeps references; explicit screenshot calls attach
    // bytes separately through the provider image channel.
    artifacts: evidence.artifacts.map((artifact) => ({
      kind: artifact.kind,
      reference: artifact.reference,
    })),
  };
  return {
    result: opensPane && evidence.outcome === "succeeded" ? inAppPaneResult(result) : result,
    isError: evidence.outcome !== "succeeded",
  };
}

function decodeToolSimulatorId(value: string): AppleSimulatorId | undefined {
  try {
    return decodeAppleSimulatorId(value);
  } catch {
    return undefined;
  }
}

function appleActionRequest(
  input: AppleToolInput,
  scope: {
    readonly authority: ToolActionAuthority;
    readonly threadId: ThreadId;
    readonly checkoutId: ThreadWithCheckout["checkoutId"];
  },
  uuid: () => string,
): AppleActionRequest | undefined {
  const base = {
    ...scope,
    actionId: uuid() as AppleActionRequest["actionId"],
    correlationId: uuid() as AppleActionRequest["correlationId"],
    approval: { kind: "not-required" as const },
  };
  switch (input.operation) {
    case "build":
    case "test":
    case "run": {
      if (input.projectPath === undefined) return undefined;
      if (input.operation === "run" && input.simulatorId === undefined) return undefined;
      return {
        ...base,
        kind: input.operation,
        platform: (input.platform ?? "ios") as ApplePlatform,
        ...(input.scheme === undefined ? {} : { scheme: input.scheme }),
        ...(input.simulatorId === undefined ? {} : { simulatorId: input.simulatorId as never }),
        projectPath: input.projectPath as never,
        timeoutMs: APPLE_BUILD_TIMEOUT_MS,
      } as AppleActionRequest;
    }
    case "boot":
    case "shutdown":
    case "screenshot":
    case "describe-ui": {
      if (input.simulatorId === undefined) return undefined;
      return {
        ...base,
        kind: input.operation,
        simulatorId: input.simulatorId as never,
        timeoutMs: input.operation === "boot" ? APPLE_BOOT_TIMEOUT_MS : APPLE_SIMULATOR_TIMEOUT_MS,
      } as AppleActionRequest;
    }
    case "logs": {
      if (input.simulatorId === undefined || input.bundleIdentifier === undefined) {
        return undefined;
      }
      return {
        ...base,
        kind: "logs",
        simulatorId: input.simulatorId as never,
        bundleIdentifier: input.bundleIdentifier,
        ...(input.sinceSeconds === undefined ? {} : { sinceSeconds: input.sinceSeconds }),
        ...(input.includeCrashes === undefined ? {} : { includeCrashes: input.includeCrashes }),
        timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
      } as AppleActionRequest;
    }
    case "tap":
    case "swipe":
    case "type-text":
    case "key-press":
    case "repair-input": {
      if (input.simulatorId === undefined) return undefined;
      const requestedBy = agentEventActor(scope.authority, scope.threadId, uuid);
      if (input.operation === "repair-input") {
        return {
          ...base,
          kind: "repair-input",
          simulatorId: input.simulatorId as never,
          requestedBy,
          timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
        } as AppleActionRequest;
      }
      if (input.operation === "swipe") {
        if (
          input.x === undefined ||
          input.y === undefined ||
          input.toX === undefined ||
          input.toY === undefined
        ) {
          return undefined;
        }
        const durationMs =
          input.durationMs === undefined ? undefined : Math.round(input.durationMs);
        // The contract's own range. Left to the desktop's decoder, a pace
        // outside it came back as the desktop being unreachable.
        if (durationMs !== undefined && !(durationMs >= 50 && durationMs <= 5_000)) {
          return undefined;
        }
        return {
          ...base,
          kind: "swipe",
          simulatorId: input.simulatorId as never,
          requestedBy,
          point: { x: input.x, y: input.y },
          toPoint: { x: input.toX, y: input.toY },
          ...(durationMs === undefined ? {} : { durationMs }),
          timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
        } as AppleActionRequest;
      }
      if (input.operation === "tap") {
        // A named element or a point, never both: the host would not know
        // which one the agent meant.
        if (input.target !== undefined) {
          if (input.x !== undefined || input.y !== undefined) return undefined;
          return {
            ...base,
            kind: "tap",
            simulatorId: input.simulatorId as never,
            requestedBy,
            target: input.target,
            timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
          } as AppleActionRequest;
        }
        if (input.x === undefined || input.y === undefined) return undefined;
        return {
          ...base,
          kind: "tap",
          simulatorId: input.simulatorId as never,
          requestedBy,
          point: { x: input.x, y: input.y },
          timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
        } as AppleActionRequest;
      }
      if (input.operation === "type-text") {
        if (input.text === undefined) return undefined;
        return {
          ...base,
          kind: "type-text",
          simulatorId: input.simulatorId as never,
          requestedBy,
          text: input.text,
          timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
        } as AppleActionRequest;
      }
      if (input.key === undefined) return undefined;
      return {
        ...base,
        kind: "key-press",
        simulatorId: input.simulatorId as never,
        requestedBy,
        key: input.key,
        timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
      } as AppleActionRequest;
    }
    case "long-press":
    case "pinch":
    case "list-apps":
    case "install":
    case "uninstall":
    case "launch":
    case "terminate":
    case "push":
    case "set-permission":
    case "set-appearance":
    case "set-location":
    case "fold":
      return appleManagementRequest(input, input.operation, base, () =>
        agentEventActor(scope.authority, scope.threadId, uuid),
      );
    case "open-url": {
      const url = deviceOpenUrl(input.url);
      if (input.simulatorId === undefined || url === undefined) return undefined;
      return {
        ...base,
        kind: "open-url",
        simulatorId: input.simulatorId as never,
        requestedBy: agentEventActor(scope.authority, scope.threadId, uuid),
        url,
        timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
      } as AppleActionRequest;
    }
    case "rotate":
    case "start-recording":
    case "stop-recording":
    case "repair-input": {
      if (input.simulatorId === undefined) return undefined;
      return {
        ...base,
        kind: input.operation,
        simulatorId: input.simulatorId as never,
        requestedBy: agentEventActor(scope.authority, scope.threadId, uuid),
        // Without an orientation the host turns the Simulator the other way.
        ...(input.operation === "rotate" && input.orientation !== undefined
          ? { orientation: input.orientation }
          : {}),
        timeoutMs: APPLE_SIMULATOR_TIMEOUT_MS,
      } as AppleActionRequest;
    }
    default:
      return undefined;
  }
}

function agentEventActor(
  authority: ToolActionAuthority,
  threadId: ThreadId,
  uuid: () => string,
): EventActor {
  return {
    kind: "agent",
    actorId: uuid() as never,
    providerInstanceId: authority.providerInstanceId as never,
    threadId: threadId as never,
  };
}

async function guardedBrowserEffect(
  options: CodeAppManagedToolsOptions,
  threadId: BrowserThreadId,
  operation: BrowserToolOperationName | BrowserToolRecordingOperation,
  signal: AbortSignal | undefined,
  effect: () => Promise<BrowserAutomationSnapshot>,
): Promise<
  | { readonly kind: "snapshot"; readonly snapshot: BrowserAutomationSnapshot }
  | { readonly kind: "failure"; readonly reason: string }
> {
  let settled = false;
  let onAbort: (() => void) | undefined;
  const interrupted = new Promise<string>((resolve) => {
    onAbort = () => resolve("tool-interrupted");
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  const authorityChanged = (async () => {
    while (!settled) {
      await defaultWait(25);
      if (settled) break;
      const reason = browserAuthorityFailure(options, operation);
      if (reason !== undefined) return reason;
    }
    return new Promise<string>(() => undefined);
  })();
  const pending = effect();
  try {
    const outcome = await Promise.race([
      pending.then((snapshot) => ({ kind: "snapshot" as const, snapshot })),
      interrupted.then((reason) => ({ kind: "failure" as const, reason })),
      authorityChanged.then((reason) => ({ kind: "failure" as const, reason })),
    ]);
    settled = true;
    if (outcome.kind === "snapshot") {
      const reason = browserAuthorityFailure(options, operation);
      if (reason === undefined && signal?.aborted !== true) return outcome;
      await options.browser?.releaseThread(options.windowId, threadId);
      return { kind: "failure", reason: signal?.aborted === true ? "tool-interrupted" : reason! };
    }
    void pending.catch(() => undefined);
    await options.browser?.releaseThread(options.windowId, threadId);
    return outcome;
  } finally {
    settled = true;
    if (onAbort !== undefined) signal?.removeEventListener("abort", onAbort);
  }
}

function actionRequest(
  options: CodeAppManagedToolsOptions,
  authority: ToolActionAuthority,
): ToolActionRequest {
  return {
    actionId: options.uuid() as ToolActionRequest["actionId"],
    correlationId: options.uuid() as ToolActionRequest["correlationId"],
    capability: {
      id: "browser-automation" as ToolActionRequest["capability"]["id"],
      version: 1,
    },
    authority,
    intent: "Operate the thread-owned isolated browser for the active thread.",
    approval: { kind: "not-required" },
  };
}

function operationId(options: CodeAppManagedToolsOptions) {
  return options.uuid() as CodeOperationCommand["operationId"];
}

async function operationResult(
  result: CodeOperationResult,
  options: CodeAppManagedToolsOptions,
  scope: {
    readonly threadId: ThreadId;
    readonly checkoutId: ThreadWithCheckout["checkoutId"];
    readonly terminalId: CodeTerminalId;
  },
) {
  if (result.kind === "operation-failed") {
    return failure(result.failure.category, result.failure.message);
  }
  if (result.kind !== "terminal-state") return failure("terminal-operation-failed");
  try {
    return terminalSnapshot(await options.terminal.read(options.windowId, scope));
  } catch {
    return {
      result: { status: result.state, transcript: "" },
      isError: result.state === "failed" || result.state === "unavailable",
    };
  }
}

export function terminalSnapshot(
  snapshot: CodeOperationTerminalSnapshot,
  command?: {
    readonly commandCompleted: boolean;
    readonly commandExitCode?: number;
    /** Set when the command no longer runs but never said how it ended. */
    readonly commandEnded?: true;
  },
) {
  const transcript = terminalTranscriptTail(snapshot, MAX_TERMINAL_RESULT_BYTES);
  return {
    result: {
      status: snapshot.status,
      transcript: transcript.value,
      truncated: transcript.truncated,
      ...(snapshot.exitCode === undefined ? {} : { exitCode: snapshot.exitCode }),
      ...(command === undefined ? {} : command),
    },
    isError: false,
  };
}

type TerminalToolInput =
  | { readonly operation: "read" | "stop" }
  | { readonly operation: "run" | "write"; readonly command?: string };

/** The Simulator operations Android has no twin of. */
const APPLE_MANAGEMENT_OPERATIONS = [
  "long-press",
  "pinch",
  "list-apps",
  "install",
  "uninstall",
  "launch",
  "terminate",
  "push",
  "set-permission",
  "set-appearance",
  "set-location",
  "fold",
] as const;
type AppleManagementOperation = (typeof APPLE_MANAGEMENT_OPERATIONS)[number];

function isAppleManagementOperation(operation: unknown): operation is AppleManagementOperation {
  return APPLE_MANAGEMENT_OPERATIONS.some((known) => known === operation);
}

interface AppleToolInput {
  readonly operation:
    | "discover"
    | "status"
    | "build"
    | "test"
    | "run"
    | "boot"
    | "open"
    | "shutdown"
    | "screenshot"
    | "describe-ui"
    | "logs"
    | "tap"
    | "swipe"
    | "type-text"
    | "key-press"
    | "repair-input"
    | "open-url"
    | "rotate"
    | AppleManagementOperation
    | "start-recording"
    | "stop-recording";
  readonly projectPath?: string;
  readonly scheme?: string;
  readonly platform?: string;
  readonly simulatorId?: string;
  readonly bundleIdentifier?: string;
  readonly target?: string;
  readonly x?: number;
  readonly y?: number;
  readonly toX?: number;
  readonly toY?: number;
  readonly durationMs?: number;
  readonly scale?: number;
  readonly degrees?: number;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly appPath?: string;
  readonly payload?: string;
  readonly permission?: string;
  readonly change?: string;
  readonly appearance?: string;
  readonly textSize?: string;
  readonly text?: string;
  readonly key?: string;
  readonly url?: string;
  readonly orientation?: DeviceOrientation;
  readonly sinceSeconds?: number;
  readonly includeCrashes?: boolean;
}

interface AndroidToolInput {
  readonly operation:
    | "discover"
    | "status"
    | "open"
    | "boot"
    | "shutdown"
    | "screenshot"
    | "describe-ui"
    | "logs"
    | "tap"
    | "swipe"
    | "type-text"
    | "key-press"
    | "install"
    | "launch"
    | "open-url"
    | "rotate"
    | "start-recording"
    | "stop-recording";
  readonly emulatorId?: string;
  readonly target?: string;
  readonly x?: number;
  readonly y?: number;
  readonly toX?: number;
  readonly toY?: number;
  readonly durationMs?: number;
  readonly text?: string;
  readonly key?: string;
  readonly apkPath?: string;
  readonly packageName?: string;
  readonly url?: string;
  readonly orientation?: DeviceOrientation;
  readonly sinceSeconds?: number;
  readonly includeCrashes?: boolean;
}

function parsePullRequestInput(value: string): PullRequestToolInput | undefined {
  const parsed = parseObject(
    value,
    new Set([
      "operation",
      "number",
      "numbers",
      "url",
      "urls",
      "include",
      "includeResolved",
      "involvement",
      "query",
      "limit",
      "title",
      "body",
      "draft",
      "base",
      "head",
      "addLabels",
      "removeLabels",
      "requestReviewers",
      "removeReviewers",
      "state",
      "states",
      "reviewThreadId",
      "resolved",
      "verdict",
      "expectedHeadSha",
      "comments",
      "method",
      "headSha",
      "auto",
      "stack",
      "until",
      "prompt",
      "check",
      "tailLines",
    ]),
    MAX_PULL_REQUEST_TOOL_INPUT_BYTES,
  );
  if (parsed === undefined) return undefined;
  const {
    operation,
    number,
    numbers,
    url,
    urls,
    include,
    includeResolved,
    involvement,
    query,
    limit,
    title,
    body,
    draft,
    base,
    head,
    addLabels,
    removeLabels,
    requestReviewers,
    removeReviewers,
    state,
    states,
    reviewThreadId,
    resolved,
    verdict,
    expectedHeadSha,
    comments,
    method,
    headSha,
    auto,
    stack,
    until,
    prompt,
    check,
    tailLines,
  } = parsed;

  const onlyAllowedKeys = (allowed: ReadonlyArray<string>): boolean =>
    Object.keys(parsed).every((key) => key === "operation" || allowed.includes(key));
  const positiveInt = (candidate: unknown): number | undefined =>
    typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate >= 1
      ? candidate
      : undefined;
  const stringArray = (candidate: unknown): ReadonlyArray<string> | undefined | null =>
    candidate === undefined
      ? undefined
      : Array.isArray(candidate) && candidate.every((entry) => typeof entry === "string")
        ? (candidate as ReadonlyArray<string>)
        : null;
  const linkedStatesArray = (
    candidate: unknown,
  ): ReadonlyArray<PullRequestLinkedState> | undefined | null => {
    if (candidate === undefined) return undefined;
    if (
      !Array.isArray(candidate) ||
      !candidate.every((entry) => entry === "open" || entry === "closed" || entry === "merged")
    ) {
      return null;
    }
    return candidate as ReadonlyArray<PullRequestLinkedState>;
  };

  if (operation === "read") {
    if (!onlyAllowedKeys(["number", "include", "includeResolved"])) return undefined;
    const prNumber = number === undefined ? undefined : positiveInt(number);
    if (number !== undefined && prNumber === undefined) return undefined;
    if (includeResolved !== undefined && typeof includeResolved !== "boolean") return undefined;
    let sections: ReadonlyArray<PullRequestIncludeSection> | undefined;
    if (include !== undefined) {
      if (
        !Array.isArray(include) ||
        !include.every(
          (entry) =>
            entry === "body" ||
            entry === "checks" ||
            entry === "threads" ||
            entry === "comments" ||
            entry === "diff",
        )
      ) {
        return undefined;
      }
      sections = include as ReadonlyArray<PullRequestIncludeSection>;
    }
    return {
      operation,
      ...(prNumber === undefined ? {} : { number: prNumber }),
      ...(sections === undefined ? {} : { include: sections }),
      ...(includeResolved === undefined ? {} : { includeResolved }),
    };
  }

  if (operation === "list") {
    if (!onlyAllowedKeys(["state", "involvement", "query", "limit"])) return undefined;
    if (
      state !== undefined &&
      state !== "all" &&
      state !== "open" &&
      state !== "closed" &&
      state !== "merged"
    ) {
      return undefined;
    }
    if (
      involvement !== undefined &&
      involvement !== "all" &&
      involvement !== "reviewing" &&
      involvement !== "authored"
    ) {
      return undefined;
    }
    if (query !== undefined && typeof query !== "string") return undefined;
    const parsedLimit = limit === undefined ? undefined : positiveInt(limit);
    if (limit !== undefined && (parsedLimit === undefined || parsedLimit > 50)) return undefined;
    return {
      operation,
      ...(state === undefined ? {} : { state: state as PullRequestListState }),
      ...(involvement === undefined ? {} : { involvement: involvement as PullRequestInvolvement }),
      ...(query === undefined ? {} : { query }),
      ...(parsedLimit === undefined ? {} : { limit: parsedLimit }),
    };
  }

  if (operation === "force-push") {
    if (!onlyAllowedKeys(["expectedHeadSha"])) return undefined;
    if (
      typeof expectedHeadSha !== "string" ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expectedHeadSha)
    ) {
      return undefined;
    }
    return { operation, expectedHeadSha };
  }

  if (operation === "list-linked") {
    if (!onlyAllowedKeys(["states"])) return undefined;
    const parsedStates = linkedStatesArray(states);
    if (parsedStates === null) return undefined;
    return { operation, ...(parsedStates === undefined ? {} : { states: parsedStates }) };
  }

  if (operation === "link") {
    if (!onlyAllowedKeys(["number", "numbers", "url", "urls"])) return undefined;
    const allNumbers: number[] = [];
    if (number !== undefined) {
      const n = positiveInt(number);
      if (n === undefined) return undefined;
      allNumbers.push(n);
    }
    if (numbers !== undefined) {
      if (!Array.isArray(numbers) || numbers.length === 0 || numbers.length > 20) return undefined;
      for (const entry of numbers) {
        const n = positiveInt(entry);
        if (n === undefined) return undefined;
        allNumbers.push(n);
      }
    }
    const allUrls: string[] = [];
    if (url !== undefined) {
      if (typeof url !== "string" || url.trim().length === 0) return undefined;
      allUrls.push(url);
    }
    if (urls !== undefined) {
      if (
        !Array.isArray(urls) ||
        urls.length === 0 ||
        urls.length > 20 ||
        !urls.every((entry) => typeof entry === "string" && entry.trim().length > 0)
      ) {
        return undefined;
      }
      allUrls.push(...(urls as ReadonlyArray<string>));
    }
    if (allNumbers.length === 0 && allUrls.length === 0) return undefined;
    return {
      operation,
      ...(allNumbers.length === 0 ? {} : { numbers: allNumbers }),
      ...(allUrls.length === 0 ? {} : { urls: allUrls }),
    };
  }

  if (operation === "unlink") {
    if (!onlyAllowedKeys(["number", "url", "states"])) return undefined;
    const prNumber = number === undefined ? undefined : positiveInt(number);
    if (number !== undefined && prNumber === undefined) return undefined;
    if (url !== undefined && (typeof url !== "string" || url.trim().length === 0)) return undefined;
    const parsedStates = linkedStatesArray(states);
    if (parsedStates === null) return undefined;
    if (prNumber === undefined && url === undefined && (parsedStates?.length ?? 0) === 0) {
      return undefined;
    }
    return {
      operation,
      ...(prNumber === undefined ? {} : { number: prNumber }),
      ...(typeof url === "string" ? { url } : {}),
      ...(parsedStates === undefined ? {} : { states: parsedStates }),
    };
  }

  if (operation === "review") {
    if (!onlyAllowedKeys(["number", "verdict", "body", "expectedHeadSha", "comments"])) {
      return undefined;
    }
    const prNumber = number === undefined ? undefined : positiveInt(number);
    if (number !== undefined && prNumber === undefined) return undefined;
    if (
      verdict !== "approve" &&
      verdict !== "request-changes" &&
      verdict !== "comment" &&
      verdict !== "unapprove"
    ) {
      return undefined;
    }
    // Withdrawing an approval sends nothing else, so text that would be
    // dropped is refused instead.
    if (verdict === "unapprove") {
      if (body !== undefined || expectedHeadSha !== undefined || comments !== undefined) {
        return undefined;
      }
      return { operation, ...(prNumber === undefined ? {} : { number: prNumber }), verdict };
    }
    if (body !== undefined && typeof body !== "string") return undefined;
    if (
      expectedHeadSha !== undefined &&
      (typeof expectedHeadSha !== "string" || expectedHeadSha.trim().length === 0)
    ) {
      return undefined;
    }
    if (verdict === "approve" && expectedHeadSha === undefined) return undefined;
    let lineComments: ReadonlyArray<PullRequestReviewLineInput> | undefined;
    if (comments !== undefined) {
      if (!Array.isArray(comments) || comments.length > 50) return undefined;
      const mapped: PullRequestReviewLineInput[] = [];
      for (const entry of comments) {
        if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined;
        const rec = entry as Record<string, unknown>;
        const lineNum = positiveInt(rec.line);
        const startNum = rec.startLine === undefined ? undefined : positiveInt(rec.startLine);
        if (
          typeof rec.path !== "string" ||
          rec.path.trim().length === 0 ||
          lineNum === undefined ||
          (rec.startLine !== undefined && (startNum === undefined || startNum > lineNum)) ||
          (rec.side !== undefined && rec.side !== "new" && rec.side !== "old") ||
          typeof rec.body !== "string" ||
          rec.body.trim().length === 0
        ) {
          return undefined;
        }
        mapped.push({
          path: rec.path,
          line: lineNum,
          ...(startNum === undefined ? {} : { startLine: startNum }),
          ...(rec.side === undefined ? {} : { side: rec.side }),
          body: rec.body,
        });
      }
      lineComments = mapped;
    }
    if (
      verdict !== "approve" &&
      (body === undefined || body.trim().length === 0) &&
      (lineComments === undefined || lineComments.length === 0)
    ) {
      return undefined;
    }
    return {
      operation,
      ...(prNumber === undefined ? {} : { number: prNumber }),
      verdict,
      ...(typeof body === "string" && body.trim().length > 0 ? { body } : {}),
      ...(typeof expectedHeadSha === "string" ? { expectedHeadSha } : {}),
      ...(lineComments === undefined ? {} : { comments: lineComments }),
    };
  }

  if (operation === "template") return onlyAllowedKeys([]) ? { operation } : undefined;
  if (operation === "guide") {
    if (!onlyAllowedKeys(["number"])) return undefined;
    const prNumber = number === undefined ? undefined : positiveInt(number);
    if (number !== undefined && prNumber === undefined) return undefined;
    return { operation, ...(prNumber === undefined ? {} : { number: prNumber }) };
  }

  if (operation === "guide-write") {
    if (!onlyAllowedKeys(["numbers"])) return undefined;
    if (numbers === undefined) return { operation };
    if (!Array.isArray(numbers) || numbers.length === 0 || numbers.length > 20) return undefined;
    const parsedNumbers: number[] = [];
    for (const entry of numbers) {
      const n = positiveInt(entry);
      if (n === undefined) return undefined;
      parsedNumbers.push(n);
    }
    return { operation, numbers: parsedNumbers };
  }

  if (operation === "ci-logs" || operation === "ci-rerun") {
    const allowed = operation === "ci-logs" ? ["check", "tailLines"] : ["check", "headSha"];
    if (!onlyAllowedKeys(allowed)) return undefined;
    if (check !== undefined && (typeof check !== "string" || check.trim().length === 0)) {
      return undefined;
    }
    if (operation === "ci-rerun") {
      if (headSha !== undefined && (typeof headSha !== "string" || headSha.length === 0)) {
        return undefined;
      }
      return {
        operation,
        ...(typeof check === "string" ? { check } : {}),
        ...(typeof headSha === "string" ? { headSha } : {}),
      };
    }
    if (
      tailLines !== undefined &&
      (typeof tailLines !== "number" ||
        !Number.isInteger(tailLines) ||
        tailLines < 1 ||
        tailLines > MAX_CI_LOG_LINES)
    ) {
      return undefined;
    }
    return {
      operation,
      ...(typeof check === "string" ? { check } : {}),
      tailLines: typeof tailLines === "number" ? tailLines : DEFAULT_CI_LOG_LINES,
    };
  }

  if (operation === "watch") {
    if (!onlyAllowedKeys(["number", "until", "prompt", "base"])) return undefined;
    if (
      prompt !== undefined &&
      (until !== "merged" ||
        typeof prompt !== "string" ||
        prompt.trim().length === 0 ||
        prompt.length > MAX_THREAD_WAKEUP_PROMPT_CHARACTERS)
    )
      return undefined;
    if (
      base !== undefined &&
      (prompt === undefined || typeof base !== "string" || base.trim().length === 0)
    )
      return undefined;
    const prNumber = number === undefined ? undefined : positiveInt(number);
    if (number !== undefined && prNumber === undefined) return undefined;
    if (until !== undefined && until !== "checks" && until !== "merged") return undefined;
    return {
      operation,
      ...(prNumber === undefined ? {} : { number: prNumber }),
      ...(until === undefined ? {} : { until }),
      ...(typeof prompt === "string" ? { prompt: prompt.trim() } : {}),
      ...(typeof base === "string" ? { base: base.trim() } : {}),
    };
  }

  if (operation === "unwatch") {
    if (!onlyAllowedKeys(["number"])) return undefined;
    const prNumber = number === undefined ? undefined : positiveInt(number);
    if (number !== undefined && prNumber === undefined) return undefined;
    return { operation, ...(prNumber === undefined ? {} : { number: prNumber }) };
  }

  const prNumber = number === undefined ? undefined : positiveInt(number);
  if (number !== undefined && prNumber === undefined) return undefined;
  if (title !== undefined && (typeof title !== "string" || title.trim().length === 0)) {
    return undefined;
  }
  if (body !== undefined && typeof body !== "string") return undefined;
  if (draft !== undefined && typeof draft !== "boolean") return undefined;
  if (base !== undefined && (typeof base !== "string" || base.trim().length === 0)) {
    return undefined;
  }
  const add = stringArray(addLabels);
  const remove = stringArray(removeLabels);
  const addReviewers = stringArray(requestReviewers);
  const removeRev = stringArray(removeReviewers);
  if (add === null || remove === null || addReviewers === null || removeRev === null) {
    return undefined;
  }
  if (state !== undefined && state !== "closed" && state !== "open") return undefined;

  if (operation === "create") {
    if (!onlyAllowedKeys(["title", "body", "draft", "base", "head", "addLabels"])) return undefined;
    if (typeof title !== "string") return undefined;
    if (add !== undefined && add.length === 0) return undefined;
    if (head !== undefined && (typeof head !== "string" || head.trim().length === 0))
      return undefined;
    return {
      operation,
      title,
      body: typeof body === "string" ? body : "",
      ...(typeof draft === "boolean" ? { draft } : {}),
      ...(typeof base === "string" ? { base } : {}),
      ...(typeof head === "string" ? { head } : {}),
      ...(add === undefined ? {} : { addLabels: add }),
    };
  }

  if (operation === "comment") {
    if (!onlyAllowedKeys(["number", "body", "reviewThreadId", "resolved"])) return undefined;
    if (reviewThreadId !== undefined && typeof reviewThreadId !== "string") return undefined;
    if (resolved !== undefined && typeof resolved !== "boolean") return undefined;
    if (resolved !== undefined && reviewThreadId === undefined) return undefined;
    const hasBody = typeof body === "string" && body.trim().length > 0;
    if (!hasBody && resolved === undefined) return undefined;
    return {
      operation,
      ...(prNumber === undefined ? {} : { number: prNumber }),
      ...(hasBody ? { body } : {}),
      ...(typeof reviewThreadId === "string" ? { reviewThreadId } : {}),
      ...(resolved === undefined ? {} : { resolved }),
    };
  }

  if (operation === "merge") {
    if (!onlyAllowedKeys(["number", "method", "headSha", "auto", "stack"])) return undefined;
    if (
      (method !== "merge" &&
        method !== "squash" &&
        method !== "rebase" &&
        method !== "fast-forward") ||
      typeof headSha !== "string"
    ) {
      return undefined;
    }
    if (auto !== undefined && typeof auto !== "boolean") return undefined;
    if (stack !== undefined && typeof stack !== "boolean") return undefined;
    if (auto === true && stack === true) return undefined;
    if (method === "fast-forward" && (auto === true || stack === true)) return undefined;
    return {
      operation,
      ...(prNumber === undefined ? {} : { number: prNumber }),
      method,
      headSha,
      ...(auto === undefined ? {} : { auto }),
      ...(stack === undefined ? {} : { stack }),
    };
  }

  if (operation !== "update") return undefined;
  if (
    !onlyAllowedKeys([
      "number",
      "title",
      "body",
      "draft",
      "addLabels",
      "removeLabels",
      "requestReviewers",
      "removeReviewers",
      "state",
    ])
  ) {
    return undefined;
  }
  const changesLabels = (add?.length ?? 0) > 0 || (remove?.length ?? 0) > 0;
  const changesReviewers = (addReviewers?.length ?? 0) > 0 || (removeRev?.length ?? 0) > 0;
  if (
    title === undefined &&
    body === undefined &&
    draft === undefined &&
    !changesLabels &&
    !changesReviewers &&
    state === undefined
  ) {
    return undefined;
  }
  if (
    state !== undefined &&
    (title !== undefined ||
      body !== undefined ||
      draft !== undefined ||
      changesLabels ||
      changesReviewers)
  ) {
    return undefined;
  }
  return {
    operation,
    ...(prNumber === undefined ? {} : { number: prNumber }),
    ...(typeof title === "string" ? { title } : {}),
    ...(typeof body === "string" ? { body } : {}),
    ...(typeof draft === "boolean" ? { draft } : {}),
    ...(add === undefined ? {} : { addLabels: add }),
    ...(remove === undefined ? {} : { removeLabels: remove }),
    ...(addReviewers === undefined ? {} : { requestReviewers: addReviewers }),
    ...(removeRev === undefined ? {} : { removeReviewers: removeRev }),
    ...(state === undefined ? {} : { state }),
  };
}

function parseTerminalInput(value: string): TerminalToolInput | undefined {
  const parsed = parseObject(value, new Set(["operation", "command"]));
  if (parsed === undefined) return undefined;
  const operation = parsed.operation;
  if (
    operation !== "run" &&
    operation !== "write" &&
    operation !== "read" &&
    operation !== "stop"
  ) {
    return undefined;
  }
  if (parsed.command !== undefined && typeof parsed.command !== "string") return undefined;
  if (
    typeof parsed.command === "string" &&
    Buffer.byteLength(parsed.command, "utf8") > MAX_TOOL_INPUT_BYTES
  ) {
    return undefined;
  }
  return { operation, ...(typeof parsed.command === "string" ? { command: parsed.command } : {}) };
}

function parseAppleInput(value: string): AppleToolInput | undefined {
  const parsed = parseObject(
    value,
    new Set([
      "operation",
      "projectPath",
      "scheme",
      "platform",
      "simulatorId",
      "bundleIdentifier",
      "target",
      "x",
      "y",
      "toX",
      "toY",
      "durationMs",
      "scale",
      "degrees",
      "latitude",
      "longitude",
      "appPath",
      "payload",
      "permission",
      "change",
      "appearance",
      "textSize",
      "text",
      "key",
      "url",
      "orientation",
      "sinceSeconds",
      "includeCrashes",
    ]),
  );
  if (parsed === undefined) return undefined;
  const operation = parsed.operation;
  if (
    operation !== "discover" &&
    operation !== "status" &&
    operation !== "build" &&
    operation !== "test" &&
    operation !== "run" &&
    operation !== "boot" &&
    operation !== "open" &&
    operation !== "shutdown" &&
    operation !== "screenshot" &&
    operation !== "describe-ui" &&
    operation !== "logs" &&
    operation !== "tap" &&
    operation !== "swipe" &&
    operation !== "type-text" &&
    operation !== "key-press" &&
    operation !== "repair-input" &&
    !isAppleManagementOperation(operation) &&
    !isDeviceEffectOperation(operation)
  ) {
    return undefined;
  }
  if (!validDeviceEffectFields(parsed)) return undefined;
  for (const field of [
    "projectPath",
    "scheme",
    "platform",
    "simulatorId",
    "bundleIdentifier",
    "target",
    "appPath",
    "payload",
    "permission",
    "change",
    "appearance",
    "textSize",
    "text",
    "key",
  ] as const) {
    if (parsed[field] !== undefined && typeof parsed[field] !== "string") return undefined;
  }
  for (const field of [
    "x",
    "y",
    "toX",
    "toY",
    "durationMs",
    "scale",
    "degrees",
    "latitude",
    "longitude",
  ] as const) {
    // JSON reads a number too large to hold, such as 1e400, as Infinity. It is
    // a number and not a place; sent on, it became `null` on the way to the
    // desktop and came back as the desktop being unreachable.
    if (parsed[field] !== undefined && !Number.isFinite(parsed[field])) return undefined;
  }
  // A point left of or above the screen is no place. Refused here, it is the
  // caller's mistake; sent on, it was journaled as the device being unavailable.
  for (const field of ["x", "y", "toX", "toY"] as const) {
    if (typeof parsed[field] === "number" && parsed[field] < 0) return undefined;
  }
  if (
    typeof parsed.text === "string" &&
    Buffer.byteLength(parsed.text, "utf8") > MAX_TOOL_INPUT_BYTES
  ) {
    return undefined;
  }
  // The contract's own bound on the element name; past it the host would
  // refuse the request as unreachable rather than say why.
  if (
    typeof parsed.target === "string" &&
    (parsed.target.trim() === "" || parsed.target.length > 512)
  ) {
    return undefined;
  }
  if (!validLogWindow(parsed)) return undefined;
  return parsed as unknown as AppleToolInput;
}

function parseAndroidInput(value: string): AndroidToolInput | undefined {
  const parsed = parseObject(
    value,
    new Set([
      "operation",
      "emulatorId",
      "target",
      "x",
      "y",
      "toX",
      "toY",
      "durationMs",
      "text",
      "key",
      "apkPath",
      "packageName",
      "url",
      "orientation",
      "sinceSeconds",
      "includeCrashes",
    ]),
  );
  if (parsed === undefined) return undefined;
  const operation = parsed.operation;
  if (
    operation !== "discover" &&
    operation !== "status" &&
    operation !== "open" &&
    operation !== "boot" &&
    operation !== "shutdown" &&
    operation !== "screenshot" &&
    operation !== "describe-ui" &&
    operation !== "logs" &&
    operation !== "tap" &&
    operation !== "swipe" &&
    operation !== "type-text" &&
    operation !== "key-press" &&
    operation !== "install" &&
    operation !== "launch" &&
    !isDeviceEffectOperation(operation)
  ) {
    return undefined;
  }
  if (!validDeviceEffectFields(parsed)) return undefined;
  for (const field of ["emulatorId", "target", "text", "key", "apkPath", "packageName"] as const) {
    if (parsed[field] !== undefined && typeof parsed[field] !== "string") return undefined;
  }
  for (const field of ["x", "y", "toX", "toY", "durationMs"] as const) {
    if (parsed[field] !== undefined && !Number.isFinite(parsed[field])) return undefined;
  }
  for (const field of ["x", "y", "toX", "toY"] as const) {
    if (typeof parsed[field] === "number" && parsed[field] < 0) return undefined;
  }
  if (
    typeof parsed.text === "string" &&
    Buffer.byteLength(parsed.text, "utf8") > MAX_TOOL_INPUT_BYTES
  ) {
    return undefined;
  }
  // The contract's own bound on the element name; past it the host would
  // refuse the request as unreachable rather than say why.
  if (
    typeof parsed.target === "string" &&
    (parsed.target.trim() === "" || parsed.target.length > 512)
  ) {
    return undefined;
  }
  if (!validLogWindow(parsed)) return undefined;
  return parsed as unknown as AndroidToolInput;
}

/** The effects beside input that both device tools offer: an address, a turn, a recording. */
function isDeviceEffectOperation(
  operation: unknown,
): operation is "open-url" | "rotate" | "start-recording" | "stop-recording" {
  return (
    operation === "open-url" ||
    operation === "rotate" ||
    operation === "start-recording" ||
    operation === "stop-recording"
  );
}

/**
 * An address and an orientation, checked here against the contract: left to
 * the host's decoder, a wrong one came back as the host being unreachable.
 */
function validDeviceEffectFields(parsed: Readonly<Record<string, unknown>>): boolean {
  if (parsed.url !== undefined && typeof parsed.url !== "string") return false;
  return (
    parsed.orientation === undefined ||
    parsed.orientation === "portrait" ||
    parsed.orientation === "landscape"
  );
}

/**
 * The address in the form the URL parser writes it back, which is the only
 * form the host accepts: the confirmation then shows exactly what the device
 * receives. Anything but a credential-free `http` or `https` address is none.
 */
function deviceOpenUrl(value: string | undefined): DeviceOpenUrl | undefined {
  if (value === undefined) return undefined;
  let href: string;
  try {
    href = new URL(value).href;
  } catch {
    return undefined;
  }
  return isDeviceOpenUrl(href) ? href : undefined;
}

/**
 * A log read's window and crash choice, checked here against the contract's
 * bounds: left to the host's decoder, a window past ten minutes came back as
 * the host being unreachable.
 */
function validLogWindow(parsed: Readonly<Record<string, unknown>>): boolean {
  const since = parsed.sinceSeconds;
  if (
    since !== undefined &&
    !(Number.isInteger(since) && Number(since) >= 1 && Number(since) <= 600)
  ) {
    return false;
  }
  return parsed.includeCrashes === undefined || typeof parsed.includeCrashes === "boolean";
}

function profileToolConstraintFailure(
  thread: ThreadWithCheckout,
  toolName: string,
): string | undefined {
  const decision = decideProfileToolConstraint({
    toolId: toolName,
    toolConstraints: thread.toolConstraints ?? [],
    profileDisplayName: thread.profileDisplayName ?? "the bound profile",
  });
  return decision.status === "refused" ? decision.reason : undefined;
}

/**
 * What keeps a Browser operation from running now: a stale thread, or Plan
 * for an operation that changes something (see `BROWSER_OPERATION_EFFECT`).
 * Asked again after every wait, so a thread that moved into Plan meanwhile
 * still refuses an effect and still admits a read.
 */
function browserAuthorityFailure(
  options: CodeAppManagedToolsOptions,
  operation: BrowserToolOperationName | BrowserToolRecordingOperation,
): string | undefined {
  const stale = currentThreadIdentityFailure(options);
  if (stale !== undefined) return stale;
  const current = options.readThread(options.windowId, options.thread.id);
  const posture = clampTurnAccessPosture({
    requested: options.thread.executionPolicy,
    thread: current?.executionPolicy ?? options.thread.executionPolicy,
  });
  return posture === "plan" && browserOperationRefusedInPlan(operation)
    ? "plan-mode-read-only"
    : undefined;
}

/**
 * What keeps the agent terminal from running now: a stale thread, or Plan.
 * Every other level reaches it, asking per command below Full access.
 */
function terminalAuthorityFailure(options: CodeAppManagedToolsOptions): string | undefined {
  const staleness = currentThreadIdentityFailure(options);
  if (staleness !== undefined) return staleness;
  return currentPosture(options) === "plan" ? "plan-mode-read-only" : undefined;
}

function currentAuthorityFailure(options: CodeAppManagedToolsOptions): string | undefined {
  const staleness = currentThreadIdentityFailure(options);
  if (staleness !== undefined) return staleness;
  return currentPosture(options) === "full-access" ? undefined : "full-access-required";
}

/**
 * Where the Browser asks nothing: Full access, or any level but Plan outside
 * Strict. Octant's own tools show no card outside Strict (maintainer
 * decision, 2026-12-07); a signed-in profile's site and paying, buying or
 * sending as the person still ask at every level.
 */
function browserAsksNothing(options: CodeAppManagedToolsOptions): boolean {
  if (currentThreadIdentityFailure(options) !== undefined) return false;
  const posture = currentPosture(options);
  return posture === "full-access" || (posture !== "plan" && options.strict?.() === false);
}

function currentPosture(options: CodeAppManagedToolsOptions) {
  const current = options.readThread(options.windowId, options.thread.id);
  return clampTurnAccessPosture({
    requested: options.thread.executionPolicy,
    thread: current?.executionPolicy ?? options.thread.executionPolicy,
  });
}

type DeviceEffectDecision =
  | { readonly kind: "allowed"; readonly approval: ToolActionApproval }
  | { readonly kind: "refused"; readonly reason: string; readonly message?: string };

const NOT_REQUIRED: ToolActionApproval = { kind: "not-required" };

/**
 * Whether a device effect the agent asked for may reach the host, and with
 * which approval.
 *
 * checkout threads start approval-gated, so requiring Full access here left an
 * agent unable to boot, build, or tap at all, and the Allow input grant
 * unreachable. Instead an approval-gated or auto-accept-edits posture asks the
 * person in the thread, once per effect, and the host receives a one-use
 * approval bound to exactly that request — the same approval a workbench click
 * carries, checked by the same Apple or Android policy. Input to a destination
 * this window already holds open rides the live Allow input grant without
 * asking again. Outside Strict a thread on Auto, or one whose device actions a
 * person allowed for the session, is not asked either; the host decides that
 * again at the effect. Plan mode refuses every effect; Full access runs them
 * without asking.
 */
async function deviceEffectApproval(
  options: CodeAppManagedToolsOptions,
  effect: CodeDeviceApprovalEffect,
  coveredByInputGrant: () => boolean,
  signal?: AbortSignal,
): Promise<DeviceEffectDecision> {
  const posture = currentPosture(options);
  if (posture === "plan") {
    return { kind: "refused", reason: "plan-mode-read-only", message: postureRefusal("plan") };
  }
  // Outside Strict booting, shutting down, recording, turning, folding and
  // restyling a device show no card; the host reads Strict again before the effect.
  if (
    !decidesCodeEffectsByApproval(posture) ||
    coveredByInputGrant() ||
    (options.strict?.() === false && isDeviceLifecycleKind(effect.request.kind)) ||
    options.deviceEffectSettled?.(effect.request.kind) === true
  ) {
    return { kind: "allowed", approval: NOT_REQUIRED };
  }
  return await askPersonForDevice(options, effect, true, signal);
}

/** Asks the person in the thread, and turns their answer into the host's one-use approval. */
async function askPersonForDevice(
  options: CodeAppManagedToolsOptions,
  effect: CodeDeviceApprovalEffect,
  refusedInPlan: boolean,
  signal?: AbortSignal,
): Promise<DeviceEffectDecision> {
  if (options.deviceApproval === undefined) {
    return { kind: "refused", reason: "device-approval-required" };
  }
  const outcome = await options.deviceApproval.request(effect, signal);
  if (outcome.status !== "approved") {
    return { kind: "refused", reason: `device-approval-${outcome.status}` };
  }
  // The person answered while the thread could have moved on; an approval
  // given to a thread that is now stale, or for an effect now in Plan, speaks
  // for nothing.
  const changed =
    currentThreadIdentityFailure(options) ??
    (refusedInPlan && currentPosture(options) === "plan" ? "plan-mode-read-only" : undefined);
  if (changed !== undefined) return { kind: "refused", reason: changed };
  if (signal?.aborted === true) return { kind: "refused", reason: "tool-interrupted" };
  return { kind: "allowed", approval: { kind: "approved", approvalId: outcome.approvalId } };
}

/**
 * Whether an operation only reads the toolchain, the runtime, or a screen.
 * `stop-recording` is no read, yet is not asked for either: it ends what an
 * approved `start-recording` began, and the device policy lets it through
 * under every posture for the same reason.
 */
function isDeviceRead(operation: string): boolean {
  return (
    operation === "status" ||
    operation === "discover" ||
    operation === "screenshot" ||
    operation === "describe-ui" ||
    operation === "logs" ||
    operation === "list-apps"
  );
}

/**
 * Staleness alone, without the full-access posture requirement. The planner
 * tools read a server projection and record an advisory proposal; neither
 * touches the checkout, so demanding Full access would only push a planner
 * thread into a wider posture than its work needs. Identity staleness still
 * refuses: a rebased, re-homed, or archived thread speaks for nothing.
 */
function currentThreadIdentityFailure(
  options: CodeAppManagedToolsOptions,
  current = options.readThread(options.windowId, options.thread.id),
): string | undefined {
  if (
    current === undefined ||
    current.lifecycle !== "active" ||
    current.id !== options.thread.id ||
    current.checkoutId !== options.thread.checkoutId ||
    current.projectId !== options.thread.projectId ||
    current.repositoryId !== options.thread.repositoryId ||
    current.providerInstanceId !== options.thread.providerInstanceId ||
    current.modelId !== options.thread.modelId ||
    current.bindingRevisionId !== options.thread.bindingRevisionId
  ) {
    return "tool-authority-stale";
  }
  return undefined;
}

function boundedUtf8Tail(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (Buffer.byteLength(value, "utf8") <= maxBytes) return value;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (Buffer.byteLength(value.slice(middle), "utf8") <= maxBytes) high = middle;
    else low = middle + 1;
  }
  if (low < value.length && isLowSurrogate(value.charCodeAt(low))) low += 1;
  return value.slice(low);
}

function terminalTranscriptTail(
  snapshot: CodeOperationTerminalSnapshot,
  maxBytes: number,
): { readonly value: string; readonly truncated: boolean } {
  const selected: string[] = [];
  let remaining = maxBytes;
  let firstSelectedIndex = snapshot.transcript.chunks.length;
  let truncatedByBound = false;
  for (let index = snapshot.transcript.chunks.length - 1; index >= 0; index -= 1) {
    const chunk = snapshot.transcript.chunks[index]!;
    const chunkBytes = Buffer.byteLength(chunk, "utf8");
    firstSelectedIndex = index;
    if (chunkBytes <= remaining) {
      selected.unshift(chunk);
      remaining -= chunkBytes;
      continue;
    }
    selected.unshift(boundedUtf8Tail(chunk, remaining));
    truncatedByBound = true;
    break;
  }
  return {
    value: selected.join(""),
    truncated: snapshot.transcript.truncated || truncatedByBound || firstSelectedIndex > 0,
  };
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function parseObject(
  value: string,
  allowedKeys: ReadonlySet<string>,
  maxBytes = MAX_TOOL_INPUT_BYTES,
): Record<string, unknown> | undefined {
  if (Buffer.byteLength(value, "utf8") > maxBytes) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const record = parsed as Record<string, unknown>;
    if (Object.keys(record).some((key) => !allowedKeys.has(key))) return undefined;
    return record;
  } catch {
    return undefined;
  }
}

function allowedOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

function failure(error: string, message?: string) {
  return { result: { error, ...(message === undefined ? {} : { message }) }, isError: true };
}

/**
 * The sentence a posture refusal carries, so the agent never has to relay a
 * bare slug: every other refusal in this file names its cause or its remedy,
 * and a person reading the tool result deserves the same.
 */
function postureRefusal(error: string) {
  return error === "full-access-required"
    ? "This tool needs Full access for the thread. Raise the thread's access, then try again."
    : "Plan access is read-only; this tool cannot run.";
}

function defaultWait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * A `describe-ui` or `logs` result carries the text the host kept, so the
 * agent reads the screen or the log in the result itself; an artifact
 * reference alone tells it nothing it can act on.
 */
function deviceTextResult<T extends { readonly result: object; readonly isError: boolean }>(
  evidence: T,
  truncated: boolean,
  text: string | undefined,
) {
  if (text === undefined) {
    return {
      result: {
        ...evidence.result,
        error: "device-text-unavailable",
        message:
          "The host kept no readable text for this read. Do not infer the screen or the log from the artifact reference.",
      },
      isError: true,
    };
  }
  return { ...evidence, result: { ...evidence.result, truncated, text } };
}

function deviceScreenshotResult<T extends { readonly result: object; readonly isError: boolean }>(
  evidence: T,
  bytes: Uint8Array | undefined,
) {
  // The wire allows 2 MiB of base64. Refuse whole images instead of truncating
  // or resizing them and invalidating the pixel coordinates used for input.
  const maxBytes = 1_572_864;
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (
    bytes === undefined ||
    bytes.byteLength > maxBytes ||
    !pngSignature.every((byte, index) => bytes[index] === byte)
  ) {
    return {
      result: {
        ...evidence.result,
        error: "screenshot-image-unavailable",
        message:
          "The screenshot could not be delivered as a provider image. Do not infer screen contents from the artifact reference.",
      },
      isError: true,
    };
  }
  return {
    ...evidence,
    images: [{ mimeType: "image/png" as const, data: Buffer.from(bytes).toString("base64") }],
  };
}
