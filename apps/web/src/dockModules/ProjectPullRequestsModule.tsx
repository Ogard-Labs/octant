import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { gitlabPullRequestReads } from "../checkout/gitlabPullRequestReads";
import { CodeProjectPullRequests } from "../checkout/CodeProjectPullRequests";
import { unavailable } from "./moduleState";

type Props = Pick<
  ThreadUtilityDockContentProps,
  | "checkoutThreadClient"
  | "onSelectProjectPullRequest"
  | "selectedProjectPullRequestKey"
  | "serverUrl"
  | "subject"
  | "windowCapability"
>;

/**
 * The active checkout thread's Project as a list of its open pull requests. The
 * list is the same component the Pull requests page renders; the dock passes
 * the Project scope and lets a row open the existing Review tool in this dock.
 */
export default function ProjectPullRequestsModule(props: Props) {
  if (props.subject.mode !== THREAD_ROUTE.checkout) {
    return unavailable("pull-requests", "Open a thread with a repository.");
  }
  if (props.subject.projectId === undefined) {
    return unavailable("pull-requests", "This thread has no Project to list pull requests for.");
  }
  const checkoutThreadClient = props.checkoutThreadClient;
  if (checkoutThreadClient === undefined) {
    return unavailable("pull-requests", "This window can't reach the repository on this computer.");
  }
  const gitlab =
    props.serverUrl &&
    props.windowCapability &&
    (props.subject.hostId === undefined || props.subject.hostId === String(LOCAL_HOST_ID))
      ? gitlabPullRequestReads({
          baseUrl: props.serverUrl,
          windowCapability: props.windowCapability,
          fetch: globalThis.fetch,
        })
      : undefined;
  return (
    <CodeProjectPullRequests
      {...(gitlab === undefined
        ? {}
        : { forges: gitlab.forges, readGitlabConnection: gitlab.readConnection })}
      babysitClient={checkoutThreadClient}
      load={(query) => checkoutThreadClient.queryProjectPullRequests(query)}
      presentation="dock"
      projectId={props.subject.projectId}
      refresh={(command) => checkoutThreadClient.refreshProjectPullRequests(command)}
      {...(props.onSelectProjectPullRequest === undefined
        ? {}
        : { onSelectRow: props.onSelectProjectPullRequest })}
      {...(props.selectedProjectPullRequestKey === undefined
        ? {}
        : { selectedRowKey: props.selectedProjectPullRequestKey })}
    />
  );
}
