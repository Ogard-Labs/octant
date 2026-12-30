import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId, CodeTestRunId } from "@octant/contracts/checkout-threads";
import type { CodeOperationId, CodeOperationResult } from "@octant/contracts/code-operations";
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
import { StatusMark } from "../ui/StatusMark";
import { ChevronDown, ChevronRight, FlaskConical, Play } from "../ui/icons";
import { ToolHead, ToolPart } from "../surface/ToolParts";
import {
  readTestOutput,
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
 */
type ActiveTestRun = {
  readonly operationId: CodeOperationId;
  readonly testRunId: CodeTestRunId;
  readonly definitionName: string;
  readonly state: "approval" | "running" | "cancelling";
};

export interface CodeTestPaneProps {
  readonly client: Pick<CheckoutThreadClient, "executeOperation" | "operationContent">;
  readonly createOperationId: () => CodeOperationId;
  readonly createTestRunId: () => CodeTestRunId;
  readonly definitions: ReadonlyArray<CodeRepositoryTestDefinition>;
  readonly executionPolicy: ProviderExecutionPolicy;
  /** The checkout's folder by name, so a test that runs at its top says where. */
  readonly folderName?: string;
  readonly onOpenModeMenu?: () => void;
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
      beginRun({ operationId, testRunId, definitionName: selected.name, state: "approval" });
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
    beginRun({ operationId, testRunId, definitionName: selected.name, state: "running" });
    try {
      const next = await props.client.executeOperation(command);
      if (next.kind === "repository-test-state") setResult(next);
      if (next.kind === "operation-failed") setFailure(next.failure.message);
    } catch {
      setFailure("Repository test command failed. Reconnect and retry.");
    } finally {
      endRun();
    }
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
    const isStillThisRun = () => activeRunRef.current?.operationId === current.operationId;
    const resumeRunning = () => {
      const after = activeRunRef.current;
      if (
        after !== undefined &&
        after.operationId === current.operationId &&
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
                variant="outline"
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
  const passedWhole = result?.state === "completed" && result.verdict === "passed";
  // The host's verdict decides a run. A suite that never loaded, or a run that
  // was stopped, is in no count, so the counts alone would call it a pass.
  const countsSayAll = result === undefined || countsSayOutcome(result, reading);
  const place =
    selected === undefined
      ? undefined
      : `${selected.argv.join(" ")} in ${runFolder(selected.cwd, props.folderName)}`;
  return (
    <section aria-label="Repository tests" className="code-delivery-pane code-test-pane">
      <h2 className="visually-hidden">Repository tests</h2>
      <div className="tool-pane code-test-pane__body">
        <ToolHead
          {...(activeRun === undefined && passedWhole
            ? { lead: <StatusMark state={{ glyph: "check", tone: "positive" }} /> }
            : {})}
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
            <>
              {place}
              {reading?.duration === undefined ? null : `, ${reading.duration}`}
            </>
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
                variant="outline"
              >
                Change access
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
                  <StatusMark state={{ glyph: "check", tone: "positive" }} />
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
        {activeRun !== undefined || evidence === undefined ? null : reading === undefined ? (
          <pre className="tool-well">{withoutLeadingBlankLines(evidence)}</pre>
        ) : (
          <TestOutput
            open={
              reading.failed > reading.failures.length || (!passedWhole && reading.failed === 0)
            }
          >
            {withoutLeadingBlankLines(evidence)}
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
          variant="default"
        >
          <Play aria-hidden="true" size={16} />
          Run
        </OctantButton>
      );
    }
    if (activeRun.state === "approval") {
      return (
        <OctantButton disabled type="button" variant="outline">
          Starting…
        </OctantButton>
      );
    }
    return (
      <OctantButton
        disabled={activeRun.state === "cancelling"}
        onClick={() => void cancel()}
        type="button"
        variant="outline"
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
    return activeRun.state === "approval"
      ? `Waiting for approval to run ${activeRun.definitionName}…`
      : `${activeRun.state === "cancelling" ? "Cancelling" : "Running"} ${activeRun.definitionName}…`;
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

/** Whether the counted tests already show how the run ended: passed, or with a failure named. */
function countsSayOutcome(result: TestResult, reading: TestOutputReading | undefined): boolean {
  if (result.state !== "completed") return false;
  if (result.verdict === "passed") return true;
  return result.verdict === "failed" && reading !== undefined && reading.failed > 0;
}

/** The share that passed and failed, drawn; the head says it in numbers. */
function TestShare(props: { readonly passed: number; readonly failed: number }) {
  return (
    <div aria-hidden="true" className="code-test-pane__share">
      {props.passed === 0 ? null : <span data-tone="positive" style={{ flexGrow: props.passed }} />}
      {props.failed === 0 ? null : <span data-tone="negative" style={{ flexGrow: props.failed }} />}
    </div>
  );
}

function TestFailure(props: {
  readonly failure: TestFailureReading;
  /** The folder the test ran in, which its file names start from. */
  readonly folder: string;
  readonly onAskToFix?: () => void;
  readonly onOpenFile?: (relativePath: string) => void;
}) {
  const { failure, onOpenFile } = props;
  const file = failure.file === undefined ? undefined : checkoutPath(props.folder, failure.file);
  const compared = failure.expected !== undefined && failure.received !== undefined;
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
          <span>Expected</span> <ins>{failure.expected}</ins>
          {"\n"}
          <span>Received</span> <del>{failure.received}</del>
        </pre>
      ) : failure.message === undefined ? null : (
        <pre className="tool-well">{failure.message}</pre>
      )}
      {props.onAskToFix === undefined && (onOpenFile === undefined || file === undefined) ? null : (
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
        </div>
      )}
    </li>
  );
}

/** What the runner printed, whole, behind its name. */
function TestOutput(props: { readonly open: boolean; readonly children: string }) {
  const [open, setOpen] = useState(props.open);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section aria-label="Output" className="tool-part">
      <OctantButton
        aria-expanded={open}
        className="code-test-pane__output-toggle"
        onClick={() => setOpen(!open)}
        type="button"
        variant="bare"
      >
        Output
        <Chevron aria-hidden="true" size={12} />
      </OctantButton>
      {open ? <pre className="tool-well">{props.children}</pre> : null}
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
  const compared =
    failure.expected !== undefined && failure.received !== undefined
      ? ` It expected ${failure.expected} and received ${failure.received}.`
      : failure.message === undefined
        ? ""
        : ` It says: ${failure.message}`;
  return `Fix the failing test "${failure.name}"${where}.${compared} Run \`${definition.argv.join(" ")}\` to check it.`;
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
