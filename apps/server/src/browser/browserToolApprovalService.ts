import type { WaitingAskListener } from "../waitingAsk";
import { AsyncLocalStorage } from "node:async_hooks";
import type { BrowserDownloadSource } from "@octant/contracts";
import {
  decodeBrowserToolApproval,
  type BrowserToolApproval,
  type BrowserToolApprovalDecision,
} from "@octant/contracts/browser-automation-rpc";
import {
  ANY_BROWSER_ORIGIN,
  decodeToolApprovalId,
  type EventActor,
  type RememberedBrowserTransfer,
  type StoredBrowserProfile,
  type ToolActionAuthority,
  type WindowId,
} from "@octant/contracts";
import { whileApprovalWaited, whileAwaitingToolApproval } from "../toolEffects/toolEffectLedger";

/**
 * The operations one browser `steps` or `flow-run` call has already run, held
 * per call so an approval asked after an earlier operation ran is not marked
 * replay-safe for the whole call.
 */
const sequence = new AsyncLocalStorage<{ operations: number }>();

/** Runs one `steps` batch or `flow-run` as a sequence its operations count into. */
export function inBrowserOperationSequence<T>(work: () => Promise<T>): Promise<T> {
  return sequence.run({ operations: 0 }, work);
}

/** Marks the entry of one operation inside the current sequence. */
export function beginBrowserOperation(): void {
  const state = sequence.getStore();
  if (state !== undefined) state.operations += 1;
}

/**
 * An approval waits until it is answered or withdrawn, never for a fixed
 * time, so this host-wide cap is the only bound on how many are held.
 */
const MAX_PENDING_APPROVALS = 32;

interface BrowserToolApprovalServiceOptions {
  readonly uuid: () => string;
  readonly now: () => number;
  readonly authorityIsCurrent: (
    threadId: string,
    authority: ToolActionAuthority,
    windowId: WindowId,
  ) => boolean;
  /**
   * Persist a granted origin so later requests for it never prompt. Wired to
   * the journaled shell settings at composition; absent, "always allow"
   * decisions approve once and remember nothing.
   */
  readonly rememberOrigin?: (
    origin: string,
    windowId: WindowId,
    profile: StoredBrowserProfile | undefined,
    actor?: EventActor,
  ) => void;
  /**
   * Whether the origin already holds a remembered grant. Read live: a grant
   * forgotten in Settings stops satisfying this at once.
   */
  readonly isOriginRemembered?: (
    origin: string,
    profile: StoredBrowserProfile | undefined,
  ) => boolean;
  /**
   * Persist an "Always allow" answer to an upload or a download save, journaled
   * like a remembered origin. Absent, such an answer approves once.
   */
  readonly rememberTransfer?: (
    transfer: RememberedBrowserTransfer,
    windowId: WindowId,
    actor?: EventActor,
  ) => void;
  /** Whether an upload or a download save already holds such an answer; read live. */
  readonly isTransferRemembered?: (transfer: RememberedBrowserTransfer) => boolean;
  /**
   * Whether a requesting scope is the host acting for a routine. Nobody sits at
   * that scope, so its approvals go to the windows that can see the thread.
   */
  readonly isHostScope?: (windowId: WindowId) => boolean;
  /**
   * Whether a scope is a window of this computer. A scope that is neither a local
   * window nor the host acting alone is a paired device. Absent, no scope is
   * treated as a paired device.
   */
  readonly isLocalWindow?: (windowId: WindowId) => boolean;
  /**
   * Whether a paired device scope is restricted (hub-introduced or agent grant)
   * rather than paired by the host's own person. Absent, every non-local device
   * scope is treated as restricted.
   */
  readonly isRestrictedDevice?: (windowId: WindowId) => boolean;
  /** How many extensions are enabled in a profile, to name in its prompt. */
  readonly extensionsEnabledIn?: (profile: StoredBrowserProfile) => number;
  readonly profileLabel?: (profile: StoredBrowserProfile) => Promise<string | undefined>;
  /**
   * The waiting set changed: a prompt became listable or left the list for
   * a decision, a cancel, a close, or a revocation. Wired only at
   * composition so the service stays free of the change feed.
   */
  readonly onChanged?: () => void;
  /**
   * An ask began to wait. Wired at composition to the paired phones'
   * notifications; it names the thread and the ask and nothing of its content.
   */
  readonly onAsked?: WaitingAskListener;
}

/**
 * How an ask ends. None of them is a lapse: an approval that timed out would
 * tell the agent the person refused something they never saw.
 */
export type BrowserToolApprovalOutcome = "approved" | "denied" | "cancelled";

interface PendingApproval {
  readonly view: BrowserToolApproval;
  readonly windowId: WindowId;
  readonly threadId: string;
  readonly authority: ToolActionAuthority;
  /** The thread workspace an upload reads from or a download lands in. */
  readonly workspaceRoot?: string;
  readonly resolve: (decision: BrowserToolApprovalOutcome) => void;
  readonly signal?: AbortSignal;
  readonly onAbort?: () => void;
}

/**
 * Host-owned, provider-neutral origin approval for managed Browser calls.
 * Pending entries are scoped to the requesting window and exact thread
 * authority; a routine's entries go to the windows that can see its thread. A
 * decision is one-shot; abort, thread archive, and window revocation all
 * settle as cancelled so a late answer cannot resume a browser effect. No ask
 * has an expiry (a site, an upload, a download, a script, a sign-in): each
 * ends with the person's answer, its turn, its thread's archive, its window,
 * or the host. An upload's staged copies and a download's held file are
 * released by the caller on any outcome but approval, so a withdrawn ask
 * leaves nothing behind.
 */
export class BrowserToolApprovalService {
  readonly #pending = new Map<string, PendingApproval>();
  readonly #options: BrowserToolApprovalServiceOptions;

  constructor(options: BrowserToolApprovalServiceOptions) {
    this.#options = options;
  }

  async request(input: {
    readonly windowId: WindowId;
    readonly threadId: string;
    readonly authority: ToolActionAuthority;
    readonly origin: string;
    /** The Project or Personal profile the page lives in, when it is in one. */
    readonly profile?: StoredBrowserProfile;
    /** Files the agent asks to upload to this origin; see the contract. */
    readonly upload?: ReadonlyArray<{ readonly name: string; readonly sizeBytes: number }>;
    /** A download the agent asks to save into the workspace; see the contract. */
    readonly download?: {
      readonly name: string;
      readonly sizeBytes: number;
      readonly mediaType: string;
      readonly source?: BrowserDownloadSource;
    };
    /**
     * The thread workspace an upload or a download save is for. With it, the
     * person's "Always allow" is remembered for this site, this workspace and
     * the page's profile.
     */
    readonly workspaceRoot?: string;
    /** The agent asks the person to sign in here; see the contract. */
    readonly signIn?: { readonly reason?: string };
    readonly script?: { readonly source: string };
    /** One call of a tool the page declares; see the contract. */
    readonly pageTool?: { readonly name: string; readonly arguments: string };
    /** One thread secret typed into a page field via `type-secret`; never remembered. */
    readonly secretInput?: { readonly label: string };
    readonly signal?: AbortSignal;
  }): Promise<BrowserToolApprovalOutcome> {
    if (input.signal?.aborted) return Promise.resolve("cancelled");
    if (this.#pending.size >= MAX_PENDING_APPROVALS) return Promise.resolve("denied");
    let profileLabel: string | undefined;
    if (input.profile?.kind === "account") {
      profileLabel = await this.#options.profileLabel?.(input.profile).catch(() => undefined);
      if (input.signal?.aborted) return "cancelled";
      if (
        profileLabel === undefined ||
        profileLabel.trim().length === 0 ||
        profileLabel.length > 256 ||
        this.#pending.size >= MAX_PENDING_APPROVALS ||
        !this.#options.authorityIsCurrent(input.threadId, input.authority, input.windowId)
      )
        return "denied";
    }
    const approvalId = decodeToolApprovalId(this.#options.uuid());
    const extensionCount =
      input.profile === undefined
        ? 0
        : Math.min(64, this.#options.extensionsEnabledIn?.(input.profile) ?? 0);
    const view = decodeBrowserToolApproval({
      approvalId,
      threadId: input.threadId,
      mode: input.authority.mode,
      origin: input.origin,
      ...(input.profile === undefined ? {} : { profile: input.profile }),
      ...(profileLabel === undefined ? {} : { profileLabel }),
      ...(extensionCount > 0 ? { extensionCount } : {}),
      ...(input.upload === undefined
        ? {}
        : {
            upload: {
              files: input.upload.map((file) => ({
                name: file.name.slice(0, 256),
                sizeBytes: file.sizeBytes,
              })),
            },
          }),
      ...(input.download === undefined
        ? {}
        : {
            download: {
              name: input.download.name.slice(0, 256),
              sizeBytes: input.download.sizeBytes,
              mediaType: input.download.mediaType.slice(0, 128),
              ...(input.download.source === undefined ? {} : { source: input.download.source }),
            },
          }),
      ...(input.signIn === undefined
        ? {}
        : {
            signIn:
              input.signIn.reason === undefined || input.signIn.reason.trim() === ""
                ? {}
                : { reason: input.signIn.reason.trim().slice(0, 300) },
          }),
      ...(input.script === undefined ? {} : { script: input.script }),
      ...(input.pageTool === undefined ? {} : { pageTool: input.pageTool }),
      ...(input.secretInput === undefined
        ? {}
        : { secretInput: { label: input.secretInput.label.trim().slice(0, 80) } }),
      requestedAt: new Date(this.#options.now()).toISOString(),
    });
    const wait = () => this.#wait(input, approvalId, view);
    // A site, sign-in, upload, script or page-tool question is asked before
    // the call acts, so while it waits the call's record says nothing ran and
    // a restart continues the turn and asks again. A download's question can
    // follow the click that started the download in the same call, so it
    // keeps the call's first frame and still holds. The same is true inside
    // a steps batch or a flow replay only while it is still the first
    // operation: an approval asked after an earlier step already acted keeps
    // only its timing on the call's record.
    return input.download === undefined && (sequence.getStore()?.operations ?? 1) <= 1
      ? whileAwaitingToolApproval(wait)
      : whileApprovalWaited(wait);
  }

  #wait(
    input: {
      readonly windowId: WindowId;
      readonly threadId: string;
      readonly authority: ToolActionAuthority;
      readonly workspaceRoot?: string;
      readonly signal?: AbortSignal;
    },
    approvalId: ReturnType<typeof decodeToolApprovalId>,
    view: BrowserToolApproval,
  ): Promise<BrowserToolApprovalOutcome> {
    return new Promise((resolve) => {
      const settle = (decision: BrowserToolApprovalOutcome) => {
        const current = this.#pending.get(String(approvalId));
        if (current === undefined) return;
        this.#pending.delete(String(approvalId));
        this.#options.onChanged?.();
        if (current.signal !== undefined && current.onAbort !== undefined) {
          current.signal.removeEventListener("abort", current.onAbort);
        }
        resolve(decision);
      };
      const onAbort = input.signal === undefined ? undefined : () => settle("cancelled");
      const pending: PendingApproval = {
        view,
        windowId: input.windowId,
        threadId: input.threadId,
        authority: input.authority,
        ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
        resolve: settle,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(onAbort === undefined ? {} : { onAbort }),
      };
      this.#pending.set(String(approvalId), pending);
      this.#options.onChanged?.();
      this.#options.onAsked?.(
        { threadId: input.threadId, askId: String(approvalId) },
        () => this.#pending.get(String(approvalId)) === pending,
      );
      if (input.signal !== undefined && onAbort !== undefined) {
        input.signal.addEventListener("abort", onAbort, { once: true });
      }
      if (input.signal?.aborted) settle("cancelled");
    });
  }

  list(windowId: WindowId): ReadonlyArray<BrowserToolApproval> {
    return [...this.#pending.values()]
      .filter((pending) => this.#answerableBy(pending, windowId))
      .map((pending) => pending.view);
  }

  decide(windowId: WindowId, decision: BrowserToolApprovalDecision, actor?: EventActor): boolean {
    const pending = this.#pending.get(String(decision.approvalId));
    if (pending === undefined || !this.#answerableBy(pending, windowId)) return false;
    if (!this.#options.authorityIsCurrent(pending.threadId, pending.authority, pending.windowId)) {
      pending.resolve("denied");
      return false;
    }
    pending.resolve(decision.decision);
    // An upload's or a download's "Always allow" covers later transfers in that
    // direction between this site and this workspace on a page in the same
    // profile; it never becomes a
    // remembered grant to open the origin. A device the host's own person
    // paired acts as the person, so its answer is remembered as a window's
    // is; a restricted or hub-introduced device's covers this one transfer.
    const direction =
      pending.view.upload !== undefined
        ? "upload"
        : pending.view.download !== undefined
          ? "download"
          : undefined;
    if (
      decision.decision === "approved" &&
      decision.remember === true &&
      direction !== undefined &&
      pending.workspaceRoot !== undefined &&
      !this.#isRestrictedDevice(windowId)
    ) {
      const transfer: RememberedBrowserTransfer = {
        direction,
        origin: pending.view.origin,
        workspaceRoot: pending.workspaceRoot,
        ...(pending.view.profile === undefined
          ? { privatePage: true as const }
          : { profile: pending.view.profile }),
      };
      if (actor === undefined) this.#options.rememberTransfer?.(transfer, windowId);
      else this.#options.rememberTransfer?.(transfer, windowId, actor);
    }
    if (
      decision.decision === "approved" &&
      pending.view.upload === undefined &&
      pending.view.download === undefined &&
      pending.view.signIn === undefined &&
      pending.view.script === undefined &&
      pending.view.pageTool === undefined &&
      pending.view.secretInput === undefined
    ) {
      // "Allow all sites in this profile" remembers the profile under the
      // any-site entry; a Private page has no profile, so there it remembers
      // nothing wider than the origin the prompt showed.
      const origin =
        decision.rememberProfile === true && pending.view.profile !== undefined
          ? ANY_BROWSER_ORIGIN
          : decision.remember === true && pending.view.origin !== ANY_BROWSER_ORIGIN
            ? pending.view.origin
            : undefined;
      // The answering window journals the grant: for a routine it is the
      // person who saw the prompt, not the host scope that raised it.
      if (origin !== undefined) {
        if (actor === undefined)
          this.#options.rememberOrigin?.(origin, windowId, pending.view.profile);
        else this.#options.rememberOrigin?.(origin, windowId, pending.view.profile, actor);
      }
    }
    return true;
  }

  /**
   * A window answers its own prompts. A routine's prompt has no window of its
   * own, so any window that may drive that thread's browser answers it; the
   * answer settles only this prompt and lends the window nothing else of the
   * host scope.
   */
  #answerableBy(pending: PendingApproval, windowId: WindowId): boolean {
    // A hub-introduced or restricted device neither sees nor answers a
    // signed-in profile or script approval. A device the host's own person
    // paired acts as the person and sees and answers profile site approvals
    // and sign-in cards for every thread it can open.
    const signedIn =
      pending.view.profile !== undefined ||
      pending.view.script !== undefined ||
      pending.view.secretInput !== undefined;
    if (signedIn && this.#isRestrictedDevice(windowId)) return false;
    if (pending.windowId === windowId) return true;
    const isHostScope = this.#options.isHostScope;
    const waitsForPerson =
      (isHostScope?.(pending.windowId) ?? false) ||
      pending.view.signIn !== undefined ||
      pending.view.profile !== undefined ||
      pending.view.secretInput !== undefined ||
      (signedIn && this.#isRestrictedDevice(pending.windowId));
    if (!waitsForPerson || isHostScope?.(windowId) === true || this.#isRestrictedDevice(windowId)) {
      return false;
    }
    return this.#options.authorityIsCurrent(pending.threadId, pending.authority, windowId);
  }

  #isPairedDevice(windowId: WindowId): boolean {
    const { isLocalWindow, isHostScope } = this.#options;
    return (
      isLocalWindow !== undefined && !isLocalWindow(windowId) && isHostScope?.(windowId) !== true
    );
  }

  #isRestrictedDevice(windowId: WindowId): boolean {
    if (this.#options.isRestrictedDevice !== undefined) {
      return this.#options.isRestrictedDevice(windowId);
    }
    return this.#isPairedDevice(windowId);
  }

  /**
   * Whether a request for this origin settles approved without a prompt — a
   * grant remembered from an earlier "always allow" decision.
   */
  isRemembered(origin: string, profile?: StoredBrowserProfile): boolean {
    return this.#options.isOriginRemembered?.(origin, profile) === true;
  }

  /** Whether an upload or a download save settles approved without a prompt. */
  isTransferRemembered(transfer: RememberedBrowserTransfer): boolean {
    return this.#options.isTransferRemembered?.(transfer) === true;
  }

  /** Whether a scope is a paired device rather than a window of this computer. */
  isPairedDevice(windowId: WindowId): boolean {
    return this.#isPairedDevice(windowId);
  }

  /** Whether a scope is a restricted (non-person-paired) remote device. */
  isRestrictedDevice(windowId: WindowId): boolean {
    return this.#isRestrictedDevice(windowId);
  }

  /** Whether a scope is the host acting alone, with no person to answer a prompt. */
  isUnattendedScope(windowId: WindowId): boolean {
    return this.#options.isHostScope?.(windowId) === true;
  }

  revokeWindow(windowId: WindowId): void {
    for (const pending of this.#pending.values()) {
      if (pending.windowId === windowId) pending.resolve("cancelled");
    }
  }

  /** Gives up what a thread still waits on, when it is archived or deleted. */
  withdrawThread(threadId: string): void {
    for (const pending of this.#pending.values()) {
      if (pending.threadId === threadId) pending.resolve("cancelled");
    }
  }

  close(): void {
    for (const pending of this.#pending.values()) pending.resolve("cancelled");
  }
}
