import {
  decodeAggregateVersion,
  decodeBindingRevisionId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeThreadId,
  decodeThreadWithFolderGrant,
  decodeUtcTimestamp,
  type WorkCoordinatorView,
} from "@octant/contracts";
import { buildWorkOverviewModel } from "../folder/buildWorkOverviewModel";
import { WorkOverview } from "../folder/WorkOverview";
import { WorkProjectCoordinator } from "../folder/WorkProjectCoordinator";
import { WorkResearchPanel } from "../folder/WorkResearchPanel";
import { ProjectOverview } from "../projects/ProjectOverview";
import { codeProjectClient, RELEASE_NOTES, VISUAL_NOW } from "./fixtures";
import { PROJECT_PAGE_AVAILABILITY } from "./projectPageFixtures";

const noop = () => {};
const accepted = async () => true;
const unanswered = async () => await new Promise<never>(() => {});
const now = decodeUtcTimestamp(VISUAL_NOW);
const CLIENT = codeProjectClient();
const MODEL = buildWorkOverviewModel({
  status: {
    projectId: RELEASE_NOTES.id,
    hasStatusFile: true,
    lastUpdatedOn: "2026-08-17",
    stale: false,
    currentStatus: "The notes are written. Two screenshots are missing.",
    followUps: [{ date: "2026-08-20", text: "Ask design for the screenshots", state: "due-soon" }],
    deadlines: [],
  },
});

const COORDINATOR = decodeThreadWithFolderGrant({
  id: decodeThreadId("22000000-0000-4000-8000-000000000001"),
  projectId: RELEASE_NOTES.id,
  title: "Launch notes for the October release",
  lifecycle: "active",
  providerInstanceId: decodeProviderInstanceId("44000000-0000-4000-8000-000000000001"),
  modelId: decodeProviderModelId("model-a"),
  bindingRevisionId: decodeBindingRevisionId("55000000-0000-4000-8000-000000000001"),
  workingDirectory: ".",
  access: "auto-accept-edits",
  version: 1,
  createdAt: now,
  updatedAt: now,
});

const CHOSEN: WorkCoordinatorView = {
  designation: {
    kind: "designated",
    projectId: RELEASE_NOTES.id,
    coordinatorThreadId: COORDINATOR.id,
    designatedAt: now,
  },
  designationVersion: decodeAggregateVersion(1),
  proposals: [],
};

const COORDINATOR_CLIENT = {
  readCoordinator: async () => CHOSEN,
  executeCoordinator: unanswered,
  executeCoordinatorProposal: unanswered,
};

/** A folder Project's page: its own sections, and the thread that coordinates its workers. */
export function FolderProjectScene() {
  return (
    <ProjectOverview
      availability={PROJECT_PAGE_AVAILABILITY}
      onArchive={noop}
      onNewThread={noop}
      onRelink={accepted}
      onRename={accepted}
      project={RELEASE_NOTES}
      projectClient={CLIENT}
      workOverview={
        <WorkOverview
          coordinator={
            <WorkProjectCoordinator
              client={COORDINATOR_CLIENT}
              onOpenThread={noop}
              projectId={RELEASE_NOTES.id}
              threads={[COORDINATOR]}
            />
          }
          model={MODEL}
          onCreateThread={accepted}
          projectId={RELEASE_NOTES.id}
          projectName={RELEASE_NOTES.name}
          research={
            <WorkResearchPanel
              briefs={[]}
              onCreateBrief={async () => ({ kind: "accepted" })}
              status="ready"
            />
          }
        />
      }
    />
  );
}
