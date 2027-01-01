import type {
  ProviderCapabilities,
  ProviderCapabilitySupport,
  ProviderContextBlock,
  ProviderFailure,
  ProviderFailureCategory,
  ProviderInputModality,
  ProviderModel,
  ProviderProbeResult,
  ProviderRuntimeEvent,
  ProviderToolAnswer,
  ProviderTurnInput,
} from "@octant/contracts";
import { decodeProviderTurnInput, NATIVE_VIDEO_ATTACHMENT_MEDIA_TYPES } from "@octant/contracts";
import { Cause, Deferred, Effect, Exit, Fiber, Option, Stream } from "effect";
import type {
  ProviderAcquireInput,
  ProviderDriver,
  ProviderProbeInput,
  ProviderSessionStart,
} from "./driver";

export interface ProviderThreadConformanceFixture {
  readonly driver: ProviderDriver;
  readonly probeInput: ProviderProbeInput;
  readonly acquireInput: ProviderAcquireInput;
  readonly sessionStart: ProviderSessionStart;
  readonly turn: ProviderTurnInput;
  readonly toolAnswer?: ProviderToolAnswer;
  readonly isReleased: () => boolean;
}

export interface ProviderThreadConformanceEvidence {
  readonly nativeAttachmentHonest: boolean;
  readonly appManagedToolRoundTrip: boolean;
  readonly citationsNormalized: boolean;
  readonly released: boolean;
}

const failureCategories = new Set<ProviderFailureCategory>([
  "unavailable",
  "unauthenticated",
  "unsupported",
  "unauthorized",
  "interrupted",
  "stale-resume",
  "invalid-configuration",
  "incompatible",
  "protocol",
  "provider-failed",
  "rate-limited",
]);

type ThreadCapability = "nativeAttachments" | "nativeWebResearch" | "appManagedTools" | "citations";

const folderlessThreadEventKindsByCapability: ReadonlyArray<
  readonly [ThreadCapability, ReadonlyArray<ProviderRuntimeEvent["kind"]>]
> = [
  ["nativeWebResearch", ["research-started", "research-completed"]],
  ["appManagedTools", ["tool-request"]],
  ["citations", ["citation"]],
];

export const unsupportedThreadCapabilities = {
  nativeAttachments: "unsupported",
  nativeWebResearch: "unsupported",
  appManagedTools: "unsupported",
  citations: "unsupported",
} as const satisfies Pick<
  ProviderCapabilities,
  "nativeAttachments" | "nativeWebResearch" | "appManagedTools" | "citations"
>;

export const textOnlyInputModalities: readonly ProviderInputModality[] = ["text"];

const CONTEXT_TAG = "octant-context";

/**
 * A block's text with anything that could open or close a context tag
 * neutralized. The JSON framing this replaced escaped every block; plain text
 * does not, so without this a block could close its own section and pass the
 * rest of its text off as another block, or as Octant's instructions.
 */
function neutralizeContextTags(text: string): string {
  return text.replace(/<(\/?)(octant-context)/giu, "&lt;$1$2");
}

/**
 * Each context block as a tagged plain-text section, in the order given. The
 * same blocks always render to the same bytes.
 */
export function renderProviderContextSections(
  context: ReadonlyArray<ProviderContextBlock>,
): string {
  return context
    .map(
      (block) =>
        `<${CONTEXT_TAG} kind="${block.kind}">\n${neutralizeContextTags(block.text)}\n</${CONTEXT_TAG}>\n`,
    )
    .join("\n");
}

/**
 * Whether a block is Octant's own instruction (or the person's own, for a
 * thread's personality), rather than a skill's text or material such as
 * files, memory, and earlier messages.
 */
export function isOctantInstructionContext(block: ProviderContextBlock): boolean {
  return block.kind === "instructions" || block.kind === "turn-instructions";
}

/**
 * Octant's own instructions as plain paragraphs, for a channel that already
 * marks its content as Octant's (Codex developer context, the Claude Code
 * prompt hook). A per-block tag there only repeats what the channel says, and
 * its kind means nothing to the model.
 */
export function renderOctantInstructions(blocks: ReadonlyArray<ProviderContextBlock>): string {
  return blocks.map((block) => block.text).join("\n\n");
}

/**
 * The context for one channel beside the request: Octant's instructions as
 * plain paragraphs, then everything else as tagged sections, where the kind
 * says what the text is and that it is not the person's words.
 */
export function renderContextBesideRequest(context: ReadonlyArray<ProviderContextBlock>): string {
  const instructions = context.filter(isOctantInstructionContext);
  const material = context.filter((block) => !isOctantInstructionContext(block));
  return [
    ...(instructions.length === 0 ? [] : [renderOctantInstructions(instructions)]),
    ...(material.length === 0 ? [] : [renderProviderContextSections(material)]),
  ].join("\n\n");
}

/**
 * The text a provider receives for one turn: each context block as a tagged
 * plain-text section in the order given, then the request itself.
 *
 * The framing is fixed and holds nothing but the blocks' own text, so the same
 * blocks render to the same bytes every turn, and a runtime's own transcript
 * stays readable. It replaced one JSON array of every block, which put escaped
 * JSON at the head of every user message a native session recorded.
 */
export function renderProviderTurnPrompt(
  input: Pick<ProviderTurnInput, "context" | "prompt">,
): string {
  if (input.context === undefined || input.context.length === 0) return input.prompt;
  return [renderProviderContextSections(input.context), "Current request:", input.prompt].join(
    "\n",
  );
}

/**
 * The block kinds that stand for the whole session rather than for one turn:
 * Octant's instructions, selected skills, the person's own instructions, a
 * repository's instruction files, review flows, person and project memory, and the work item. A session that already received one keeps it in its own history.
 */
const STANDING_CONTEXT_KINDS: ReadonlySet<ProviderContextBlock["kind"]> = new Set([
  "instructions",
  "skill-instructions",
  "person-instructions",
  "project-instructions",
  "orchestration-instructions",
  "harness-instructions",
  "repository-instructions",
  "review-flows",
  "person-memory",
  "project-memory",
  "work-item",
]);

/** Whether a block stands for the whole session, and so is held once delivered. */
export function isStandingProviderContext(block: ProviderContextBlock): boolean {
  return STANDING_CONTEXT_KINDS.has(block.kind);
}

/**
 * What a standing block is, as opposed to what it says: its key when it has
 * one, so a newer version of a re-read file is the same block, and otherwise
 * its text, so a changed instruction is a different block.
 */
export function providerContextIdentity(block: ProviderContextBlock): string {
  return block.key === undefined
    ? `${block.kind}\u0000text\u0000${block.text}`
    : `${block.kind}\u0000key\u0000${block.key}`;
}

export const PROVIDER_CONTEXT_RESTATED =
  "Octant's standing context for this conversation changed. The Octant context sent with this turn replaces all Octant context sent earlier in this conversation.";

export type ProviderTurnContextDelta =
  | {
      /** Held standing blocks are left out; everything else is sent. */
      readonly kind: "appended";
      readonly context: ReadonlyArray<ProviderContextBlock>;
      /** Standing blocks left out because the session already holds them. */
      readonly held: ReadonlyArray<ProviderContextBlock>;
    }
  | {
      /** A held standing block was withdrawn, so the whole context is sent again. */
      readonly kind: "restated";
      readonly context: ReadonlyArray<ProviderContextBlock>;
      readonly held: readonly [];
    };

/**
 * What one turn sends to a provider-owned session that may already hold some
 * of its standing context from earlier turns.
 *
 * A native session keeps every user message it was sent, so resending the same
 * instructions each turn added another copy to its window and its visible
 * history every turn, and made each turn's new input larger than the request.
 * Standing blocks the session holds are left out; per-turn blocks (messages,
 * summaries, mentions, handoffs, one-turn instructions) are always sent. A
 * keyed block whose text changed is sent as its newer version and appended
 * after the old one, which stays in the runtime's history; the prompt prefix
 * is untouched. When a standing block the session holds is no longer in the
 * turn's context at all (a deselected skill, say), leaving the rest out would
 * let the stale copy stand, so the whole context is sent again behind a note
 * that it replaces what came before.
 */
export function providerTurnContextDelta(input: {
  readonly context: ReadonlyArray<ProviderContextBlock>;
  /** Whether the session holds this exact block from an earlier turn. */
  readonly holds: (block: ProviderContextBlock) => boolean;
  /** The identities, under `identify`, of the standing blocks the session holds. */
  readonly heldIdentities: ReadonlySet<string>;
  readonly identify: (block: ProviderContextBlock) => string;
}): ProviderTurnContextDelta {
  const held: ProviderContextBlock[] = [];
  const context: ProviderContextBlock[] = [];
  const present = new Set<string>();
  for (const block of input.context) {
    const standing = isStandingProviderContext(block);
    if (standing) present.add(input.identify(block));
    if (standing && input.holds(block)) held.push(block);
    else context.push(block);
  }
  for (const identity of input.heldIdentities) {
    if (present.has(identity)) continue;
    return {
      kind: "restated",
      context: [{ kind: "instructions", text: PROVIDER_CONTEXT_RESTATED }, ...input.context],
      held: [],
    };
  }
  return { kind: "appended", context, held };
}

export const attachmentMediaTypeToModality = (
  mediaType: string,
): ProviderInputModality | undefined => {
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType.startsWith("audio/")) return "audio";
  if (NATIVE_VIDEO_ATTACHMENT_MEDIA_TYPES.includes(mediaType)) return "video";
  if (mediaType.startsWith("text/")) return "document";
  if (
    mediaType === "application/pdf" ||
    mediaType.startsWith("application/vnd.") ||
    mediaType.startsWith("application/msword") ||
    mediaType.startsWith("application/vnd.openxmlformats-officedocument")
  ) {
    return "document";
  }
  return undefined;
};

export function folderlessThreadFailure(
  category: ProviderFailure["category"],
  message: string,
): ProviderFailure {
  return { category, message };
}

export function validateFolderlessTurnInput(
  input: ProviderTurnInput,
  capabilities: Pick<ProviderCapabilities, "nativeAttachments" | "appManagedTools">,
  model?: ProviderModel,
): ProviderFailure | undefined {
  if (input.attachments.length > 0) {
    const support = capabilities.nativeAttachments;
    if (support !== "supported") {
      return folderlessThreadFailure(support, "Native attachments are unsupported.");
    }
    if (model === undefined) {
      return folderlessThreadFailure("protocol", "Provider model is not available.");
    }
    for (const attachment of input.attachments) {
      const modality = attachmentMediaTypeToModality(attachment.mediaType);
      if (modality === undefined || !model.inputModalities.includes(modality)) {
        return folderlessThreadFailure(
          "unsupported",
          `The selected model cannot consume ${attachment.mediaType}.`,
        );
      }
    }
  }
  if (input.tools.length > 0) {
    const support = capabilities.appManagedTools;
    if (support !== "supported") {
      return folderlessThreadFailure(support, "App-managed tools are unsupported.");
    }
  }
  return undefined;
}

export function rejectUnsupportedFolderlessTurn(
  input: ProviderTurnInput,
  capabilities: Pick<ProviderCapabilities, "nativeAttachments" | "appManagedTools">,
  model?: ProviderModel,
): Effect.Effect<void, ProviderFailure> {
  const rejected = validateFolderlessTurnInput(input, capabilities, model);
  return rejected === undefined ? Effect.void : Effect.fail(rejected);
}

export function unsupportedAnswerTool(
  support: ProviderCapabilitySupport,
  message = "App-managed tools are unsupported.",
): Effect.Effect<void, ProviderFailure> {
  return support === "supported"
    ? Effect.fail(folderlessThreadFailure("protocol", "The tool request is unknown."))
    : Effect.fail(folderlessThreadFailure(support, message));
}

function assertConformance(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`Provider thread conformance failed: ${message}`);
}

function failureFromExit<A>(
  exit: Exit.Exit<A, ProviderFailure>,
  operation: string,
): ProviderFailure {
  assertConformance(Exit.isFailure(exit), `${operation} unexpectedly succeeded`);
  const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
  assertConformance(failure !== undefined, `${operation} did not return a typed provider failure`);
  assertConformance(
    failureCategories.has(failure.category),
    `${operation} returned an unknown failure category`,
  );
  assertConformance(failure.message.trim().length > 0, `${operation} returned an empty message`);
  return failure;
}

function assertExpectedFailure<A>(
  operation: string,
  exit: Exit.Exit<A, ProviderFailure>,
  expected: ProviderFailureCategory,
): void {
  const failure = failureFromExit(exit, operation);
  assertConformance(
    failure.category === expected,
    `${operation} failed as ${failure.category}; expected ${expected}`,
  );
}

function assertSupportedOperation<A>(
  operation: string,
  support: ProviderCapabilitySupport,
  exit: Exit.Exit<A, ProviderFailure>,
): A | undefined {
  if (support === "supported") {
    if (Exit.isSuccess(exit)) return exit.value;
    const failure = failureFromExit(exit, operation);
    assertConformance(
      failure.category !== "unsupported" && failure.category !== "unavailable",
      `${operation} is claimed as supported but failed as ${failure.category}`,
    );
    throw new Error(
      `Provider thread conformance failed: ${operation} is claimed as supported but failed as ${failure.category}`,
    );
  }

  if (support === "unsupported" || support === "unavailable") {
    assertExpectedFailure(operation, exit, support);
    return undefined;
  }

  throw new Error(
    `Provider thread conformance failed: ${operation} reported unknown support ${support}`,
  );
}

function resolveModel(
  probe: ProviderProbeResult,
  modelId: ProviderSessionStart["modelId"],
): ProviderModel | undefined {
  return probe.models.find((model) => model.id === modelId);
}

function assertAttachmentHonesty(
  probe: ProviderProbeResult,
  model: ProviderModel | undefined,
  turn: ProviderTurnInput,
  sendExit: Exit.Exit<void, ProviderFailure>,
): boolean {
  if (turn.attachments.length === 0) return true;

  const support = probe.capabilities.nativeAttachments;
  if (support !== "supported") {
    assertExpectedFailure("native attachments", sendExit, support);
    return true;
  }

  if (turn.tools.length > 0 && probe.capabilities.appManagedTools !== "supported") {
    return false;
  }

  assertSupportedOperation("native attachments", support, sendExit);
  assertConformance(model !== undefined, "native attachments require a resolved model");
  for (const attachment of turn.attachments) {
    const modality = attachmentMediaTypeToModality(attachment.mediaType);
    assertConformance(
      modality !== undefined && model.inputModalities.includes(modality),
      `native attachments are supported but model ${model.id} cannot consume ${attachment.mediaType}`,
    );
  }
  return true;
}

function assertToolSendHonesty(
  probe: ProviderProbeResult,
  turn: ProviderTurnInput,
  sendExit: Exit.Exit<void, ProviderFailure>,
): boolean {
  if (turn.tools.length === 0) return true;

  const support = probe.capabilities.appManagedTools;
  if (support !== "supported") {
    assertExpectedFailure("app-managed tools", sendExit, support);
    return true;
  }

  if (turn.attachments.length > 0 && probe.capabilities.nativeAttachments !== "supported") {
    return false;
  }

  assertSupportedOperation("app-managed tools", support, sendExit);
  return true;
}

function assertFolderlessEventCapabilities(
  capabilities: ProviderProbeResult["capabilities"],
  events: ReadonlyArray<ProviderRuntimeEvent>,
): void {
  for (const [capability, eventKinds] of folderlessThreadEventKindsByCapability) {
    const support = capabilities[capability];
    const emittedKinds = eventKinds.filter((kind) => events.some((event) => event.kind === kind));
    const missingKinds = eventKinds.filter((kind) => !emittedKinds.includes(kind));
    assertConformance(
      support === "supported" ? missingKinds.length === 0 : emittedKinds.length === 0,
      support === "supported"
        ? `${capability} is claimed as supported but did not emit ${missingKinds.join(", ")}`
        : `${capability} is claimed as ${support} but emitted ${emittedKinds.join(", ")}`,
    );
  }
}

function assertFolderlessThreadEventSequence(events: ReadonlyArray<ProviderRuntimeEvent>): void {
  for (let index = 1; index < events.length; index += 1) {
    const previous = events[index - 1];
    const current = events[index];
    assertConformance(
      previous !== undefined && current !== undefined && current.sequence > previous.sequence,
      "normalized event sequence must increase strictly",
    );
  }
}

export async function runProviderThreadConformance(
  fixture: ProviderThreadConformanceFixture,
): Promise<ProviderThreadConformanceEvidence> {
  const turn = decodeProviderTurnInput(fixture.turn);
  const evidence = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const probe = yield* fixture.driver.probe(fixture.probeInput);
        assertConformance(probe.readiness === "ready", "probe did not report ready");
        assertConformance(
          probe.instanceId === fixture.probeInput.instanceId,
          "probe returned a different provider instance",
        );

        const model = resolveModel(probe, fixture.sessionStart.modelId);
        const connection = yield* fixture.driver.acquire(fixture.acquireInput);
        const started = yield* connection.start(fixture.sessionStart);
        assertConformance(
          started.sessionId === fixture.sessionStart.sessionId,
          "start returned a different session",
        );

        const events: ProviderRuntimeEvent[] = [];
        const toolRequestObserved =
          yield* Deferred.make<Extract<ProviderRuntimeEvent, { readonly kind: "tool-request" }>>();
        const runtimeEvents = yield* connection.subscribe;
        const collector = yield* Effect.forkChild(
          runtimeEvents.pipe(
            Stream.filter((event) => event.sessionId === fixture.sessionStart.sessionId),
            Stream.takeUntil(
              (event) =>
                event.kind === "completed" ||
                event.kind === "interrupted" ||
                event.kind === "failed",
            ),
            Stream.runForEach((event) =>
              Effect.gen(function* () {
                events.push(event);
                if (event.kind === "tool-request") {
                  yield* Deferred.succeed(toolRequestObserved, event);
                }
              }),
            ),
          ),
        );
        const sendExit = yield* Effect.exit(connection.send(turn));
        const nativeAttachmentHonest = assertAttachmentHonesty(probe, model, turn, sendExit);
        const appManagedToolSendHonest = assertToolSendHonesty(probe, turn, sendExit);

        if (Exit.isFailure(sendExit)) {
          yield* Fiber.interrupt(collector);
          yield* connection.stop(fixture.sessionStart.sessionId);
          return {
            nativeAttachmentHonest,
            appManagedToolRoundTrip:
              appManagedToolSendHonest &&
              (turn.tools.length === 0 || probe.capabilities.appManagedTools !== "supported"),
            citationsNormalized: probe.capabilities.citations !== "supported",
          };
        }

        if (probe.capabilities.appManagedTools === "supported" && turn.tools.length > 0) {
          assertConformance(
            Exit.isSuccess(sendExit),
            "app-managed tool round trip requires a successful send",
          );
          const toolRequest = yield* Deferred.await(toolRequestObserved);
          // The host answers only the tools it offered this turn; a request
          // for any other name would reach no executor, so a driver that
          // invents or renames one fails here rather than in a person's turn.
          assertConformance(
            turn.tools.some((tool) => tool.name === toolRequest.toolName),
            `the turn did not offer ${toolRequest.toolName}`,
          );
          const answer = fixture.toolAnswer ?? {
            sessionId: fixture.sessionStart.sessionId,
            requestId: toolRequest.requestId,
            resultJson: JSON.stringify({ sources: [] }),
            isError: false,
          };
          assertSupportedOperation(
            "answerTool",
            probe.capabilities.appManagedTools,
            yield* Effect.exit(connection.answerTool(answer)),
          );
        }

        yield* Fiber.join(collector);
        assertFolderlessThreadEventSequence(events);
        assertFolderlessEventCapabilities(probe.capabilities, events);

        if (probe.capabilities.citations === "supported" && Exit.isSuccess(sendExit)) {
          const citation = events.find((event) => event.kind === "citation");
          assertConformance(
            citation !== undefined,
            "citations are supported but no citation event was emitted",
          );
          assertConformance(
            citation.sourceTitle.trim().length > 0 && citation.sourceUrl.trim().length > 0,
            "citation events must remain normalized and bounded",
          );
        }

        yield* connection.stop(fixture.sessionStart.sessionId);

        return {
          nativeAttachmentHonest,
          appManagedToolRoundTrip: appManagedToolSendHonest,
          citationsNormalized: true,
        };
      }),
    ),
  );

  assertConformance(fixture.isReleased(), "connection scope was not finalized");
  return { ...evidence, released: true };
}
