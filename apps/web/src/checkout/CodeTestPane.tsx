import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId, CodeTestRunId } from "@octant/contracts/checkout-threads";
import type {
  CodeOperationId,
  CodeOperationResult,
  CodeRepositoryTestStatus,
  CodeRepositoryTestWait,
} from "@octant/contracts/code-operations";
import type {
  CodeRepositoryTestConcern,
  CodeRepositoryTestDefinition,
} from "@octant/contracts/code-test-definitions";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { useEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { DotMeter } from "../ui/DotMeter";
import { StatusMark } from "../ui/StatusMark";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { ChevronDown, ChevronRight, FlaskConical, Play } from "../ui/icons";
import { ToolHead, ToolPart } from "../surface/ToolParts";
import {
  readTestOutput,
  shownFailure,
  type TestFailureReading,
  type TestOutputReading,
} from "./testOutputReading";
import "./code-test-pane.css";

type TestResult = Extract<CodeOperationResult, { readonly kind: "repository-test-state" }>;

/**
 * The run this pane started and has not yet seen settle.
 *
 * `approval` is the phase before the command is submitted: the ids are already
 * the run's, but a refused approval returns the pane to idle without a run.
 * `running` is the submitted run the host is executing. `cancelling` is a
 * cancellation the pane is waiting on; the run itself still owns the verdict,
 * so the pane keeps the run's identity until its own call settles.
 *
 * `followed` is a run this pane has no open call for: it was started before the
 * pane opened, or the call was lost. The host's status ends that one.
 */
type ActiveTestRun = {
  readonly testRunId: CodeTestRunId;
  readonly definitionName: string;
  readonly state: "approval" | "running" | "cancelling";
  readonly followed?: true;
  /** What holds the command that has not started yet, as the host says it. */
  readonly waitingFor?: CodeRepositoryTestWait;
};

/** How often the host is asked what a run is doing, while one is going. */
const STATUS_INTERVAL_MS = 1_000;
/** The first looks come closer together, so a run that must wait says so at once. */
const FIRST_STATUS_MS = 250;
const FIRST_LOOKS = 4;
/** Looks at a run the host no longer holds, while its result is being written. */
const ENDED_LOOKS = 5;

export interface CodeTestPaneProps {
  /** The run the host was already on when the pane opened. */
  readonly active?: CodeRepositoryTestStatus["active"];
  readonly client: Pick<
    CheckoutThreadClient,
    "executeOperation" | "operationContent" | "readTestStatus"
  >;
  readonly createOperationId: () => CodeOperationId;
  readonly createTestRunId: () => CodeTestRunId;
  readonly definitions: ReadonlyArray<CodeRepositoryTestDefinition>;
  readonly executionPolicy: ProviderExecutionPolicy;
  /** The checkout's folder by name, so a test that runs at its top says where. */
  readonly folderName?: string;
  readonly onOpenModeMenu?: () => void;
  /** Opens Settings where this computer's limits on new work, and the pause, are. */
  readonly onOpenResourceSettings?: () => void;
  /** Opens a failure's file, named from the checkout's top. */
  readonly onOpenFile?: (relativePath: string) => void;
  /** Adds a request about one failure to the thread's unsent message, which the person sends. */
  readonly onAskToFix?: (request: string) => void;
  readonly requestApproval?: (input: {
    readonly command: Parameters<CheckoutThreadClient["executeOperation"]>[0];
  }) => Promise<boolean>;
  readonly result?: TestResult;
  readonly scope: { readonly checkoutId: CodeCheckoutId; readonly threadId: ThreadId };
}

export function CodeTestPane(props: CodeTestPaneProps) {
  const [selectedId, setSelectedId] = useState<CodeRepositoryTestDefinition["id"]>();
  const [result, setResult] = useState<TestResult | undefined>(props.result);
  const [activeRun, setActiveRun] = useState<ActiveTestRun>();
  const [evidence, setEvidence] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [outputAt, setOutputAt] = useState<{ readonly name: string }>();
  const [asked, setAsked] = useState(false);
  // The ref rejects a second submission that arrives before React re-renders
  // the disabled button, which is what makes a double click unable to start two
  // runs. The state drives the disabled button the user sees.
  const activeRunRef = useRef<ActiveTestRun | undefined>(undefined);
  const selected =
    props.definitions.find((definition) => definition.id === selectedId) ?? props.definitions[0];

  useEffect(() => setResult(props.result), [props.result]);
  useEffect(() => {
    let active = true;
    setEvidence(undefined);
    setAsked(false);
    setOutputAt(undefined);
    if (result?.evidence === undefined) return () => void (active = false);
    void props.client
      .operationContent(props.scope.threadId, result.operationId, result.evidence.contentId)
      .then((bytes) => {
        if (active) setEvidence(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      })
      .catch(() => {
        if (active)
          setFailure("Repository test evidence is unavailable. Rerun the test for output.");
      });
    return () => void (active = false);
  }, [props.client, props.scope.threadId, result]);

  const { client, definitions } = props;
  const { checkoutId, threadId } = props.scope;
  const reported = props.active;
  useEffect(() => {
    if (reported === undefined || activeRunRef.current !== undefined) return;
    const definition = definitions.find((candidate) => candidate.id === reported.definitionId);
    if (definition !== undefined) setSelectedId(definition.id);
    const found: ActiveTestRun = {
      testRunId: reported.testRunId,
      definitionName: definition?.name ?? "test",
      state: "running",
      followed: true,
      ...(reported.waitingFor === undefined ? {} : { waitingFor: reported.waitingFor }),
    };
    activeRunRef.current = found;
    setActiveRun(found);
  }, [definitions, reported]);

  // While a run is going the host says whether its command has started, and
  // what holds it when it has not. A read that fails says nothing about the
  // run, so the last words stand until the next one.
  const followedRunId =
    activeRun === undefined || activeRun.state === "approval" ? undefined : activeRun.testRunId;
  useEffect(() => {
    if (followedRunId === undefined || client.readTestStatus === undefined) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let endedLooks = 0;
    let looks = 0;
    const look = async () => {
      looks += 1;
      try {
        const status = await client.readTestStatus?.(threadId, checkoutId, controller.signal);
        const current = activeRunRef.current;
        if (controller.signal.aborted || current?.testRunId !== followedRunId) return;
        if (status?.active?.testRunId === followedRunId) {
          endedLooks = 0;
          const { waitingFor } = status.active;
          if (waitingFor !== current.waitingFor) {
            const { waitingFor: _before, ...rest } = current;
            const next = waitingFor === undefined ? rest : { ...rest, waitingFor };
            activeRunRef.current = next;
            setActiveRun(next);
          }
        } else if (current.followed === true) {
          endedLooks += 1;
          const finished = status?.result?.testRunId === followedRunId ? status.result : undefined;
          if (finished !== undefined || endedLooks >= ENDED_LOOKS) {
            activeRunRef.current = undefined;
            setActiveRun(undefined);
            if (finished !== undefined) setResult(finished);
            else setFailure("The test's result could not be read. Run it again.");
            return;
          }
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = setTimeout(
        () => void look(),
        looks < FIRST_LOOKS ? FIRST_STATUS_MS : STATUS_INTERVAL_MS,
      );
    };
    timer = setTimeout(() => void look(), FIRST_STATUS_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [checkoutId, client, followedRunId, threadId]);

  /** Keeps to a run the host still has when its own call was lost, as over a dropped connection. */
  const followLostRun = async (run: ActiveTestRun): Promise<boolean> => {
    try {
      const status = await client.readTestStatus?.(threadId, checkoutId);
      const current = activeRunRef.current;
      if (status?.active?.testRunId !== run.testRunId || current?.testRunId !== run.testRunId)
        return false;
      beginRun({ ...current, followed: true });
      return true;
    } catch {
      return false;
    }
  };

  const beginRun = (run: ActiveTestRun): void => {
    activeRunRef.current = run;
    setActiveRun(run);
  };
  const endRun = (): void => {
    activeRunRef.current = undefined;
    setActiveRun(undefined);
  };

  const run = async () => {
    if (selected === undefined || props.executionPolicy === "plan") return;
    if (activeRunRef.current !== undefined) return;
    const operationId = props.createOperationId();
    const testRunId = props.createTestRunId();
    const command = {
      kind: "run-repository-test",
      operationId,
      testRunId,
      definition: selected,
      ...props.scope,
    } as const;
    setFailure(undefined);
    if (decidesCodeEffectsByApproval(props.executionPolicy)) {
      beginRun({ testRunId, definitionName: selected.name, state: "approval" });
      let approved = false;
      try {
        approved = (await props.requestApproval?.({ command })) === true;
      } catch {
        endRun();
        setFailure("Repository test approval failed. Retry when this computer is reachable.");
        return;
      }
      if (!approved) {
        endRun();
        return;
      }
    }
    const submitted: ActiveTestRun = {
      testRunId,
      definitionName: selected.name,
      state: "running",
    };
    beginRun(submitted);
    try {
      const next = await props.client.executeOperation(command);
      if (next.kind === "repository-test-state") setResult(next);
      if (next.kind === "operation-failed") setFailure(next.failure.message);
    } catch {
      if (await followLostRun(submitted)) return;
      setFailure("Repository test command failed. Reconnect and retry.");
    }
    endRun();
  };

  const cancel = async () => {
    const current = activeRunRef.current;
    if (current === undefined || current.state !== "running" || props.executionPolicy === "plan") {
      return;
    }
    const operationId = props.createOperationId();
    const command = {
      kind: "cancel-repository-test",
      operationId,
      testRunId: current.testRunId,
      ...props.scope,
    } as const;
    setFailure(undefined);
    // Entering the cancelling phase before the approval prompt keeps a second
    // click from raising a second cancellation; a refusal puts the run back.
    beginRun({ ...current, state: "cancelling" });
    const isStillThisRun = () => activeRunRef.current?.testRunId === current.testRunId;
    const resumeRunning = () => {
      const after = activeRunRef.current;
      if (
        after !== undefined &&
        after.testRunId === current.testRunId &&
        after.state === "cancelling"
      ) {
        beginRun({ ...after, state: "running" });
      }
    };
    if (decidesCodeEffectsByApproval(props.executionPolicy)) {
      let approved = false;
      try {
        approved = (await props.requestApproval?.({ command })) === true;
      } catch {
        resumeRunning();
        setFailure("Repository test cancellation failed. Reconnect and retry.");
        return;
      }
      if (!approved) {
        resumeRunning();
        return;
      }
    }
    // The run may have settled while the approval was open; a cancellation for
    // a run that already finished would only report it as unavailable.
    if (activeRunRef.current?.state !== "cancelling") return;
    let cancellationFailure: string | undefined;
    try {
      const next = await props.client.executeOperation(command);
      if (next.kind === "operation-failed") cancellationFailure = next.failure.message;
    } catch {
      cancellationFailure = "Repository test cancellation failed. Reconnect and retry.";
    }
    // A delivered cancellation keeps the cancelling phase until the run's own
    // call ends it, so the pane cannot briefly offer a second Cancel for a run
    // that is already stopping. Only a refusal or failure returns the run to
    // running, and only while this run is still the active one.
    if (cancellationFailure !== undefined && isStillThisRun()) {
      setFailure(cancellationFailure);
      resumeRunning();
    }
  };

  // Before any run the pane is the tools' one empty state, with Run as its
  // action: a "Not run" strip over a card at the top left the rest of the
  // pane empty, unlike every other tool with nothing to show yet.
  const idle =
    selected !== undefined &&
    props.definitions.length === 1 &&
    props.executionPolicy !== "plan" &&
    activeRun === undefined &&
    result === undefined &&
    failure === undefined;
  if (idle || props.definitions.length === 0) {
    return (
      <section aria-label="Repository tests" className="code-delivery-pane code-test-pane">
        <h2 className="visually-hidden">Repository tests</h2>
        {selected === undefined ? (
          <OctantEmpty
            detail="This checkout names no test command to run."
            icon={<FlaskConical aria-hidden="true" size={16} />}
            layout="line"
            title="No tests to run"
          />
        ) : (
          // The card form, as Navigator draws it, so the command can be set
          // in the mono face: the line form's sentence is plain text only.
          <OctantEmpty
            action={
              // Every tool state's action: 32px, its label the sentence's size.
              <OctantButton
                aria-label={`Run ${selected.name}`}
                className="text-xs"
                onClick={() => void run()}
                type="button"
                variant="secondary"
              >
                <Play aria-hidden="true" size={16} />
                Run
              </OctantButton>
            }
            className="shell-state outline-0"
            icon={<FlaskConical aria-hidden="true" size={16} />}
            message={
              <>
                Runs <code className="code">{selected.argv.join(" ")}</code> in{" "}
                {runFolder(selected.cwd, props.folderName)}.
              </>
            }
            role="status"
            title="No test run yet"
          />
        )}
      </section>
    );
  }
  const reading =
    activeRun !== undefined || evidence === undefined ? undefined : readTestOutput(evidence);
  // A run stopped before it printed anything keeps an empty output, which is
  // nothing to show rather than an empty box.
  const printed =
    activeRun !== undefined || evidence === undefined || evidence.trim() === ""
      ? undefined
      : withoutLeadingBlankLines(evidence);
  const passedWhole = result?.state === "completed" && result.verdict === "passed";
  // The host's verdict decides a run. A suite that never loaded, or a run that
  // was stopped, is in no count, so the counts alone would call it a pass.
  const countsSayAll = result === undefined || countsSayOutcome(result, reading);
  const mark = activeRun === undefined ? outcomeMark(result) : undefined;
  return (
    <section aria-label="Repository tests" className="code-delivery-pane code-test-pane">
      <h2 className="visually-hidden">Repository tests</h2>
      <div className="tool-pane code-test-pane__body">
        <ToolHead
          {...(mark === undefined ? {} : { lead: <StatusMark state={mark} /> })}
          actions={
            selected === undefined ? undefined : (
              <>
                {props.definitions.length > 1 ? (
                  <OctantSelectField
                    aria-label="Test definition"
                    onValueChange={(value) => setSelectedId(value as never)}
                    options={props.definitions.map((definition) => ({
                      id: definition.id,
                      label: definitionLabel(definition.name),
                    }))}
                    value={selected.id}
                  />
                ) : null}
                {runAction(selected)}
              </>
            )
          }
          live
          note={
            selected === undefined ? undefined : (
              <>
                {ranLine(selected, props.folderName)}
                {reading?.duration === undefined ? null : ` · ${reading.duration}`}
              </>
            )
          }
          title={headline(activeRun, result, reading, selected)}
        />
        {reading === undefined || !countsSayAll ? null : (
          <TestShare failed={reading.failed} passed={reading.passed} />
        )}
        {props.executionPolicy !== "plan" ? null : (
          <div className="code-test-pane__plan-notice">
            <p>Plan access is read-only.</p>
            {props.onOpenModeMenu === undefined ? null : (
              <OctantButton
                onClick={props.onOpenModeMenu}
                size="sm"
                type="button"
                variant="secondary"
              >
                Change access
              </OctantButton>
            )}
          </div>
        )}
        {activeRun?.waitingFor === undefined || activeRun.state === "cancelling" ? null : (
          <div className="code-test-pane__waiting">
            <p>{waitingCopy(activeRun.waitingFor)}</p>
            {props.onOpenResourceSettings === undefined ? null : (
              <OctantButton
                onClick={props.onOpenResourceSettings}
                size="sm"
                type="button"
                variant="secondary"
              >
                Open Settings
              </OctantButton>
            )}
          </div>
        )}
        {activeRun !== undefined || result === undefined || result.concerns.length === 0 ? null : (
          <OctantAlert layout="row" tone="warning">
            {result.concerns.map(concernLabel).join(" · ")}
          </OctantAlert>
        )}
        {failure === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            {failure}
          </OctantAlert>
        )}
        {/* A reading already says what failed and how much passed, and a pass
            is the head's own word. Otherwise a sentence says what happened. */}
        {activeRun !== undefined ||
        result === undefined ||
        passedWhole ||
        (reading !== undefined && countsSayAll) ? null : (
          <p className="tool-part__empty">{outcomeCopy(result)}</p>
        )}
        {reading === undefined || reading.failures.length === 0 ? null : (
          <ToolPart label="Failed" {...(reading.failed > 1 ? { count: reading.failed } : {})}>
            <ul className="code-test-pane__failures">
              {reading.failures.map((failed) => (
                <TestFailure
                  failure={failed}
                  key={`${failed.file ?? ""}:${failed.name}`}
                  {...(props.onAskToFix === undefined || selected === undefined
                    ? {}
                    : { onAskToFix: () => ask(fixRequest(failed, selected)) })}
                  {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
                  onSeeOutput={() => setOutputAt({ name: failed.name })}
                  folder={selected?.cwd ?? "."}
                />
              ))}
            </ul>
            {asked ? (
              <p className="tool-part__empty" role="status">
                Added to your message. Send it when you are ready.
              </p>
            ) : null}
          </ToolPart>
        )}
        {reading === undefined || reading.passedFiles.length === 0 ? null : (
          <ToolPart count={reading.passed} label="Passed">
            <ul className="tool-rows">
              {reading.passedFiles.map((file) => (
                <li className="tool-row" key={file.file}>
                  <StatusMark state={{ glyph: "check-circle", tone: "positive" }} />
                  <span className="tool-row__name" title={file.file}>
                    {file.file}
                  </span>
                  {file.tests === undefined ? null : (
                    <span className="tool-row__meta">
                      {file.tests === 1 ? "1 test" : `${String(file.tests)} tests`}
                    </span>
                  )}
                  {file.duration === undefined ? null : (
                    <span className="tool-row__meta">{file.duration}</span>
                  )}
                </li>
              ))}
            </ul>
          </ToolPart>
        )}
        {/* A runner that prints its tests and not its files is listed by test. */}
        {reading === undefined ||
        reading.passedFiles.length > 0 ||
        reading.passedTests.length === 0 ? null : (
          <ToolPart count={reading.passed} label="Passed">
            <ul className="tool-rows">
              {reading.passedTests.map((test, index) => (
                <li className="tool-row" key={`${String(index)}:${test.name}`}>
                  <StatusMark state={{ glyph: "check-circle", tone: "positive" }} />
                  <span className="tool-row__name" title={test.name}>
                    {test.name}
                  </span>
                  {test.duration === undefined ? null : (
                    <span className="tool-row__meta">{test.duration}</span>
                  )}
                </li>
              ))}
            </ul>
          </ToolPart>
        )}
        {selected === undefined || selected.artifactPaths.length === 0 ? null : (
          <ToolPart label="Artifacts">
            <ul className="tool-rows">
              {selected.artifactPaths.map((path) => (
                <li className="tool-row" key={path}>
                  <span className="tool-row__name">{path}</span>
                </li>
              ))}
            </ul>
          </ToolPart>
        )}
        {printed === undefined ? null : reading === undefined ? (
          <pre className="tool-well">{printed}</pre>
        ) : (
          <TestOutput
            open={
              reading.failed > reading.failures.length || (!passedWhole && reading.failed === 0)
            }
            {...(outputAt === undefined ? {} : { at: outputAt })}
          >
            {printed}
          </TestOutput>
        )}
      </div>
    </section>
  );

  function ask(request: string) {
    props.onAskToFix?.(request);
    setAsked(true);
  }

  function runAction(definition: CodeRepositoryTestDefinition) {
    if (props.executionPolicy === "plan") return null;
    if (activeRun === undefined) {
      // The head already says what ran, so the button says Run and carries
      // the test's name only in its accessible name.
      return (
        <OctantButton
          aria-label={`Run ${definition.name}`}
          onClick={() => void run()}
          type="button"
          variant="secondary"
        >
          <Play aria-hidden="true" size={16} />
          Run
        </OctantButton>
      );
    }
    if (activeRun.state === "approval") {
      return (
        <OctantButton disabled type="button" variant="secondary">
          Starting…
        </OctantButton>
      );
    }
    return (
      <OctantButton
        disabled={activeRun.state === "cancelling"}
        onClick={() => void cancel()}
        type="button"
        variant="secondary"
      >
        {activeRun.state === "cancelling" ? "Cancelling…" : "Cancel test"}
      </OctantButton>
    );
  }
}

/** What the run came to, in the words a person would use first. */
function headline(
  activeRun: ActiveTestRun | undefined,
  result: TestResult | undefined,
  reading: TestOutputReading | undefined,
  selected: CodeRepositoryTestDefinition | undefined,
): string {
  if (activeRun !== undefined) {
    if (activeRun.state === "approval")
      return `Waiting for approval to run ${activeRun.definitionName}…`;
    if (activeRun.state === "cancelling") return `Cancelling ${activeRun.definitionName}…`;
    return activeRun.waitingFor === undefined
      ? `Running ${activeRun.definitionName}…`
      : `Waiting to start ${activeRun.definitionName}`;
  }
  if (result === undefined)
    return selected === undefined ? "Tests" : definitionLabel(selected.name);
  if (reading !== undefined) {
    const parts = [
      countsSayOutcome(result, reading) ? undefined : resultLabel(result),
      reading.failed > 0 ? `${String(reading.failed)} failed` : undefined,
      `${String(reading.passed)} passed`,
      reading.skipped > 0 ? `${String(reading.skipped)} skipped` : undefined,
    ];
    return parts.filter((part) => part !== undefined).join(", ");
  }
  return resultLabel(result);
}

/** What the run came to as a mark, for an ending that is a pass or a failure. */
function outcomeMark(
  result: TestResult | undefined,
): Pick<StatusPresentation, "glyph" | "tone"> | undefined {
  if (result?.state === "failed") return { glyph: "x-circle", tone: "negative" };
  if (result?.state !== "completed") return undefined;
  if (result.verdict === "passed") return { glyph: "check-circle", tone: "positive" };
  return result.verdict === "failed" ? { glyph: "x-circle", tone: "negative" } : undefined;
}

/** The command and, where it says something, the folder it ran in. */
function ranLine(definition: CodeRepositoryTestDefinition, folderName: string | undefined): string {
  const command = definition.argv.join(" ");
  const atTop = definition.cwd.replace(/^\.\/?/, "").replace(/\/$/, "") === "";
  return atTop && folderName === undefined
    ? command
    : `${command} in ${runFolder(definition.cwd, folderName)}`;
}

/** Why the test has not started, and that it needs nothing more to start. */
function waitingCopy(waitingFor: CodeRepositoryTestWait): string {
  switch (waitingFor) {
    case "paused":
      return "New work is paused on this computer. The test starts by itself when you press Resume in Settings › This computer.";
    case "computer-busy":
      return "This computer is busy, and other apps count too. The test starts by itself when there is room. The limit is in Settings › This computer.";
    case "low-memory":
      return "This computer is low on memory, and other apps count too. The test starts by itself when there is room. The limit is in Settings › This computer.";
    case "other-commands":
      return "Other commands are running first. The test starts by itself when one of them finishes. How many may run at once is in Settings › This computer.";
  }
}

/** The same reasons, said of a run that ended while it waited. */
function neverStartedCopy(waitingFor: CodeRepositoryTestWait): string {
  const held: Record<CodeRepositoryTestWait, string> = {
    paused: "new work was paused in Settings › This computer",
    "computer-busy": "this computer was busy",
    "low-memory": "this computer was low on memory",
    "other-commands": "other commands were running first",
  };
  return `The test never started: ${held[waitingFor]}. Run it again when you are ready.`;
}

/** Whether the counted tests already show how the run ended: passed, or with a failure named. */
function countsSayOutcome(result: TestResult, reading: TestOutputReading | undefined): boolean {
  if (result.state !== "completed") return false;
  if (result.verdict === "passed") return true;
  return result.verdict === "failed" && reading !== undefined && reading.failed > 0;
}

/** The share that passed and failed, drawn; the head says it in numbers. */
function TestShare(props: { readonly passed: number; readonly failed: number }) {
  const total = props.passed + props.failed;
  if (total === 0) return null;
  // One failure among thousands still has dots to be seen by.
  const failed = props.failed === 0 ? 0 : Math.max(props.failed / total, 0.02);
  return (
    <DotMeter
      className="tool-meter code-test-pane__share"
      parts={[
        { key: "passed", share: 1 - failed, tone: "positive" },
        { key: "failed", share: failed, tone: "negative" },
      ]}
      share={1}
    />
  );
}

function TestFailure(props: {
  readonly failure: TestFailureReading;
  /** The folder the test ran in, which its file names start from. */
  readonly folder: string;
  readonly onAskToFix?: () => void;
  readonly onOpenFile?: (relativePath: string) => void;
  readonly onSeeOutput: () => void;
}) {
  const { failure, onOpenFile } = props;
  const shown = shownFailure(failure);
  const file = failure.file === undefined ? undefined : checkoutPath(props.folder, failure.file);
  const compared = shown.expected !== undefined && shown.received !== undefined;
  return (
    <li>
      <div className="tool-row">
        <StatusMark state={{ glyph: "x-circle", tone: "negative" }} />
        <span className="tool-row__name" title={failure.name}>
          {failure.name}
        </span>
        {failure.file === undefined ? null : (
          <span className="tool-row__meta" title={failure.file}>
            {failure.file.split("/").at(-1)}
            {failure.line === undefined ? null : `:${String(failure.line)}`}
          </span>
        )}
      </div>
      {compared ? (
        <pre className="tool-well code-test-pane__compared">
          {shown.message === undefined ? null : <b>{shown.message}</b>}
          <span>Expected</span> <ins>{shown.expected}</ins>
          {"\n"}
          <span>Received</span> <del>{shown.received}</del>
        </pre>
      ) : shown.message === undefined ? null : (
        <pre className="tool-well">{shown.message}</pre>
      )}
      {props.onAskToFix === undefined &&
      (onOpenFile === undefined || file === undefined) &&
      !shown.cut ? null : (
        <div className="code-test-pane__failure-actions">
          {props.onAskToFix === undefined ? null : (
            <OctantButton onClick={props.onAskToFix} size="sm" type="button" variant="secondary">
              Ask the agent to fix it
            </OctantButton>
          )}
          {onOpenFile === undefined || file === undefined ? null : (
            <OctantButton onClick={() => onOpenFile(file)} size="sm" type="button" variant="ghost">
              Open file
            </OctantButton>
          )}
          {shown.cut ? (
            <OctantButton onClick={props.onSeeOutput} size="sm" type="button" variant="ghost">
              See all in Output
            </OctantButton>
          ) : null}
        </div>
      )}
    </li>
  );
}

/** What the runner printed, whole, behind its name, or open at one failure. */
function TestOutput(props: {
  readonly open: boolean;
  /** The failure to show; a new object asks again. */
  readonly at?: { readonly name: string };
  readonly children: string;
}) {
  const { at } = props;
  const [open, setOpen] = useState(props.open);
  const toggle = useRef<HTMLButtonElement>(null);
  const place = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (at === undefined) return;
    setOpen(true);
    toggle.current?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    if (open && at !== undefined) place.current?.scrollIntoView?.({ block: "start" });
  }, [at, open]);
  // A runner names a failure again, with its values, in the list it ends on.
  const named = at === undefined ? -1 : props.children.lastIndexOf(at.name);
  const from = named === -1 ? 0 : props.children.lastIndexOf("\n", named) + 1;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section aria-label="Output" className="tool-part">
      <OctantButton
        aria-expanded={open}
        className="tool-part__head code-test-pane__output-toggle"
        onClick={() => setOpen(!open)}
        ref={toggle}
        type="button"
        variant="bare"
      >
        <span className="tool-part__name">Output</span>
        <Chevron aria-hidden="true" size={12} />
      </OctantButton>
      {open ? (
        <pre className="tool-well">
          {props.children.slice(0, from)}
          <span ref={place}>{props.children.slice(from)}</span>
        </pre>
      ) : null}
    </section>
  );
}

/** A package script prints empty lines before the runner says anything. */
function withoutLeadingBlankLines(output: string): string {
  return output.replace(/^(?:[ \t]*\r?\n)+/u, "");
}

function checkoutPath(folder: string, file: string): string {
  const inner = folder.replace(/^\.\/?/, "").replace(/\/$/, "");
  return inner === "" ? file : `${inner}/${file}`;
}

/** The message "Ask the agent to fix it" leaves for the person to send. */
function fixRequest(failure: TestFailureReading, definition: CodeRepositoryTestDefinition): string {
  const where =
    failure.file === undefined ? "" : ` in ${checkoutPath(definition.cwd, failure.file)}`;
  const shown = shownFailure(failure);
  const compared =
    shown.expected === undefined || shown.received === undefined
      ? ""
      : ` It expected ${shown.expected} and received ${shown.received}.`;
  const said = shown.message === undefined ? "" : ` It says: ${shown.message}`;
  return `Fix the failing test "${failure.name}"${where}.${said}${compared} Run \`${definition.argv.join(" ")}\` to check it.`;
}

/**
 * Where the test runs, by folder name. The definition names its folder from
 * the checkout's top, so a test there read "Working directory: ." (2026-12-17).
 */
export function runFolder(cwd: string, folderName: string | undefined): string {
  const inner = cwd.replace(/^\.\/?/, "").replace(/\/$/, "");
  if (inner.length === 0) return folderName ?? "the checkout's top folder";
  return folderName === undefined ? inner : `${folderName}/${inner}`;
}

/**
 * A definition's name as a label. A name read from a package script ("test")
 * in bold lower case looked like the raw script name, not a title.
 */
function definitionLabel(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function resultLabel(result: TestResult | undefined): string {
  if (result === undefined) return "Not run";
  if (result.neverStarted !== undefined) return "Not started";
  if (result.state === "completed")
    return result.verdict.slice(0, 1).toUpperCase() + result.verdict.slice(1);
  return result.state.slice(0, 1).toUpperCase() + result.state.slice(1);
}

/**
 * What the pane tells the user to do next about a settled run. Completion alone
 * is not actionable — a passing suite, a failing suite, a cancelled run, and an
 * inconclusive one all need different words to be distinguishable.
 */
function outcomeCopy(result: TestResult): string {
  if (result.neverStarted !== undefined) return neverStartedCopy(result.neverStarted);
  switch (result.state) {
    case "completed":
      switch (result.verdict) {
        case "passed":
          return "All tests passed.";
        case "failed":
          return "Tests failed. Review the output, fix the failures, and run again.";
        case "cancelled":
          return "The test run was cancelled before it finished.";
        case "inconclusive":
          return "The run finished without a verdict. Review the output and run again.";
        case "unavailable":
          return "The test runner could not report a verdict. Check the checkout and run again.";
      }
    case "interrupted":
      return "The test run was interrupted. Run it again to get a verdict.";
    case "unavailable":
      return "The test could not run in this checkout. Check the definition and run again.";
    case "failed":
      return "The test command failed before a verdict. Reconnect and run again.";
    case "running":
      return "This run is still in progress.";
  }
}

function concernLabel(concern: CodeRepositoryTestConcern): string {
  const labels: Record<CodeRepositoryTestConcern, string> = {
    "output-truncated": "Output truncated",
    "artifact-truncated": "Artifact truncated",
    "missing-artifact": "Artifact missing",
    "artifact-read-unavailable": "Artifact unavailable",
    timeout: "Timed out",
    "parser-failed": "Result parser failed",
    "cleanup-uncertain": "Cleanup uncertain",
  };
  return labels[concern];
}
