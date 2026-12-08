import { decodeWorkThreadId } from "@octant/contracts";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { CodeUtilityModule, type CodeUtilityProps } from "./CodeUtilityModule";
import { unavailable } from "./moduleState";
import { WorkProjectTerminal } from "./WorkProjectTerminal";

export default function TerminalModule(
  props: CodeUtilityProps & Pick<ThreadUtilityDockContentProps, "projectTerminalClient">,
) {
  if (props.subject.mode !== "work") return <CodeUtilityModule {...props} surface="terminal" />;
  // A Work thread has no shell of its own; the Terminal is its Project's.
  const projectId = props.subject.projectId;
  const project =
    projectId === undefined
      ? undefined
      : props.projects?.find(
          (candidate) =>
            String(candidate.id) === String(projectId) &&
            candidate.type === "work" &&
            candidate.lifecycle === "active",
        );
  if (project === undefined || props.projectTerminalClient === undefined) {
    return unavailable("Terminal", "The Terminal opens for a Work Project on this computer.");
  }
  return (
    <WorkProjectTerminal
      client={props.projectTerminalClient}
      projectId={project.id}
      tabId={props.utilityTabId ?? "terminal"}
      workThreadId={decodeWorkThreadId(props.subject.threadId)}
    />
  );
}
