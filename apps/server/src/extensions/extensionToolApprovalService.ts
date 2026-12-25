import type { WaitingAskListener } from "../waitingAsk";
import { actsAsHostPerson, type PrincipalKind } from "@octant/domain/remote-access-policy";
import type { ApprovalOutsideContent, EventActor, WindowId } from "@octant/contracts";
import {
  decodeConnectorHistoryApproval,
  decodeExtensionToolApproval,
  type ExtensionApproval,
  type ExtensionToolApprovalDecision,
  type GoogleToolApproval,
  type GoogleToolApprovalChoice,
} from "@octant/contracts/extension-rpc";

/**
 * Who is answering: a person at a local window, or a paired device, each by
 * the service scope its authenticated principal resolved to.
 */
export interface ExtensionToolApprovalAnswerer {
  readonly kind: PrincipalKind;
  readonly scopeId: WindowId;
  /**
   * Who a remembered answer is journaled as, resolved from the authenticated
   * principal. Absent means the person at this host.
   */
  readonly actor?: EventActor;
}

/** How often a waiting ask that can go out of date by itself is looked at again. */
const CURRENT_CHECK_MS = 5_000;

interface PendingApproval {
  readonly view: ExtensionApproval;
  readonly windowId: WindowId;
  readonly remember?: (scope: "tool" | "server", actor?: EventActor) => boolean;
  readonly approvedBy?: (actor: EventActor | undefined) => void;
  readonly googleDecision?: (choice: GoogleToolApprovalChoice) => void;
  readonly current?: () => boolean;
  readonly resolve: (approved: boolean) => void;
  readonly signal?: AbortSignal;
  readonly onAbort?: () => void;
}

/**
 * Waiting MCP tool prompts. Each one keeps the call's input text until it is
 * answered or withdrawn (its turn stops, its thread is archived, its window
 * goes away) and never lapses by itself. There is no host-wide count: a call
 * waits for its answer before its turn can make the next one, so the set is
 * bounded by the turns running, and a fixed cap of 32 only refused the
 * thirty-third prompt of a host whose routines waited overnight
 * (maintainer decision, 2026-11-21).
 */
export class ExtensionToolApprovalService {
  readonly #pending = new Map<string, PendingApproval>();

  constructor(
    private readonly options: {
      readonly uuid: () => string;
      readonly now: () => number;
      /**
       * Whether a requesting scope is the host acting on its own (a routine,
       * a usage-limit resume). Nobody sits at that scope, so its approvals go
       * to the windows that can see the thread.
       */
      readonly isHostScope?: (windowId: WindowId) => boolean;
      /**
       * Whether a local window may drive this thread in the Project the
       * prompt recorded, by that window's Project binding.
       */
      readonly windowCanReachThread?: (
        windowId: WindowId,
        threadId: string,
        projectId: string | undefined,
      ) => boolean;
      /**
       * Whether a requesting scope is a paired device that is still paired.
       * Its turn's prompt may also be answered by a local window that may
       * drive the thread, since the person may be at either.
       */
      readonly isPairedDeviceScope?: (windowId: WindowId) => boolean;
      /**
       * Whether the thread still stands under the Project the prompt
       * recorded: the thread and its Project are active and the thread is
       * still bound there. A paired device answers only while this holds.
       */
      readonly threadAuthorityIsCurrent?: (
        threadId: string,
        projectId: string | undefined,
      ) => boolean;
      /**
       * The waiting set changed: a prompt became listable or left the list
       * for an answer, a cancel, or a revocation. Wired only at
       * composition so the service stays free of the change feed.
       */
      readonly onChanged?: () => void;
      /**
       * An ask began to wait. Wired at composition to the paired phones'
       * notifications; it names the thread and the ask and nothing of its content.
       */
      readonly onAsked?: WaitingAskListener;
    },
  ) {}

  request(input: {
    readonly windowId: WindowId;
    readonly threadId: string;
    readonly projectId?: string;
    readonly extensionId: string;
    readonly packageId: string;
    readonly componentId: string;
    readonly serverName: string;
    readonly providerToolName: string;
    readonly mcpToolName: string;
    readonly inputJson: string;
    /** The sources that marked the thread, read by the host when it asks. */
    readonly outsideContent?: ApprovalOutsideContent;
    /**
     * Records "always allow" for this tool, or for every tool of its server,
     * and says whether it was recorded. Absent when this call can only be
     * approved once; the prompt then offers no such answer and one sent
     * anyway is refused.
     */
    readonly remember?: (scope: "tool" | "server", actor?: EventActor) => boolean;
    /** What an approval lets run afterwards, which the prompt states. */
    readonly answerCovers?: "call" | "server" | "server-on-thread";
    /**
     * Told who approved, before the call resumes, so an approval the host
     * keeps is journaled as that person's device or window.
     */
    readonly approvedBy?: (actor: EventActor | undefined) => void;
    readonly google?: {
      readonly approval: GoogleToolApproval;
      readonly decide: (choice: GoogleToolApprovalChoice) => void;
    };
    /** A connector app's page asked for the call; its prompt offers allow once and decline. */
    readonly askedByApp?: true;
    /** With `askedByApp`: a message to send or files to save, not a tool call. */
    readonly appAsks?: "message" | "save-files";
    readonly signal?: AbortSignal;
  }): Promise<boolean> {
    if (input.signal?.aborted) return Promise.resolve(false);
    const approvalId = this.options.uuid();
    const requestedAt = this.options.now();
    const view = decodeExtensionToolApproval({
      approvalId,
      threadId: input.threadId,
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      extensionId: input.extensionId,
      packageId: input.packageId,
      componentId: input.componentId,
      serverName: input.serverName,
      providerToolName: input.providerToolName,
      mcpToolName: input.mcpToolName,
      inputJson: input.inputJson,
      requestedAt: new Date(requestedAt).toISOString(),
      rememberable: input.remember !== undefined,
      ...(input.answerCovers === undefined ? {} : { answerCovers: input.answerCovers }),
      ...(input.outsideContent === undefined ? {} : { outsideContent: input.outsideContent }),
      ...(input.google === undefined ? {} : { googleApproval: input.google.approval }),
      ...(input.askedByApp === true ? { askedByApp: true } : {}),
      ...(input.appAsks === undefined ? {} : { appAsks: input.appAsks }),
    });
    return this.#wait(view, {
      windowId: input.windowId,
      ...(input.remember === undefined ? {} : { remember: input.remember }),
      ...(input.approvedBy === undefined ? {} : { approvedBy: input.approvedBy }),
      ...(input.google === undefined ? {} : { googleDecision: input.google.decide }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  }

  requestConnectorHistory(input: {
    readonly windowId: WindowId;
    readonly threadId: string;
    readonly projectId: string | undefined;
    readonly providerLabel: string;
    readonly current: () => boolean;
    readonly signal?: AbortSignal;
  }): Promise<boolean> {
    if (
      input.signal?.aborted === true ||
      !input.current() ||
      this.options.isHostScope?.(input.windowId) === true ||
      [...this.#pending.values()].some(
        (pending) =>
          "kind" in pending.view &&
          pending.view.threadId === input.threadId &&
          this.#current(pending),
      )
    )
      return Promise.resolve(false);
    const view = decodeConnectorHistoryApproval({
      kind: "connector-history",
      approvalId: this.options.uuid(),
      threadId: input.threadId,
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      providerLabel: input.providerLabel,
      requestedAt: new Date(this.options.now()).toISOString(),
    });
    return this.#wait(view, {
      windowId: input.windowId,
      current: input.current,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  }

  #wait(
    view: ExtensionApproval,
    input: Omit<PendingApproval, "view" | "resolve" | "onAbort">,
  ): Promise<boolean> {
    const { approvalId } = view;
    return new Promise<boolean>((resolve) => {
      let check: ReturnType<typeof setInterval> | undefined;
      const settle = (approved: boolean) => {
        const current = this.#pending.get(approvalId);
        if (current === undefined) return;
        clearInterval(check);
        this.#pending.delete(approvalId);
        this.options.onChanged?.();
        if (current.signal !== undefined && current.onAbort !== undefined) {
          current.signal.removeEventListener("abort", current.onAbort);
        }
        resolve(approved);
      };
      const onAbort = input.signal === undefined ? undefined : () => settle(false);
      const pending: PendingApproval = {
        ...input,
        view,
        resolve: settle,
        ...(onAbort === undefined ? {} : { onAbort }),
      };
      this.#pending.set(approvalId, pending);
      if (input.current !== undefined) {
        // Nothing announces what makes such an ask out of date, and a client
        // that waits to be told does not list it, so the host looks itself.
        check = setInterval(() => {
          try {
            this.#current(pending);
          } catch {
            // What it stands on could not be read now. It is asked again, and an
            // answer is checked before it counts.
          }
        }, CURRENT_CHECK_MS);
        check.unref();
      }
      this.options.onChanged?.();
      this.options.onAsked?.(
        { threadId: view.threadId, askId: approvalId },
        () => this.#pending.get(approvalId) === pending,
      );
      if (onAbort !== undefined) input.signal?.addEventListener("abort", onAbort, { once: true });
      if (input.signal?.aborted) settle(false);
    });
  }

  list(answerer: ExtensionToolApprovalAnswerer): ReadonlyArray<ExtensionApproval> {
    return [...this.#pending.values()]
      .filter((pending) => this.#answerableBy(pending, answerer) && this.#current(pending))
      .map((pending) => pending.view);
  }

  decide(
    answerer: ExtensionToolApprovalAnswerer,
    decision: ExtensionToolApprovalDecision,
  ): boolean {
    const pending = this.#pending.get(decision.approvalId);
    if (pending === undefined || !this.#answerableBy(pending, answerer) || !this.#current(pending))
      return false;
    if ("kind" in pending.view) {
      if (decision.remember === true || decision.googleChoice !== undefined) return false;
      pending.resolve(decision.decision === "approved");
      return true;
    }
    const googleApproval = pending.view.googleApproval;
    if (googleApproval !== undefined) {
      const choice =
        decision.googleChoice ?? (decision.decision === "approved" ? "ALLOW_ONCE" : "DENY_ONCE");
      if (
        decision.remember === true ||
        !googleApproval.choices.some((option) => option.choice === choice) ||
        (choice === "DENY_ONCE") !== (decision.decision === "denied") ||
        (choice !== "DENY_ONCE" && choice !== "ALLOW_ONCE" && !actsAsHostPerson(answerer.kind))
      )
        return false;
      pending.googleDecision?.(choice);
      pending.resolve(decision.decision === "approved");
      return true;
    }
    if (decision.googleChoice !== undefined) return false;
    if (decision.remember === true) {
      // A remembered approval grows only from the host's own person: the local
      // window whose own turn raised the prompt, or a device they paired,
      // which is that person for any prompt it may answer. It grows only from
      // a prompt that offered it: one a host-owned, a hub-introduced device's,
      // or an agent grant's turn raised arrives with no `remember`, whoever
      // answers. The host's own scope is nobody, so it may settle its prompt
      // but never remember one, and a hub-introduced device approves once
      // only. A refused or failed `remember` leaves the call waiting, to be
      // approved once.
      if (
        decision.decision !== "approved" ||
        pending.remember === undefined ||
        !actsAsHostPerson(answerer.kind) ||
        (answerer.kind !== "person-paired-device" &&
          String(pending.windowId) !== String(answerer.scopeId)) ||
        this.options.isHostScope?.(answerer.scopeId) === true ||
        !pending.remember(decision.rememberScope ?? "tool", answerer.actor)
      ) {
        return false;
      }
    }
    if (decision.decision === "approved") pending.approvedBy?.(answerer.actor);
    pending.resolve(decision.decision === "approved");
    return true;
  }

  #current(pending: PendingApproval): boolean {
    if (pending.current?.() !== false) return true;
    pending.resolve(false);
    return false;
  }

  /**
   * A local window answers its own prompts. A host-owned turn's prompt has no
   * window of its own, and a paired device's turn may be answered from the
   * machine as well as from the device, so any local window that may drive
   * that thread answers either; the answer settles only this prompt and lends
   * the window nothing else of the other scope.
   *
   * A device the host's own person paired is that person: it answers any
   * prompt whose thread still stands in the recorded Project, whichever window,
   * device or host turn raised it, as the person at the machine could.
   *
   * Any other device session answers only the prompts its own turns raised,
   * and only while their thread still stands in the recorded Project. It never
   * answers a local window's, another device's, or the host's prompt.
   */
  #answerableBy(pending: PendingApproval, answerer: ExtensionToolApprovalAnswerer): boolean {
    const { isHostScope, isPairedDeviceScope, threadAuthorityIsCurrent, windowCanReachThread } =
      this.options;
    if (
      "kind" in pending.view &&
      (!actsAsHostPerson(answerer.kind) ||
        isHostScope?.(answerer.scopeId) === true ||
        (threadAuthorityIsCurrent !== undefined &&
          !threadAuthorityIsCurrent(pending.view.threadId, pending.view.projectId)))
    )
      return false;
    if (answerer.kind === "person-paired-device") {
      return (
        threadAuthorityIsCurrent !== undefined &&
        threadAuthorityIsCurrent(pending.view.threadId, pending.view.projectId)
      );
    }
    if (answerer.kind === "remote-device") {
      return (
        String(pending.windowId) === String(answerer.scopeId) &&
        threadAuthorityIsCurrent !== undefined &&
        threadAuthorityIsCurrent(pending.view.threadId, pending.view.projectId)
      );
    }
    if (String(pending.windowId) === String(answerer.scopeId)) return true;
    if (windowCanReachThread === undefined || isHostScope?.(answerer.scopeId) === true) {
      return false;
    }
    const raisedByHost = isHostScope?.(pending.windowId) === true;
    const raisedByPairedDevice = isPairedDeviceScope?.(pending.windowId) === true;
    if (!raisedByHost && !raisedByPairedDevice) return false;
    return windowCanReachThread(answerer.scopeId, pending.view.threadId, pending.view.projectId);
  }

  revokeWindow(windowId: WindowId): void {
    for (const pending of this.#pending.values()) {
      if (pending.windowId === windowId) pending.resolve(false);
    }
  }

  /** Denies what a thread still waits on, when it is archived or deleted. */
  withdrawThread(threadId: string): void {
    for (const pending of this.#pending.values()) {
      if (pending.view.threadId === threadId) pending.resolve(false);
    }
  }
}
