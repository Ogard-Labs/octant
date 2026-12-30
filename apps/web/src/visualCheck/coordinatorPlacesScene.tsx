import {
  decodeProjectId,
  decodeProjectWorkingFolderId,
  type AggregateId,
  type CoordinatorPlaces,
} from "@octant/contracts";
import type { ProjectSummary } from "@octant/contracts/projects";
import { useState } from "react";
import { CoordinatorPlacesDialog } from "../projects/CoordinatorPlacesDialog";
import { NO_PLACES } from "../projects/coordinatorPlaces";
import { CODE_PROJECT, OCTANT_SITE, STOREFRONT } from "./fixtures";

const folder = (index: number, label: string, kind: "main" | "extra") => ({
  id: decodeProjectWorkingFolderId(`folder_${String(index).padStart(64, "0")}`),
  label,
  kind,
});
const withFolders = (project: ProjectSummary, first: number, ...extra: ReadonlyArray<string>) =>
  ({
    ...project,
    workingFolders: [
      folder(first, "Main", "main"),
      ...extra.map((label, index) => folder(first + 1 + index, label, "extra")),
    ],
  }) as ProjectSummary;

/** Five Code Projects, two with folders of their own and one that keeps agents out. */
export const PLACE_PROJECTS: ReadonlyArray<ProjectSummary> = [
  withFolders(CODE_PROJECT, 10, "Design files", "Release notes"),
  withFolders(OCTANT_SITE, 20, "Guides"),
  STOREFRONT,
  { ...STOREFRONT, id: decodeProjectId("00000000-0000-4000-8000-000000000911"), name: "Billing" },
  {
    ...STOREFRONT,
    id: decodeProjectId("00000000-0000-4000-8000-000000000912"),
    name: "Payroll",
    crossProjectThreadReads: "disabled",
  } as ProjectSummary,
];

const SPREAD: CoordinatorPlaces = {
  projectIds: [OCTANT_SITE.id, STOREFRONT.id],
  folders: [
    {
      projectId: OCTANT_SITE.id,
      folderId: decodeProjectWorkingFolderId(`folder_${"21".padStart(64, "0")}`),
    },
  ],
};

const LONGEST_REFUSAL =
  "The provider rule of Customer payments and billing service does not allow Claude Sonnet 5.6 with the long context window, which this coordinator or one of the threads it directs uses. Every model must be allowed in all of its Projects.";

const subject = (end: number) => `00000000-0000-4000-8000-0000000009${String(end)}` as AggregateId;

/**
 * Projects & folders of a running coordinator. Taking a Project out reaches
 * work already given out, so Save lists it before anything changes.
 */
export function CoordinatorPlacesScene(props: {
  readonly spread: boolean;
  /** The host refuses every save, with the longest reason it gives. */
  readonly refuses?: boolean;
}) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <CoordinatorPlacesDialog
      home={CODE_PROJECT.id}
      onClose={() => setOpen(false)}
      onSave={async () => undefined}
      places={props.spread ? SPREAD : NO_PLACES}
      preview={async () =>
        props.refuses === true
          ? { status: "refused", message: LONGEST_REFUSAL }
          : {
              status: "ready",
              digest: "a".repeat(64),
              effects: [
                {
                  kind: "worker-goes-on",
                  projectId: OCTANT_SITE.id,
                  subjectId: subject(31),
                  title: "Rewrite the install page",
                },
                {
                  kind: "approval-held",
                  projectId: OCTANT_SITE.id,
                  subjectId: subject(32),
                  title: "Add the changelog page",
                },
                { kind: "done-when-unmet", projectId: OCTANT_SITE.id, subjectId: subject(33) },
              ],
            }
      }
      projects={PLACE_PROJECTS}
      thread="Release 1.4"
    />
  );
}
