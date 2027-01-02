import { randomUUID } from "node:crypto";
import type { EventActor, WindowId } from "@octant/contracts";
import type {
  CredentialRequestAnswer,
  CredentialRequestCard,
  CredentialRequestFailure,
  CredentialRequestReference,
  CredentialRequestResolution,
  CredentialRequestView,
  ManagedCredentialBindingChoice,
  ManagedCredentialReadRequest,
} from "@octant/contracts/credential-request";
import type {
  ManagedOnePasswordFailureReason,
  ManagedOnePasswordJournalRecord,
} from "@octant/contracts/secret-stores";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { CredentialOperation } from "@octant/plugin-host/ports/credential-request";
import { noteIssuedSecret } from "../process/secretRedaction";

type State = CredentialRequestCard["state"];
type Result = { readonly status: Exclude<State, "pending" | "using"> };
type ManagedOperationReceipt = Extract<
  ManagedOnePasswordJournalRecord,
  { readonly name: "managed-onepassword.operation-recorded" }
>;

interface ManagedReceiptContext {
  readonly bindingId?: string | undefined;
  readonly bindingRevision?: string | undefined;
  readonly windowId?: string | undefined;
  readonly actor?: EventActor | undefined;
}

interface Pending {
  readonly windowId: string;
  readonly ownerVisible: boolean;
  readonly threadRoute: ThreadRoute;
  readonly card: CredentialRequestCard;
  readonly operation: CredentialOperation;
  readonly current: () => boolean;
  readonly expires: number;
  readonly controller: AbortController;
  readonly finish: (result: Result) => void;
  state: State;
  failure?: CredentialRequestFailure;
  hadManagedChoice: boolean;
  managedReceipt?: ManagedReceiptContext;
  receiptEmitted: boolean;
}

export interface CredentialRequestsViewOptions {
  /**
   * True when the viewer is an authorized local owner window or directly
   * person-paired Full device for this host. Only authorized owners may see
   * owner-visible cards or opaque managed binding choices.
   */
  readonly ownerAuthorized?: boolean;
}

export interface CredentialRequestsAnswerOptions {
  readonly ownerAuthorized?: boolean;
  readonly actor?: EventActor;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapReceiptFailure(
  failure: CredentialRequestFailure | undefined,
): ManagedOnePasswordFailureReason | undefined {
  switch (failure) {
    case "invalid-token":
    case "host-unlock-required":
    case "unverified-scope":
    case "write-access-refused":
    case "rate-limited":
    case "missing":
    case "changed":
    case "unavailable":
      return failure;
    case "not-linked":
      return "not-configured";
    case "invalid-reference":
      return "operation-not-allowed";
    case "locked":
      return "unavailable";
    case undefined:
      return undefined;
  }
}

/**
 * Transient host-owned consent. No submitted or resolved value is placed in a
 * record, file, tool result or event. Approval immediately claims the request
 * synchronously before any lookup or network launch; the value lives only in
 * the bounded HTTPS call, never in a reusable session.
 */
export class CredentialRequests {
  readonly #requests = new Map<string, Pending>();
  readonly #fetch: (request: Request) => Promise<Response>;
  readonly #resolveLinked:
    | ((
        reference: CredentialRequestReference,
        signal: AbortSignal,
      ) => Promise<CredentialRequestResolution>)
    | undefined;
  readonly #resolveManaged:
    | ((
        request: ManagedCredentialReadRequest,
        signal: AbortSignal,
      ) => Promise<CredentialRequestResolution>)
    | undefined;
  readonly #verifyManagedBindingCurrent:
    | ((request: ManagedCredentialReadRequest, signal: AbortSignal) => Promise<boolean>)
    | undefined;
  readonly #listManagedBindings:
    | ((operationId: string) => Promise<ReadonlyArray<ManagedCredentialBindingChoice>>)
    | undefined;
  readonly #hostLabel: string | undefined;
  readonly #recordReceipt:
    | ((receipt: ManagedOperationReceipt, actor?: EventActor) => void)
    | undefined;
  readonly #now: () => number;
  readonly #onChanged: () => void;
  readonly #timer: ReturnType<typeof setInterval>;

  constructor(
    options: {
      readonly resolveLinked?: (
        reference: CredentialRequestReference,
        signal: AbortSignal,
      ) => Promise<CredentialRequestResolution>;
      readonly resolveManaged?: (
        request: ManagedCredentialReadRequest,
        signal: AbortSignal,
      ) => Promise<CredentialRequestResolution>;
      readonly verifyManagedBindingCurrent?: (
        request: ManagedCredentialReadRequest,
        signal: AbortSignal,
      ) => Promise<boolean>;
      readonly listManagedBindings?: (
        operationId: string,
      ) => Promise<ReadonlyArray<ManagedCredentialBindingChoice>>;
      readonly hostLabel?: string;
      readonly recordReceipt?: (receipt: ManagedOperationReceipt, actor?: EventActor) => void;
      readonly fetch?: (request: Request) => Promise<Response>;
      readonly now?: () => number;
      /** Told when a card appears, changes state or goes away. */
      readonly onChanged?: () => void;
    } = {},
  ) {
    this.#resolveLinked = options.resolveLinked;
    this.#resolveManaged = options.resolveManaged;
    this.#verifyManagedBindingCurrent = options.verifyManagedBindingCurrent;
    this.#listManagedBindings = options.listManagedBindings;
    this.#hostLabel = options.hostLabel;
    this.#recordReceipt = options.recordReceipt;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? (() => performance.now());
    this.#onChanged = options.onChanged ?? (() => undefined);
    this.#timer = setInterval(() => this.#sweep(), 1000);
    this.#timer.unref();
  }

  request(input: {
    readonly windowId: string;
    readonly threadId: string;
    readonly threadRoute?: ThreadRoute;
    readonly ownerVisible?: boolean;
    readonly operation: CredentialOperation;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }): Promise<Result> {
    this.#sweep();
    if (input.signal.aborted || !input.current()) return Promise.resolve({ status: "cancelled" });
    const url = new URL(input.operation.request.url);
    if (url.protocol !== "https:" || url.username || url.password || url.hash)
      return Promise.resolve({ status: "failed" });
    const ownerVisible = input.ownerVisible === true;
    const threadRoute = input.threadRoute ?? THREAD_ROUTE.checkout;
    const existing = [...this.#requests.values()].filter((entry) => {
      if (entry.card.threadId !== input.threadId) return false;
      if (ownerVisible || entry.ownerVisible) return entry.threadRoute === threadRoute;
      return entry.windowId === input.windowId;
    });
    if (
      existing.some((entry) => entry.state === "pending" || entry.state === "using") ||
      this.#requests.size >= 128
    )
      return Promise.resolve({ status: "failed" });
    for (const entry of existing) this.#requests.delete(entry.card.id);
    return new Promise((resolve) => {
      const id = randomUUID();
      const controller = new AbortController();
      const cancelled = () => this.#settle(entry, "cancelled");
      const entry: Pending = {
        windowId: input.windowId,
        ownerVisible,
        threadRoute,
        operation: input.operation,
        current: input.current,
        expires: this.#now() + 10 * 60_000,
        controller,
        state: "pending",
        hadManagedChoice: false,
        receiptEmitted: false,
        card: {
          id,
          threadId: input.threadId,
          ...(input.threadRoute === undefined ? {} : { threadRoute: input.threadRoute }),
          ...(this.#hostLabel === undefined ? {} : { hostLabel: this.#hostLabel }),
          label: input.operation.label,
          reason: input.operation.reason,
          consumer: input.operation.consumer,
          destination: input.operation.request.method === "GET" ? url.href : url.origin,
          actionLabel: input.operation.actionLabel,
          state: "pending",
        },
        finish: (result) => {
          input.signal.removeEventListener("abort", cancelled);
          resolve(result);
        },
      };
      this.#requests.set(id, entry);
      this.#onChanged();
      input.signal.addEventListener("abort", cancelled, { once: true });
      if (input.signal.aborted) cancelled();
    });
  }

  view(
    windowId: string,
    threadId: string,
    options: CredentialRequestsViewOptions = {},
  ): CredentialRequestView {
    this.#sweep();
    return {
      requests: this.#visibleEntries(windowId, threadId, options.ownerAuthorized === true).map(
        (entry) => ({
          ...entry.card,
          state: entry.state,
          ...(entry.failure === undefined ? {} : { failure: entry.failure }),
        }),
      ),
    };
  }

  /**
   * Owner view enriched with opaque managed binding choices (`bindingId`,
   * `displayName`, `bindingRevision`) for pending cards. Unauthorized viewers
   * receive an empty list and never trigger a binding lookup.
   */
  async viewAsync(
    windowId: string,
    threadId: string,
    options: CredentialRequestsViewOptions = {},
  ): Promise<CredentialRequestView> {
    this.#sweep();
    const visible = this.#visibleEntries(windowId, threadId, options.ownerAuthorized === true);
    const requests = await Promise.all(
      visible.map(async (entry): Promise<CredentialRequestCard> => {
        let managedBindings: ReadonlyArray<ManagedCredentialBindingChoice> | undefined;
        if (
          entry.state === "pending" &&
          this.#listManagedBindings !== undefined &&
          (entry.windowId === windowId || (entry.ownerVisible && options.ownerAuthorized === true))
        ) {
          const choices = (
            await this.#listManagedBindings(entry.operation.id).catch(() => [])
          ).slice(0, 16);
          if (choices.length > 0) {
            entry.hadManagedChoice = true;
            managedBindings = choices.map((choice) => ({
              ...choice,
              ...(this.#hostLabel === undefined ? {} : { hostLabel: this.#hostLabel }),
            }));
          }
        }
        return {
          ...entry.card,
          state: entry.state,
          ...(entry.failure === undefined ? {} : { failure: entry.failure }),
          ...(managedBindings === undefined ? {} : { managedBindings }),
        };
      }),
    );
    return { requests };
  }

  async answer(
    windowId: string,
    answer: CredentialRequestAnswer,
    options: CredentialRequestsAnswerOptions = {},
  ): Promise<boolean> {
    this.#sweep();
    const entry = this.#requests.get(answer.id);
    if (entry === undefined || entry.state !== "pending") return false;
    const authorized =
      entry.windowId === windowId || (entry.ownerVisible && options.ownerAuthorized === true);
    if (!authorized) return false;
    if (answer.action === "decline") {
      if (entry.hadManagedChoice) {
        entry.managedReceipt = { windowId, actor: options.actor };
      }
      this.#settle(entry, "declined");
      return true;
    }
    // Invalid manual values leave the card available without starting a lookup.
    if (answer.action === "allow" && !validSecret(answer.secret)) return false;
    // Synchronous claim precedes every await, including lookup and network launch.
    entry.state = "using";
    if (answer.action === "allow-managed") {
      entry.managedReceipt = {
        bindingId: answer.bindingId,
        bindingRevision: answer.bindingRevision,
        windowId,
        actor: options.actor,
      };
    }
    this.#onChanged();
    const timeout = setTimeout(() => this.#settle(entry, "failed"), 15_000);
    try {
      if (!entry.current()) {
        this.#settle(entry, "cancelled");
        return false;
      }
      let secret: string;
      if (answer.action === "allow-managed") {
        const result = (await this.#resolveManaged?.(
          {
            bindingId: answer.bindingId,
            bindingRevision: answer.bindingRevision,
            operationId: entry.operation.id,
          },
          entry.controller.signal,
        )) ?? { status: "not-linked" as const };
        this.#sweep();
        if (
          this.#stateOf(entry) !== "using" ||
          entry.controller.signal.aborted ||
          !entry.current()
        ) {
          if (this.#stateOf(entry) === "using") this.#settle(entry, "cancelled");
          return true;
        }
        if (result.status !== "read") {
          entry.failure = result.status;
          this.#settle(entry, "failed");
          return true;
        }
        if (this.#verifyManagedBindingCurrent !== undefined) {
          const stillCurrent = await this.#verifyManagedBindingCurrent(
            {
              bindingId: answer.bindingId,
              bindingRevision: answer.bindingRevision,
              operationId: entry.operation.id,
            },
            entry.controller.signal,
          ).catch(() => false);
          this.#sweep();
          if (
            this.#stateOf(entry) !== "using" ||
            entry.controller.signal.aborted ||
            !entry.current()
          ) {
            if (this.#stateOf(entry) === "using") this.#settle(entry, "cancelled");
            return true;
          }
          if (!stillCurrent) {
            entry.failure = "changed";
            this.#settle(entry, "failed");
            return true;
          }
        }
        secret = result.value;
        if (!validSecret(secret)) {
          entry.failure = "invalid-reference";
          this.#settle(entry, "failed");
          return true;
        }
      } else if (answer.action === "allow-linked") {
        const result = (await this.#resolveLinked?.(
          { store: answer.store, reference: answer.reference },
          entry.controller.signal,
        )) ?? { status: "unavailable" as const };
        this.#sweep();
        if (entry.state !== "using" || entry.controller.signal.aborted || !entry.current()) {
          if (entry.state === "using") this.#settle(entry, "cancelled");
          return true;
        }
        if (result.status !== "read") {
          entry.failure = result.status;
          this.#settle(entry, "failed");
          return true;
        }
        secret = result.value;
        if (!validSecret(secret)) {
          entry.failure = "invalid-reference";
          this.#settle(entry, "failed");
          return true;
        }
      } else {
        secret = answer.secret;
      }

      // Final synchronous recheck immediately before network dispatch.
      this.#sweep();
      if (this.#stateOf(entry) !== "using" || entry.controller.signal.aborted || !entry.current()) {
        if (this.#stateOf(entry) === "using") this.#settle(entry, "cancelled");
        return true;
      }

      noteIssuedSecret(secret);
      const spec = entry.operation.request;
      const response = await this.#fetch(
        new Request(spec.url, {
          method: spec.method ?? "POST",
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          headers: {
            "content-type": "application/json",
            authorization: spec.authorization === "bearer" ? `Bearer ${secret}` : secret,
          },
          ...(spec.method === "GET" ? {} : { body: spec.body }),
          signal: entry.controller.signal,
        }),
      );
      if (response.status === 429) {
        await response.body?.cancel().catch(() => undefined);
        if (this.#stateOf(entry) !== "using") return true;
        entry.failure = "rate-limited";
        this.#settle(entry, "failed");
        return true;
      }
      let body: unknown;
      if (entry.operation.response === "status-only") {
        await response.body?.cancel().catch(() => undefined);
      } else {
        body = await boundedJson(response);
      }
      if (this.#stateOf(entry) !== "using") return true;
      const outcome: Result["status"] = !entry.current()
        ? "cancelled"
        : response.ok && entry.operation.accepted(body)
          ? "used"
          : "failed";
      this.#settle(entry, outcome);
    } catch {
      // Network errors can contain request headers or response data. Never forward them.
      this.#settle(entry, "failed");
    } finally {
      clearTimeout(timeout);
    }
    return true;
  }

  get hostLabel(): string | undefined {
    return this.#hostLabel;
  }

  /** Opaque managed-account bindings allowed for one operation; caller must already be owner-authorized. */
  async listManagedBindingsForOperation(
    operationId: string,
  ): Promise<ReadonlyArray<ManagedCredentialBindingChoice>> {
    if (this.#listManagedBindings === undefined) return [];
    const choices = (await this.#listManagedBindings(operationId).catch(() => [])).slice(0, 16);
    return choices.map((choice) => ({
      ...choice,
      ...(this.#hostLabel === undefined ? {} : { hostLabel: this.#hostLabel }),
    }));
  }

  /**
   * Starts a person-initiated private Sign-in card without a model turn.
   * Returns the pending card immediately so the client can render it above the
   * composer; the card still requires explicit Allow once or Decline.
   */
  async startPersonRequest(input: {
    readonly windowId: string;
    readonly threadId: string;
    readonly threadRoute: ThreadRoute;
    readonly operation: CredentialOperation;
    readonly current: () => boolean;
  }): Promise<CredentialRequestCard | undefined> {
    this.#sweep();
    if (!input.current()) return undefined;
    const url = new URL(input.operation.request.url);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return undefined;
    const existing = [...this.#requests.values()].filter(
      (entry) => entry.card.threadId === input.threadId && entry.threadRoute === input.threadRoute,
    );
    if (
      existing.some((entry) => entry.state === "pending" || entry.state === "using") ||
      this.#requests.size >= 128
    ) {
      return undefined;
    }
    const signal = new AbortController().signal;
    void this.request({
      windowId: input.windowId,
      threadId: input.threadId,
      threadRoute: input.threadRoute,
      ownerVisible: true,
      operation: input.operation,
      current: input.current,
      signal,
    }).catch(() => undefined);
    const view = await this.viewAsync(input.windowId, input.threadId, { ownerAuthorized: true });
    this.#sweep();
    if (!input.current()) return undefined;
    const pendingCard = view.requests.find(
      (card) => card.state === "pending" && card.threadRoute === input.threadRoute,
    );
    if (pendingCard === undefined) return undefined;
    const liveEntry = this.#requests.get(pendingCard.id);
    if (liveEntry === undefined || liveEntry.state !== "pending") return undefined;
    return pendingCard;
  }

  /**
   * Notifies open clients after managed 1Password configuration or binding edits.
   * When the underlying account itself is unlinked or replaced, aborts any
   * in-flight managed lookup immediately with `changed`.
   */
  notifyManagedAccountChanged(accountChanged = false): void {
    if (accountChanged) {
      for (const entry of this.#requests.values()) {
        if (entry.state === "using" && entry.managedReceipt?.bindingId !== undefined) {
          entry.failure = "changed";
          this.#settle(entry, "failed");
        }
      }
    }
    this.#onChanged();
  }

  close(): void {
    clearInterval(this.#timer);
    for (const entry of this.#requests.values()) this.#settle(entry, "cancelled");
    this.#requests.clear();
  }

  #stateOf(entry: Pending): State {
    return entry.state;
  }

  #visibleEntries(windowId: string, threadId: string, ownerAuthorized: boolean): Pending[] {
    return [...this.#requests.values()].filter(
      (entry) =>
        entry.card.threadId === threadId &&
        (entry.windowId === windowId || (entry.ownerVisible && ownerAuthorized)),
    );
  }

  #emitReceipt(input: {
    readonly entry: Pending;
    readonly outcome: Result["status"];
    readonly failure?: CredentialRequestFailure | undefined;
    readonly bindingId?: string | undefined;
    readonly bindingRevision?: string | undefined;
    readonly windowId?: string | undefined;
    readonly actor?: EventActor | undefined;
  }): void {
    if (this.#recordReceipt === undefined) return;
    const mappedFailure = mapReceiptFailure(input.failure);
    const validWindowId =
      input.windowId !== undefined && UUID_PATTERN.test(input.windowId)
        ? (input.windowId as WindowId)
        : undefined;
    try {
      this.#recordReceipt(
        {
          name: "managed-onepassword.operation-recorded",
          requestId: input.entry.card.id,
          operationId: input.entry.operation.id,
          threadId: input.entry.card.threadId,
          threadRoute: input.entry.threadRoute,
          ...(input.bindingId === undefined ? {} : { bindingId: input.bindingId }),
          ...(input.bindingRevision === undefined
            ? {}
            : { bindingRevision: input.bindingRevision }),
          outcome: input.outcome,
          ...(mappedFailure === undefined ? {} : { failure: mappedFailure }),
          ...(validWindowId === undefined ? {} : { windowId: validWindowId }),
        },
        input.actor,
      );
    } catch {
      // Operation receipt journaling is best-effort after settlement; never leak a secret or stall.
    }
  }

  #settle(entry: Pending, state: Result["status"]): void {
    if (entry.state !== "pending" && entry.state !== "using") return;
    entry.state = state;
    entry.controller.abort();
    if (entry.managedReceipt !== undefined && !entry.receiptEmitted) {
      entry.receiptEmitted = true;
      this.#emitReceipt({
        entry,
        outcome: state,
        failure: state === "failed" ? (entry.failure ?? "unavailable") : undefined,
        bindingId: entry.managedReceipt.bindingId,
        bindingRevision: entry.managedReceipt.bindingRevision,
        windowId: entry.managedReceipt.windowId,
        actor: entry.managedReceipt.actor,
      });
    }
    entry.finish({ status: state });
    this.#onChanged();
  }

  #sweep(): void {
    for (const entry of this.#requests.values()) {
      if (!entry.current()) this.#settle(entry, "cancelled");
      if (this.#now() >= entry.expires) {
        this.#settle(entry, "expired");
        // Keep a bounded status briefly so the card can explain expiry.
        if (this.#now() >= entry.expires + 60_000) {
          this.#requests.delete(entry.card.id);
          this.#onChanged();
        }
      }
    }
  }
}

async function boundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (reader === undefined) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 16_384) return undefined;
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function validSecret(value: string): boolean {
  return (
    Boolean(value.trim()) &&
    !["\r", "\n", "\0"].some((character) => value.includes(character)) &&
    Buffer.byteLength(value) <= 4096
  );
}
