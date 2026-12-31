import { OctantTabs, OctantTabsList, OctantTabsTab, OctantTabsPanel } from "../ui/base/OctantTabs";
import { ChildWorktreeSourceSection } from "./ChildWorktreeSourceSection";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import {
  decodeAgentRunParentThreadId,
  decodeCodeOperationId,
  decodeAgentRunRequestId,
} from "@octant/contracts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type {
  ProjectTerminalCommand,
  ProjectTerminalResult,
} from "@octant/contracts/project-terminals";
import { useEffect, useId, useMemo, useState } from "react";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantAlert } from "../ui/base/OctantAlert";

export type PreparationTarget = Omit<
  Extract<ProjectTerminalCommand, { kind: "worktree-preparation" }>,
  "kind" | "action"
>;
type View = Extract<ProjectTerminalResult, { kind: "worktree-preparation" }>;
export function WorktreePreparationDialog(props: {
  readonly runs?: Pick<AgentRunClient, "parentSummary"> | undefined;
  readonly client: ProjectTerminalClient;
  readonly target: PreparationTarget;
  readonly onClose: () => void;
}) {
  const [childRequestId, setChildRequestId] = useState("");
  const titleId = useId();
  const [children, setChildren] = useState<
    ReadonlyArray<{ readonly requestId: string; readonly task: string }>
  >([]);
  useEffect(() => {
    let current = true;
    void props.runs
      ?.parentSummary(decodeAgentRunParentThreadId(String(props.target.thread.threadId)))
      .then((result) => {
        if (current) setChildren(result.entries.slice(-20));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [props.runs, props.target]);
  const target = useMemo(
    () => ({
      ...props.target,
      ...(childRequestId === "" ? {} : { childRequestId: decodeAgentRunRequestId(childRequestId) }),
    }),
    [props.target, childRequestId],
  );
  const [view, setView] = useState<View>();
  const [failure, setFailure] = useState<string>();
  // A checkout Octant did not create has no setup to read. The host says so as
  // a refusal, which read as an error in red ("no available managed
  // preparation"); it is the plain answer to the question this tab asks.
  const [noSetup, setNoSetup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const result = await props.client.execute(
          { kind: "worktree-preparation", ...target, action: "inspect" },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        if (result.kind === "worktree-preparation") {
          setView(result);
          setFailure(undefined);
          setNoSetup(false);
          timer = setTimeout(() => void read(), 1000);
        } else if (result.kind === "project-terminal-refused" && result.reason === "unavailable") {
          setNoSetup(true);
          setFailure(undefined);
        } else
          setFailure(
            result.kind === "project-terminal-refused" ? result.message : "Setup is unavailable.",
          );
      } catch {
        if (!abort.signal.aborted) setFailure("Setup status is unavailable. Nothing was retried.");
      }
    };
    void read();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [props.client, target, refresh]);
  const command = async (action: "retry" | "cancel" | "skip") => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await props.client.execute({
        kind: "worktree-preparation",
        ...target,
        action,
        ...(action === "retry" ? { attemptId: decodeCodeOperationId(crypto.randomUUID()) } : {}),
      });
      if (result.kind === "worktree-preparation") {
        setView(result);
        setFailure(undefined);
      } else
        setFailure(
          result.kind === "project-terminal-refused" ? result.message : "Setup is unavailable.",
        );
    } catch {
      setFailure("The reply was lost. Check the status before you decide. Nothing was retried.");
    } finally {
      setBusy(false);
      setRefresh((current) => current + 1);
    }
  };
  const preparation = view?.preparation;
  const running = preparation?.state === "running";
  return (
    <OctantDialog
      className="project-dialog project-action-run"
      label="Worktrees"
      labelledBy={titleId}
      open
      onClose={props.onClose}
    >
      <OctantDialogHeader title="Worktrees" titleId={titleId} />
      <OctantTabs defaultValue="setup">
        <OctantTabsList className="worktree-preparation__tabs" aria-label="Worktree options">
          <OctantTabsTab value="setup">Setup</OctantTabsTab>
          <OctantTabsTab value="source">Agent copies</OctantTabsTab>
        </OctantTabsList>
        <OctantTabsPanel value="source">
          <ChildWorktreeSourceSection client={props.client} target={props.target} />
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="secondary">
              Close
            </OctantButton>
          </OctantDialogFooter>
        </OctantTabsPanel>
        <OctantTabsPanel value="setup">
          {children.length === 0 ? null : (
            <OctantSelectField
              aria-label="Checkout to prepare"
              value={childRequestId}
              onValueChange={(value) => {
                setChildRequestId(value);
                setView(undefined);
              }}
              options={[
                { id: "", label: "This thread's checkout" },
                ...children.map((child) => ({
                  id: child.requestId,
                  label: `Agent: ${child.task.slice(0, 80)}`,
                })),
              ]}
            />
          )}
          <p role="status">
            {preparation === undefined
              ? view === undefined
                ? noSetup
                  ? "This checkout has no setup. Octant sets up only the worktrees it creates."
                  : "Checking setup…"
                : "No setup recipe was recorded for this worktree."
              : setupWords(preparation.state, preparation.exitCode)}
          </p>
          {preparation === undefined ? null : (
            <>
              <p>
                Reviewed command: <code>{preparation.recipe.command}</code>
              </p>
              <p>
                Folder within checkout: <code>{preparation.recipe.directory}</code>
              </p>
              <p>{preparation.reason}</p>
              <p>
                The first agent turn waits for setup, or until you Skip. Setup uses thread access,
                has a ten minute limit, and never replays after restart.
              </p>
            </>
          )}
          {failure === undefined ? null : <OctantAlert tone="danger">{failure}</OctantAlert>}
          {view?.outputTruncated === true ? <p>Earlier output was truncated.</p> : null}
          {preparation === undefined ? null : (
            <pre className="project-action-run__output">
              {view?.output || "No output retained on this computer."}
            </pre>
          )}
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="secondary">
              Close
            </OctantButton>
            {preparation === undefined ? null : running ? (
              <OctantButton
                disabled={busy}
                onClick={() => void command("cancel")}
                type="button"
                variant="secondary"
              >
                Cancel setup
              </OctantButton>
            ) : (
              <>
                <OctantButton
                  disabled={busy || preparation.state === "cleanup-uncertain"}
                  onClick={() => void command("skip")}
                  type="button"
                  variant="secondary"
                >
                  Skip setup
                </OctantButton>
                <OctantButton
                  disabled={busy || preparation.state === "cleanup-uncertain"}
                  onClick={() => void command("retry")}
                  type="button"
                >
                  {preparation.state === "pending" ? "Start setup" : "Retry setup"}
                </OctantButton>
              </>
            )}
          </OctantDialogFooter>
        </OctantTabsPanel>
      </OctantTabs>
    </OctantDialog>
  );
}

type SetupState = NonNullable<View["preparation"]>["state"];

/** The setup's state in a sentence, in place of its stored name. */
function setupWords(state: SetupState, exitCode: number | undefined): string {
  switch (state) {
    case "pending":
      return "Setup has not run yet.";
    case "running":
      return "Setup is running.";
    case "succeeded":
      return "Setup finished.";
    case "failed":
      return exitCode === undefined ? "Setup failed." : `Setup failed with exit code ${exitCode}.`;
    case "cancelled":
      return "Setup was cancelled.";
    case "interrupted":
      return "Setup was interrupted.";
    case "skipped":
      return "Setup was skipped.";
    case "cleanup-uncertain":
      return "Setup stopped, and Octant could not confirm it cleaned up after it.";
  }
}
