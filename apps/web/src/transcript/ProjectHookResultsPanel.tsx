import { useEffect, useState } from "react";
import type { ProjectHookResults, ProjectHookThread } from "@octant/contracts";
import type { CheckoutThreadClient } from "@octant/client-runtime";
import { scheduleVisibleTimeout, waitUntilDocumentVisible } from "../polling/documentVisibility";
import { OctantButton } from "../ui/base/OctantButton";

export function ProjectHookResultsPanel(
  props: ProjectHookThread & {
    readonly client: Pick<CheckoutThreadClient, "readProjectHooks" | "runProjectHook"> | undefined;
    readonly readOnly: boolean;
  },
) {
  const { mode, threadId, client } = props;
  const [results, setResults] = useState<ProjectHookResults>();
  const [running, setRunning] = useState<string>();
  const [runFailure, setRunFailure] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const read = client?.readProjectHooks;
  const run = client?.runProjectHook;
  useEffect(() => {
    if (read === undefined) return;
    const controller = new AbortController();
    let stopWait: (() => void) | undefined;
    const update = async () => {
      await waitUntilDocumentVisible(controller.signal);
      if (controller.signal.aborted) return;
      try {
        const current = await read({ mode, threadId }, controller.signal);
        if (!controller.signal.aborted) setResults(current);
      } catch {
        // A reconnect restores readback through the same authenticated client.
      }
      if (!controller.signal.aborted) {
        stopWait = scheduleVisibleTimeout(() => void update(), 5_000);
      }
    };
    void update();
    return () => {
      controller.abort();
      stopWait?.();
    };
  }, [read, mode, threadId, refresh]);

  const manual = props.readOnly || run === undefined ? [] : (results?.manualHooks ?? []);
  if ((results?.runs.length ?? 0) === 0 && manual.length === 0 && !runFailure) return null;

  return (
    <section aria-label="Project hook results" className="project-hook-results thread-column">
      {results?.runs.toReversed().map((result) => {
        const status = result.status.replace("-", " ");
        const followUp =
          result.followUp === "limit-reached"
            ? " · Follow-up limit reached"
            : result.followUp === "started"
              ? " · Follow-up started"
              : result.followUp === "refused"
                ? " · Follow-up could not start"
                : "";
        const title = `Hook ${result.name}: ${status}${result.exitCode === 0 || result.exitCode === undefined ? "" : ` (exit ${result.exitCode})`}${followUp}`;
        const key = `${result.operationId}:${result.hookId}`;
        return result.output === "" ? (
          <p className="oct-row-detail" key={key}>
            {title}
          </p>
        ) : (
          <details key={key}>
            <summary>{title}</summary>
            <pre>{result.output}</pre>
          </details>
        );
      })}
      {manual.map((hook) => (
        <OctantButton
          key={hook.id}
          disabled={running !== undefined}
          type="button"
          variant="ghost"
          onClick={() => {
            if (run === undefined) return;
            setRunning(hook.id);
            setRunFailure(false);
            void run({ mode, threadId, hookId: hook.id, operationId: crypto.randomUUID() })
              .then(
                () => setRefresh((value) => value + 1),
                () => setRunFailure(true),
              )
              .finally(() => setRunning(undefined));
          }}
        >
          {running === hook.id ? `Running ${hook.name}…` : `Run ${hook.name}`}
        </OctantButton>
      ))}
      {runFailure ? <p role="status">The Project hook could not start.</p> : null}
    </section>
  );
}
