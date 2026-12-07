import type {
  ProviderCapabilitySupport,
  ProviderFailure,
  ProviderFailureCategory,
  ProviderProbeResult,
  ProviderRuntimeEvent,
} from "@octant/contracts";
import { Cause, Effect, Exit, Fiber, Option, Stream } from "effect";
import type {
  ProviderAcquireInput,
  ProviderApprovalAnswer,
  ProviderConnection,
  ProviderDriver,
  ProviderProbeInput,
  ProviderSessionHandle,
  ProviderSessionResume,
  ProviderServerPlacement,
  ProviderSessionStart,
  ProviderTurnInput,
  ProviderUserInputAnswer,
} from "./driver";

export interface ProviderConformanceFixture {
  readonly driver: ProviderDriver;
  readonly probeInput: ProviderProbeInput;
  readonly acquireInput: ProviderAcquireInput;
  readonly sessionStart: ProviderSessionStart;
  readonly turn: ProviderTurnInput;
  readonly resume: ProviderSessionResume;
  readonly staleResume: ProviderSessionResume;
  readonly unknownApproval: ProviderApprovalAnswer;
  readonly unknownUserInput: ProviderUserInputAnswer;
  readonly expectedEventKinds: ReadonlyArray<ProviderRuntimeEvent["kind"]>;
  /**
   * The exact reply the turn's text should normalize to. The host reads the
   * closing blocks a reply ends with (follow-ups, a decision) from this text
   * alone, so a driver must carry every character in order, however the
   * provider chunked it. Absent skips the check.
   */
  readonly expectedReply?: string;
  readonly expectedFailureCategories: {
    readonly staleResume: ProviderFailureCategory;
    readonly unknownApproval: ProviderFailureCategory;
    readonly unknownUserInput: ProviderFailureCategory;
  };
  readonly isReleased: () => boolean;
  /**
   * Required when the driver reports `serverPlacement: "supported"`: a
   * placement that records whether the runtime was started through it. The
   * kit acquires with it and starts a session, and the runtime must have
   * started there rather than on this host.
   */
  readonly serverPlacement?: {
    readonly placement: ProviderServerPlacement;
    readonly used: () => boolean;
  };
  readonly successfulTurn?: {
    readonly sessionStart: ProviderSessionStart;
    readonly turn: ProviderTurnInput;
    readonly expectedEventKinds: ReadonlyArray<ProviderRuntimeEvent["kind"]>;
    readonly expectedStreaming: ProviderCapabilitySupport;
    readonly observed: () => ProviderProbeResult | undefined;
  };
}

export interface ProviderConformanceEvidence {
  readonly probed: boolean;
  readonly capabilityHonest: boolean;
  readonly usageCapabilityHonest: boolean;
  readonly researchCapabilityHonest: boolean;
  readonly citationsCapabilityHonest: boolean;
  readonly streamedInOrder: boolean;
  readonly interrupted: boolean;
  readonly resumed: boolean;
  readonly staleResumeRejected: boolean;
  readonly unknownApprovalRejected: boolean;
  readonly unknownUserInputRejected: boolean;
  readonly failureClassified: boolean;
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
]);

type EventBackedCapability =
  | "reasoning"
  | "usage"
  | "toolActivity"
  | "fileChanges"
  | "diffs"
  | "taskProgress"
  | "nativeChildAgents"
  | "approvals"
  | "userQuestions"
  | "nativeWebResearch"
  | "citations";

const eventKindsByCapability: ReadonlyArray<
  readonly [EventBackedCapability, ReadonlyArray<ProviderRuntimeEvent["kind"]>]
> = [
  ["reasoning", ["reasoning-delta"]],
  ["usage", ["usage"]],
  ["toolActivity", ["tool-start", "tool-progress", "tool-success", "tool-failure"]],
  ["fileChanges", ["file-change"]],
  ["diffs", ["diff"]],
  ["taskProgress", ["task-progress", "task-list"]],
  ["nativeChildAgents", ["child-agent-activity"]],
  ["approvals", ["approval-request"]],
  ["userQuestions", ["user-input-request"]],
  ["nativeWebResearch", ["research-started", "research-completed"]],
  ["citations", ["citation"]],
];

function assertConformance(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`Provider conformance failed: ${message}`);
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
      `Provider conformance failed: ${operation} is claimed as supported but failed as ${failure.category}`,
    );
  }

  const failure = failureFromExit(exit, operation);
  assertConformance(
    failure.category === support,
    `${operation} is claimed as ${support} but failed as ${failure.category}`,
  );
  return undefined;
}

function assertEventCapabilities(
  capabilities: Record<EventBackedCapability, ProviderCapabilitySupport>,
  events: ReadonlyArray<ProviderRuntimeEvent>,
): void {
  for (const [capability, eventKinds] of eventKindsByCapability) {
    const support = capabilities[capability];
    const emitted = events.some((event) => eventKinds.includes(event.kind));
    assertConformance(
      support === "supported" ? emitted : !emitted,
      support === "supported"
        ? `${capability} is claimed as supported but no matching normalized event was emitted`
        : `${capability} is claimed as ${support} but emitted a matching normalized event`,
    );
  }
}

function assertRuntimeEvents(
  events: ReadonlyArray<ProviderRuntimeEvent>,
  expectedKinds: ReadonlyArray<ProviderRuntimeEvent["kind"]>,
  sessionId: ProviderRuntimeEvent["sessionId"],
  terminalKind?: "completed" | "interrupted",
): void {
  const eventKinds = events.map((event) => event.kind);
  assertConformance(
    eventKinds.length === expectedKinds.length &&
      eventKinds.every((kind, index) => kind === expectedKinds[index]),
    `runtime event order was ${eventKinds.join(", ")}`,
  );
  assertConformance(
    events.every((event) => event.sessionId === sessionId),
    "runtime event stream included a different provider session",
  );
  assertConformance(
    events.every((event, index) => {
      const previous = events[index - 1];
      return previous === undefined || event.sequence > previous.sequence;
    }),
    "runtime event sequences were not strictly increasing",
  );
  if (terminalKind !== undefined) {
    assertConformance(
      events.at(-1)?.kind === terminalKind,
      `${terminalKind} flow did not produce its expected terminal event`,
    );
  }
}

function collectSessionThroughTerminal(
  events: Stream.Stream<ProviderRuntimeEvent, ProviderFailure>,
  sessionId: ProviderRuntimeEvent["sessionId"],
) {
  return Stream.runCollect(
    events.pipe(
      Stream.filter((event) => event.sessionId === sessionId),
      Stream.takeUntil(
        (event) =>
          event.kind === "completed" || event.kind === "interrupted" || event.kind === "failed",
      ),
    ),
  );
}

function expectedUnknownRequestCategory(
  support: ProviderCapabilitySupport,
): ProviderFailureCategory {
  return support === "supported" ? "protocol" : support;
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

function assertCapabilityFailure<A>(
  capability: string,
  support: ProviderCapabilitySupport,
  exit: Exit.Exit<A, ProviderFailure>,
  supportedFailure: ProviderFailureCategory,
): void {
  const failure = failureFromExit(exit, capability);
  const expected = support === "supported" ? supportedFailure : support;
  assertConformance(
    failure.category === expected,
    `${capability} is claimed as ${support} but failed as ${failure.category}`,
  );
}

/**
 * The normalized reply a turn's events carry: its text deltas, joined in
 * order. Reasoning, tool, and every other event stay out of it, so nothing a
 * driver emits beside the reply can put words in it.
 */
export function normalizedReplyText(events: ReadonlyArray<ProviderRuntimeEvent>): string {
  return events.flatMap((event) => (event.kind === "text-delta" ? [event.text] : [])).join("");
}

export async function runProviderConformance(
  fixture: ProviderConformanceFixture,
): Promise<ProviderConformanceEvidence> {
  const evidence = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const probe = yield* fixture.driver.probe(fixture.probeInput);
        assertConformance(probe.readiness === "ready", "probe did not report ready");
        assertConformance(
          probe.instanceId === fixture.probeInput.instanceId,
          "probe returned a different provider instance",
        );

        const connection = yield* fixture.driver.acquire(fixture.acquireInput);
        const mode = fixture.acquireInput.mode;
        assertConformance(
          mode === undefined ||
            probe.capabilities.sessionCompaction?.[mode] !== "supported" ||
            connection.compact !== undefined,
          "session compaction is claimed as supported but the connection cannot compact",
        );
        if (probe.capabilities.serverPlacement === "supported") {
          const placed = fixture.serverPlacement;
          assertConformance(
            placed !== undefined,
            "server placement is claimed as supported but the fixture gives no placement to check it",
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              const onServer = yield* fixture.driver.acquire({
                ...fixture.acquireInput,
                serverPlacement: placed.placement,
              });
              // The host hands a placement out only with Strict off, since
              // Octant's sandbox cannot run on a server; a runtime may refuse
              // a Strict start there before it starts anything.
              yield* onServer.start({ ...fixture.sessionStart, strict: false }).pipe(Effect.result);
              yield* onServer.stop(fixture.sessionStart.sessionId).pipe(Effect.result);
            }),
          );
          assertConformance(
            placed.used(),
            "server placement is claimed as supported but the runtime did not start through the placement",
          );
        }
        let successfulEvents: ReadonlyArray<ProviderRuntimeEvent> = [];
        if (fixture.successfulTurn !== undefined) {
          const successful = fixture.successfulTurn;
          const started = yield* connection.start(successful.sessionStart);
          assertConformance(
            started.sessionId === successful.sessionStart.sessionId,
            "successful start returned a different session",
          );
          const successfulTurnEvents = yield* connection.subscribe;
          const collected = yield* Effect.forkChild(
            collectSessionThroughTerminal(successfulTurnEvents, successful.sessionStart.sessionId),
          );
          yield* connection.send(successful.turn);
          successfulEvents = Array.from(yield* Fiber.join(collected));
          assertRuntimeEvents(
            successfulEvents,
            successful.expectedEventKinds,
            successful.sessionStart.sessionId,
            "completed",
          );
          const observed = successful.observed();
          assertConformance(observed !== undefined, "successful turn did not publish observation");
          assertConformance(
            observed.capabilities.streaming === successful.expectedStreaming,
            `successful turn observed streaming as ${observed.capabilities.streaming}; expected ${successful.expectedStreaming}`,
          );
          assertEventCapabilities(observed.capabilities, successfulEvents);
          yield* connection.stop(successful.sessionStart.sessionId);
        }

        const started = yield* connection.start(fixture.sessionStart);
        assertConformance(
          started.sessionId === fixture.sessionStart.sessionId,
          "start returned a different session",
        );
        const turnEvents = yield* connection.subscribe;
        const collected = yield* Effect.forkChild(
          collectSessionThroughTerminal(turnEvents, fixture.sessionStart.sessionId),
        );
        yield* connection.send(fixture.turn);

        const interruptExit = yield* Effect.exit(
          connection.interrupt(fixture.sessionStart.sessionId),
        );
        assertSupportedOperation("interruption", probe.capabilities.interruption, interruptExit);

        const events = Array.from(yield* Fiber.join(collected));
        assertRuntimeEvents(
          events,
          fixture.expectedEventKinds,
          fixture.sessionStart.sessionId,
          probe.capabilities.interruption === "supported" ? "interrupted" : undefined,
        );
        assertEventCapabilities(probe.capabilities, events);
        if (probe.capabilities.interruption === "supported") {
          assertConformance(
            events.at(-1)?.kind === "interrupted",
            "interruption did not produce a terminal interrupted event",
          );
        } else {
          assertConformance(
            events.every((event) => event.kind !== "interrupted"),
            `interruption is claimed as ${probe.capabilities.interruption} but emitted an interrupted event`,
          );
        }

        assertConformance(
          [...successfulEvents, ...events].some((event) => event.kind === "text-delta"),
          "streamed-in-order evidence requires normalized text output",
        );
        if (fixture.expectedReply !== undefined) {
          assertConformance(
            normalizedReplyText(events) === fixture.expectedReply,
            "normalized reply text did not carry the provider's reply whole and in order",
          );
        }

        // A cancel keeps the session live (a send continues it); resume needs
        // the session released, so stop it before asking to resume.
        yield* connection.stop(fixture.sessionStart.sessionId);

        const resumeExit = yield* Effect.exit(connection.resume(fixture.resume));
        const resumed = assertSupportedOperation("resume", probe.capabilities.resume, resumeExit);
        if (probe.capabilities.resume === "supported") {
          assertConformance(
            resumed?.sessionId === fixture.resume.sessionId,
            "resume returned a different session",
          );
        }

        const staleResumeCategory =
          probe.capabilities.resume === "supported" ? "stale-resume" : probe.capabilities.resume;
        assertConformance(
          fixture.expectedFailureCategories.staleResume === staleResumeCategory,
          "stale-resume fixture category contradicts the capability report",
        );
        assertExpectedFailure(
          "stale resume",
          yield* Effect.exit(connection.resume(fixture.staleResume)),
          fixture.expectedFailureCategories.staleResume,
        );

        const unknownApprovalCategory = expectedUnknownRequestCategory(
          probe.capabilities.approvals,
        );
        assertConformance(
          fixture.expectedFailureCategories.unknownApproval === unknownApprovalCategory,
          "unknown-approval fixture category contradicts the capability report",
        );
        assertCapabilityFailure(
          "approvals",
          probe.capabilities.approvals,
          yield* Effect.exit(connection.answerApproval(fixture.unknownApproval)),
          "protocol",
        );

        const unknownUserInputCategory = expectedUnknownRequestCategory(
          probe.capabilities.userQuestions,
        );
        assertConformance(
          fixture.expectedFailureCategories.unknownUserInput === unknownUserInputCategory,
          "unknown-input fixture category contradicts the capability report",
        );
        assertCapabilityFailure(
          "userQuestions",
          probe.capabilities.userQuestions,
          yield* Effect.exit(connection.answerUserInput(fixture.unknownUserInput)),
          "protocol",
        );

        return {
          probed: true,
          capabilityHonest: true,
          usageCapabilityHonest: true,
          researchCapabilityHonest: true,
          citationsCapabilityHonest: true,
          streamedInOrder: true,
          interrupted: true,
          resumed: true,
          staleResumeRejected: true,
          unknownApprovalRejected: true,
          unknownUserInputRejected: true,
          failureClassified: true,
        };
      }),
    ),
  );

  assertConformance(fixture.isReleased(), "connection scope was not finalized");
  return { ...evidence, released: true };
}

/** One approval a runtime waits on, opened fresh for each answer the kit gives. */
export interface ProviderPendingApprovalFixture {
  readonly connection: Pick<ProviderConnection, "answerApproval">;
  readonly sessionId: ProviderApprovalAnswer["sessionId"];
  readonly requestId: string;
  /** Whether the same action, asked again in this session, would now run unasked. */
  readonly remembered: () => boolean | Promise<boolean>;
  /** The `sessionAnswer` the pending `approval-request` carried, if any. */
  readonly sessionAnswer?: "offered" | "only";
  readonly close: () => Promise<void>;
}

export interface ProviderApprovalAnswerConformanceFixture {
  /**
   * Opens a session below Full access with one approval pending, on a driver
   * whose host default persistence is `hostDefault`.
   */
  readonly pending: (
    hostDefault: NonNullable<ProviderApprovalAnswer["persistence"]>,
  ) => Promise<ProviderPendingApprovalFixture>;
  /** Whether this runtime can remember the pending action for its session and no wider. */
  readonly remembersForSession: boolean;
}

export interface ProviderApprovalAnswerConformanceEvidence {
  readonly sessionAnswerRemembered: boolean;
  readonly onceNeverRemembered: boolean;
  readonly denialNeverRemembered: boolean;
  readonly projectDefaultNeverRemembered: boolean;
}

/**
 * Holds a driver to the persistence an answer carries. The thread's setting
 * decides in place of the host's default, only `current-session` remembers,
 * a one-call answer is remembered under no setting, a denial remembers
 * nothing, and only an ask that set `sessionAnswer` is remembered at all.
 */
export async function runApprovalAnswerConformance(
  fixture: ProviderApprovalAnswerConformanceFixture,
): Promise<ProviderApprovalAnswerConformanceEvidence> {
  const answered = async (
    hostDefault: NonNullable<ProviderApprovalAnswer["persistence"]>,
    answer: Pick<ProviderApprovalAnswer, "approved" | "scope" | "persistence">,
  ): Promise<boolean> => {
    const pending = await fixture.pending(hostDefault);
    try {
      await Effect.runPromise(
        pending.connection.answerApproval({
          sessionId: pending.sessionId,
          requestId: pending.requestId,
          ...answer,
        }),
      );
      const remembered = await pending.remembered();
      // A card offers Allow for this session only where the ask says the
      // driver can keep one, so a driver that keeps an answer it did not
      // offer keeps more than the person was shown.
      assertConformance(
        !remembered || pending.sessionAnswer !== undefined,
        "a session answer was remembered on an ask that did not offer one",
      );
      return remembered;
    } finally {
      await pending.close();
    }
  };
  const session = { approved: true, persistence: "current-session" } as const;
  for (const hostDefault of ["project-default", "current-session"] as const) {
    assertConformance(
      (await answered(hostDefault, session)) === fixture.remembersForSession,
      fixture.remembersForSession
        ? `an answer kept for the session was not remembered under a ${hostDefault} host default`
        : `an answer was remembered that this runtime cannot keep to its session, under a ${hostDefault} host default`,
    );
    assertConformance(
      !(await answered(hostDefault, { ...session, scope: "once" })),
      `a one-call answer was remembered under a ${hostDefault} host default`,
    );
    assertConformance(
      !(await answered(hostDefault, { ...session, approved: false })),
      `a denial was remembered as an approval under a ${hostDefault} host default`,
    );
    assertConformance(
      !(await answered(hostDefault, { approved: true, persistence: "project-default" })),
      `an answer on a thread that keeps none for the session was remembered under a ${hostDefault} host default`,
    );
  }
  assertConformance(
    !(await answered("current-session", { approved: true, scope: "once" })),
    "a one-call answer naming no persistence was remembered",
  );
  return {
    sessionAnswerRemembered: fixture.remembersForSession,
    onceNeverRemembered: true,
    denialNeverRemembered: true,
    projectDefaultNeverRemembered: true,
  };
}

export interface ProviderSessionCompactionConformanceFixture {
  readonly driver: ProviderDriver;
  readonly probeInput: ProviderProbeInput;
  /** The mode is required: a driver may compact one mode's sessions and not another's. */
  readonly acquireInput: ProviderAcquireInput & {
    readonly mode: NonNullable<ProviderAcquireInput["mode"]>;
  };
  readonly sessionStart: ProviderSessionStart;
  /**
   * Turns that give the session something to compact. A driver may keep its
   * latest turn whole, so two or more leave an earlier one to summarize.
   */
  readonly turns: readonly [ProviderTurnInput, ...ProviderTurnInput[]];
  /** Resumes the session the start opened, from the handle it returned. */
  readonly resume: (handle: ProviderSessionHandle) => ProviderSessionResume;
  readonly compactionId: string;
  /**
   * Present when the fixture's runtime holds a compaction open until this is
   * called, so the harness can offer a turn while it is still pending.
   */
  readonly releaseCompaction?: () => void;
  readonly isReleased: () => boolean;
}

export interface ProviderSessionCompactionConformanceEvidence {
  readonly claim: ProviderCapabilitySupport;
  /** True when the driver claims compaction and compacted a session. */
  readonly compacted: boolean;
  /** True when a turn offered while the compaction was pending was refused. */
  readonly turnRefusedWhileCompacting: boolean;
  readonly released: boolean;
}

/** How long a requested compaction's event may trail the call's answer through the queue. */
const COMPACTION_EVENT_GRACE = "2 seconds";

/**
 * Holds a driver to its session-compaction claim for one mode. A claim of
 * `supported` needs `compact` on the connection, a `context-compacted` event
 * with trigger `requested` for the session by the time `compact` resolves as
 * `compacted`, and a session that still resumes afterwards. `unsupported`
 * needs no `compact` at all, and `unavailable` (an install too old for the
 * request) needs any `compact` to refuse as `runtime-version-unsupported`
 * without touching the session.
 */
export async function runSessionCompactionConformance(
  fixture: ProviderSessionCompactionConformanceFixture,
): Promise<ProviderSessionCompactionConformanceEvidence> {
  const evidence = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const probe = yield* fixture.driver.probe(fixture.probeInput);
        assertConformance(probe.readiness === "ready", "probe did not report ready");
        const claim =
          probe.capabilities.sessionCompaction?.[fixture.acquireInput.mode] ?? "unsupported";
        const connection = yield* fixture.driver.acquire(fixture.acquireInput);
        const compact = connection.compact;
        if (claim === "unsupported") {
          assertConformance(
            compact === undefined,
            "session compaction is claimed as unsupported but the connection offers to compact",
          );
          return { claim, compacted: false, turnRefusedWhileCompacting: false };
        }
        assertConformance(
          claim === "unavailable" || compact !== undefined,
          "session compaction is claimed as supported but the connection cannot compact",
        );

        const sessionId = fixture.sessionStart.sessionId;
        const handle = yield* connection.start(fixture.sessionStart);
        // Each turn is followed by a stop and a resume, as the host runs them.
        for (const input of fixture.turns) {
          const turnEvents = yield* connection.subscribe;
          const turn = yield* Effect.forkChild(
            collectSessionThroughTerminal(turnEvents, sessionId),
          );
          yield* connection.send(input);
          const turnEnded = Array.from(yield* Fiber.join(turn)).at(-1);
          assertConformance(
            turnEnded?.kind === "completed",
            "a turn before compaction did not complete",
          );
          yield* connection.stop(sessionId);
          yield* connection.resume(fixture.resume(handle));
        }

        if (compact === undefined) {
          return { claim, compacted: false, turnRefusedWhileCompacting: false };
        }
        const compactionEvents = yield* connection.subscribe;
        const requested = yield* Effect.forkChild(
          Stream.runCollect(
            compactionEvents.pipe(
              Stream.filter((event) => event.sessionId === sessionId),
              Stream.takeUntil(
                (event) => event.kind === "context-compacted" && event.trigger === "requested",
              ),
            ),
          ),
        );
        const compacting = yield* Effect.forkChild(
          compact({ sessionId, compactionId: fixture.compactionId }),
          { startImmediately: true },
        );
        // A turn sent while the compaction is pending would be planned over
        // it, or would take the compaction's report as its own reply.
        let turnRefusedWhileCompacting = false;
        if (claim === "supported" && fixture.releaseCompaction !== undefined) {
          yield* Effect.yieldNow;
          const sent = yield* Effect.exit(connection.send(fixture.turns[0]));
          assertConformance(
            Exit.isFailure(sent),
            "a turn was accepted while a compaction was pending",
          );
          turnRefusedWhileCompacting = true;
        }
        fixture.releaseCompaction?.();
        const result = yield* Fiber.join(compacting);
        if (claim === "unavailable") {
          assertConformance(
            result.kind === "refused" && result.reason === "runtime-version-unsupported",
            `session compaction is claimed as unavailable but compact answered ${result.kind}`,
          );
          yield* Fiber.interrupt(requested);
          return { claim, compacted: false, turnRefusedWhileCompacting };
        }
        assertConformance(
          result.kind === "compacted",
          `session compaction is claimed as supported but compact answered ${result.kind}`,
        );
        const seen = yield* Fiber.join(requested).pipe(
          Effect.timeoutOrElse({
            duration: COMPACTION_EVENT_GRACE,
            orElse: () =>
              Effect.fail(
                new Error(
                  "Provider conformance failed: compact resolved without a requested context-compacted event",
                ),
              ),
          }),
          Effect.orDie,
        );
        assertConformance(
          Array.from(seen).some(
            (event) => event.kind === "context-compacted" && event.trigger === "requested",
          ),
          "compact resolved without a requested context-compacted event",
        );

        // A compacted session must carry on: the host's next turn resumes it.
        yield* connection.stop(sessionId);
        const resumed = yield* connection.resume(fixture.resume(handle));
        assertConformance(
          resumed.sessionId === sessionId,
          "the compacted session resumed as a different session",
        );
        yield* connection.stop(sessionId);
        return { claim, compacted: true, turnRefusedWhileCompacting };
      }),
    ),
  );
  assertConformance(fixture.isReleased(), "connection scope was not finalized");
  return { ...evidence, released: true };
}
