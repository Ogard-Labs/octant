import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { WaitingAskListener } from "../waitingAsk";
import {
  decodeRoutineChangeRequest,
  decodeRoutineFinishWaitProposal,
  decodeRoutineProposal,
  decodeRoutineProposalId,
  type AutomationId,
  type RoutineAgentRequest,
  type RoutineChangeRequest,
  type RoutineFinishWaitProposal,
  type RoutineProposal,
  type RoutineProposalId,
  type WebhookSignatureFormat,
  type WebhookSignatureScheme,
  type WindowId,
  type AutomationRunLevel,
} from "@octant/contracts";
import { whileAwaitingToolApproval } from "../toolEffects/toolEffectLedger";
import type { AgentEventTrigger, AgentEventTriggerRequest } from "./agentEventTriggers";
import type { RoutineManagementOperations, RoutineManagementPort } from "./routineTools";

/**
 * Host-wide cap on waiting proposals and change requests together, as the
 * tool-approval services cap theirs. A request waits until it is answered or
 * withdrawn, never for a fixed time, so the cap is the only bound on how many
 * are held. One past it is refused at once and never shown.
 */
export const MAX_PENDING_ROUTINE_PROPOSALS = 32;

/**
 * What the asking tool call learns. Only `confirmed` means something changed:
 * for a proposal the routine exists, for a change request it is paused or
 * archived.
 */
export type RoutineAskOutcome =
  | { readonly status: "confirmed"; readonly automationId: AutomationId }
  | { readonly status: "declined" }
  | { readonly status: "cancelled" }
  /** The person confirmed, and the host's command refused it; nothing changed. */
  | { readonly status: "not-created"; readonly message: string }
  | { readonly status: "too-many-waiting" };

/**
 * What the proposal tool learns: a person's answer to a card, or, when the
 * person asked for the routine in the thread, that it exists, paused, with no
 * card.
 */
export type RoutineProposalOutcome =
  | RoutineAskOutcome
  | { readonly status: "created"; readonly automationId: AutomationId };

export interface RoutineProposalServiceOptions {
  readonly isWorkflowBinding?: (id: AutomationId) => boolean;
  readonly uuid: () => string;
  readonly now: () => number;
  /** The waiting set changed. Wired at composition to the change feed. */
  readonly onChanged?: () => void;
  /**
   * An ask began to wait. Wired at composition to the paired phones'
   * notifications; it names the thread and the ask and nothing of its content.
   */
  readonly onAsked?: WaitingAskListener;
}

/**
 * Creates the routine a person asked a thread to set up, paused unless
 * `active` says the person's Settings let it start enabled. Bound at
 * composition to the Automation command service, which this service cannot
 * reach on its own.
 */
export type RequestedRoutineCreator = (input: {
  readonly windowId: WindowId;
  readonly proposal: RoutineProposal;
  readonly active?: boolean;
}) => Extract<RoutineProposalOutcome, { readonly status: "created" | "not-created" }>;

/** Arms a wait-on-thread follow-up or routine run as the turn's own principal, with no card. */
export type FinishWaitArmer = (input: {
  readonly windowId: WindowId;
  readonly proposal: RoutineFinishWaitProposal;
  /** The calling turn's level, which a follow-up it sets up runs at. */
  readonly runLevel?: AutomationRunLevel;
  readonly signal?: AbortSignal;
}) => Promise<Extract<RoutineAskOutcome, { readonly status: "confirmed" | "not-created" }>>;

export interface WebhookRoutineCreateInput {
  readonly windowId: WindowId;
  readonly threadId: string;
  readonly mode: FolderBoundRoute;
  readonly projectId: string;
  readonly name: string;
  readonly prompt: string;
  readonly scheme?: WebhookSignatureScheme;
  /** A new `hmac-sha256` endpoint's header, encoding and prefix. */
  readonly signature?: WebhookSignatureFormat;
  readonly endpointId?: string;
  /** Each delivery is a new turn in the asking thread rather than a new thread. */
  readonly inThread?: boolean;
  /** Each delivery in the thread starts on a clean provider session. */
  readonly freshSession?: boolean;
  /** The level of the agent's turn that set it up, read by the host, never the agent's input. */
  readonly runLevel?: AutomationRunLevel;
  /** The routine's conditions, folding, maximum age and replay key, as Webhook source keys. */
  readonly keys?: Readonly<Record<string, string>>;
  /**
   * The agent will give the endpoint a pasted secret, so an existing endpoint
   * whose scheme mints its own is refused before anything is made.
   */
  readonly pastesSecret?: boolean;
  readonly active?: boolean;
  readonly signal?: AbortSignal;
}

export type WebhookRoutineCreateOutcome =
  | {
      readonly status: "created";
      readonly routineId: string;
      readonly endpointId: string;
      readonly scheme: WebhookSignatureScheme;
      readonly webhookPath: string;
      readonly webhookUrl: string;
      readonly published: boolean;
      readonly awaitingSecret?: boolean;
      readonly endpointCreated: boolean;
      readonly paused: boolean;
    }
  | {
      readonly status: "declined" | "cancelled" | "refused";
      readonly reason?: string;
      readonly message: string;
    };

/**
 * Creates a webhook-triggered routine through the host's webhook service
 * and authoritative Automation command path. Bound at composition once the
 * Automation and public entrance layers are available.
 */
export type WebhookRoutineCreator = (
  input: WebhookRoutineCreateInput,
) => Promise<WebhookRoutineCreateOutcome>;

/** Why a turn could not set up what starts an automation from outside, or nothing when it could. */
export type EventSourceRefusal = (input: {
  readonly windowId: WindowId;
  readonly threadId: string;
  /** It would make a new webhook address, which needs the public entrance on. */
  readonly newWebhook: boolean;
}) => { readonly reason: string; readonly message: string } | undefined;

/** The thread whose agent set an endpoint's secret, and whether the person confirmed it on a card. */
export interface WebhookSecretAsker {
  readonly threadId: string;
  readonly confirmedOnCard: boolean;
}

/**
 * Sets a Stripe or signed-body endpoint's pasted secret, answering with the
 * outcome's kind only. Bound with the host's endpoints.
 */
export type WebhookSecretSetter = (
  endpointId: string,
  secret: string,
  asked: WebhookSecretAsker,
) => Promise<
  | { readonly status: "set"; readonly published: boolean }
  | { readonly status: "refused"; readonly kind: string }
>;

/** An agent's routine on an event source a provider marks agent-settable. */
export interface EventRoutineCreateInput {
  readonly windowId: WindowId;
  readonly threadId: string;
  readonly mode: FolderBoundRoute;
  readonly projectId: string;
  readonly name: string;
  readonly prompt: string;
  /** The source and filters, resolved against the agent-settable choices. */
  readonly trigger: Extract<AgentEventTrigger, { readonly status: "ok" }>;
  readonly pollMinutes: number;
  /** Absent: no allowance. */
  readonly automaticStartLimit?: number;
  /** The level of the agent's turn that set it up, read by the host, never the agent's input. */
  readonly runLevel?: AutomationRunLevel;
  readonly active: boolean;
  readonly signal?: AbortSignal;
}

export type EventRoutineCreateOutcome =
  | {
      readonly status: "created";
      readonly routineId: string;
      readonly sourceLabel: string;
      readonly paused: boolean;
    }
  | { readonly status: "refused"; readonly reason: string; readonly message: string };

/** The host's generic agent path for event routines: resolve what the agent names, then create. */
export interface EventRoutineCreator {
  readonly resolve: (request: AgentEventTriggerRequest) => Promise<AgentEventTrigger>;
  readonly create: (input: EventRoutineCreateInput) => Promise<EventRoutineCreateOutcome>;
}

interface PendingProposal {
  readonly view: RoutineAgentRequest;
  readonly windowId: WindowId;
  readonly settle: (outcome: RoutineAskOutcome) => void;
  /** Puts the asking call back on record before an answer acts; throws when it cannot. */
  readonly answered: () => void;
}

/**
 * What a thread's agent asked the person about routines, held until the
 * person answers: a routine it proposed, or a pause or archive of one it may
 * ask about. A request changes nothing: it waits here, visible only to the
 * window whose turn raised it, until that window confirms or declines it, the
 * turn stops, the thread is archived, or the window goes away. It never
 * lapses by itself: a lapse would tell the agent the person refused something
 * they never saw. Only a confirm reaches the Automation command path, as the
 * confirming window, and that path, not this service, decides whether
 * anything changes.
 */
/** The turn an agent's finish wait would be armed for: its scope and its thread. */
export interface FinishWaitTurn {
  readonly windowId: WindowId;
  readonly threadId: string;
  /** Whether the turn runs at Full access, read at the call; a level Octant cannot read is not. */
  readonly fullAccess: boolean;
}

export class RoutineProposalService {
  readonly #pending = new Map<string, PendingProposal>();
  readonly #options: RoutineProposalServiceOptions;
  #createRequested: RequestedRoutineCreator | undefined;
  #createWebhook: WebhookRoutineCreator | undefined;
  #eventSourceRefusal: EventSourceRefusal | undefined;
  #setWebhookSecret: WebhookSecretSetter | undefined;
  #countEndpointRoutines: ((endpointId: string) => number) | undefined;
  #eventRoutines: EventRoutineCreator | undefined;
  #armFinishWait: FinishWaitArmer | undefined;
  #armsForTurn: (turn: FinishWaitTurn) => boolean = () => false;
  #management: RoutineManagementOperations | undefined;

  constructor(options: RoutineProposalServiceOptions) {
    this.#options = options;
  }

  propose(input: {
    readonly windowId: WindowId;
    readonly proposal: Omit<RoutineProposal, "proposalId" | "requestedAt">;
    readonly signal?: AbortSignal;
  }): Promise<RoutineAskOutcome> {
    return this.#hold(input.windowId, input.signal, (stamp) =>
      decodeRoutineProposal({ ...input.proposal, ...stamp }),
    );
  }

  bindRequestedCreate(create: RequestedRoutineCreator): void {
    this.#createRequested = create;
  }

  /**
   * Bind the authoritative webhook-routine creator from the Automation layer so
   * both folder and checkout turns can create real spoke-webhook-backed routines.
   */
  bindWebhookCreator(create: WebhookRoutineCreator): void {
    this.#createWebhook = create;
  }

  bindEventSourceRefusal(refusal: EventSourceRefusal): void {
    this.#eventSourceRefusal = refusal;
  }

  /** Why this turn could not set up an event source, read before the person is asked to allow one. */
  eventSourceRefusal(input: Parameters<EventSourceRefusal>[0]): ReturnType<EventSourceRefusal> {
    return this.#eventSourceRefusal?.(input);
  }

  bindWebhookSecretSetter(set: WebhookSecretSetter): void {
    this.#setWebhookSecret = set;
  }

  bindEndpointRoutineCounter(count: (endpointId: string) => number): void {
    this.#countEndpointRoutines = count;
  }

  /** How many routines read an endpoint, for the card that replaces its signing secret. */
  countEndpointRoutines(endpointId: string): number | undefined {
    return this.#countEndpointRoutines?.(endpointId);
  }

  async setWebhookSecret(
    endpointId: string,
    secret: string,
    asked: WebhookSecretAsker,
  ): ReturnType<WebhookSecretSetter> {
    return this.#setWebhookSecret === undefined
      ? { status: "refused", kind: "unsupported" }
      : this.#setWebhookSecret(endpointId, secret, asked);
  }

  /** Bind the host's resolver and creator for agents' event routines. */
  bindEventRoutineCreator(creator: EventRoutineCreator): void {
    this.#eventRoutines = creator;
  }

  async resolveEventTrigger(request: AgentEventTriggerRequest): Promise<AgentEventTrigger> {
    return this.#eventRoutines === undefined
      ? { status: "refused", message: "Event routines are unavailable on this host." }
      : this.#eventRoutines.resolve(request);
  }

  async createEventRoutine(input: EventRoutineCreateInput): Promise<EventRoutineCreateOutcome> {
    if (this.#eventRoutines === undefined) {
      return {
        status: "refused",
        reason: "unsupported",
        message: "Event routines are unavailable on this host.",
      };
    }
    return this.#eventRoutines.create(input);
  }

  async createWebhook(input: WebhookRoutineCreateInput): Promise<WebhookRoutineCreateOutcome> {
    if (this.#createWebhook === undefined) {
      return {
        status: "refused",
        reason: "unsupported",
        message: "Webhook routines need the public entrance on this computer.",
      };
    }
    return this.#createWebhook(input);
  }

  /**
   * Bind the authoritative routine management operations from the Automation
   * layer so folder turns composed earlier can execute resume, update, delete,
   * and run-now through the same command path as checkout turns.
   */
  bindManagement(management: RoutineManagementOperations): void {
    this.#management = management;
  }

  /**
   * Return the bound routine management port paired with the caller's
   * confirmation callback, or undefined when management is unbound.
   */
  managementPort(
    askConfirm?: RoutineManagementPort["askConfirm"],
  ): RoutineManagementPort | undefined {
    const bound = this.#management;
    if (bound === undefined) return undefined;
    return {
      ...bound,
      ...(askConfirm === undefined ? {} : { askConfirm }),
    };
  }

  /**
   * Create, paused, a routine the person asked this thread for. Nothing waits
   * and no card is shown; the routine runs only when the person resumes it.
   */
  createRequested(input: {
    readonly windowId: WindowId;
    readonly proposal: Omit<RoutineProposal, "proposalId" | "requestedAt">;
    /** Start it enabled: the person's Settings choice at Full access. */
    readonly active?: boolean;
  }): RoutineProposalOutcome {
    if (this.#createRequested === undefined) {
      return { status: "not-created", message: "Routines from a thread are unavailable here." };
    }
    return this.#createRequested({
      windowId: input.windowId,
      ...(input.active === true ? { active: true } : {}),
      proposal: decodeRoutineProposal({
        ...input.proposal,
        proposalId: decodeRoutineProposalId(this.#options.uuid()),
        requestedAt: new Date(this.#options.now()).toISOString(),
      }),
    });
  }

  /**
   * `armsForTurn` says whether the turn is one the armer may act for: the
   * armer arms as the turn's local window or, at Full access, as the device the
   * person paired at Full access that sent it. Every other turn keeps the card
   * rather than borrowing a window's identity.
   */
  bindFinishWaitArmer(arm: FinishWaitArmer, armsForTurn: (turn: FinishWaitTurn) => boolean): void {
    this.#armFinishWait = arm;
    this.#armsForTurn = armsForTurn;
  }

  /** Whether a wait can be armed with no card for this turn; otherwise the card is the only path. */
  armsFinishWaitUnasked(turn: FinishWaitTurn): boolean {
    return this.#armFinishWait !== undefined && this.#armsForTurn(turn);
  }

  /**
   * Arm a wait-on-thread follow-up or routine run with no card, through the
   * same command a confirmed card takes. The tool calls it only where no card
   * is due: outside Strict and outside Plan.
   */
  armFinishWait(input: {
    readonly windowId: WindowId;
    readonly proposal: Omit<RoutineFinishWaitProposal, "kind" | "proposalId" | "requestedAt">;
    readonly runLevel?: AutomationRunLevel;
    readonly signal?: AbortSignal;
  }): Promise<Extract<RoutineAskOutcome, { readonly status: "confirmed" | "not-created" }>> {
    if (this.#armFinishWait === undefined) {
      return Promise.resolve({
        status: "not-created",
        message: "Thread-finished follow-ups are unavailable here.",
      });
    }
    return this.#armFinishWait({
      windowId: input.windowId,
      proposal: decodeRoutineFinishWaitProposal({
        ...input.proposal,
        kind: "routine-finish-wait-proposal",
        proposalId: decodeRoutineProposalId(this.#options.uuid()),
        requestedAt: new Date(this.#options.now()).toISOString(),
      }),
      ...(input.runLevel === undefined ? {} : { runLevel: input.runLevel }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  }

  /** Ask the person to arm a wait-on-thread follow-up or routine run; nothing is armed until they confirm. */
  proposeFinishWait(input: {
    readonly windowId: WindowId;
    readonly proposal: Omit<RoutineFinishWaitProposal, "kind" | "proposalId" | "requestedAt">;
    readonly signal?: AbortSignal;
  }): Promise<RoutineAskOutcome> {
    return this.#hold(input.windowId, input.signal, (stamp) =>
      decodeRoutineFinishWaitProposal({
        ...input.proposal,
        kind: "routine-finish-wait-proposal",
        ...stamp,
      }),
    );
  }

  /** Ask the person to pause or archive one routine; nothing changes until they confirm. */
  requestChange(input: {
    readonly windowId: WindowId;
    readonly request: Omit<RoutineChangeRequest, "kind" | "proposalId" | "requestedAt">;
    readonly signal?: AbortSignal;
  }): Promise<RoutineAskOutcome> {
    return this.#hold(input.windowId, input.signal, (stamp) =>
      decodeRoutineChangeRequest({ ...input.request, kind: "routine-change-request", ...stamp }),
    );
  }

  #targetsBinding(view: RoutineAgentRequest): boolean {
    const id =
      "automationId" in view
        ? view.automationId
        : "targetRoutineId" in view
          ? view.targetRoutineId
          : undefined;
    return id !== undefined && this.#options.isWorkflowBinding?.(id) === true;
  }

  #hold(
    windowId: WindowId,
    signal: AbortSignal | undefined,
    build: (stamp: {
      readonly proposalId: RoutineProposalId;
      readonly requestedAt: string;
    }) => RoutineAgentRequest,
  ): Promise<RoutineAskOutcome> {
    if (signal?.aborted) return Promise.resolve({ status: "cancelled" });
    if (this.#pending.size >= MAX_PENDING_ROUTINE_PROPOSALS) {
      return Promise.resolve({ status: "too-many-waiting" });
    }
    const view = build({
      proposalId: decodeRoutineProposalId(this.#options.uuid()),
      requestedAt: new Date(this.#options.now()).toISOString(),
    });
    if (this.#targetsBinding(view)) {
      return Promise.resolve({ status: "not-created", message: "The routine is unavailable." });
    }
    const key = String(view.proposalId);
    // Asked before anything changes; a confirm creates or changes the routine
    // before the tool hears it, so `answered` puts the call back on record
    // first (`claim`).
    return whileAwaitingToolApproval(
      (answered) =>
        new Promise((resolve) => {
          const onAbort = () => settle({ status: "cancelled" });
          let settled = false;
          const settle = (outcome: RoutineAskOutcome) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener("abort", onAbort);
            if (this.#pending.delete(key)) this.#options.onChanged?.();
            resolve(outcome);
          };
          this.#pending.set(key, { view, windowId, settle, answered });
          this.#options.onChanged?.();
          this.#options.onAsked?.(
            { threadId: String(view.threadId), askId: key },
            () => this.#pending.get(key)?.view === view,
          );
          signal?.addEventListener("abort", onAbort, { once: true });
        }),
    );
  }

  /** The proposals and change requests this window may answer, oldest first. */
  list(windowId: WindowId): ReadonlyArray<RoutineAgentRequest> {
    return [...this.#pending.values()]
      .filter(
        (pending) =>
          String(pending.windowId) === String(windowId) && !this.#targetsBinding(pending.view),
      )
      .map((pending) => pending.view);
  }

  /**
   * Take one waiting request out of the list so exactly one answer acts on
   * it. The caller settles it with what happened; a second claim, from a
   * retry or another tab of the same window, finds nothing.
   */
  claim(
    windowId: WindowId,
    proposalId: RoutineProposalId,
  ):
    | {
        readonly proposal: RoutineAgentRequest;
        readonly settle: (outcome: RoutineAskOutcome) => void;
      }
    | { readonly status: "answer-unrecorded" }
    | undefined {
    const key = String(proposalId);
    const pending = this.#pending.get(key);
    if (pending === undefined || String(pending.windowId) !== String(windowId)) return undefined;
    this.#pending.delete(key);
    try {
      pending.answered();
    } catch {
      // The call could not be put back on record, so the answer must not
      // act: a restart would read the routine's change as never started. The
      // request goes back on the waiting list, so a later answer can record
      // it, and the person sees a failure rather than the card vanishing.
      this.#pending.set(key, pending);
      this.#options.onChanged?.();
      return { status: "answer-unrecorded" };
    }
    this.#options.onChanged?.();
    return { proposal: pending.view, settle: pending.settle };
  }

  revokeWindow(windowId: WindowId): void {
    for (const pending of this.#pending.values()) {
      if (String(pending.windowId) === String(windowId)) pending.settle({ status: "cancelled" });
    }
  }

  /** Gives up what a thread still waits on, when it is archived or deleted. */
  withdrawThread(threadId: string): void {
    for (const pending of this.#pending.values()) {
      if (String(pending.view.threadId) === threadId) pending.settle({ status: "cancelled" });
    }
  }

  close(): void {
    for (const pending of this.#pending.values()) pending.settle({ status: "cancelled" });
  }
}
