import {
  BrowserDownloadPermissionsResult,
  decodeBrowserDownloadPermissionsCommand,
  type BrowserDownloadPermissionsCommand,
} from "@octant/contracts/browser-download-permissions";
import {
  BrowserDownloadsResponse,
  decodeBrowserDownloadsCommand,
  type BrowserDownloadsCommand,
} from "@octant/contracts/browser-download";
import {
  BrowserUploadPermissionsResult,
  decodeBrowserUploadPermissionsCommand,
  type BrowserUploadPermissionsCommand,
} from "@octant/contracts/browser-upload-permissions";
import {
  BrowserSessionGrantsResult,
  decodeBrowserSessionGrantsCommand,
  type BrowserSessionGrantsCommand,
} from "@octant/contracts/browser-session-grants";
import {
  BrowserCredentialResult,
  decodeBrowserCredentialCommand,
  type BrowserCredentialCommand,
} from "@octant/contracts/browser-credential-use";
import {
  BrowserTaskProfileState,
  BrowserTaskProfileSelection,
  decodeBrowserTaskProfileReadCommand,
  decodeBrowserTaskProfileSelectCommand,
  type BrowserTaskProfileReadCommand,
  type BrowserTaskProfileSelectCommand,
  decodeBrowserActionCommand,
  decodeBrowserContextCancelCommand,
  decodeBrowserContextCreateCommand,
  decodeBrowserContextInspectCommand,
  decodeBrowserContextStopCommand,
  decodeBrowserThreadContextCommand,
  decodeBrowserThreadInspectCommand,
  decodeBrowserThreadScopeRequest,
  type BrowserActionCommand,
  BrowserAutomationSnapshot,
  type BrowserContextCancelCommand,
  type BrowserContextCreateCommand,
  type BrowserContextInspectCommand,
  type BrowserContextStopCommand,
  BrowserThreadScope,
  type BrowserThreadContextCommand,
  type BrowserThreadInspectCommand,
  type BrowserThreadScopeRequest,
  decodeBrowserToolApprovalDecision,
  type BrowserToolApprovalDecision,
  BrowserToolApprovalList,
} from "@octant/contracts/browser-automation-rpc";
import { BrowserAutomationFailure } from "@octant/contracts/browser-automation";
import {
  decodeBrowserCaptureImageCommand,
  decodeBrowserCaptureTakeCommand,
  decodeBrowserCapturesCommand,
  decodeBrowserStepsCommand,
  BrowserCaptureImage,
  type BrowserCaptureImageCommand,
  type BrowserCaptureTakeCommand,
  type BrowserCapturesCommand,
  BrowserCapturesResponse,
  BrowserStepsResponse,
  type BrowserStepsCommand,
} from "@octant/contracts/browser-capture";
import {
  BrowserPageClaimResult,
  BrowserPageDismissResult,
  BrowserPageReleaseResult,
  decodeBrowserPageOfferCommand,
  type BrowserPageOfferCommand,
} from "@octant/contracts/browser-page-sessions";
import {
  BrowserExtensionsResult,
  decodeBrowserExtensionsCommand,
  type BrowserExtensionsCommand,
} from "@octant/contracts/browser-extensions";
import {
  BrowserProfilesResult,
  decodeBrowserProfilesCommand,
  type BrowserProfilesCommand,
} from "@octant/contracts/browser-profiles";
import {
  BrowserFlowsResult,
  decodeBrowserFlowsCommand,
  type BrowserFlowsCommand,
} from "@octant/contracts/browser-flows";
import { decodeHostAnswer } from "@octant/contracts";
import type {
  PairedBrowserControlClient,
  PairedBrowserTransport,
} from "./pairedBrowserControlClient";

export interface BrowserAutomationClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface BrowserAutomationClient {
  manageDownloadPermissions?(
    command: BrowserDownloadPermissionsCommand,
    signal?: AbortSignal,
  ): Promise<typeof BrowserDownloadPermissionsResult.Type>;
  manageUploadPermissions?(
    command: BrowserUploadPermissionsCommand,
    signal?: AbortSignal,
  ): Promise<typeof BrowserUploadPermissionsResult.Type>;
  manageSessionGrants?(
    command: BrowserSessionGrantsCommand,
    signal?: AbortSignal,
  ): Promise<typeof BrowserSessionGrantsResult.Type>;
  readTaskProfile?(
    input: BrowserTaskProfileReadCommand,
    signal?: AbortSignal,
  ): Promise<BrowserTaskProfileState>;
  selectTaskProfile?(
    input: BrowserTaskProfileSelectCommand,
    signal?: AbortSignal,
  ): Promise<BrowserTaskProfileSelection>;
  manageCredentialUse?(
    command: BrowserCredentialCommand,
    signal?: AbortSignal,
  ): Promise<typeof BrowserCredentialResult.Type>;
  /**
   * Reserve the page a restart took for this window, and learn the profile to
   * open a blank page in. The open that follows names the page; nothing ends
   * until it succeeds. Absent on a client that cannot.
   */
  claimPageOffer?(
    input: BrowserPageOfferCommand,
    signal?: AbortSignal,
  ): Promise<typeof BrowserPageClaimResult.Type>;
  /** Gives a claim back when the open it was for failed or was abandoned. */
  releasePageOffer?(
    input: BrowserPageOfferCommand,
    signal?: AbortSignal,
  ): Promise<typeof BrowserPageReleaseResult.Type>;
  dismissPageOffer?(
    input: BrowserPageOfferCommand,
    signal?: AbortSignal,
  ): Promise<typeof BrowserPageDismissResult.Type>;
  resolve(input: BrowserThreadScopeRequest, signal?: AbortSignal): Promise<BrowserThreadScope>;
  create(
    input: BrowserContextCreateCommand,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot>;
  inspect(
    input: BrowserContextInspectCommand,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot>;
  inspectThread(
    input: BrowserThreadInspectCommand,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot>;
  releaseThread(
    input: BrowserThreadContextCommand,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot>;
  act(input: BrowserActionCommand, signal?: AbortSignal): Promise<BrowserAutomationSnapshot>;
  /**
   * The person takes the thread's page, which holds every agent Browser call on
   * it, and hands it back. Absent on a client that cannot.
   */
  takeOver?(
    input: BrowserThreadContextCommand,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot>;
  handBack?(
    input: BrowserThreadContextCommand,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot>;
  cancel(
    input: BrowserContextCancelCommand,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot>;
  stop(input: BrowserContextStopCommand, signal?: AbortSignal): Promise<BrowserAutomationSnapshot>;
  /** The thread's kept screenshots, newest first. */
  listCaptures?(
    input: BrowserCapturesCommand,
    signal?: AbortSignal,
  ): Promise<BrowserCapturesResponse>;
  /** The agent's recorded Browser steps for the thread, oldest first. */
  listSteps?(input: BrowserStepsCommand, signal?: AbortSignal): Promise<BrowserStepsResponse>;
  /** The thread's journaled agent download receipts (saved or refused), newest first. */
  listDownloads?(
    input: BrowserDownloadsCommand,
    signal?: AbortSignal,
  ): Promise<BrowserDownloadsResponse>;
  readCapture?(
    input: BrowserCaptureImageCommand,
    signal?: AbortSignal,
  ): Promise<BrowserCaptureImage>;
  /** The person's Screenshot control: take a screenshot and keep it as a capture. */
  takeCapture?(
    input: BrowserCaptureTakeCommand,
    signal?: AbortSignal,
  ): Promise<BrowserAutomationSnapshot>;
  listApprovals?(signal?: AbortSignal): Promise<BrowserToolApprovalList>;
  decideApproval?(decision: BrowserToolApprovalDecision): Promise<boolean>;
  /**
   * Sign out of, or list, the stored Browser profiles. A refusal is a result,
   * so the pane can say in words why a profile was not cleared.
   */
  /** Browser extensions: list, install from a picked folder, enable per profile, remove. */
  manageExtensions?(
    command: BrowserExtensionsCommand,
    signal?: AbortSignal,
  ): Promise<BrowserExtensionsResult>;
  manageProfiles?(
    command: BrowserProfilesCommand,
    signal?: AbortSignal,
  ): Promise<BrowserProfilesResult>;
  /** List or delete the Projects' saved Browser flows; the agent saves and runs them. */
  manageFlows?(command: BrowserFlowsCommand, signal?: AbortSignal): Promise<BrowserFlowsResult>;
  /** Live screencast and touch/key input client for a person-paired device holding a page. */
  readonly pairedControl?: PairedBrowserControlClient;
}

export type BrowserAutomationClientFailureCategory =
  | BrowserAutomationFailure["category"]
  | "interrupted"
  | "protocol";

export class BrowserAutomationClientFailure extends Error {
  constructor(
    readonly category: BrowserAutomationClientFailureCategory,
    message: string,
  ) {
    super(message);
    this.name = "BrowserAutomationClientFailure";
  }
}

/**
 * The paired-device control client loads on its first call, not with the
 * window: every window builds this client at startup, and only a page a
 * device holds or watches ever uses it. A failed load is retried on the next
 * call rather than remembered.
 */
function pairedBrowserControlOnFirstUse(
  transport: PairedBrowserTransport,
): PairedBrowserControlClient {
  let loading: Promise<PairedBrowserControlClient> | undefined;
  const loaded = () =>
    (loading ??= import("./pairedBrowserControlClient").then(
      (module) => module.createPairedBrowserControlClient(transport),
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    ));
  return {
    send: async (...input) => (await loaded()).send(...input),
    sendInput: async (...input) => (await loaded()).sendInput(...input),
    release: async (...input) => (await loaded()).release(...input),
    handBack: async (...input) => (await loaded()).handBack(...input),
    uploadFile: async (input) => (await loaded()).uploadFile(input),
    stream: async (input) => (await loaded()).stream(input),
    watch: async (input) => (await loaded()).watch(input),
  };
}

export function createBrowserAutomationClient(
  options: BrowserAutomationClientOptions,
): BrowserAutomationClient {
  const pairedControl = pairedBrowserControlOnFirstUse({
    fetch: (path, init) => {
      const headers = new Headers(init.headers);
      if (options.windowCapability.length > 0) {
        headers.set("x-octant-window-capability", options.windowCapability);
      }
      return options.fetch(new URL(path, options.baseUrl), {
        ...init,
        headers,
      });
    },
  });
  return {
    pairedControl,
    readTaskProfile: (input, signal) =>
      post(
        options,
        "/api/browser/task-profile/current",
        decodeBrowserTaskProfileReadCommand(input),
        decodeHostAnswer(BrowserTaskProfileState),
        signal,
      ),
    selectTaskProfile: (input, signal) =>
      post(
        options,
        "/api/browser/task-profile",
        decodeBrowserTaskProfileSelectCommand(input),
        decodeHostAnswer(BrowserTaskProfileSelection),
        signal,
      ),
    manageCredentialUse: (command, signal) =>
      post(
        options,
        "/api/browser/credential-use",
        decodeBrowserCredentialCommand(command),
        decodeHostAnswer(BrowserCredentialResult),
        signal,
      ),
    resolve: (input, signal) =>
      post(
        options,
        "/api/browser/scope",
        decodeBrowserThreadScopeRequest(input),
        decodeHostAnswer(BrowserThreadScope),
        signal,
      ),
    create: (input, signal) =>
      post(
        options,
        "/api/browser/contexts",
        decodeBrowserContextCreateCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    inspect: (input, signal) =>
      post(
        options,
        "/api/browser/contexts/inspect",
        decodeBrowserContextInspectCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    claimPageOffer: (input, signal) =>
      post(
        options,
        "/api/browser/page-offer/claim",
        decodeBrowserPageOfferCommand(input),
        decodeHostAnswer(BrowserPageClaimResult),
        signal,
      ),
    releasePageOffer: (input, signal) =>
      post(
        options,
        "/api/browser/page-offer/release",
        decodeBrowserPageOfferCommand(input),
        decodeHostAnswer(BrowserPageReleaseResult),
        signal,
      ),
    dismissPageOffer: (input, signal) =>
      post(
        options,
        "/api/browser/page-offer/dismiss",
        decodeBrowserPageOfferCommand(input),
        decodeHostAnswer(BrowserPageDismissResult),
        signal,
      ),
    inspectThread: (input, signal) =>
      post(
        options,
        "/api/browser/contexts/current",
        decodeBrowserThreadInspectCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    releaseThread: (input, signal) =>
      post(
        options,
        "/api/browser/contexts/release",
        decodeBrowserThreadContextCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    act: (input, signal) =>
      post(
        options,
        "/api/browser/actions",
        decodeBrowserActionCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    takeOver: (input, signal) =>
      post(
        options,
        "/api/browser/contexts/take-over",
        decodeBrowserThreadContextCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    handBack: (input, signal) =>
      post(
        options,
        "/api/browser/contexts/hand-back",
        decodeBrowserThreadContextCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    cancel: (input, signal) =>
      post(
        options,
        "/api/browser/contexts/cancel",
        decodeBrowserContextCancelCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    stop: (input, signal) =>
      post(
        options,
        "/api/browser/contexts/stop",
        decodeBrowserContextStopCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    listCaptures: (input, signal) =>
      post(
        options,
        "/api/browser/captures",
        decodeBrowserCapturesCommand(input),
        decodeHostAnswer(BrowserCapturesResponse),
        signal,
      ),
    listSteps: (input, signal) =>
      post(
        options,
        "/api/browser/steps",
        decodeBrowserStepsCommand(input),
        decodeHostAnswer(BrowserStepsResponse),
        signal,
      ),
    listDownloads: (input, signal) =>
      post(
        options,
        "/api/browser/downloads",
        decodeBrowserDownloadsCommand(input),
        decodeHostAnswer(BrowserDownloadsResponse),
        signal,
      ),
    readCapture: (input, signal) =>
      post(
        options,
        "/api/browser/captures/image",
        decodeBrowserCaptureImageCommand(input),
        decodeHostAnswer(BrowserCaptureImage),
        signal,
      ),
    takeCapture: (input, signal) =>
      post(
        options,
        "/api/browser/captures/take",
        decodeBrowserCaptureTakeCommand(input),
        decodeHostAnswer(BrowserAutomationSnapshot),
        signal,
      ),
    manageExtensions: (command, signal) =>
      post(
        options,
        "/api/browser/extensions",
        decodeBrowserExtensionsCommand(command),
        decodeHostAnswer(BrowserExtensionsResult),
        signal,
      ),
    manageDownloadPermissions: (command, signal) =>
      post(
        options,
        "/api/browser/download-permissions",
        decodeBrowserDownloadPermissionsCommand(command),
        decodeHostAnswer(BrowserDownloadPermissionsResult),
        signal,
      ),
    manageUploadPermissions: (command, signal) =>
      post(
        options,
        "/api/browser/upload-permissions",
        decodeBrowserUploadPermissionsCommand(command),
        decodeHostAnswer(BrowserUploadPermissionsResult),
        signal,
      ),
    manageSessionGrants: (command, signal) =>
      post(
        options,
        "/api/browser/session-grants",
        decodeBrowserSessionGrantsCommand(command),
        decodeHostAnswer(BrowserSessionGrantsResult),
        signal,
      ),
    manageProfiles: (command, signal) =>
      post(
        options,
        "/api/browser/profiles",
        decodeBrowserProfilesCommand(command),
        decodeHostAnswer(BrowserProfilesResult),
        signal,
      ),
    manageFlows: (command, signal) =>
      post(
        options,
        "/api/browser/flows",
        decodeBrowserFlowsCommand(command),
        decodeHostAnswer(BrowserFlowsResult),
        signal,
      ),
    listApprovals: (signal) =>
      post(
        options,
        "/api/browser/approvals",
        { kind: "list" },
        decodeHostAnswer(BrowserToolApprovalList),
        signal,
      ),
    decideApproval: async (decision) => {
      const validated = decodeBrowserToolApprovalDecision(decision);
      const response = await post(
        options,
        "/api/browser/approvals",
        { kind: "decide", ...validated },
        (value) => {
          const accepted =
            typeof value === "object" && value !== null && Object.keys(value).length === 1
              ? (value as { accepted?: unknown }).accepted
              : undefined;
          if (typeof accepted !== "boolean") throw new Error("invalid");
          return accepted;
        },
        undefined,
        // The host answers 409 `{ accepted: false }` for a request that expired
        // or that another window already answered: a refusal, not a failure.
        409,
      );
      return response;
    },
  };
}

async function post<T>(
  options: BrowserAutomationClientOptions,
  path: string,
  body: unknown,
  decode: (input: unknown) => T,
  signal: AbortSignal | undefined,
  refusalStatus?: number,
): Promise<T> {
  let response: Response;
  try {
    const fetch = options.fetch;
    response = await fetch(new URL(path, options.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": options.windowCapability,
      },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (signal?.aborted === true || isAbortError(error)) {
      throw new BrowserAutomationClientFailure(
        "interrupted",
        "Browser automation request was interrupted.",
      );
    }
    throw new BrowserAutomationClientFailure(
      "unavailable",
      "Octant browser automation is unavailable.",
    );
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BrowserAutomationClientFailure(
      "protocol",
      "Browser automation returned an invalid response.",
    );
  }
  if (!response.ok && response.status !== refusalStatus) {
    try {
      const failure = decodeHostAnswer(BrowserAutomationFailure)(payload);
      throw new BrowserAutomationClientFailure(failure.category, failure.message);
    } catch (error) {
      if (error instanceof BrowserAutomationClientFailure) throw error;
      if (
        typeof payload === "object" &&
        payload !== null &&
        (payload as { readonly status?: unknown }).status === "refused"
      ) {
        const reason = (payload as { readonly reason?: unknown }).reason;
        throw new BrowserAutomationClientFailure(
          "policy-denied",
          reason === "remote-control-not-person"
            ? "Only a person-paired device can control this Browser page."
            : "This Browser page cannot be controlled remotely right now.",
        );
      }
      throw new BrowserAutomationClientFailure(
        "protocol",
        "Browser automation returned an invalid failure.",
      );
    }
  }
  try {
    return decode(payload);
  } catch {
    throw new BrowserAutomationClientFailure(
      "protocol",
      "Browser automation returned an invalid response.",
    );
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "name" in error && error.name === "AbortError"
  );
}
