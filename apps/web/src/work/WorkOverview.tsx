import "../styles/work-overview.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { attachAllowingFiles } from "../composer/attachmentMediaType";
import {
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  useNewTaskPrompt,
} from "../composer/useNewTaskPrompt";
import { useDraftModelOptions } from "../providers/useDraftModelOptions";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { ComposerStashControls } from "../composer/ComposerStashControls";
import { ComposerMenuActionProvider } from "../composer/ComposerMenuActions";
import { useNewTaskComposerStash } from "../composer/useNewTaskComposerStash";
import type { ComposerStashSubmission } from "../composer/useComposerStash";
import { MAX_WORK_ATTACHMENT_BYTES, MAX_WORK_TURN_ATTACHMENTS } from "@octant/contracts";
import type {
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
  ProjectId,
} from "@octant/contracts";
import type { WorkProjectStatus, WorkStatusDatedItem } from "@octant/contracts/work-project-status";
import type { CreateHostViewScope, PickerGroup, ModelPickerSelection } from "@octant/domain";
import { CalendarClock, Folder, ShieldCheck } from "../ui/icons";
import {
  useContext,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { clipboardHasImage } from "../chat/composerImagePaste";
import { selectedModelReadsImages, useWorkComposerImages } from "./composer/useWorkComposerImages";
import { WorkImageAttachmentChips } from "./composer/WorkImageAttachmentChips";
import { HostSelector } from "../shell/HostSelector";
import type { HostId, HostIdentity } from "@octant/contracts/host";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { ProjectIcon } from "../projects/ProjectIcon";
import { SurfaceSection } from "../surface/SurfaceHeader";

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
  readonly workflowsAndThreads: WorkOverviewSectionModel;
  readonly approvals: WorkOverviewSectionModel;
  readonly versions: WorkOverviewSectionModel;
  readonly validation: WorkOverviewSectionModel;
  readonly exports: WorkOverviewSectionModel;
}

export interface WorkOverviewProps {
  /** Work Project coordinator designation, workers, and pending proposals. */
  readonly coordinator?: ReactNode;
  /** Authoritative research provenance surface, composed by the workspace. */
  readonly research?: ReactNode;
  readonly createStarterArtifactAvailable?: boolean;
  readonly createThreadAvailable?: boolean;
  readonly hosts?: ReadonlyArray<HostIdentity>;
  readonly selectedHostId?: HostId;
  readonly fixedHostId?: HostId;
  readonly lastSelectedHealthyHostId?: HostId;
  readonly viewScope?: CreateHostViewScope;
  readonly onSelectHost?: (hostId: HostId) => void;
  readonly model: WorkOverviewModel;
  readonly onSelectProvider?: (selection: ModelPickerSelection) => void;
  readonly onCreateStarterArtifact?: (draft: {
    readonly content: string;
    readonly displayName: string;
    readonly format: "markdown";
  }) => boolean | Promise<boolean>;
  readonly onCreateThread: (
    draft: string,
    images?: ReadonlyArray<File>,
    modelOptionValues?: ProviderModelOptionValues,
  ) => boolean | Promise<boolean>;
  readonly onOpenThread?: (threadId: string) => void;
  readonly onOpenSettings?: () => void;
  readonly providersReady?: boolean;
  readonly projectName?: string;
  readonly projectId?: ProjectId;
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  readonly selectedModelId?: ProviderModelId;
  readonly selectedProviderInstanceId?: ProviderInstanceId;
}

const SECTIONS = [
  { key: "workflowsAndThreads", title: "Recent threads" },
  { key: "folder", title: "In the folder" },
  { key: "filesAndArtifacts", title: "Produced by Octant" },
  { key: "approvals", title: "Approvals" },
  { key: "versions", title: "Versions and recent changes" },
  { key: "validation", title: "Validation" },
  { key: "exports", title: "Exports and handoffs" },
] as const;

export function WorkOverview(props: WorkOverviewProps) {
  const createAvailable = props.createThreadAvailable !== false;
  const providerGroups = props.providerGroups ?? [];
  const hasSelectableProvider = providerGroups.some((group) =>
    group.sections.some((section) =>
      section.models.some((model) => model.unavailableReason === undefined),
    ),
  );
  const drafts = useContext(NewTaskDraftsContext);
  const draftScope = useContext(NewTaskDraftScopeContext);
  const [draft, setDraft] = useNewTaskPrompt();
  const { modelKey, modelOptionValues, setModelChoice } = useDraftModelOptions(
    props.providerGroups ?? [],
    props.selectedProviderInstanceId,
    props.selectedModelId,
  );
  const [submitting, setSubmitting] = useState(false);
  const images = useWorkComposerImages();
  const imageSupport = selectedModelReadsImages(providerGroups, {
    ...(props.selectedProviderInstanceId === undefined
      ? {}
      : { providerInstanceId: props.selectedProviderInstanceId }),
    ...(props.selectedModelId === undefined ? {} : { modelId: props.selectedModelId }),
  });
  const createStarterArtifactAvailable =
    props.createStarterArtifactAvailable === true && props.onCreateStarterArtifact !== undefined;
  const [starterArtifactPath, setStarterArtifactPath] = useState("notes.md");
  const [starterArtifactContent, setStarterArtifactContent] = useState("");
  const [starterArtifactSubmitting, setStarterArtifactSubmitting] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const composerForm = useRef<HTMLFormElement>(null);
  const stashSubmission = useRef<ComposerStashSubmission>(undefined);
  const stash = useNewTaskComposerStash({
    mode: "work",
    host: props.fixedHostId ?? props.selectedHostId,
    projectId: props.projectId,
    prompt: draft,
    textarea,
    setPrompt: setDraft,
    busy: submitting || !createAvailable,
    files: {
      current: images.staged.map((attachment) => attachment.file),
      change: images.replaceDraftFiles,
      attachmentLimit: MAX_WORK_TURN_ATTACHMENTS,
      attachmentByteLimit: MAX_WORK_ATTACHMENT_BYTES,
      readsImages: imageSupport !== false,
    },
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = draft.trim();
    if (!createAvailable || submitting || normalized === "") return;
    setSubmitting(true);
    await images.whenScaled();
    const staged = images.filesForSend();
    const retireStashRecovery = stashSubmission.current?.();
    if (retireStashRecovery === undefined) {
      setDraft("");
      images.clearAfterAccepted();
    }
    try {
      const created =
        Object.keys(modelOptionValues).length > 0
          ? await props.onCreateThread(
              normalized,
              staged.length === 0 ? undefined : staged,
              modelOptionValues,
            )
          : staged.length === 0
            ? await props.onCreateThread(normalized)
            : await props.onCreateThread(normalized, staged);
      if (created && retireStashRecovery !== undefined) {
        retireStashRecovery();
        if (drafts === undefined || draftScope === undefined || drafts.read(draftScope) === draft) {
          setDraft("");
        }
        images.consume(staged);
      } else if (!created && retireStashRecovery === undefined) {
        const currentText =
          drafts === undefined || draftScope === undefined ? "" : drafts.read(draftScope);
        const currentFiles =
          drafts === undefined || draftScope === undefined ? [] : drafts.readImages(draftScope);
        if (currentText.trim() === "" && currentFiles.length === 0) {
          setDraft(normalized);
          if (staged.length > 0) images.restore(staged);
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function submitStarterArtifact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const displayName = starterArtifactPath.trim();
    const content = starterArtifactContent.trim();
    if (
      !createStarterArtifactAvailable ||
      starterArtifactSubmitting ||
      displayName === "" ||
      content === ""
    ) {
      return;
    }
    setStarterArtifactSubmitting(true);
    try {
      const created = await props.onCreateStarterArtifact?.({
        format: "markdown",
        displayName,
        content,
      });
      if (created) {
        setStarterArtifactPath("notes.md");
        setStarterArtifactContent("");
      }
    } finally {
      setStarterArtifactSubmitting(false);
    }
  }

  return (
    <section aria-label="Work overview" className="project-overview work-overview">
      {props.model.status === undefined ? null : <WorkStatusCard status={props.model.status} />}
      <section
        aria-label="Work quick start"
        className="work-overview__composer work-overview__quick-start"
      >
        <div aria-label="Thread context" className="work-overview__context-strip">
          <HostSelector
            {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
            {...(props.selectedHostId === undefined
              ? {}
              : { selectedHostId: props.selectedHostId })}
            {...(props.fixedHostId === undefined ? {} : { fixedHostId: props.fixedHostId })}
            {...(props.lastSelectedHealthyHostId === undefined
              ? {}
              : { lastSelectedHealthyHostId: props.lastSelectedHealthyHostId })}
            {...(props.viewScope === undefined ? {} : { viewScope: props.viewScope })}
            {...(props.onSelectHost === undefined ? {} : { onSelectHost: props.onSelectHost })}
            requiredCapability="work"
          />
          {props.projectName === undefined ? null : (
            <span className="work-overview__context-item">
              {props.projectId === undefined ? (
                <Folder aria-hidden="true" size={16} />
              ) : (
                <ProjectIcon
                  fallback={<Folder aria-hidden="true" size={16} />}
                  projectId={String(props.projectId)}
                  size={16}
                />
              )}
              <span>{props.projectName}</span>
            </span>
          )}
          <span className="work-overview__context-item">
            <ShieldCheck aria-hidden="true" size={16} />
            <span>Confined to this Project</span>
          </span>
          {props.onSelectProvider === undefined ? null : (
            <ComposerModelPicker
              ariaLabel="Provider and model"
              disabled={submitting || (hasSelectableProvider && !createAvailable)}
              groups={hasSelectableProvider ? providerGroups : []}
              {...(props.onOpenSettings === undefined
                ? {}
                : { onOpenSettings: props.onOpenSettings })}
              {...(props.providersReady === undefined
                ? {}
                : { providersReady: props.providersReady })}
              modelOptionValues={modelOptionValues}
              onModelOptionChange={(id, value) => {
                const rest = Object.fromEntries(
                  Object.entries(modelOptionValues).filter(([key]) => key !== id),
                );
                setModelChoice({
                  key: modelKey,
                  values: value === undefined ? rest : { ...rest, [id]: value },
                });
              }}
              onSelect={props.onSelectProvider}
              {...(props.selectedModelId === undefined
                ? {}
                : { selectedModelId: props.selectedModelId })}
              {...(props.selectedProviderInstanceId === undefined
                ? {}
                : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
            />
          )}
        </div>
        {!createAvailable ? (
          <p role="status">Thread creation is unavailable for this Project.</p>
        ) : null}
        <form noValidate ref={composerForm} onSubmit={(event) => void submit(event)}>
          <label className="sr-only" htmlFor="work-overview-quick-start">
            Start a new thread
          </label>
          <WorkImageAttachmentChips images={images} />
          <OctantTextarea
            ref={textarea}
            disabled={!createAvailable || submitting}
            id="work-overview-quick-start"
            onChange={(event) => setDraft(event.target.value)}
            onPaste={(event: ClipboardEvent<HTMLTextAreaElement>) => {
              if (!clipboardHasImage(event.clipboardData)) return;
              event.preventDefault();
              if (imageSupport === false) {
                images.refuse("This model cannot read images. Pick one that can.");
                return;
              }
              images.consumePaste(event.clipboardData);
            }}
            placeholder="Start a new thread…"
            rows={3}
            value={draft}
          />
          <ComposerMenuActionProvider offered>
            <ComposerStashControls
              binding={{ ...stash, submission: stashSubmission }}
              surface={composerForm}
            />
            <ComposerAttachButton
              busy={!createAvailable || submitting}
              onRefused={images.refuse}
              onFileSelected={(file) =>
                attachAllowingFiles(
                  [file],
                  imageSupport,
                  images.attach,
                  images.refuse,
                  "This model cannot read images. Pick one that can.",
                )
              }
            />
          </ComposerMenuActionProvider>
          <OctantButton
            className="project-button"
            disabled={!createAvailable || submitting || draft.trim() === ""}
            type="submit"
            variant="secondary"
          >
            Start thread
          </OctantButton>
        </form>
      </section>

      <div className="work-overview__sections">
        {SECTIONS.map((section) => {
          const onOpenItem =
            section.key === "workflowsAndThreads" && props.onOpenThread !== undefined
              ? (itemId: string) => {
                  props.onOpenThread?.(itemId);
                }
              : undefined;
          return (
            <OverviewSection
              key={section.key}
              {...(onOpenItem === undefined ? {} : { onOpenItem })}
              section={props.model[section.key]}
              title={section.title}
            />
          );
        })}
      </div>

      {props.coordinator}

      {props.research}

      {createStarterArtifactAvailable ? (
        <SurfaceSection
          className="work-overview__composer work-overview__starter"
          label="Starter note"
          note="A first Markdown file this Project's threads and the Code handover can build on."
        >
          <form noValidate onSubmit={(event) => void submitStarterArtifact(event)}>
            <div className="work-overview__starter-fields">
              <label>
                <span>Artifact path</span>
                <OctantInput
                  aria-label="Artifact path"
                  disabled={starterArtifactSubmitting}
                  onChange={(event) => setStarterArtifactPath(event.target.value)}
                  type="text"
                  value={starterArtifactPath}
                />
              </label>
              <label>
                <span>Starter artifact content</span>
                <OctantTextarea
                  aria-label="Starter artifact content"
                  disabled={starterArtifactSubmitting}
                  onChange={(event) => setStarterArtifactContent(event.target.value)}
                  rows={3}
                  value={starterArtifactContent}
                />
              </label>
            </div>
            <OctantButton
              className="project-button"
              disabled={
                starterArtifactSubmitting ||
                starterArtifactPath.trim() === "" ||
                starterArtifactContent.trim() === ""
              }
              type="submit"
              variant="secondary"
            >
              Create starter artifact
            </OctantButton>
          </form>
        </SurfaceSection>
      ) : null}
    </section>
  );
}

/**
 * Where the work stands, from the folder's own STATUS.md: the current status
 * the agent or the person wrote, and every dated line that has passed or is
 * close. A Project without the file says so rather than showing nothing.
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
    <SurfaceSection
      actions={
        <span className="work-status__updated">
          {!status.hasStatusFile
            ? "No STATUS.md yet — the first thread creates it"
            : status.lastUpdatedOn === undefined
              ? "Undated"
              : `Last updated ${status.lastUpdatedOn}${status.stale ? " · stale" : ""}`}
        </span>
      }
      className="work-overview__section work-status"
      label="Status"
    >
      {status.currentStatus === undefined ? null : (
        <p className="work-status__current">{status.currentStatus}</p>
      )}
      {due.length === 0 ? null : (
        <div className="work-status__due" role="status">
          <h3>
            <CalendarClock aria-hidden="true" size={16} />
            Follow-ups due
          </h3>
          <ul className="surface-list work-overview__items">
            {due.map((item) => (
              <DatedItem item={item} key={`${item.date}:${item.text}`} />
            ))}
          </ul>
        </div>
      )}
      {upcoming.length === 0 ? null : (
        <div className="work-status__upcoming">
          <h3>Coming up</h3>
          <ul className="surface-list work-overview__items">
            {upcoming.map((item) => (
              <DatedItem item={item} key={`${item.date}:${item.text}`} />
            ))}
          </ul>
        </div>
      )}
    </SurfaceSection>
  );
}

function DatedItem({ item }: { readonly item: WorkStatusDatedItem }) {
  return (
    <li className={`surface-row work-status__item work-status__item--${item.state}`}>
      <div className="surface-row__copy">
        <span className="oct-row-label">{item.text}</span>
        <span className="oct-row-detail">
          {item.date}
          {item.state === "overdue" ? " · overdue" : item.state === "due-soon" ? " · due soon" : ""}
        </span>
      </div>
    </li>
  );
}

function OverviewSection(props: {
  readonly onOpenItem?: (itemId: string) => void;
  readonly section: WorkOverviewSectionModel;
  readonly title: string;
}) {
  return (
    <SurfaceSection className="work-overview__section" label={props.title}>
      <SectionBody
        {...(props.onOpenItem === undefined ? {} : { onOpenItem: props.onOpenItem })}
        section={props.section}
      />
    </SurfaceSection>
  );
}

function SectionBody(props: {
  readonly onOpenItem?: (itemId: string) => void;
  readonly section: WorkOverviewSectionModel;
}): ReactNode {
  const { section } = props;
  if (section.status === "ready") {
    const items = section.items ?? [];
    if (items.length === 0) {
      return <OctantEmpty layout="line" title={section.message ?? "Nothing to show"} />;
    }
    return (
      <ul className="surface-list work-overview__items">
        {items.map((item) => (
          <li className="surface-row" key={item.id}>
            <div className="surface-row__copy">
              {props.onOpenItem !== undefined ? (
                <OctantButton
                  className="project-button project-button--quiet"
                  onClick={() => props.onOpenItem?.(item.id)}
                  type="button"
                  variant="ghost"
                >
                  <span className="oct-row-label">{item.label}</span>
                  {item.detail !== undefined ? (
                    <span className="oct-row-detail">{item.detail}</span>
                  ) : null}
                </OctantButton>
              ) : (
                <>
                  <span className="oct-row-label">{item.label}</span>
                  {item.detail !== undefined ? (
                    <span className="oct-row-detail">{item.detail}</span>
                  ) : null}
                </>
              )}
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
