import "../styles/folder-overview.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { WorkProjectStatus, WorkStatusDatedItem } from "@octant/contracts/work-project-status";
import { useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ProjectOverviewInspector,
  ProjectSettingRowSlotContext,
} from "../projects/ProjectOverviewInspector";
import { PageSection } from "../surface/PageSection";

export type OverviewSectionStatus =
  | "loading"
  | "ready"
  | "empty"
  | "unavailable"
  | "unauthorized"
  | "stale"
  | "failure";

export interface WorkOverviewItem {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

export interface WorkOverviewSectionModel {
  readonly status: OverviewSectionStatus;
  readonly message?: string;
  readonly items?: ReadonlyArray<WorkOverviewItem>;
}

export interface WorkOverviewModel {
  /** What STATUS.md says, when the host could read it. */
  readonly status?: WorkProjectStatus;
  readonly folder: WorkOverviewSectionModel;
  readonly filesAndArtifacts: WorkOverviewSectionModel;
  readonly approvals: WorkOverviewSectionModel;
  readonly versions: WorkOverviewSectionModel;
  readonly validation: WorkOverviewSectionModel;
  readonly exports: WorkOverviewSectionModel;
}

export interface WorkOverviewProps {
  /** Folder Project coordinator designation, workers, and pending proposals. */
  readonly coordinator?: ReactNode;
  /** Authoritative research provenance surface, composed by the workspace. */
  readonly research?: ReactNode;
  readonly model: WorkOverviewModel;
}

/** What Octant recorded and what the folder holds. The Project's threads are the page's own list. */
const SECTIONS = [
  { key: "folder", title: "In the folder" },
  { key: "filesAndArtifacts", title: "Produced by Octant" },
  { key: "approvals", title: "Approvals" },
  { key: "versions", title: "Versions and recent changes" },
  { key: "validation", title: "Validation" },
  { key: "exports", title: "Exports and handoffs" },
] as const;

/**
 * Whether a section has something to say. An empty one is not drawn, and
 * neither is one whose folder cannot be reached: the Folders part says that
 * once for all of them.
 */
function sectionShows(section: WorkOverviewSectionModel): boolean {
  if (section.status === "ready") return (section.items ?? []).length > 0;
  return (
    section.status === "failure" || section.status === "unauthorized" || section.status === "stale"
  );
}

/**
 * What a folder Project's page says under its threads. The coordinator's row
 * stands among the settings, where a checkout Project's stands.
 */
export function WorkOverview(props: WorkOverviewProps) {
  const settingRowSlot = useContext(ProjectSettingRowSlotContext);
  const sections = SECTIONS.filter((section) => sectionShows(props.model[section.key]));
  return (
    <section aria-label="Project overview" className="project-overview folder-overview">
      {props.model.status === undefined ? null : <WorkStatusCard status={props.model.status} />}
      {sections.length === 0 ? null : (
        <div className="folder-overview__sections">
          {sections.map((section) => (
            <OverviewSection
              key={section.key}
              section={props.model[section.key]}
              title={section.title}
            />
          ))}
        </div>
      )}
      {settingRowSlot === undefined
        ? props.coordinator
        : settingRowSlot === null
          ? null
          : createPortal(props.coordinator, settingRowSlot)}
      {props.research === undefined ? null : (
        <ProjectOverviewInspector
          label="Research"
          summary="Questions with the sources, evidence and claims behind their answers"
        >
          {props.research}
        </ProjectOverviewInspector>
      )}
    </section>
  );
}

/**
 * Where the work stands, from the folder's own STATUS.md: the current status
 * the agent or the person wrote, and every dated line that has passed or is
 * close. A Project without the file says so rather than showing nothing. It
 * leads the page, as the one section read from the folder itself rather than
 * from what Octant recorded.
 */
function WorkStatusCard({ status }: { readonly status: WorkProjectStatus }) {
  const due = [...status.deadlines, ...status.followUps]
    .filter((item) => item.state !== "upcoming")
    .sort((left, right) => left.date.localeCompare(right.date));
  const upcoming = [...status.deadlines, ...status.followUps]
    .filter((item) => item.state === "upcoming")
    .sort((left, right) => left.date.localeCompare(right.date))
    .slice(0, 5);
  return (
    <PageSection
      label="Status"
      note={
        !status.hasStatusFile
          ? "No STATUS.md yet — the first thread creates it"
          : status.lastUpdatedOn === undefined
            ? "Undated"
            : `Last updated ${status.lastUpdatedOn}${status.stale ? " · stale" : ""}`
      }
    >
      {status.currentStatus === undefined ? null : (
        <p className="work-status__current">{status.currentStatus}</p>
      )}
      {due.length === 0 ? null : (
        <div className="work-status__dates" role="status">
          <h3>Follow-ups due</h3>
          <ul className="page-list">
            {due.map((item) => (
              <DatedItem item={item} key={`${item.date}:${item.text}`} />
            ))}
          </ul>
        </div>
      )}
      {upcoming.length === 0 ? null : (
        <div className="work-status__dates">
          <h3>Coming up</h3>
          <ul className="page-list">
            {upcoming.map((item) => (
              <DatedItem item={item} key={`${item.date}:${item.text}`} />
            ))}
          </ul>
        </div>
      )}
    </PageSection>
  );
}

function DatedItem({ item }: { readonly item: WorkStatusDatedItem }) {
  return (
    <li>
      <div className="page-row">
        <span className="page-row__title">{item.text}</span>
        <span className="page-row__meta work-status__date" data-state={item.state}>
          {item.date}
          {item.state === "overdue" ? " · overdue" : item.state === "due-soon" ? " · due soon" : ""}
        </span>
      </div>
    </li>
  );
}

function OverviewSection(props: {
  readonly section: WorkOverviewSectionModel;
  readonly title: string;
}) {
  return (
    <PageSection
      {...(props.section.status === "ready" ? { count: props.section.items?.length ?? 0 } : {})}
      label={props.title}
    >
      <SectionBody section={props.section} />
    </PageSection>
  );
}

function SectionBody(props: { readonly section: WorkOverviewSectionModel }): ReactNode {
  const { section } = props;
  if (section.status === "ready") {
    const items = section.items ?? [];
    if (items.length === 0) {
      return <OctantEmpty layout="line" title={section.message ?? "Nothing to show"} />;
    }
    return (
      <ul className="page-list">
        {items.map((item) => (
          <li key={item.id}>
            <div className="page-row">
              <span className="page-row__title">{item.label}</span>
              {item.detail !== undefined ? (
                <span className="page-row__meta">{item.detail}</span>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const message = section.message ?? defaultMessage(section.status);
  const role =
    section.status === "loading" || section.status === "empty" || section.status === "stale"
      ? "status"
      : "alert";
  const empty = <OctantEmpty layout="line" title={message} />;
  return role === "alert" ? (
    /* ui-boundary-exception: empty-state */
    <div role="alert">{empty}</div>
  ) : (
    empty
  );
}

function defaultMessage(status: OverviewSectionStatus): string {
  switch (status) {
    case "loading":
      return "Loading…";
    case "empty":
      return "Nothing to show yet.";
    case "unavailable":
      return "Unavailable.";
    case "unauthorized":
      return "Unauthorized.";
    case "stale":
      return "May be out of date.";
    case "failure":
      return "Could not be loaded.";
    case "ready":
      return "";
  }
}
