import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import type { WaitingAskListener } from "../waitingAsk";
import type {
  CredentialRequestReference,
  CredentialRequestResolution,
} from "@octant/contracts/credential-request";
import type {
  SecretStoreBrowseResult,
  SecretStoreBrowseStep,
} from "@octant/contracts/secret-stores";
import {
  MAX_THREAD_SECRETS_LISTED,
  type ThreadSecretsHostView,
} from "@octant/contracts/thread-secrets";
import type { EventActor } from "@octant/contracts";
import type {
  ActiveThreadSecret,
  ThreadSecretAnswer,
  ThreadSecretAnswerField,
  ThreadSecretCommandResult,
  ThreadSecretDelivery,
  ThreadSecretPurpose,
  ThreadSecretFailure,
  ThreadSecretJournalRecord,
  ThreadSecretLifetime,
  ThreadSecretRequestCard,
  ThreadSecretRequestInput,
  ThreadSecretRequestedDelivery,
  ThreadSecretRequestResult,
  ThreadSecretSource,
  ThreadSecretsView,
} from "@octant/contracts/thread-secrets";
import { isOnePasswordOtpReference } from "@octant/host-runtime";
import {
  decideThreadSecretLifetime,
  resolveThreadSecretDelivery,
  resolveThreadSecretOffer,
  threadSecretDeliveries,
} from "@octant/domain/thread-secret-policy";
import { whileAwaitingToolApproval } from "../toolEffects/toolEffectLedger";
import type { RememberedThreadSecrets } from "./rememberedThreadSecrets";
import type { PreparedThreadSecretFile, ThreadSecretFiles } from "./threadSecretFiles";
import { lifetimeKey, type ThreadSecretsJournal } from "./threadSecretsJournal";

/** Where the asking thread stands right now. Read again before every side effect. */
export interface ThreadSecretAuthority {
  readonly mode: ThreadRoute;
  readonly strict: boolean;
  /** The thread's own commands run inside a sandbox Octant holds. */
  readonly commandsConfined: boolean;
  /** Full access keeps silent reuse across outside content unless Strict is on. */
  readonly fullAccess?: boolean | undefined;
  /** Outside content has been read in this thread and has not been cleared. */
  readonly externalContentIngested?: boolean | undefined;
  /** Monotonic outside-content version on this thread; rises on each new ingestion or clear. */
  readonly externalContentVersion?: number | undefined;
}

/** One turn of one thread, as the turn's tools were composed. */
export interface ThreadSecretCaller {
  readonly windowId: string;
  readonly threadId: string;
  /**
   * Thread whose UI shows waiting cards and answers them. Defaults to
   * `threadId`. An attended child run sets `threadId` to its own `runId` (so
   * granted secrets, files, handles, and cleanup stay isolated to the child)
   * and `cardThreadId` to its parent thread, where the person answers it.
   */
  readonly cardThreadId?: string | undefined;
  /** Short prefix prepended to a waiting card's reason (for example, naming a child run). */
  readonly cardReasonPrefix?: string | undefined;
  /** Names the turn, so what it alone was given ends with it. */
  readonly turnId: string;
  /** Undefined once the thread, its Project, window or profile no longer admits the tool. */
  readonly authority: () => ThreadSecretAuthority | undefined;
  /** Exact http(s) origin of this thread's active Browser page, if one is open. */
  readonly browserOrigin?: (() => string | undefined) | undefined;
  /** False only when `octant_credential run-with-secret` cannot run on this turn. */
  readonly hasRunWithSecret?: boolean | undefined;
  /** Aborts when the turn stops. */
  readonly signal: AbortSignal;
}

export interface ThreadSecretConsumer {
  readonly id: string;
  readonly label: string;
  /** Set when the consumer takes only a value requested for this purpose. */
  readonly purpose?: ThreadSecretPurpose;
}

export type ThreadSecretRedemption =
  | {
      readonly status: "redeemed";
      readonly label: string;
      readonly value: string;
      /** False only for a field the card showed as typed, such as an email. */
      readonly secret: boolean;
      /**
       * Says the consumer is finished with the value. Until then, or until the
       * turn ends, it stays redacted, though its secret may have ended.
       */
      readonly done: () => void;
    }
  | { readonly status: "refused"; readonly failure: ThreadSecretFailure };

export interface ThreadSecretServiceOptions {
  readonly uuid: () => string;
  /** Epoch milliseconds that never step back and count a suspended host's time. */
  readonly now: () => number;
  readonly journal: ThreadSecretsJournal;
  /** Absent on a host with nowhere private to write one. */
  readonly files?: ThreadSecretFiles | undefined;
  /** Starts redacting a value everywhere; returns what stops it. */
  readonly hold: (value: string) => () => void;
  readonly readReference?:
    | ((
        reference: CredentialRequestReference,
        signal: AbortSignal,
      ) => Promise<CredentialRequestResolution>)
    | undefined;
  /** Absent on a host with no credential store, which offers to remember nothing. */
  readonly remembered?: RememberedThreadSecrets | undefined;
  /** Lists names in the store linked on this computer, and never anything an item holds. */
  readonly browse?:
    | ((step: SecretStoreBrowseStep, signal: AbortSignal) => Promise<SecretStoreBrowseResult>)
    | undefined;
  /** Names a thread for the person's list of active secrets. */
  readonly threadTitle?: ((threadId: string) => string | undefined) | undefined;
  /** The waiting cards or the active list changed. */
  readonly onChanged?: (() => void) | undefined;
  /**
   * Whether a reader other than the window that raised a card may answer it.
   * Absent, only that window may.
   */
  readonly mayAnswer?:
    | ((
        reader: { readonly scopeId: string; readonly paired: boolean },
        raised: {
          readonly windowId: string;
          readonly threadId: string;
          readonly mode: FolderBoundRoute;
        },
      ) => boolean)
    | undefined;
  /** A card began to wait. Names the thread and the card and nothing of its content. */
  readonly onAsked?: WaitingAskListener | undefined;
  /**
   * Authoritative thread outside-content taint version. Merged into every
   * caller's authority (including handle consumers) unless the caller already
   * supplied an explicit `externalContentVersion`.
   */
  readonly readThreadTaint?:
    | ((threadId: string) => {
        readonly externalContentIngested: boolean;
        readonly version: number;
      })
    | undefined;
}

type Reference = CredentialRequestReference;
type JournaledCommon = Pick<
  ThreadSecretJournalRecord,
  "secretId" | "threadId" | "mode" | "secretName" | "kind"
>;

interface ActiveSecret {
  readonly id: string;
  readonly threadId: string;
  /** The real thread where the card lived and whose journal aggregate holds the audit record. */
  readonly cardThreadId: string;
  readonly turnId: string;
  readonly mode: FolderBoundRoute;
  readonly requestName: string;
  readonly field: string;
  readonly secretName: string;
  readonly environmentName: string;
  readonly label: string;
  readonly kind: ThreadSecretRequestInput["kind"];
  readonly source: ThreadSecretSource;
  readonly lifetime: ThreadSecretLifetime;
  readonly delivery: ThreadSecretDelivery;
  readonly purpose: ThreadSecretPurpose | undefined;
  /** Exact http(s) origin bound for a browser-type-secret handle. */
  readonly targetOrigin: string | undefined;
  /** Outside-content aggregate version on this thread/run when this secret was granted. */
  readonly grantedTaintVersion: number;
  /** Outside-content aggregate version on the parent (`cardThreadId`) when granted, for child runs. */
  readonly grantedCardTaintVersion: number;
  /** False only for a field the card showed as typed, such as an email. */
  readonly secret: boolean;
  /** Set for a 1Password secret: every use but its file reads the item again. */
  readonly reference: Reference | undefined;
  /** None when the person chose to have the item read at each use and kept nowhere. */
  readonly value: string | undefined;
  readonly path: string | undefined;
  readonly endsAt: number | undefined;
  /** Stops redacting the value that was granted; none for a value that is no secret. */
  readonly release: (() => void) | undefined;
  /** Stops redacting the latest value its item was rotated to. */
  readonly releaseRotated: (() => void) | undefined;
}

/** A redeemed value its consumer may still print. */
interface Lease {
  readonly threadId: string;
  readonly turnId: string;
  readonly release: () => void;
}

interface RetriedAnswer {
  /** What was asked. The same key with anything else is not a retry. */
  readonly asked: string;
  readonly answer: Promise<ThreadSecretRequestResult>;
  /** The secrets a saved answer names, once there is one. */
  secretIds: ReadonlyArray<string> | undefined;
  settled: boolean;
}

/** Who reads or answers: a window here, or a device the person at this host paired. */
export interface ThreadSecretReader {
  readonly paired: boolean;
  /** Whom a grant is journaled as; absent means the person at this host. */
  readonly actor?: EventActor | undefined;
  /** Whether a device's session still stands. Asked again after each wait. */
  readonly current?: (() => boolean) | undefined;
}

/** A card waiting on the person, as a list of asks names it. Nothing typed is in it. */
export interface WaitingThreadSecret {
  readonly askId: string;
  readonly threadId: string;
  readonly kind: ThreadSecretRequestCard["kind"];
  readonly label: string;
  readonly reason: string;
  readonly requestedAt: string;
}

interface PendingRequest {
  readonly requestedAt: number;
  readonly caller: ThreadSecretCaller;
  readonly input: ThreadSecretRequestInput;
  readonly card: ThreadSecretRequestCard;
  readonly settle: (result: ThreadSecretRequestResult) => void;
  readonly answered: () => void;
  readonly lookup: AbortController;
  state: "pending" | "saving";
  failure: ThreadSecretFailure | undefined;
}

type EndCause =
  | "expired"
  | Extract<ThreadSecretJournalRecord, { name: "thread-secret.revoked" }>["cause"];

interface AnsweredField {
  readonly value: string;
  readonly source: ThreadSecretSource;
  readonly reference: Reference | undefined;
  readonly eachUse: boolean;
}

/** A secret about to be used, and the value it has now. */
interface Use {
  readonly secret: ActiveSecret;
  readonly value: string;
}

export type ThreadSecretLoan =
  | {
      readonly status: "lent";
      readonly environment: Readonly<Record<string, string>>;
      /**
       * Called as the command starts, and false when it must not: something
       * that admitted it ended, or its use could not be recorded.
       */
      readonly start: () => boolean;
      /** Says the command has ended, or never started, and its output has been read. */
      readonly done: () => void;
    }
  | { readonly status: "refused"; readonly failure: ThreadSecretFailure };

/** A request held for a person costs memory and a place in Needs you. */
const MAX_PENDING_REQUESTS = 256;
/** Few enough that no thread's cards can keep another thread's from opening. */
const MAX_PENDING_PER_THREAD = 2;
const MAX_ANSWERED_PER_THREAD = 4;
const MAX_ACTIVE_PER_THREAD = 64;
/** A handle the agent never uses is not kept past this many newer ones. */
const MAX_HANDLES_PER_SECRET = 8;
const MAX_REMEMBERED_SHOWN = 32;
const MAX_RETRY_KEYS_PER_THREAD = 128;
/** Threads whose answered retry keys are kept; the longest unused leaves first. */
const MAX_RETRY_THREADS = 256;
/** Each costs every redaction pass; past this the longest ended leaves. */
const MAX_ENDED_VALUES = 128;
const LOOKUP_TIMEOUT_MS = 60_000;
const SWEEP_INTERVAL_MS = 1_000;
const LIFETIME_MS: Readonly<Partial<Record<ThreadSecretLifetime, number>>> = {
  "1-hour": 60 * 60_000,
  "24-hours": 24 * 60 * 60_000,
};

const NOTES = {
  declined: "The person declined. Do not ask again, here or in chat: say what is blocked and stop.",
  cancelled:
    "The card closed before an answer. Ask again with a new clientRequestId only if you still need the secret.",
  closedByMessage:
    "A message was sent in this thread instead of an answer. It reaches you in this turn or as the next one. Read it before you ask again, and ask with a new clientRequestId.",
} as const;

const REFUSAL_NOTES: Readonly<Record<ThreadSecretFailure, string>> = {
  declined: NOTES.declined,
  expired: "This secret's time is up. Ask again if you still need it.",
  revoked: "The person ended this secret. Do not ask again unless they say so.",
  locked: "The person's password manager is locked.",
  missing: "The person's password manager has no such item.",
  unavailable: "Octant cannot hold a secret for this thread right now.",
  "not-linked": "No password manager is linked on this computer.",
  "invalid-reference": "That reference does not name one secret.",
  "refused-by-strict": "Strict does not allow this here.",
  "lifetime-not-offered": "That lifetime is not offered for this secret.",
  "unsupported-mode": "This thread cannot run commands, so it cannot use secrets.",
  "other-purpose": "That secret was asked for another use. Ask for it again.",
  "origin-mismatch": "That secret is bound to another site. Ask for it for this site.",
};

/** What a request asks for: a handle when it names a purpose, environment when it names nothing. */
const requestedDelivery = (input: ThreadSecretRequestInput): ThreadSecretRequestedDelivery =>
  input.delivery ?? (input.purpose === undefined ? "environment" : "handle");

const refusal = (failure: ThreadSecretFailure): ThreadSecretRequestResult => ({
  status: "refused",
  failure,
  note: REFUSAL_NOTES[failure],
});

/**
 * The secrets a person gave a thread: the cards that ask for them, and what
 * was granted until it ends.
 *
 * A card is visible to the window whose turn raised it and waits with no
 * expiry until it is answered, its turn stops, its thread is archived, its
 * window goes or the host stops. A granted value stays in this process and,
 * where a file was granted, in that file. Nothing is usable before the journal
 * has recorded it. An ended value is kept only to redact it, and only until the
 * host stops.
 */
export class ThreadSecretService {
  readonly #options: ThreadSecretServiceOptions;
  readonly #pending = new Map<string, PendingRequest>();
  /** How the turn's last cards ended, so each can say so until its turn does. */
  readonly #answered: Array<{
    readonly caller: ThreadSecretCaller;
    readonly card: ThreadSecretRequestCard;
  }> = [];
  readonly #active = new Map<string, ActiveSecret>();
  /** Handle to secret id, oldest first. */
  readonly #handles = new Map<string, string>();
  readonly #consumers = new Map<string, ThreadSecretConsumer>();
  /** Retry key to its one answer, per thread. */
  readonly #answers = new Map<string, Map<string, RetriedAnswer>>();
  readonly #leases = new Set<Lease>();
  /** One-command secrets a command is being prepared with. */
  readonly #claimed = new Set<string>();
  /**
   * What stops redacting each ended value, oldest first. A token usually works
   * after its secret ends, and the agent may still have it in its context, so
   * the value stays redacted until the host stops (maintainer decision,
   * 2026-11-24). Only this redaction still has it.
   */
  readonly #ended: Array<() => void> = [];
  readonly #lastLifetimes = new Map<string, ThreadSecretLifetime>();
  /** Files whose removal failed, tried again until they are gone. */
  readonly #leftover = new Map<string, { readonly threadId: string; readonly name: string }>();
  readonly #timer: ReturnType<typeof setInterval>;
  #closed = false;
  /** No file is written while an earlier host's may still be there. */
  #swept = false;

  constructor(options: ThreadSecretServiceOptions) {
    this.#options = options;
    // An earlier host's values died with it; its files and its open records did not.
    this.#clearEarlierFiles();
    this.#attempt(() => {
      const { open, lastLifetimes } = options.journal.history();
      for (const [name, lifetime] of lastLifetimes) this.#lastLifetimes.set(name, lifetime);
      for (const record of open)
        this.#attempt(() =>
          options.journal.record(record.threadId, [
            { name: "thread-secret.revoked", ...commonOf(record), cause: "host-stopped" },
          ]),
        );
    });
    this.#timer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this.#timer.unref();
  }

  /** The agent's `request-secret`. Resolves when the person answers or the wait ends. */
  request(
    caller: ThreadSecretCaller,
    input: ThreadSecretRequestInput,
    signal?: AbortSignal,
  ): Promise<ThreadSecretRequestResult> {
    this.sweep();
    const refused = this.#refusesCaller(caller);
    if (refused !== undefined) return Promise.resolve(refused);
    if (input.clientRequestId === undefined) return this.#ask(caller, input, signal);
    const answers = this.#answers.get(caller.threadId) ?? new Map<string, RetriedAnswer>();
    this.#answers.delete(caller.threadId);
    this.#answers.set(caller.threadId, answers);
    const key = input.clientRequestId;
    const asked = JSON.stringify(input);
    const earlier = answers.get(key);
    if (earlier !== undefined) return this.#replay(earlier, asked);
    this.#dropOldAnswers(answers);
    const answer = this.#ask(caller, input, signal);
    const kept: RetriedAnswer = { asked, answer, secretIds: undefined, settled: false };
    answers.set(key, kept);
    answer.then(
      (result) => {
        kept.settled = true;
        if (result.status !== "saved") return;
        kept.secretIds = deliveriesOf(input).map(
          ({ secretName }) => this.#named(caller.threadId, secretName)?.id ?? "",
        );
      },
      // A call the journal refused gave no answer to keep.
      () => answers.delete(key),
    );
    return answer;
  }

  /** The person's answer to a card, from the window that raised it or another place they are. */
  async answer(
    scopeId: string,
    threadId: string,
    answer: ThreadSecretAnswer,
    from: ThreadSecretReader,
  ): Promise<ThreadSecretCommandResult> {
    this.sweep();
    const pending = this.#pending.get(answer.id);
    if (
      pending === undefined ||
      !this.#answerableBy(pending.caller, scopeId, from) ||
      cardThreadOf(pending.caller) !== threadId ||
      pending.state !== "pending"
    )
      return { status: "gone" };
    if (answer.action === "decline") {
      pending.settle({ status: "declined", note: NOTES.declined });
      return { status: "accepted" };
    }
    // Claimed before anything is awaited, so one answer acts on a card.
    pending.state = "saving";
    pending.failure = undefined;
    this.#changed();
    const permitted = () =>
      from.current?.() !== false && this.#answerableBy(pending.caller, scopeId, from);
    const result = await this.#save(pending, answer, from, permitted).catch(
      (): ThreadSecretFailure => "unavailable",
    );
    // The turn, thread or window may have ended while an item was read.
    if (this.#pending.get(answer.id) !== pending) return { status: "gone" };
    if (typeof result === "string") {
      // The card stays open: a locked store can be unlocked, a value retyped.
      pending.state = "pending";
      const stands = permitted();
      if (stands) pending.failure = result;
      this.#changed();
      return stands ? { status: "refused", failure: result } : { status: "gone" };
    }
    pending.settle(result);
    return { status: "accepted" };
  }

  /**
   * What a window or device may see of a thread: the cards it may answer, and
   * every active secret, which the person ends from wherever they are.
   */
  view(
    scopeId: string,
    threadId: string,
    from: ThreadSecretReader = { paired: false },
  ): ThreadSecretsView {
    this.sweep();
    const own = (caller: ThreadSecretCaller) =>
      cardThreadOf(caller) === threadId && this.#answerableBy(caller, scopeId, from);
    const shown = (card: ThreadSecretRequestCard) => (from.paired ? withoutStore(card) : card);
    return {
      requests: [
        ...this.#answered.filter(({ caller }) => own(caller)).map(({ card }) => shown(card)),
        ...[...this.#pending.values()]
          .filter(({ caller }) => own(caller))
          .map((pending) => ({
            ...shown(pending.card),
            state: pending.state,
            ...(pending.failure === undefined ? {} : { failure: pending.failure }),
          })),
      ],
      active: this.active(threadId),
    };
  }

  /** The cards waiting on this reader, for the list of everything that waits. */
  waiting(scopeId: string, from: ThreadSecretReader): ReadonlyArray<WaitingThreadSecret> {
    this.sweep();
    return [...this.#pending.values()]
      .filter(
        ({ caller, state }) => state === "pending" && this.#answerableBy(caller, scopeId, from),
      )
      .map(({ caller, card, requestedAt }) => ({
        askId: card.id,
        threadId: cardThreadOf(caller),
        kind: card.kind,
        label: card.label,
        reason: card.reason,
        requestedAt: new Date(requestedAt).toISOString(),
      }));
  }

  /**
   * The window or device that raised a card answers it. Another place does
   * only while the thread still stands and its host admits it there.
   */
  #answerableBy(caller: ThreadSecretCaller, scopeId: string, from: ThreadSecretReader): boolean {
    if (caller.windowId === scopeId) return true;
    const mode = this.#authority(caller)?.mode;
    return (
      (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout) &&
      this.#options.mayAnswer?.(
        { scopeId, paired: from.paired },
        { windowId: caller.windowId, threadId: cardThreadOf(caller), mode },
      ) === true
    );
  }

  active(threadId?: string): ReadonlyArray<ActiveThreadSecret> {
    const now = this.#options.now();
    return [...this.#active.values()]
      .filter(
        (secret) =>
          threadId === undefined ||
          secret.threadId === threadId ||
          secret.cardThreadId === threadId,
      )
      .map((secret) => ({
        id: secret.id,
        threadId: secret.threadId,
        name: secret.secretName,
        label: secret.label,
        kind: secret.kind,
        source: secret.source,
        lifetime: secret.lifetime,
        delivery: secret.delivery,
        ...(secret.endsAt === undefined
          ? {}
          : { remainingMs: Math.max(0, Math.round(secret.endsAt - now)) }),
      }));
  }

  /** Whether a path is the file of a secret this thread holds. */
  ownsFile(threadId: string, path: string): boolean {
    return [...this.#active.values()].some(
      (secret) => secret.threadId === threadId && secret.path === path,
    );
  }

  /**
   * Names in the linked store, while a card this window may answer waits for a
   * 1Password answer: nothing else has a reason to see them.
   */
  async browse(
    windowId: string,
    threadId: string,
    requestId: string,
    step: SecretStoreBrowseStep,
  ): Promise<SecretStoreBrowseResult> {
    this.sweep();
    const waiting = (): PendingRequest | undefined => {
      const pending = this.#pending.get(requestId);
      return pending !== undefined &&
        pending.state === "pending" &&
        this.#answerableBy(pending.caller, windowId, { paired: false }) &&
        cardThreadOf(pending.caller) === threadId &&
        pending.card.sources.includes("onepassword") &&
        this.#authority(pending.caller) !== undefined
        ? pending
        : undefined;
    };
    const pending = waiting();
    if (pending === undefined) return { status: "unavailable" };
    if (this.#options.browse === undefined) return { status: "not-linked" };
    const result = await this.#options
      .browse(
        step,
        AbortSignal.any([pending.lookup.signal, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)]),
      )
      .catch(() => ({ status: "unavailable" as const }));
    return waiting() === pending ? result : { status: "unavailable" };
  }

  /** Everything the person may end: the newest active secrets and all that is remembered. */
  hostView(): ThreadSecretsHostView {
    this.sweep();
    const titles = new Map(
      [...this.#active.values()].map((secret) => [
        secret.id,
        this.#options.threadTitle?.(secret.threadId) ??
          this.#options.threadTitle?.(secret.cardThreadId),
      ]),
    );
    return {
      active: this.active()
        .slice(-MAX_THREAD_SECRETS_LISTED)
        .map((secret) => {
          const threadTitle = titles.get(secret.id);
          return { ...secret, ...(threadTitle === undefined ? {} : { threadTitle }) };
        }),
      remembered: this.#options.remembered?.list() ?? [],
    };
  }

  /** Removes a remembered secret; a thread it was given to keeps it for its own time. */
  async forget(id: string): Promise<ThreadSecretCommandResult> {
    const { remembered } = this.#options;
    if (remembered === undefined || !remembered.list().some((entry) => entry.id === id))
      return { status: "gone" };
    return (await remembered.forget(id))
      ? { status: "accepted" }
      : { status: "refused", failure: "unavailable" };
  }

  revoke(threadId: string, secretId: string): ThreadSecretCommandResult {
    const secret = this.#active.get(secretId);
    if (secret === undefined || (secret.threadId !== threadId && secret.cardThreadId !== threadId))
      return { status: "gone" };
    this.#end([secret], "person");
    return { status: "accepted" };
  }

  /**
   * Whether anything on this host can use a handle given for this purpose, or
   * for none. Each consumer takes only handles of its own purpose.
   */
  hasConsumer(purpose?: ThreadSecretPurpose): boolean {
    return [...this.#consumers.values()].some((consumer) => consumer.purpose === purpose);
  }

  /**
   * Admits a host tool or a plugin's operation as a redeemer of handles. The
   * agent's shell is never one, so a handle in a command is worth nothing.
   */
  registerConsumer(consumer: ThreadSecretConsumer): () => void {
    if (this.#consumers.has(consumer.id)) throw new Error("That consumer is already registered.");
    this.#consumers.set(consumer.id, consumer);
    return () => {
      if (this.#consumers.get(consumer.id) === consumer) this.#consumers.delete(consumer.id);
    };
  }

  /**
   * Checks whether a handle can be redeemed now and returns its label,
   * without spending the handle or reading its value.
   */
  inspectHandle(input: {
    readonly consumerId: string;
    readonly caller: ThreadSecretCaller;
    readonly handle: string;
    readonly origin?: string | undefined;
    readonly signal: AbortSignal;
  }):
    | { readonly status: "available"; readonly label: string; readonly secret: boolean }
    | { readonly status: "refused"; readonly failure: ThreadSecretFailure } {
    this.sweep();
    const consumer = this.#consumers.get(input.consumerId);
    if (consumer === undefined) return { status: "refused", failure: "unavailable" };
    const secretId = this.#handles.get(input.handle);
    const secret = secretId === undefined ? undefined : this.#active.get(secretId);
    if (secret === undefined || secret.threadId !== input.caller.threadId)
      return { status: "refused", failure: "expired" };
    // Both ways: a value given for a purpose goes only to its consumer, and a
    // purpose-bound consumer takes only a value given for it.
    if (secret.purpose !== consumer.purpose) return { status: "refused", failure: "other-purpose" };
    if (secret.targetOrigin !== undefined && input.origin !== secret.targetOrigin)
      return { status: "refused", failure: "origin-mismatch" };
    const refused = this.#refusesUse(input.caller, secret, input.signal);
    if (refused !== undefined) return { status: "refused", failure: refused };
    return { status: "available", label: secret.label, secret: secret.secret };
  }

  /** Hands a handle's value to its consumer, once. */
  async redeem(input: {
    readonly consumerId: string;
    readonly caller: ThreadSecretCaller;
    readonly handle: string;
    readonly origin?: string | undefined;
    readonly signal: AbortSignal;
  }): Promise<ThreadSecretRedemption> {
    const { caller } = input;
    this.sweep();
    const consumer = this.#consumers.get(input.consumerId);
    if (consumer === undefined) return { status: "refused", failure: "unavailable" };
    const secretId = this.#handles.get(input.handle);
    const secret = secretId === undefined ? undefined : this.#active.get(secretId);
    if (secret === undefined || secret.threadId !== caller.threadId)
      return { status: "refused", failure: "expired" };
    // Both ways: a value given for a purpose goes only to its consumer, and a
    // purpose-bound consumer takes only a value given for it.
    if (secret.purpose !== consumer.purpose) return { status: "refused", failure: "other-purpose" };
    if (secret.targetOrigin !== undefined && input.origin !== secret.targetOrigin)
      return { status: "refused", failure: "origin-mismatch" };
    const before = this.#refusesUse(caller, secret, input.signal);
    if (before !== undefined) return { status: "refused", failure: before };
    // Spent before the value is read: two redeemers never both get it.
    this.#handles.delete(input.handle);
    const value = await this.#currentValue(secret, input.signal);
    if (typeof value !== "string") return { status: "refused", failure: value.failure };
    // Everything that admitted the use may have ended while the item was read.
    this.sweep();
    const current = this.#active.get(secret.id);
    if (current === undefined) return { status: "refused", failure: "revoked" };
    if (this.#consumers.get(input.consumerId) !== consumer)
      return { status: "refused", failure: "unavailable" };
    if (current.targetOrigin !== undefined && input.origin !== current.targetOrigin)
      return { status: "refused", failure: "origin-mismatch" };
    const after = this.#refusesUse(caller, current, input.signal);
    if (after !== undefined) return { status: "refused", failure: after };
    const done = this.#use(caller, [{ secret: current, value }], "handle");
    return done === undefined
      ? { status: "refused", failure: "unavailable" }
      : { status: "redeemed", label: secret.label, value, secret: current.secret, done };
  }

  /** Why the thread's commands may not be given these secrets now, before anyone is asked. */
  refusesLoan(
    caller: ThreadSecretCaller,
    names: ReadonlyArray<string>,
    signal: AbortSignal,
  ): ThreadSecretFailure | undefined {
    this.sweep();
    for (const name of names) {
      const found = this.#lendable(caller, name, signal);
      if (typeof found === "string") return found;
    }
    return undefined;
  }

  /**
   * Gives one command its secrets, as variables. Only a secret the person
   * granted to commands is lent: one granted as a handle stays a handle.
   */
  async lend(input: {
    readonly caller: ThreadSecretCaller;
    readonly names: ReadonlyArray<string>;
    readonly signal: AbortSignal;
  }): Promise<ThreadSecretLoan> {
    const { caller } = input;
    this.sweep();
    const claimed: string[] = [];
    const leases: Lease[] = [];
    let endUse: (() => void) | undefined;
    const done = () => {
      for (const id of claimed.splice(0)) this.#claimed.delete(id);
      for (const lease of leases.splice(0)) this.#endLease(lease);
      endUse?.();
    };
    const refuse = (failure: ThreadSecretFailure): ThreadSecretLoan => {
      done();
      return { status: "refused", failure };
    };
    const wanted: ActiveSecret[] = [];
    for (const name of input.names) {
      const found = this.#lendable(caller, name, input.signal);
      if (typeof found === "string") return refuse(found);
      // One command's secret goes to one command, however many are prepared at once.
      if (found.lifetime === "this-command") {
        this.#claimed.add(found.id);
        claimed.push(found.id);
      }
      wanted.push(found);
    }
    const uses: Use[] = [];
    for (const secret of wanted) {
      const value = await this.#currentValue(secret, input.signal);
      if (typeof value !== "string") return refuse(value.failure);
      uses.push({ secret, value });
    }
    this.sweep();
    for (const { secret } of uses) {
      const refused = this.#refusesLent(caller, secret, input.signal);
      if (refused !== undefined) return refuse(refused);
    }
    try {
      for (const { value } of uses) {
        const lease: Lease = {
          threadId: caller.threadId,
          turnId: caller.turnId,
          release: this.#options.hold(value),
        };
        leases.push(lease);
        this.#leases.add(lease);
      }
    } catch {
      return refuse("unavailable");
    }
    let started = false;
    return {
      status: "lent",
      environment: Object.fromEntries(
        uses.map(({ secret, value }) => [secret.environmentName, value]),
      ),
      start: () => {
        if (started || leases.length === 0) return false;
        this.sweep();
        const current: Use[] = [];
        for (const { secret, value } of uses) {
          const now = this.#active.get(secret.id);
          if (now === undefined || this.#refusesLent(caller, now, input.signal) !== undefined)
            return false;
          current.push({ secret: now, value });
        }
        endUse = this.#use(caller, current, "command");
        started = endUse !== undefined;
        return started;
      },
      done,
    };
  }

  /** Ends what the turn alone was given, and the cards it left open. */
  turnEnded(threadId: string, turnId: string): void {
    for (const pending of this.#pending.values())
      if (pending.caller.threadId === threadId && pending.caller.turnId === turnId)
        this.#cancel(pending);
    this.#end(
      [...this.#active.values()].filter(
        (secret) =>
          secret.threadId === threadId &&
          secret.turnId === turnId &&
          (secret.lifetime === "this-turn" || secret.lifetime === "this-command"),
      ),
      "turn-ended",
    );
    this.#endLeases((lease) => lease.threadId === threadId && lease.turnId === turnId);
    this.#dropAnswered((caller) => caller.threadId === threadId && caller.turnId === turnId);
  }

  /**
   * Someone who may answer the thread's asks sent a message now instead of an
   * answer. A card already saving its answer finishes; what was typed into a
   * closed card is not kept, and the message is never read for a value.
   */
  closedByMessage(threadId: string): void {
    for (const pending of this.#pending.values()) {
      if (pending.caller.threadId !== threadId || pending.state !== "pending") continue;
      // Settling keeps only saved and declined cards; a closed one shows until its turn ends too.
      this.#keepAnswered(pending.caller, { ...pending.card, state: "cancelled" });
      pending.settle({ status: "cancelled", note: NOTES.closedByMessage });
    }
  }

  /** The thread was archived or deleted, or a child run ended. */
  withdrawThread(threadId: string, cause: EndCause = "thread-archived"): void {
    for (const pending of this.#pending.values())
      if (pending.caller.threadId === threadId || cardThreadOf(pending.caller) === threadId)
        this.#cancel(pending);
    this.#end(
      [...this.#active.values()].filter((secret) => secret.threadId === threadId),
      cause,
    );
    this.#endLeases((lease) => lease.threadId === threadId);
    this.#dropAnswered(
      (caller) => caller.threadId === threadId || cardThreadOf(caller) === threadId,
    );
    this.#answers.delete(threadId);
  }

  revokeWindow(windowId: string): void {
    this.#dropAnswered((caller) => caller.windowId === windowId);
    for (const pending of this.#pending.values())
      if (pending.caller.windowId === windowId) this.#cancel(pending);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#timer);
    for (const pending of this.#pending.values()) this.#cancel(pending);
    this.#end([...this.#active.values()], "host-stopped");
    this.#endLeases(() => true);
    for (const release of this.#ended.splice(0)) this.#attempt(release);
    this.#attempt(() => this.#options.files?.sweep());
    this.#answers.clear();
    this.#handles.clear();
  }

  /** Ends what has run out of time, and whatever could not be removed before. */
  sweep(): void {
    const now = this.#options.now();
    this.#end(
      [...this.#active.values()].filter(
        (secret) => secret.endsAt !== undefined && now >= secret.endsAt,
      ),
      "expired",
    );
    for (const pending of this.#pending.values())
      if (pending.state === "pending" && this.#authority(pending.caller) === undefined)
        this.#cancel(pending);
    this.#clearEarlierFiles();
    for (const [key, file] of this.#leftover)
      if (this.#attempt(() => this.#options.files?.remove(file.threadId, file.name)))
        this.#leftover.delete(key);
  }

  #refusesCaller(caller: ThreadSecretCaller): ThreadSecretRequestResult | undefined {
    if (this.#closed || caller.signal.aborted)
      return { status: "cancelled", note: NOTES.cancelled };
    const authority = this.#authority(caller);
    if (authority === undefined) return refusal("unavailable");
    if (authority.mode === THREAD_ROUTE.text) return refusal("unsupported-mode");
    return undefined;
  }

  #ask(
    caller: ThreadSecretCaller,
    input: ThreadSecretRequestInput,
    signal: AbortSignal | undefined,
  ): Promise<ThreadSecretRequestResult> {
    // A value asked for a purpose is only ever a handle, so the card that says
    // what it is for is true; a caller that skipped the contract is refused.
    if (input.purpose !== undefined && input.delivery !== undefined && input.delivery !== "handle")
      return Promise.resolve(refusal("unavailable"));
    let targetOrigin: string | undefined;
    if (input.purpose === "browser-type-secret") {
      const pageOrigin = caller.browserOrigin?.();
      const urlOrigin = input.url === undefined ? undefined : new URL(input.url).origin;
      if (pageOrigin !== undefined && urlOrigin !== undefined && pageOrigin !== urlOrigin) {
        return Promise.resolve({
          status: "refused",
          failure: "origin-mismatch",
          note: `That url is on ${urlOrigin}, while the open Browser page is on ${pageOrigin}. Navigate to the site first or pass the matching url.`,
        });
      }
      targetOrigin = pageOrigin ?? urlOrigin;
      if (targetOrigin === undefined) {
        return Promise.resolve({
          status: "refused",
          failure: "unavailable",
          note: "Open the sign-in page in the Browser or pass its url before requesting a browser-type-secret handle.",
        });
      }
    }
    const again = this.#stillGranted(caller, input, targetOrigin);
    if (again !== undefined) return Promise.resolve(again);
    const authority = this.#authority(caller);
    if (authority === undefined) return Promise.resolve(refusal("unavailable"));
    const requested = requestedDelivery(input);
    const cardDelivery: ThreadSecretRequestedDelivery =
      requested === "file" && input.kind === "account-password" && caller.hasRunWithSecret !== false
        ? "environment"
        : requested;
    const names = deliveriesOf(input);
    const offer = resolveThreadSecretOffer({
      ...authority,
      kind: input.kind,
      delivery: cardDelivery,
      lastLifetime: this.#lastLifetimes.get(
        lifetimeKey(input.kind, names[0]?.secretName ?? input.name),
      ),
    });
    if (offer.status !== "offered") return Promise.resolve(refusal(offer.status));
    const waiting = [...this.#pending.values()];
    if (
      waiting.length >= MAX_PENDING_REQUESTS ||
      waiting.filter((pending) => pending.caller.threadId === caller.threadId).length >=
        MAX_PENDING_PER_THREAD
    )
      return Promise.resolve(refusal("unavailable"));
    const remembers = this.#options.remembered !== undefined;
    // An account's own password is never one Octant keeps, so never one it offers.
    const remembered =
      input.kind === "account-password"
        ? []
        : (this.#options.remembered?.list(names.map(({ secretName }) => secretName)) ?? []).slice(
            -MAX_REMEMBERED_SHOWN,
          );
    const id = this.#options.uuid();
    const fallbackLifetime =
      authority.strict || cardDelivery === "handle" || input.kind === "account-password"
        ? "this-turn"
        : "24-hours";
    const card: ThreadSecretRequestCard = {
      id,
      threadId: cardThreadOf(caller),
      name: input.name,
      label: input.label,
      kind: input.kind,
      reason: formatCardReason(caller.cardReasonPrefix, input.reason),
      // As the browser will open it: a look-alike host shows in its encoded form.
      ...(input.url === undefined ? {} : { url: new URL(input.url).href }),
      delivery: cardDelivery,
      ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
      ...(targetOrigin === undefined ? {} : { targetOrigin }),
      fields:
        input.fields === undefined
          ? [
              {
                name: input.name,
                label: input.label,
                ...(input.placeholder === undefined ? {} : { placeholder: input.placeholder }),
                secret: true,
              },
            ]
          : input.fields.map((field) => ({
              name: field.name,
              label: field.label,
              ...(field.placeholder === undefined ? {} : { placeholder: field.placeholder }),
              // The agent does not decide that a computer's password is shown.
              secret: input.kind === "account-password" || (field.secret ?? true),
            })),
      lifetimes: remembers
        ? offer.lifetimes
        : offer.lifetimes.filter((lifetime) => lifetime !== "remember"),
      defaultLifetime:
        offer.defaultLifetime === "remember" && !remembers
          ? fallbackLifetime
          : offer.defaultLifetime,
      sources: [
        "pasted",
        ...(this.#options.readReference === undefined ? [] : ["onepassword" as const]),
        ...(remembered.length === 0 ? [] : ["remembered" as const]),
      ],
      remembered,
      state: "pending",
    };
    return whileAwaitingToolApproval(
      (answered) =>
        new Promise((resolve) => {
          const stop = () => this.#cancel(pending);
          let settled = false;
          const pending: PendingRequest = {
            requestedAt: this.#options.now(),
            caller,
            input,
            card,
            answered,
            lookup: new AbortController(),
            state: "pending",
            failure: undefined,
            settle: (result) => {
              if (settled) return;
              settled = true;
              caller.signal.removeEventListener("abort", stop);
              signal?.removeEventListener("abort", stop);
              pending.lookup.abort();
              this.#pending.delete(id);
              if (result.status === "saved" || result.status === "declined")
                this.#keepAnswered(caller, { ...card, state: result.status });
              this.#changed();
              resolve(result);
            },
          };
          this.#pending.set(id, pending);
          caller.signal.addEventListener("abort", stop, { once: true });
          signal?.addEventListener("abort", stop, { once: true });
          this.#changed();
          this.#attempt(() =>
            this.#options.onAsked?.(
              { threadId: cardThreadOf(caller), askId: id },
              () => this.#pending.get(id) === pending,
            ),
          );
          if (caller.signal.aborted || signal?.aborted === true) stop();
        }),
    );
  }

  /**
   * The answer to asking again for what the thread already holds: the same
   * file, or a fresh handle per field, with no new card. The person chose the
   * lifetime this stays inside. Delivery never widens: a secret granted as a
   * handle only needs a card before a command may read it.
   */
  #stillGranted(
    caller: ThreadSecretCaller,
    input: ThreadSecretRequestInput,
    targetOrigin: string | undefined,
  ): ThreadSecretRequestResult | undefined {
    const authority = this.#authority(caller);
    if (authority === undefined) return undefined;
    const requested = requestedDelivery(input);
    const secrets: ActiveSecret[] = [];
    for (const { secretName, field } of deliveriesOf(input)) {
      const secret = this.#named(caller.threadId, secretName);
      if (
        secret === undefined ||
        secret.kind !== input.kind ||
        secret.field !== field ||
        secret.requestName !== input.name ||
        // A value given for another purpose, or another site, is asked for again on a card.
        secret.purpose !== input.purpose ||
        secret.targetOrigin !== targetOrigin ||
        // Below Full access (and under Strict), new outside content since grant opens a card.
        this.#taintedSinceGrant(authority, secret) ||
        // One command's secret is spent on that command, and one turn's on that turn.
        secret.lifetime === "this-command" ||
        (secret.lifetime === "this-turn" && secret.turnId !== caller.turnId) ||
        decideThreadSecretLifetime({ ...authority, kind: secret.kind }, secret.lifetime).status !==
          "allowed"
      )
        return undefined;
      if (requested === "environment") {
        if (secret.delivery === "handle") return undefined;
      } else if (requested === "file") {
        if (secret.delivery === "handle") return undefined;
        // Strict or a sandbox turned on since: its commands cannot read the file.
        if (
          secret.delivery === "file-and-environment" &&
          (authority.strict || authority.commandsConfined)
        )
          return undefined;
        // Upgrading an environment-only grant to a file on disk requires a fresh card.
        if (
          secret.delivery === "environment" &&
          resolveThreadSecretDelivery({
            requested: "file",
            lifetime: secret.lifetime,
            strict: authority.strict,
            commandsConfined: authority.commandsConfined,
            freshEachUse: false,
            kind: secret.kind,
            hasRunWithSecret: caller.hasRunWithSecret,
          }) === "file-and-environment"
        )
          return undefined;
      }
      secrets.push(secret);
    }
    const delivery = secrets[0]?.delivery;
    if (delivery === undefined || secrets.some((secret) => secret.delivery !== delivery))
      return undefined;
    const returnedDelivery: ThreadSecretDelivery =
      requested === "handle"
        ? "handle"
        : requested === "environment"
          ? delivery === "each-use"
            ? "each-use"
            : "environment"
          : delivery;
    return this.#savedResult(input, secrets, returnedDelivery);
  }

  async #save(
    pending: PendingRequest,
    answer: Extract<ThreadSecretAnswer, { readonly action: "save" }>,
    from: ThreadSecretReader,
    permitted: () => boolean,
  ): Promise<ThreadSecretFailure | ThreadSecretRequestResult> {
    const { card, caller, input } = pending;
    if (
      answer.fields.length !== card.fields.length ||
      card.fields.some((field) => !answer.fields.some((entry) => entry.name === field.name))
    )
      return "unavailable";
    const answered = new Map<string, AnsweredField>();
    for (const entry of answer.fields) {
      const read = await this.#answeredField(pending, entry, from);
      if ("failure" in read) return read.failure;
      answered.set(entry.name, read);
    }
    if (this.#pending.get(card.id) !== pending) return "revoked";
    if (!permitted()) return "unavailable";
    // Read after every await: a card drawn before Strict came on grants nothing
    // Strict refuses.
    const authority = this.#authority(caller);
    if (authority === undefined || authority.mode === THREAD_ROUTE.text) return "unavailable";
    const lifetime = decideThreadSecretLifetime(
      { ...authority, kind: input.kind },
      answer.lifetime,
    );
    if (lifetime.status === "refused") return lifetime.failure;
    if (!card.lifetimes.includes(answer.lifetime)) return "lifetime-not-offered";
    // The tool call is back on record before it has any effect.
    pending.answered();
    if (answer.lifetime !== "remember")
      return this.#grant(pending, answered, answer.lifetime, authority, authority.mode, from.actor);
    const kept = await this.#remember(pending, answered);
    if (kept === undefined) return "unavailable";
    // Kept while the thread, window or Strict could change; granted only if they did not.
    const still = this.#authority(caller);
    const decision =
      still === undefined
        ? undefined
        : decideThreadSecretLifetime({ ...still, kind: input.kind }, answer.lifetime);
    if (
      this.#pending.get(card.id) !== pending ||
      !permitted() ||
      still === undefined ||
      still.mode === THREAD_ROUTE.text ||
      decision?.status !== "allowed"
    ) {
      await this.#forgetAll(kept);
      return decision?.status === "refused" ? decision.failure : "unavailable";
    }
    const result = this.#grant(pending, answered, answer.lifetime, still, still.mode, from.actor);
    if (typeof result === "string") await this.#forgetAll(kept);
    else
      for (const [secretName, id] of kept)
        await this.#options.remembered?.forgetEarlier(secretName, id);
    return result;
  }

  /** Every field kept, by name, or none. One that came from memory is there already. */
  async #remember(
    pending: PendingRequest,
    answered: ReadonlyMap<string, AnsweredField>,
  ): Promise<ReadonlyMap<string, string> | undefined> {
    const { remembered } = this.#options;
    if (remembered === undefined) return undefined;
    const kept = new Map<string, string>();
    for (const { field, secretName } of deliveriesOf(pending.input)) {
      const value = answered.get(field);
      if (value === undefined || value.source === "remembered") continue;
      const id = await remembered.remember(
        secretName,
        value.reference === undefined
          ? { kind: "value", value: value.value }
          : { kind: "reference", reference: value.reference },
      );
      if (id === undefined) {
        await this.#forgetAll(kept);
        return undefined;
      }
      kept.set(secretName, id);
    }
    return kept;
  }

  async #forgetAll(kept: ReadonlyMap<string, string>): Promise<void> {
    for (const id of kept.values()) await this.#options.remembered?.forget(id);
  }

  async #answeredField(
    pending: PendingRequest,
    entry: ThreadSecretAnswerField,
    from: ThreadSecretReader,
  ): Promise<AnsweredField | { readonly failure: ThreadSecretFailure }> {
    switch (entry.source) {
      case "pasted":
        // Blank is no answer; anything else is kept exactly as typed.
        return entry.value.trim() === ""
          ? { failure: "missing" }
          : { value: entry.value, source: "pasted", reference: undefined, eachUse: false };
      case "onepassword": {
        // The store belongs to the person at this computer.
        if (from.paired) return { failure: "not-linked" };
        const reference = { store: entry.store, reference: entry.reference };
        const read = await this.#read(reference, pending.lookup.signal);
        // One-time codes rotate every 30s, so an `?attribute=otp` reference
        // always reads fresh on each redemption and never caches a stale code.
        const eachUse = entry.freshEachUse || isOnePasswordOtpReference(entry.reference);
        return typeof read === "string"
          ? { value: read, source: "onepassword", reference, eachUse }
          : read;
      }
      case "remembered": {
        // Only one this card offered: for this name, and never an account's password.
        const secretName = deliveriesOf(pending.input).find(
          ({ field }) => field === entry.name,
        )?.secretName;
        const { remembered } = this.#options;
        if (
          remembered === undefined ||
          secretName === undefined ||
          !pending.card.remembered.some(({ id }) => id === entry.rememberedId)
        )
          return { failure: "missing" };
        const found = await remembered.resolve(entry.rememberedId, secretName);
        if (found === undefined) return { failure: "missing" };
        if (found.kind === "value")
          return { value: found.value, source: "remembered", reference: undefined, eachUse: false };
        if (from.paired) return { failure: "not-linked" };
        const read = await this.#read(found.reference, pending.lookup.signal);
        return typeof read === "string"
          ? {
              value: read,
              source: "remembered",
              reference: found.reference,
              eachUse: isOnePasswordOtpReference(found.reference.reference),
            }
          : read;
      }
    }
  }

  async #read(
    reference: Reference,
    signal: AbortSignal,
  ): Promise<string | { readonly failure: ThreadSecretFailure }> {
    if (this.#options.readReference === undefined) return { failure: "not-linked" };
    const read = await this.#options
      .readReference(reference, AbortSignal.any([signal, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)]))
      .catch(() => ({ status: "unavailable" as const }));
    if (read.status !== "read") {
      switch (read.status) {
        case "locked":
        case "missing":
        case "not-linked":
        case "invalid-reference":
        case "unavailable":
          return { failure: read.status };
        default:
          return { failure: "unavailable" };
      }
    }
    return read.value.trim() === "" || read.value.includes("\u0000")
      ? { failure: "invalid-reference" }
      : read.value;
  }

  /**
   * Grants every field or none. The values are redacted first, then written
   * under a name nothing knows, then recorded, then put in place: a journal
   * that refuses leaves nothing behind, and a file that cannot be put in place
   * is recorded as ended.
   */
  #grant(
    pending: PendingRequest,
    answered: ReadonlyMap<string, AnsweredField>,
    lifetime: ThreadSecretLifetime,
    authority: ThreadSecretAuthority,
    mode: FolderBoundRoute,
    actor: EventActor | undefined,
  ): ThreadSecretFailure | ThreadSecretRequestResult {
    const { input, caller, card } = pending;
    const wanted = resolveThreadSecretDelivery({
      requested: card.delivery,
      lifetime,
      strict: authority.strict,
      commandsConfined: authority.commandsConfined,
      // A file is a copy. One field read at each use keeps the request from having any.
      freshEachUse: [...answered.values()].some((field) => field.eachUse),
      kind: input.kind,
      hasRunWithSecret: caller.hasRunWithSecret,
    });
    const files =
      wanted === "file-and-environment" && this.#swept ? this.#options.files : undefined;
    const delivery =
      wanted === "file-and-environment" && files === undefined ? "environment" : wanted;
    const prepared: PreparedThreadSecretFile[] = [];
    const secrets: ActiveSecret[] = [];
    const undo = () => {
      for (const file of [...prepared].reverse()) this.#attempt(() => file.discard());
      for (const secret of secrets) this.#attempt(() => secret.release?.());
    };
    const replaced: ActiveSecret[] = [];
    try {
      for (const { field, secretName, environmentName } of deliveriesOf(input)) {
        const value = answered.get(field);
        const shown = card.fields.find((entry) => entry.name === field);
        if (value === undefined || shown === undefined) {
          undo();
          return "unavailable";
        }
        // "Shown as typed" is the agent's word. It spares an email address the
        // person typed and saw; it never spares an account's own password, a
        // stored value nobody looked at, or several lines, which no card shows.
        const plain =
          !shown.secret &&
          value.source === "pasted" &&
          input.kind === "token" &&
          !/[\r\n]/u.test(value.value);
        // Nothing of an item read at each use is kept, so nothing is there to print.
        const release = plain || value.eachUse ? undefined : this.#options.hold(value.value);
        const cardThreadId = cardThreadOf(caller);
        const grantedCardTaintVersion =
          cardThreadId !== caller.threadId
            ? (this.#options.readThreadTaint?.(cardThreadId).version ?? 0)
            : 0;
        const secret: ActiveSecret = {
          id: this.#options.uuid(),
          threadId: caller.threadId,
          cardThreadId,
          turnId: caller.turnId,
          mode,
          requestName: input.name,
          field,
          secretName,
          environmentName,
          label: shown.label,
          kind: input.kind,
          source: value.source,
          lifetime,
          delivery,
          purpose: input.purpose,
          targetOrigin: card.targetOrigin,
          grantedTaintVersion: authority.externalContentVersion ?? 0,
          grantedCardTaintVersion,
          // Stored or multi-line values are always treated as secrets even if the
          // agent asked for `secret: false`, matching the redaction `plain` rule.
          secret: !plain,
          reference: value.reference,
          value: value.eachUse ? undefined : value.value,
          path: undefined,
          endsAt: endOf(lifetime, this.#options.now()),
          release,
          releaseRotated: undefined,
        };
        // Held from here, so a failure below still lets it go.
        secrets.push(secret);
        const file = files?.prepare(caller.threadId, secretName, value.value);
        if (file !== undefined) {
          prepared.push(file);
          secrets[secrets.length - 1] = { ...secret, path: file.path };
        }
        const earlier = this.#named(caller.threadId, secretName);
        if (earlier !== undefined) replaced.push(earlier);
      }
      const held = [...this.#active.values()].filter(
        (secret) => secret.threadId === caller.threadId,
      ).length;
      if (held - replaced.length + secrets.length > MAX_ACTIVE_PER_THREAD) {
        undo();
        return "unavailable";
      }
      this.#options.journal.record(
        cardThreadOf(caller),
        secrets.map((secret): ThreadSecretJournalRecord => ({
          name: "thread-secret.granted",
          ...journaled(secret),
          source: secret.source,
          lifetime: secret.lifetime,
          delivery: secret.delivery,
        })),
        actor,
      );
    } catch {
      undo();
      return "unavailable";
    }
    try {
      for (const file of prepared) file.commit();
    } catch {
      // The earlier secret of this name, if any, is untouched and still the one in use.
      undo();
      this.#recordEnd(secrets, "delivery-failed");
      return "unavailable";
    }
    for (const secret of replaced)
      this.#forget(
        secret,
        secrets.some((next) => next.path !== undefined && next.path === secret.path),
      );
    for (const file of prepared) this.#attempt(() => file.settle());
    this.#recordEnd(replaced, "replaced");
    for (const secret of secrets) {
      this.#active.set(secret.id, secret);
      this.#lastLifetimes.set(lifetimeKey(secret.kind, secret.secretName), lifetime);
      // Its name is in use again: an earlier file's owed removal would take this one.
      if (secret.path !== undefined)
        this.#leftover.delete(`${secret.threadId}/${secret.secretName}`);
    }
    try {
      return this.#savedResult(input, secrets, delivery);
    } catch {
      // The agent was told of nothing, so nothing of it stays.
      for (const secret of secrets) {
        this.#forget(secret, false, "never-used");
        this.#attempt(() => secret.release?.());
      }
      this.#recordEnd(secrets, "delivery-failed");
      return "unavailable";
    } finally {
      this.#changed();
    }
  }

  #savedResult(
    input: ThreadSecretRequestInput,
    secrets: ReadonlyArray<ActiveSecret>,
    delivery: ThreadSecretDelivery,
  ): ThreadSecretRequestResult {
    const byField = <T>(pick: (secret: ActiveSecret) => T): Readonly<Record<string, T>> =>
      Object.fromEntries(secrets.map((secret) => [secret.field, pick(secret)]));
    const [only] = secrets;
    if (only === undefined) return refusal("unavailable");
    const saved = { status: "saved", name: input.name } as const;
    const single = input.fields === undefined;
    switch (delivery) {
      case "handle":
        return single
          ? { ...saved, delivery, handle: this.#newHandle(only) }
          : { ...saved, delivery, handles: byField((secret) => this.#newHandle(secret)) };
      case "file-and-environment":
        return single
          ? { ...saved, delivery, file: only.path ?? "", env: only.environmentName }
          : {
              ...saved,
              delivery,
              files: byField((secret) => secret.path ?? ""),
              env: byField((secret) => secret.environmentName),
            };
      case "environment":
      case "each-use":
        return {
          ...saved,
          delivery,
          env: single ? only.environmentName : byField((secret) => secret.environmentName),
        };
    }
  }

  #newHandle(secret: ActiveSecret): string {
    const own = [...this.#handles].filter(([, secretId]) => secretId === secret.id);
    const [oldest] = own;
    if (own.length >= MAX_HANDLES_PER_SECRET && oldest !== undefined)
      this.#handles.delete(oldest[0]);
    const handle = this.#options.uuid();
    this.#handles.set(handle, secret.id);
    return handle;
  }

  #named(threadId: string, secretName: string): ActiveSecret | undefined {
    return [...this.#active.values()].find(
      (secret) => secret.threadId === threadId && secret.secretName === secretName,
    );
  }

  #keepAnswered(caller: ThreadSecretCaller, card: ThreadSecretRequestCard): void {
    this.#answered.push({ caller, card });
    const own = this.#answered.filter((entry) => entry.caller.threadId === caller.threadId);
    const [oldest] = own;
    if (own.length > MAX_ANSWERED_PER_THREAD && oldest !== undefined)
      this.#answered.splice(this.#answered.indexOf(oldest), 1);
  }

  #dropAnswered(which: (caller: ThreadSecretCaller) => boolean): void {
    const dropped = this.#answered.filter(({ caller }) => which(caller));
    if (dropped.length === 0) return;
    for (const entry of dropped) this.#answered.splice(this.#answered.indexOf(entry), 1);
    this.#changed();
  }

  #cancel(pending: PendingRequest): void {
    pending.settle({ status: "cancelled", note: NOTES.cancelled });
  }

  /** Nothing can use an ended secret, whether or not the journal takes the record. */
  #end(secrets: ReadonlyArray<ActiveSecret>, cause: EndCause): void {
    if (secrets.length === 0) return;
    for (const secret of secrets) this.#forget(secret, false);
    this.#recordEnd(secrets, cause);
    this.#changed();
  }

  /** A refused record leaves the grant open, and the next start ends it there. */
  #recordEnd(secrets: ReadonlyArray<ActiveSecret>, cause: EndCause): void {
    for (const secret of secrets)
      this.#attempt(() =>
        this.#options.journal.record(secret.cardThreadId, [
          cause === "expired"
            ? { name: "thread-secret.expired", ...journaled(secret) }
            : { name: "thread-secret.revoked", ...journaled(secret), cause },
        ]),
      );
  }

  #forget(secret: ActiveSecret, fileReplaced: boolean, use?: "never-used"): void {
    this.#active.delete(secret.id);
    for (const [handle, secretId] of this.#handles)
      if (secretId === secret.id) this.#handles.delete(handle);
    const removed =
      secret.path === undefined ||
      fileReplaced ||
      this.#attempt(() => this.#options.files?.remove(secret.threadId, secret.secretName));
    if (!removed)
      this.#leftover.set(`${secret.threadId}/${secret.secretName}`, {
        threadId: secret.threadId,
        name: secret.secretName,
      });
    if (use === "never-used") return;
    for (const release of [secret.release, secret.releaseRotated])
      if (release !== undefined) this.#ended.push(release);
    for (const release of this.#ended.splice(0, this.#ended.length - MAX_ENDED_VALUES))
      this.#attempt(release);
  }

  #endLease(lease: Lease): void {
    if (this.#leases.delete(lease)) this.#attempt(lease.release);
  }

  #endLeases(which: (lease: Lease) => boolean): void {
    for (const lease of this.#leases) if (which(lease)) this.#endLease(lease);
  }

  #clearEarlierFiles(): void {
    this.#swept ||= this.#attempt(() => this.#options.files?.sweep());
  }

  /** Below Full access (and under Strict), new outside content since grant requires a fresh card. */
  #taintedSinceGrant(authority: ThreadSecretAuthority, secret: ActiveSecret): boolean {
    if (!(authority.strict || authority.fullAccess !== true)) return false;
    if (
      authority.externalContentIngested === true &&
      (authority.externalContentVersion ?? 0) > secret.grantedTaintVersion
    ) {
      return true;
    }
    if (secret.cardThreadId !== secret.threadId && this.#options.readThreadTaint !== undefined) {
      const parentTaint = this.#options.readThreadTaint(secret.cardThreadId);
      if (
        parentTaint.externalContentIngested &&
        parentTaint.version > secret.grantedCardTaintVersion
      ) {
        return true;
      }
    }
    return false;
  }

  /** Why this thread may not use a secret it holds, read as it uses it. */
  #refusesUse(
    caller: ThreadSecretCaller,
    secret: ActiveSecret,
    signal: AbortSignal,
  ): ThreadSecretFailure | undefined {
    if (signal.aborted || caller.signal.aborted) return "unavailable";
    if (secret.lifetime === "this-turn" && secret.turnId !== caller.turnId) return "expired";
    const authority = this.#authority(caller);
    if (authority === undefined) return "unavailable";
    if (
      // One-use Browser handles are already locked to their exact top+iframe
      // origin and credential-only inputs (and Strict prompts per fill).
      // Multi-field and two-step Browser logins observe or type into that
      // bound page between fields, which itself increments thread taint, so
      // taint guards re-requests (#stillGranted), run-with-secret loans, and
      // non-origin-bound handle consumers (Computer use, webhooks).
      secret.purpose !== "browser-type-secret" &&
      this.#taintedSinceGrant(authority, secret)
    ) {
      return "expired";
    }
    const decision = decideThreadSecretLifetime(
      { ...authority, kind: secret.kind },
      secret.lifetime,
    );
    return decision.status === "refused" ? decision.failure : undefined;
  }

  /** An active secret this thread's commands may be given, or why not. */
  #lendable(
    caller: ThreadSecretCaller,
    name: string,
    signal: AbortSignal,
  ): ActiveSecret | ThreadSecretFailure {
    const secret = this.#named(caller.threadId, name);
    if (secret === undefined) return "expired";
    // A purpose-bound value goes only to its consumer, whatever its delivery says.
    if (
      secret.delivery === "handle" ||
      secret.purpose !== undefined ||
      this.#claimed.has(secret.id)
    )
      return "unavailable";
    return this.#refusesUse(caller, secret, signal) ?? secret;
  }

  /** Why a secret already being lent may not be, read again; its own claim is no reason. */
  #refusesLent(
    caller: ThreadSecretCaller,
    secret: ActiveSecret,
    signal: AbortSignal,
  ): ThreadSecretFailure | undefined {
    return this.#active.has(secret.id) ? this.#refusesUse(caller, secret, signal) : "revoked";
  }

  /** What a secret's value is now: its item's, read again, or the one that was typed. */
  #currentValue(
    secret: ActiveSecret,
    signal: AbortSignal,
  ): Promise<string | { readonly failure: ThreadSecretFailure }> {
    return secret.reference === undefined
      ? Promise.resolve(secret.value ?? { failure: "unavailable" })
      : this.#read(secret.reference, signal);
  }

  /**
   * Records a use and starts redacting what it hands over; undefined, with
   * nothing handed over, when either cannot be done. Returns what ends it.
   */
  #use(
    caller: ThreadSecretCaller,
    uses: ReadonlyArray<Use>,
    use: "handle" | "command",
  ): (() => void) | undefined {
    const leases: Lease[] = [];
    const renewed = new Map<string, () => void>();
    try {
      for (const { secret, value } of uses) {
        leases.push({
          threadId: secret.threadId,
          turnId: caller.turnId,
          release: this.#options.hold(value),
        });
        if (value !== secret.value) renewed.set(secret.id, this.#options.hold(value));
      }
      // Group by each secret's cardThreadId so child secrets always record on
      // their parent thread's aggregate (and erase on parent purge), even when
      // redeemed through a handle consumer whose caller only names runId.
      const byAggregate = new Map<string, ThreadSecretJournalRecord[]>();
      for (const { secret } of uses) {
        const list = byAggregate.get(secret.cardThreadId) ?? [];
        list.push({ name: "thread-secret.used", ...journaled(secret), use });
        byAggregate.set(secret.cardThreadId, list);
      }
      for (const [aggregateId, entries] of byAggregate) {
        this.#options.journal.record(aggregateId, entries);
      }
    } catch {
      for (const lease of leases) this.#attempt(lease.release);
      for (const release of renewed.values()) this.#attempt(release);
      return undefined;
    }
    const spent: ActiveSecret[] = [];
    for (const { secret, value } of uses) {
      const releaseRotated = renewed.get(secret.id);
      let held = secret;
      if (releaseRotated !== undefined) {
        // An item read at each use is redacted and otherwise kept nowhere.
        held = {
          ...secret,
          value: secret.value === undefined ? undefined : value,
          releaseRotated,
        };
        // The value before this one is the store's old one; only the granted
        // value, which the agent may have been told of, stays held beside it.
        this.#attempt(() => secret.releaseRotated?.());
        this.#active.set(secret.id, held);
      }
      if (held.lifetime === "this-command") spent.push(held);
    }
    for (const lease of leases) this.#leases.add(lease);
    this.#end(spent, "command-ended");
    return () => {
      for (const lease of leases) this.#endLease(lease);
    };
  }

  /** The first answer again, while it still says something true. */
  async #replay(earlier: RetriedAnswer, asked: string): Promise<ThreadSecretRequestResult> {
    if (earlier.asked !== asked)
      return {
        status: "refused",
        failure: "unavailable",
        note: "That clientRequestId was used for another request. Use a new one.",
      };
    const result = await earlier.answer;
    if (result.status !== "saved") return result;
    return earlier.secretIds?.every((id) => this.#active.has(id)) === true
      ? result
      : refusal("expired");
  }

  /** Makes room for one retry key. A key still waiting for its answer is never dropped. */
  #dropOldAnswers(answers: Map<string, RetriedAnswer>): void {
    const dropSettled = (kept: Map<string, RetriedAnswer>): void => {
      for (const [key, answer] of kept) {
        if (!answer.settled) continue;
        kept.delete(key);
        return;
      }
    };
    if (answers.size >= MAX_RETRY_KEYS_PER_THREAD) dropSettled(answers);
    if (this.#answers.size <= MAX_RETRY_THREADS) return;
    for (const [threadId, kept] of this.#answers) {
      if ([...kept.values()].some((answer) => !answer.settled)) continue;
      if (kept === answers) continue;
      this.#answers.delete(threadId);
      return;
    }
  }

  /** Anything that cannot be read admits nothing. */
  #authority(caller: ThreadSecretCaller): ThreadSecretAuthority | undefined {
    try {
      const authority = caller.authority();
      if (authority === undefined) return undefined;
      if (
        authority.externalContentVersion !== undefined ||
        this.#options.readThreadTaint === undefined
      ) {
        return authority;
      }
      const taint = this.#options.readThreadTaint(caller.threadId);
      return {
        ...authority,
        externalContentIngested: taint.externalContentIngested,
        externalContentVersion: taint.version,
      };
    } catch {
      return undefined;
    }
  }

  #changed(): void {
    this.#attempt(() => this.#options.onChanged?.());
  }

  #attempt(step: () => void): boolean {
    try {
      step();
      return true;
    } catch {
      return false;
    }
  }
}

function cardThreadOf(caller: ThreadSecretCaller): string {
  return caller.cardThreadId ?? caller.threadId;
}

function formatCardReason(prefix: string | undefined, reason: string): string {
  const cleanPrefix = prefix?.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  if (cleanPrefix === undefined || cleanPrefix.length === 0) return reason;
  const combined = `${cleanPrefix}: ${reason}`;
  return combined.length <= 500 ? combined : combined.slice(0, 500).trimEnd();
}

function deliveriesOf(input: ThreadSecretRequestInput) {
  return threadSecretDeliveries(
    input.name,
    input.fields?.map((field) => field.name),
  );
}

function endOf(lifetime: ThreadSecretLifetime, now: number): number | undefined {
  const duration = LIFETIME_MS[lifetime];
  return duration === undefined ? undefined : now + duration;
}

function commonOf(record: ThreadSecretJournalRecord): JournaledCommon {
  const { secretId, threadId, mode, secretName, kind } = record;
  return { secretId, threadId, mode, secretName, kind };
}

function journaled(secret: ActiveSecret): JournaledCommon {
  return {
    secretId: secret.id,
    threadId: secret.cardThreadId,
    mode: secret.mode,
    secretName: secret.secretName,
    kind: secret.kind,
  };
}

/** A card as a device away from this computer sees it: the linked store stays with its person there. */
function withoutStore(card: ThreadSecretRequestCard): ThreadSecretRequestCard {
  const remembered = card.remembered.filter(({ source }) => source === "pasted");
  return {
    ...card,
    remembered,
    sources: card.sources.filter(
      (source) => source === "pasted" || (source === "remembered" && remembered.length > 0),
    ),
  };
}
