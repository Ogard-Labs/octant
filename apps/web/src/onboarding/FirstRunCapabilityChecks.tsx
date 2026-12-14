import {
  ProjectTerminalClientFailure,
  type ProjectTerminalClient,
} from "@octant/client-runtime/project-terminal-client";
import type { BindingRevisionId, ProjectId } from "@octant/contracts/projects";
import { useLayoutEffect, useRef, useState } from "react";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { CircleCheck } from "../ui/icons";
import { FirstRunOption } from "./FirstRunOption";
import type { FirstRunHandoff } from "./firstRunHandoffModel";

export interface FirstRunCapabilityChecksProps {
  readonly handoff: Pick<FirstRunHandoff, "mode" | "project" | "model">;
  readonly bindingRevisionId?: BindingRevisionId | undefined;
  readonly gitRemoteObserved?: boolean | undefined;
  readonly modelSupportsTools?: boolean | undefined;
  readonly projectTerminalClient?: Pick<ProjectTerminalClient, "execute"> | undefined;
  readonly hostBridge?: Pick<OctantHostBridge, "getHostCapabilities"> | undefined;
}

const UNKNOWN = "Not reported";

function support(value: boolean | undefined) {
  return value === undefined ? UNKNOWN : value ? "Supported" : "Not supported";
}

async function liveBrowser(bridge: FirstRunCapabilityChecksProps["hostBridge"]) {
  try {
    return support((await bridge?.getHostCapabilities?.())?.liveBrowserSupported);
  } catch {
    return UNKNOWN;
  }
}

async function terminalList(
  client: FirstRunCapabilityChecksProps["projectTerminalClient"],
  projectId: ProjectId | undefined,
  signal: AbortSignal,
) {
  if (projectId === undefined) return "No Project selected";
  if (client === undefined) return UNKNOWN;
  try {
    // Choosing a Project here does not bind it to this window. Even listing
    // its terminals can be refused until the person opens the Project.
    const answer = await client.execute({ kind: "list-running", projectId }, signal);
    if (answer.kind === "project-terminal-refused") return "Refused";
    return answer.kind === "project-shells-running" && answer.projectId === projectId
      ? "Available"
      : UNKNOWN;
  } catch (error) {
    return error instanceof ProjectTerminalClientFailure &&
      (error.status === 401 || error.status === 403)
      ? "Refused"
      : UNKNOWN;
  }
}

export function FirstRunCapabilityChecks(props: FirstRunCapabilityChecksProps) {
  const { mode, project, model } = props.handoff;
  const projectId = project?.id;
  const active = useRef<AbortController | undefined>(undefined);
  const [terminal, setTerminal] = useState<string>();
  const [browser, setBrowser] = useState<string>();

  useLayoutEffect(() => {
    setTerminal(undefined);
    setBrowser(undefined);
    return () => active.current?.abort();
  }, [
    mode,
    projectId,
    props.bindingRevisionId,
    model?.providerInstanceId,
    model?.modelId,
    props.hostBridge,
    props.projectTerminalClient,
  ]);

  function check() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setTerminal("Checking…");
    setBrowser("Checking…");
    void terminalList(props.projectTerminalClient, projectId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setTerminal(result);
    });
    void liveBrowser(props.hostBridge).then((result) => {
      if (!controller.signal.aborted) setBrowser(result);
    });
  }

  const rows = [
    {
      label: "Model tools",
      value: model === undefined ? "No model selected" : support(props.modelSupportsTools),
    },
    { label: "Live Browser", value: browser },
    { label: "Terminal list", value: terminal },
  ];
  if (mode === "code") {
    rows.push({
      label: "Git remote",
      value:
        projectId === undefined
          ? "No Project selected"
          : props.gitRemoteObserved
            ? "Detected"
            : UNKNOWN,
    });
  }
  return (
    <FirstRunOption icon={CircleCheck} label="Check capabilities">
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="first-run__caveat">No commands run or permissions change.</p>
        <OctantButton type="button" variant="secondary" size="sm" onClick={check}>
          {terminal === undefined ? "Check now" : "Check again"}
        </OctantButton>
      </div>
      <div role="status">
        {terminal === undefined ? null : (
          <dl className="mt-2 grid gap-1 text-sm">
            {rows.map(({ label, value }) => (
              <div className="flex flex-wrap justify-between gap-x-2" key={label}>
                <dt>{label}</dt>
                <dd className="text-muted-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </FirstRunOption>
  );
}
