import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ComponentProps } from "react";
import { CodeOverview } from "../checkout/CodeOverview";
import { ProjectOverview } from "../projects/ProjectOverview";
import { CODE_PROJECT, codeProjectClient } from "./fixtures";
import { PROJECT_PAGE_AVAILABILITY, PROJECT_PAGE_CONTROLLER } from "./projectPageFixtures";

/**
 * A checkout Project's own page as the window draws it: the Project named in the
 * pane's header with the switch between its views, then the page under it.
 */

const noop = (): void => undefined;
const accepted = async (): Promise<boolean> => true;

const PROJECT_CLIENT = codeProjectClient();

/** Models is drawn over the providers, roles and flows the caller has. */
export function ProjectPageScene(
  props: Pick<
    ComponentProps<typeof ProjectOverview>,
    "modelRoles" | "providerSnapshot" | "pullRequestReviewClient" | "reviewFlowsSettings"
  >,
) {
  if (CODE_PROJECT.type !== THREAD_ROUTE.checkout) return null;
  return (
    <ProjectOverview
      availability={PROJECT_PAGE_AVAILABILITY}
      codeOverview={
        <CodeOverview
          controller={PROJECT_PAGE_CONTROLLER}
          onNewThread={noop}
          onOpenModelRoles={noop}
          onOpenThread={noop}
          projectId={CODE_PROJECT.id}
          projectName={CODE_PROJECT.name}
          projectRoot={CODE_PROJECT.binding.canonicalRoot}
          showQuickStart={false}
        />
      }
      onAccessLimitChange={accepted}
      onActionsChange={accepted}
      onAgentMemoryWritesChange={accepted}
      onArchive={noop}
      onAutoReviewerChange={accepted}
      onBrandKitChange={accepted}
      onCodeIssueUpdatesChange={accepted}
      onColorChange={accepted}
      onCrossProjectThreadReadsChange={accepted}
      onNewThread={noop}
      onPermissionModeChange={accepted}
      onProviderPolicyChange={accepted}
      onRelink={accepted}
      onRename={accepted}
      project={CODE_PROJECT}
      projectClient={PROJECT_CLIENT}
      {...props}
    />
  );
}
