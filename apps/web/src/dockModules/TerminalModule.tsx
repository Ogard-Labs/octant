import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { CodeUtilityModule, type CodeUtilityProps } from "./CodeUtilityModule";
import { unavailable } from "./moduleState";
import { WorkProjectTerminal } from "./WorkProjectTerminal";

export default function TerminalModule(
  props: CodeUtilityProps & Pick<ThreadUtilityDockContentProps, "projectTerminalClient">,
) {
  if (props.subject.mode !== THREAD_ROUTE.folder)
    return <CodeUtilityModule {...props} surface="terminal" />;
  // A folder thread has no shell of its own; the Terminal is its Project's.
  const projectId = props.subject.projectId;
  const project =
    projectId === undefined
      ? undefined
      : props.projects?.find(
          (candidate) =>
            String(candidate.id) === String(projectId) &&
            candidate.type === THREAD_ROUTE.folder &&
            candidate.lifecycle === "active",
        );
  if (project === undefined || props.projectTerminalClient === undefined) {
    return unavailable("terminal", "Open a Project with a folder on this computer.");
  }
  return (
    <WorkProjectTerminal
      client={props.projectTerminalClient}
      projectId={project.id}
      tabId={props.utilityTabId ?? "terminal"}
      folderThreadId={decodeThreadId(props.subject.threadId)}
    />
  );
}
