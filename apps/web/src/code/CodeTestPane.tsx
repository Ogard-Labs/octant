import type { CodeClient } from "@octant/client-runtime/code-client";
import type { CodeCheckoutId, CodeTestRunId, CodeThreadId } from "@octant/contracts/code";
import type { CodeOperationId, CodeOperationResult } from "@octant/contracts/code-operations";
import type {
  CodeRepositoryTestConcern,
  CodeRepositoryTestDefinition,
} from "@octant/contracts/code-test-definitions";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { useEffect, useRef, useState } from "react";
import { useDockBarControls } from "../shell/dockBarControls";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { FlaskConical, Play } from "../ui/icons";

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
  readonly client: Pick<CodeClient, "executeOperation" | "operationContent">;
  readonly createOperationId: () => CodeOperationId;
  readonly createTestRunId: () => CodeTestRunId;
  readonly definitions: ReadonlyArray<CodeRepositoryTestDefinition>;
  readonly executionPolicy: ProviderExecutionPolicy;
  /** The checkout's folder by name, so a test that runs at its top says where. */
  readonly folderName?: string;
  readonly onOpenModeMenu?: () => void;
  readonly requestApproval?: (input: {
    readonly command: Parameters<CodeClient["executeOperation"]>[0];
  }) => Promise<boolean>;
  readonly result?: TestResult;
  readonly scope: { readonly checkoutId: CodeCheckoutId; readonly threadId: CodeThreadId };
}

export function CodeTestPane(props: CodeTestPaneProps) {
  const [selectedId, setSelectedId] = useState<CodeRepositoryTestDefinition["id"]>();
  const [result, setResult] = useState<TestResult | undefined>(props.result);
  const [activeRun, setActiveRun] = useState<ActiveTestRun>();
  const [evidence, setEvidence] = useState<string>();
  const [failure, setFailure] = useState<string>();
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

  const statusLabel = activeRunLabel(activeRun) ?? resultLabel(result);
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
  // Where a bar or the single row hosts it, the state of the run stands there
  // beside the tool's name instead of in a header of its own.
  const hosted = useDockBarControls(
    idle || props.definitions.length === 0
      ? []
      : [{ kind: "text", id: "status", text: statusLabel, live: true }],
  );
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
                Runs <code className="oct-meta--mono">{selected.argv.join(" ")}</code> in{" "}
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
  return (
    <section aria-label="Repository tests" className="code-delivery-pane code-test-pane">
      {hosted !== undefined ? (
        <h2 className="visually-hidden">Repository tests</h2>
      ) : (
        <header className="code-delivery-pane__toolbar">
          <div>
            <h1>Repository tests</h1>
          </div>
          <p>{statusLabel}</p>
        </header>
      )}
      {props.definitions.length > 1 ? (
        <label className="code-delivery-pane__field">
          Test definition
          <OctantSelectField
            onValueChange={(value) => setSelectedId(value as never)}
            options={props.definitions.map((definition) => ({
              id: definition.id,
              label: definition.name,
            }))}
            value={selected?.id ?? ""}
          />
        </label>
      ) : null}
      {selected === undefined ? null : (
        <div className="code-test-pane__definition">
          <span className="oct-row-label">{definitionLabel(selected.name)}</span>
          <code>{selected.argv.join(" ")}</code>
          {selected.artifactPaths.map((path) => (
            <span key={path}>
              Artifact: <code>{path}</code>
            </span>
          ))}
          <div className="code-test-pane__run">
            <span className="code-test-pane__where">{runsIn(selected.cwd, props.folderName)}</span>
            {props.executionPolicy === "plan" ? (
              <div className="code-test-pane__plan-notice">
                <p>Plan mode is read-only.</p>
                {props.onOpenModeMenu === undefined ? null : (
                  <OctantButton
                    onClick={props.onOpenModeMenu}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Change mode
                  </OctantButton>
                )}
              </div>
            ) : activeRun?.state === "approval" ? (
              <OctantButton disabled size="sm" type="button" variant="secondary">
                Starting…
              </OctantButton>
            ) : activeRun === undefined ? (
              // The card's title already names the test, so the button says "Run"
              // and carries the name only in its accessible name.
              <OctantButton
                aria-label={`Run ${selected.name}`}
                onClick={() => void run()}
                size="sm"
                type="button"
                variant="secondary"
              >
                Run
              </OctantButton>
            ) : (
              <OctantButton
                disabled={activeRun.state === "cancelling"}
                onClick={() => void cancel()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {activeRun.state === "cancelling" ? "Cancelling…" : "Cancel test"}
              </OctantButton>
            )}
          </div>
        </div>
      )}
      {activeRun === undefined ? null : (
        <p role="status">
          {activeRun.state === "approval"
            ? `Waiting for approval to run ${activeRun.definitionName}…`
            : `${activeRun.state === "cancelling" ? "Cancelling" : "Running"} ${activeRun.definitionName}…`}
        </p>
      )}
      {activeRun === undefined && result !== undefined ? (
        <p className="code-delivery-pane__status">{outcomeCopy(result)}</p>
      ) : null}
      {activeRun === undefined && result !== undefined && result.concerns.length > 0 ? (
        <OctantAlert layout="row" className="code-delivery-pane__warning" tone="warning">
          {result.concerns.map(concernLabel).join(" · ")}
        </OctantAlert>
      ) : null}
      {failure === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {failure}
        </OctantAlert>
      )}
      {activeRun !== undefined || evidence === undefined ? null : (
        <pre className="code-delivery-pane__evidence">{evidence}</pre>
      )}
    </section>
  );
}

/**
 * Where the test runs, by folder name. The definition names its folder from
 * the checkout's top, so a test there read "Working directory: ." (2026-12-17).
 */
export function runsIn(cwd: string, folderName: string | undefined): string {
  return `Runs in ${runFolder(cwd, folderName)}`;
}

function runFolder(cwd: string, folderName: string | undefined): string {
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

function activeRunLabel(activeRun: ActiveTestRun | undefined): string | undefined {
  if (activeRun === undefined) return undefined;
  if (activeRun.state === "approval") return "Waiting for approval";
  if (activeRun.state === "cancelling") return "Cancelling";
  return "Running";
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
