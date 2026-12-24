import type {
  ProviderToolAnswer,
  ProviderToolDefinition,
  ProviderTurnInput,
  ProviderToolImage,
  ShieldWatcherLabel,
  ThreadCanvasPreviewReceipt,
  ThreadRoutineReceipt,
  ThreadSentMessageReceipts,
} from "@octant/contracts";
import type { ConnectorAppCapture } from "../persistence/threadConnectorAppStore";

export interface QuestionFileSupport {
  readonly readsImages: boolean;
  readonly imageMediaTypes?: readonly string[];
}

export interface AppManagedToolSet {
  /** Chat parks a question on its attempt and reads this again when the answer arrives. */
  readonly questionFileSupport?: () => QuestionFileSupport | undefined;
  readonly definitions: ReadonlyArray<ProviderToolDefinition>;
  /**
   * The native harness's own search grant for this turn: the provider's
   * built-in web search the research route, the thread's taint, and its level
   * allow. It is decided when the turn is sent, not when its tools are
   * composed: preparing the turn's context (a mention of a marked thread) or
   * settling an owed outside-content mark can taint the thread in between,
   * and a grant read earlier would offer built-in search beside that content.
   * Carried through every set that combines or wraps this one; absent offers
   * none.
   */
  readonly providerWebSearch?: (
    sessionId: ProviderTurnInput["sessionId"],
  ) => ProviderTurnInput["providerWebSearch"];
  readonly close?: () => Promise<void>;
  /**
   * A tool this turn withholds on purpose, so a call to it is refused with its
   * reason instead of `tool-unavailable`. A combined set routes by advertised
   * definitions, so only this field lets a withheld tool's reason survive the
   * enclosing sets.
   */
  readonly refuses?: (
    name: string,
  ) => { readonly error: string; readonly message: string } | undefined;
  readonly execute: (input: {
    readonly name: string;
    readonly inputJson: string;
    readonly signal?: AbortSignal;
    /**
     * The provider's id for this call, when the caller has one. It pairs the
     * call's journaled intent with its settlement and reaches no tool's input.
     */
    readonly toolCallId?: string;
    /**
     * Told each time a person-facing approval wait opens inside the
     * recorded-call boundary. A caller holding a deadline for the call pauses
     * it until `onApprovalWait` reports that wait closed, because an
     * unanswered approval waits for its person and never times out.
     */
    readonly onApprovalWaitStarted?: () => void;
    /**
     * Receives each person-facing approval wait the call's record measured
     * while it executed, as that wait closes, when one ran inside the
     * recorded-call boundary. A caller that times the whole execution
     * subtracts the sum; sets that do not record calls simply never invoke it.
     */
    readonly onApprovalWait?: (waitMs: number) => void;
  }) => Promise<{
    readonly result: unknown;
    readonly isError?: boolean;
    readonly images?: ReadonlyArray<ProviderToolImage>;
    readonly questionFiles?: ProviderToolAnswer["questionFiles"];
    /**
     * Set when the result brought outside content into the thread, with what
     * Octant Shield's Watcher found in it; the tool row carries the mark.
     */
    readonly outsideContent?: { readonly labels: ReadonlyArray<ShieldWatcherLabel> };
    /** Set when the call created a routine; the tool row carries what was created. */
    readonly routine?: ThreadRoutineReceipt;
    /**
     * Set when the call sent, or was refused to send, messages to other
     * threads; the transcript shows each as sent. A refused call carries them too.
     */
    readonly sentMessages?: ThreadSentMessageReceipts;
    /** Set when the call previewed a Canvas; the tool row draws that version. */
    readonly canvasPreview?: ThreadCanvasPreviewReceipt;
    /**
     * Set when a connector's tool named an app and its page was read. The
     * turn keeps it with the call and puts only its digest on the step.
     */
    readonly connectorApp?: ConnectorAppCapture;
  }>;
}

/**
 * The provider-search grant a turn is sent with, decided at that moment: every
 * turn runner reads it here, in the expression that builds its send, after
 * the turn's context and any owed outside-content mark are settled.
 */
export function providerWebSearchAtSend(
  set: AppManagedToolSet | undefined,
  sessionId: ProviderTurnInput["sessionId"],
): Pick<ProviderTurnInput, "providerWebSearch"> {
  const providerWebSearch = set?.providerWebSearch?.(sessionId);
  return providerWebSearch === undefined ? {} : { providerWebSearch };
}

/**
 * Compose independent app-managed tool sets into one provider-facing set.
 * Each call routes to the set that advertised the tool; nothing else may
 * answer for it.
 */
export function combineAppManagedToolSets(
  ...sets: ReadonlyArray<AppManagedToolSet | undefined>
): AppManagedToolSet {
  const present = sets.filter((set): set is AppManagedToolSet => set !== undefined);
  let closing: Promise<void> | undefined;
  const questionFileSupport = present.find(
    (set) => set.questionFileSupport !== undefined,
  )?.questionFileSupport;
  const providerWebSearch = present.find(
    (set) => set.providerWebSearch !== undefined,
  )?.providerWebSearch;
  const refuses = (name: string) => {
    for (const set of present) {
      const refusal = set.refuses?.(name);
      if (refusal !== undefined) return refusal;
    }
    return undefined;
  };
  return {
    definitions: present.flatMap((set) => set.definitions),
    ...(present.some((set) => set.refuses !== undefined) ? { refuses } : {}),
    ...(questionFileSupport === undefined ? {} : { questionFileSupport }),
    ...(providerWebSearch === undefined ? {} : { providerWebSearch }),
    close: () => {
      closing ??= Promise.all(present.map((set) => set.close?.())).then(() => undefined);
      return closing;
    },
    execute: async (input) => {
      const owner = present.find((set) =>
        set.definitions.some((definition) => definition.name === input.name),
      );
      if (owner === undefined) {
        const refusal = refuses(input.name);
        return refusal === undefined
          ? { result: { error: "tool-unavailable" }, isError: true }
          : { result: refusal, isError: true };
      }
      return owner.execute(input);
    },
  };
}

/**
 * Answer `operation: "help"` for an offered tool family from its own usage
 * text. The always-visible tool prefix stays small and capability detail loads
 * lazily on use; that detail is allowed through a
 * read-only operation on a tool that is already offered. Help is static text,
 * so it never reaches the family's executor and every other action passes the
 * same authority path it did before. A family the set does not offer gets no
 * help: its call falls through and is refused as before.
 */
export function withToolFamilyHelp(
  set: AppManagedToolSet,
  help: Readonly<Record<string, string>>,
): AppManagedToolSet {
  return {
    ...set,
    execute: async (input) => {
      if (
        Object.hasOwn(help, input.name) &&
        set.definitions.some((definition) => definition.name === input.name) &&
        requestsHelp(input.inputJson)
      ) {
        // A family's usage can follow a live setting. Read it only for help.
        const usage = help[input.name];
        return { result: { tool: input.name, help: usage }, isError: false };
      }
      return set.execute(input);
    },
  };
}

function requestsHelp(inputJson: string): boolean {
  try {
    const input: unknown = JSON.parse(inputJson);
    return (
      typeof input === "object" &&
      input !== null &&
      "operation" in input &&
      input.operation === "help"
    );
  } catch {
    return false;
  }
}
