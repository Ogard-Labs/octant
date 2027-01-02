import { useFolderComposerImages } from "../folder/composer/useFolderComposerImages";
import { WorkImageAttachmentChips } from "../folder/composer/WorkImageAttachmentChips";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { storageDraftRefusal } from "../storage/storageDraft";
import { MAX_FOLDER_ATTACHMENT_BYTES, MAX_FOLDER_TURN_ATTACHMENTS } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  composerTextWasTyped,
  noteTypedComposerText,
  sendingTyped,
} from "@octant/client-runtime/typed-composer-text";
import "../styles/memory-project-overview.css";
import "../styles/page-list.css";
import {
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  useNewTaskPrompt,
  useNewTaskTypedScope,
} from "../composer/useNewTaskPrompt";
import { useDraftModelOptions } from "../providers/useDraftModelOptions";
import type { ComposerStashSubmission } from "../composer/useComposerStash";
import {
  FolderlessThreadClientFailure,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import { ProjectClientFailure, type ProjectClient } from "@octant/client-runtime/project-client";
import type { ProjectId } from "@octant/contracts/projects";
import type {
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
} from "@octant/contracts/providers";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { ThreadComposer } from "../composer/ThreadComposer";
import { useNewTaskComposerStash } from "../composer/useNewTaskComposerStash";
import type { HostId } from "@octant/contracts/host";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { Pin, PinOff } from "../ui/icons";
import { useProjectThreadsAccess } from "../projects/ProjectThreadsSection";
import { threadRowShortAge, useThreadAgeAt } from "../projects/threadRowShortAge";
import type { FolderlessThreadController } from "./useFolderlessThreadController";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";
import { ComposerAtTypeahead, useComposerAtMenu } from "../composer/useComposerAtMenu";

export type FolderlessOverviewSectionStatus =
  | "loading"
  | "empty"
  | "unavailable"
  | "unauthorized"
  | "stale"
  | "failure"
  | "ready";

export interface FolderlessOverviewItem {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  /** A thread row's list pin, which the row offers to set or clear. */
  readonly pinned?: boolean;
}

type MemoryProjectOverviewCompletePath = "project-memory" | "project-threads";

export interface FolderlessOverviewSection {
  readonly status: FolderlessOverviewSectionStatus;
  readonly message?: string;
  readonly items?: ReadonlyArray<FolderlessOverviewItem>;
  readonly archivedItems?: ReadonlyArray<FolderlessOverviewItem>;
  /** Says the archived threads could not be read, in place of their list. */
  readonly archivedMessage?: string;
  /** A bounded overview must name the authoritative path to omitted items. */
  readonly notice?: string;
  /** The complete source behind a compact section, when its item bound applies. */
  readonly completePath?: MemoryProjectOverviewCompletePath;
}

export interface MemoryProjectOverviewModel {
  readonly attachmentsAndContext: FolderlessOverviewSection;
  readonly memory: FolderlessOverviewSection;
  readonly outcomesAndDecisions: FolderlessOverviewSection;
  readonly threads: FolderlessOverviewSection;
  readonly unfinishedWork: FolderlessOverviewSection;
}

export interface MemoryProjectOverviewProps {
  readonly hostId?: HostId;
  readonly client?: FolderlessThreadClient;
  readonly controller?: FolderlessThreadController;
  readonly model?: MemoryProjectOverviewModel;
  readonly onCreateThread?: (
    draft: string,
    modelOptionValues?: ProviderModelOptionValues,
    images?: ReadonlyArray<File>,
  ) => boolean | Promise<boolean>;
  readonly onOpenThread?: (threadId: string) => void;
  /** Opens an archived thread, which the Chat lists do not hold, by what its row names. */
  readonly onOpenArchivedThread?: (thread: {
    readonly threadId: string;
    readonly title: string;
  }) => void;
  /** The sidebar row's own pin, so the host decides and Undo is offered. */
  readonly onPinThread?: (threadId: string, pinned: boolean) => void;
  readonly onViewAllProjectThreads?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onSelectProvider?: (selection: ModelPickerSelection) => void;
  readonly projectClient?: ProjectClient;
  readonly projectId?: ProjectId;
  /** Advances after an authoritative Project-memory mutation or reload. */
  readonly memoryRevision?: number;
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  readonly selectedModelId?: ProviderModelId;
  readonly selectedProviderInstanceId?: ProviderInstanceId;
}

const OVERVIEW_THREAD_LIMIT = 8;

const SECTIONS: ReadonlyArray<readonly [keyof MemoryProjectOverviewModel, string]> = [
  ["threads", "Active threads"],
  ["unfinishedWork", "Unfinished work and follow-up"],
  ["memory", "Approved memory"],
  ["attachmentsAndContext", "Attachments and pinned context"],
  ["outcomesAndDecisions", "Outcomes and decisions"],
];

function isVisibleOverviewSection(section: FolderlessOverviewSection): boolean {
  if (section.status === "empty") return false;
  if (
    section.status === "ready" &&
    (section.items === undefined || section.items.length === 0) &&
    (section.archivedItems === undefined || section.archivedItems.length === 0) &&
    section.archivedMessage === undefined &&
    section.notice === undefined &&
    section.completePath === undefined
  ) {
    return false;
  }
  return true;
}

export function MemoryProjectOverview(props: MemoryProjectOverviewProps) {
  const loadedModel = useMemoryProjectOverviewModel(props);
  const archive = useMemoryProjectArchive(
    props.model === undefined ? props.client : undefined,
    props.projectId,
    props.controller?.bootstrap?.threads,
  );
  const model = props.model ?? withArchivedThreads(loadedModel, archive);
  // The sidebar row's own pin reaches this page with the active mode's threads.
  const projectThreads = useProjectThreadsAccess();
  const onPinThread = props.onPinThread ?? projectThreads?.onPinThread;
  const input = useRef<ComposerInputElement>(null);
  const inputId = useId();
  const drafts = useContext(NewTaskDraftsContext);
  const draftScope = useContext(NewTaskDraftScopeContext);
  const [draft, setDraft] = useNewTaskPrompt();
  const typedScope = useNewTaskTypedScope();
  // A first message can already name an agent's route.
  const atMenu = useComposerAtMenu({
    agentScope: { mode: THREAD_ROUTE.text, projectId: props.projectId },
    modelGroups: props.providerGroups,
    draft,
    onDraftChange: (next) => setDraft(next),
    textarea: () => input.current,
  });
  const { modelKey, modelOptionValues, setModelChoice } = useDraftModelOptions(
    props.providerGroups ?? [],
    props.selectedProviderInstanceId,
    props.selectedModelId,
  );
  const [submitting, setSubmitting] = useState(false);
  const [restoreFocus, setRestoreFocus] = useState(false);
  const createAvailable = props.onCreateThread !== undefined;
  const stashSubmission = useRef<ComposerStashSubmission>(undefined);
  const images = useFolderComposerImages();
  const storageTarget = {
    groups: props.providerGroups,
    model: props.selectedModelId,
    provider: props.selectedProviderInstanceId,
    projectId: props.projectId,
    remote: (props.hostId ?? "local") !== "local",
  };
  const stash = useNewTaskComposerStash({
    files: {
      current: images.staged.map((entry) => entry.file),
      change: images.replaceDraftFiles,
      attachmentLimit: MAX_FOLDER_TURN_ATTACHMENTS,
      attachmentByteLimit: MAX_FOLDER_ATTACHMENT_BYTES,
      readsImages: true,
    },
    mode: THREAD_ROUTE.text,
    host: props.hostId,
    projectId: props.projectId,
    prompt: draft,
    textarea: input,
    setPrompt: setDraft,
    busy: submitting || !createAvailable,
  });
  const visibleSections = SECTIONS.filter(([key]) => isVisibleOverviewSection(model[key]));
  const homeOnly = visibleSections.length === 0;
  const threadsEmptyMessage = model.threads.status === "empty" ? model.threads.message : undefined;

  useEffect(() => {
    if (!restoreFocus || submitting) return;
    input.current?.focus();
    setRestoreFocus(false);
  }, [restoreFocus, submitting]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = draft.trim();
    if (!createAvailable || submitting || normalized === "") return;
    const staged = images.filesForSend();
    const storageIssue = storageDraftRefusal(staged, storageTarget);
    if (storageIssue) {
      images.refuse(storageIssue);
      return;
    }
    if (images.whenScaled()) {
      images.refuse("Wait for the image to finish preparing.");
      return;
    }
    setSubmitting(true);
    // The claim is taken before the draft is cleared, and the draft that a
    // refused create puts back keeps it.
    const typedBefore = composerTextWasTyped(typedScope, normalized);
    const retireStashRecovery = stashSubmission.current?.();
    if (retireStashRecovery === undefined) setDraft("");
    try {
      const created = await sendingTyped(typedBefore, normalized, () =>
        staged.length
          ? props.onCreateThread?.(
              normalized,
              Object.keys(modelOptionValues).length ? modelOptionValues : undefined,
              staged,
            )
          : Object.keys(modelOptionValues).length === 0
            ? props.onCreateThread?.(normalized)
            : props.onCreateThread?.(normalized, modelOptionValues),
      );
      const current =
        drafts === undefined || draftScope === undefined ? undefined : drafts.read(draftScope);
      if (created) images.consume(staged);
      if (created && retireStashRecovery !== undefined) {
        retireStashRecovery();
        if (current === undefined || current === draft) setDraft("");
      } else if (!created) {
        if (retireStashRecovery === undefined && (current ?? "").trim() === "") {
          if (typedBefore) noteTypedComposerText(typedScope, normalized);
          setDraft(normalized);
        }
        setRestoreFocus(true);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label="Project overview"
      className={
        homeOnly
          ? "memory-project-overview memory-project-overview--home"
          : "memory-project-overview"
      }
    >
      <section aria-label="Project quick start" className="memory-project-overview__quick-start">
        <h2>Start a new thread</h2>
        <p className="memory-project-overview__scope">
          Threads here can use approved memory. This Project has no working folder.
        </p>
        <form noValidate onSubmit={(event) => void submit(event)}>
          <label className="sr-only" htmlFor={inputId}>
            Start a new thread
          </label>
          <ThreadComposer
            stash={{ ...stash, submission: stashSubmission }}
            chips={<WorkImageAttachmentChips images={images} />}
            notices={
              createAvailable
                ? []
                : [
                    {
                      key: "unavailable",
                      tone: "neutral",
                      holdsSend: true,
                      text: "Thread creation is unavailable for this Project.",
                    },
                  ]
            }
            input={
              <ComposerInput
                typedScope={typedScope}
                aria-activedescendant={
                  atMenu.active === undefined ? undefined : `${atMenu.listId}-${atMenu.active.id}`
                }
                aria-autocomplete="list"
                aria-controls={atMenu.open ? atMenu.listId : undefined}
                aria-expanded={atMenu.open}
                className="composer-input"
                disabled={!createAvailable || submitting}
                id={inputId}
                onChange={(event) => {
                  setDraft(event.target.value);
                  atMenu.sync(event.target.value, event.currentTarget.selectionStart);
                }}
                onKeyDown={(event) => {
                  atMenu.handleKeyDown(event);
                }}
                onSelect={(event) => {
                  atMenu.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                placeholder="Start a new thread…"
                ref={input}
                renderAgentChip={atMenu.renderAgentChip}
                value={draft}
              />
            }
            typeahead={atMenu.open ? <ComposerAtTypeahead controller={atMenu} /> : undefined}
            row={{
              attach: (
                <ComposerAttachButton
                  storage={storageTarget}
                  busy={!createAvailable || submitting}
                  onRefused={images.refuse}
                  onFileSelected={(file) => images.attach([file])}
                />
              ),
              model: (
                <ComposerModelPicker
                  ariaLabel="Provider and model"
                  disabled={!createAvailable || submitting}
                  groups={props.providerGroups ?? []}
                  menuSide="bottom"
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
                  onSelect={props.onSelectProvider ?? (() => undefined)}
                  {...(props.onOpenSettings === undefined
                    ? {}
                    : { onOpenSettings: props.onOpenSettings })}
                  {...(props.selectedModelId === undefined
                    ? {}
                    : { selectedModelId: props.selectedModelId })}
                  {...(props.selectedProviderInstanceId === undefined
                    ? {}
                    : {
                        selectedProviderInstanceId: props.selectedProviderInstanceId,
                      })}
                />
              ),
              dictate: (
                <ComposerVoiceButton
                  disabled={!createAvailable || submitting}
                  onTranscript={setDraft}
                  scope={typedScope}
                />
              ),
              actions: {
                kind: "send",
                send: {
                  ariaLabel: "Start thread",
                  disabled: !createAvailable || submitting || draft.trim() === "",
                },
              },
            }}
          />
        </form>
        {threadsEmptyMessage === undefined ? null : (
          <p className="memory-project-overview__threads-empty">{threadsEmptyMessage}</p>
        )}
      </section>
      {visibleSections.length === 0 ? null : (
        <div className="memory-project-overview__sections">
          {visibleSections.map(([key, title]) => (
            <OverviewSection
              key={key}
              {...(key === "threads" &&
              model[key].status === "ready" &&
              props.onOpenThread !== undefined
                ? { onOpenItem: props.onOpenThread }
                : {})}
              {...(key === "threads" && onPinThread !== undefined
                ? { onPinItem: onPinThread }
                : {})}
              {...(key === "threads" && props.onOpenArchivedThread !== undefined
                ? {
                    onOpenArchivedItem: (item: FolderlessOverviewItem) =>
                      props.onOpenArchivedThread?.({ threadId: item.id, title: item.label }),
                  }
                : {})}
              {...(key === "threads" && archive.loadOlder !== undefined
                ? { onLoadOlderArchived: archive.loadOlder }
                : {})}
              {...(model[key].completePath === "project-threads" &&
              props.onViewAllProjectThreads !== undefined
                ? { onViewAllProjectThreads: props.onViewAllProjectThreads }
                : {})}
              {...(props.projectId === undefined ? {} : { projectId: props.projectId })}
              section={model[key]}
              title={title}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function useMemoryProjectOverviewModel(
  props: MemoryProjectOverviewProps,
): MemoryProjectOverviewModel {
  const [model, setModel] = useState<MemoryProjectOverviewModel>(
    () => props.model ?? loadingModel(),
  );
  // A Project switch must clear the previous Project's sections; anything else
  // (a new navigation identity, a memory revision) keeps them while the read
  // is in flight rather than flashing four "Loading…" placeholders.
  const lastProjectId = useRef<string | undefined>(props.projectId);

  useEffect(() => {
    if (props.model !== undefined) {
      setModel(props.model);
      return;
    }
    if (
      props.client === undefined ||
      props.controller === undefined ||
      props.projectId === undefined
    ) {
      setModel(loadingModel());
      return;
    }
    if (props.controller.bootstrap === undefined) {
      setModel(
        props.controller.status === "disconnected"
          ? unavailableModel("Project information is unavailable offline.")
          : loadingModel(),
      );
      return;
    }
    if (props.controller.status !== "ready") {
      setModel((current) =>
        staleModel(current, "Project information may be out of date while offline."),
      );
      return;
    }
    let live = true;
    const projectThreads = props.controller.bootstrap.threads.filter(
      (thread) => String(thread.projectId ?? "") === String(props.projectId),
    );
    const activeThreads = projectThreads.filter(
      (thread) => thread.lifecycle === "active" || thread.lifecycle === undefined,
    );
    const overviewThreads = activeThreads.slice(0, OVERVIEW_THREAD_LIMIT);
    // Archived threads are not in the Chat lists; the page reads them from
    // the host's archive (`useMemoryProjectArchive`).
    const threads = boundedSection(
      activeThreads.map((thread) => ({
        id: String(thread.id),
        label: thread.title,
        pinned: thread.pinned === true,
      })),
      "No threads in this Project yet.",
      "Project threads",
      "project-threads",
    );
    const unqueriedThreadsNotice =
      activeThreads.length > overviewThreads.length
        ? `${activeThreads.length - overviewThreads.length} additional Project thread${activeThreads.length - overviewThreads.length === 1 ? " is" : "s are"} outside this compact Overview.`
        : undefined;
    const projectChanged = lastProjectId.current !== props.projectId;
    lastProjectId.current = props.projectId;
    setModel((current) => ({
      attachmentsAndContext: projectChanged ? loadingSection() : current.attachmentsAndContext,
      memory: projectChanged ? loadingSection() : current.memory,
      outcomesAndDecisions: projectChanged ? loadingSection() : current.outcomesAndDecisions,
      threads,
      unfinishedWork: projectChanged ? loadingSection() : current.unfinishedWork,
    }));

    void Promise.allSettled(overviewThreads.map((thread) => props.client!.thread(thread.id))).then(
      (views) => {
        if (!live) return;
        if (views.some((result) => isUnauthorizedFolderlessThreadFailure(result))) {
          setModel((current) => ({
            ...current,
            attachmentsAndContext: unauthorizedSection(
              "Attachments and pinned context are unauthorized.",
            ),
            threads: unauthorizedSection("Project threads are unauthorized."),
            unfinishedWork: unauthorizedSection("Unfinished work and follow-up are unauthorized."),
          }));
          return;
        }
        const fulfilledViews = views.flatMap((result) =>
          result.status === "fulfilled" ? [result.value] : [],
        );
        const viewsUnavailable = overviewThreads.length > 0 && fulfilledViews.length === 0;
        const viewsIncomplete = fulfilledViews.length !== overviewThreads.length;
        const viewsFailure = (available: string, incomplete: string) =>
          viewsUnavailable
            ? unavailableSection(available)
            : viewsIncomplete
              ? staleSection(incomplete)
              : undefined;
        const attachments = fulfilledViews
          .flatMap((view) => view.attachments)
          .filter((attachment) => attachment.status !== "purged")
          .map((attachment) => ({
            id: String(attachment.id),
            label: attachment.displayName,
            detail: attachment.status,
          }));
        const unfinished = fulfilledViews.flatMap((view) => [
          ...view.workItems
            .filter((item) => item.status !== "completed" && item.status !== "cancelled")
            .map((item) => ({
              id: String(item.id),
              label: item.title,
              detail: item.status,
            })),
          ...(view.followUp?.state === "open"
            ? [
                {
                  id: `follow-up-${view.thread.id}`,
                  label: view.followUp.reason,
                  detail: "Follow-up",
                },
              ]
            : []),
        ]);
        setModel((current) => ({
          ...current,
          attachmentsAndContext:
            viewsFailure(
              "Attachments and pinned context are unavailable.",
              "Some attachments and pinned context may be out of date.",
            ) ??
            boundedSection(
              attachments,
              "No attachments or pinned context in this Project yet.",
              "attachments and pinned context items",
              "project-threads",
              unqueriedThreadsNotice,
            ),
          unfinishedWork:
            viewsFailure(
              "Unfinished work and follow-up are unavailable.",
              "Some unfinished work and follow-up may be out of date.",
            ) ??
            boundedSection(
              unfinished,
              "No unfinished work or follow-up in this Project.",
              "unfinished work and follow-up items",
              "project-threads",
              unqueriedThreadsNotice,
            ),
        }));
      },
    );
    const memory =
      props.projectClient === undefined
        ? Promise.reject(
            new ProjectClientFailure({
              category: "unavailable",
              message: "Project memory is unavailable.",
            }),
          )
        : Promise.resolve().then(() => props.projectClient!.memory(props.projectId!));
    void memory.then(
      (value) => {
        if (!live) return;
        const entries = value.active.map((entry) => ({
          id: String(entry.id),
          label: entry.content,
          detail: entry.kind,
        }));
        const outcomes = value.active
          .filter((entry) => entry.kind === "decision" || entry.kind === "outcome")
          .map((entry) => ({
            id: String(entry.id),
            label: entry.content,
            detail: `Approved ${entry.kind}`,
          }));
        setModel((current) => ({
          ...current,
          memory: boundedSection(
            entries,
            "No approved Project memory yet.",
            "approved Project memory entries",
            "project-memory",
          ),
          outcomesAndDecisions: boundedSection(
            outcomes,
            "No provenance-backed outcomes or decisions yet.",
            "outcomes and decisions",
            "project-memory",
          ),
        }));
      },
      (reason: unknown) => {
        if (!live) return;
        setModel((current) => ({
          ...current,
          memory: memoryFailureSection(reason, "Approved Project memory"),
          outcomesAndDecisions: memoryFailureSection(reason, "Outcomes and decisions"),
        }));
      },
    );
    return () => {
      live = false;
    };
  }, [
    props.client,
    props.controller?.bootstrap,
    props.controller?.navigation,
    props.controller?.status,
    props.memoryRevision,
    props.model,
    props.projectClient,
    props.projectId,
  ]);

  return model;
}

interface ArchivedRowActions {
  readonly onOpenArchivedItem?: (item: FolderlessOverviewItem) => void;
  readonly onLoadOlderArchived?: () => void;
}

function OverviewSection(
  props: ArchivedRowActions & {
    readonly onOpenItem?: (itemId: string) => void;
    readonly onPinItem?: (itemId: string, pinned: boolean) => void;
    readonly onViewAllProjectThreads?: () => void;
    readonly projectId?: ProjectId;
    readonly section: FolderlessOverviewSection;
    readonly title: string;
  },
) {
  return (
    <section aria-label={props.title} className="page-section memory-project-overview__section">
      <div className="page-section__head">
        <h2 className="page-section__name">{props.title}</h2>
      </div>
      <SectionBody
        {...(props.onOpenItem === undefined ? {} : { onOpenItem: props.onOpenItem })}
        {...(props.onPinItem === undefined ? {} : { onPinItem: props.onPinItem })}
        {...(props.onOpenArchivedItem === undefined
          ? {}
          : { onOpenArchivedItem: props.onOpenArchivedItem })}
        {...(props.onLoadOlderArchived === undefined
          ? {}
          : { onLoadOlderArchived: props.onLoadOlderArchived })}
        {...(props.onViewAllProjectThreads === undefined
          ? {}
          : { onViewAllProjectThreads: props.onViewAllProjectThreads })}
        {...(props.projectId === undefined ? {} : { projectId: props.projectId })}
        section={props.section}
      />
    </section>
  );
}

/** When the thread last moved, as its row in the sidebar says it. */
function OverviewThreadAge({ threadId }: { readonly threadId: string }) {
  const age = threadRowShortAge(useThreadAgeAt(threadId, undefined));
  return age === undefined ? null : <span className="page-row__age">{age}</span>;
}

function OverviewItemList(props: {
  readonly items: ReadonlyArray<FolderlessOverviewItem>;
  readonly onOpenItem?: (itemId: string) => void;
  readonly onPinItem?: (itemId: string, pinned: boolean) => void;
}) {
  return (
    <ul className="page-list">
      {props.items.map((item) => {
        const age =
          item.detail === undefined ? (
            <OverviewThreadAge threadId={item.id} />
          ) : (
            <span className="page-row__age">{item.detail}</span>
          );
        return (
          <li key={item.id}>
            <div className="page-row">
              {props.onOpenItem === undefined ? (
                <>
                  <span className="page-row__title">{item.label}</span>
                  {age}
                </>
              ) : (
                <OctantButton
                  className="page-row__open"
                  onClick={() => props.onOpenItem?.(item.id)}
                  type="button"
                  variant="bare"
                >
                  <span className="page-row__title">{item.label}</span>
                  {age}
                </OctantButton>
              )}
              {props.onPinItem === undefined || item.pinned === undefined ? null : (
                <span
                  className={
                    item.pinned ? "page-row__actions" : "page-row__actions page-row__actions--quiet"
                  }
                >
                  <OverviewPinButton
                    pinned={item.pinned}
                    onPin={() => props.onPinItem?.(item.id, item.pinned !== true)}
                  />
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Pin or Unpin on a thread row, as a folder Project's page offers it. */
function OverviewPinButton(props: { readonly pinned: boolean; readonly onPin: () => void }) {
  const label = props.pinned ? "Unpin thread" : "Pin thread";
  const Icon = props.pinned ? PinOff : Pin;
  return (
    <OctantIconButton
      label={label}
      onClick={props.onPin}
      size="icon-sm"
      title={label}
      type="button"
      variant="bare"
    >
      <Icon aria-hidden="true" size={16} />
    </OctantIconButton>
  );
}

function ArchivedThreadDisclosure(props: {
  readonly items: ReadonlyArray<FolderlessOverviewItem>;
  readonly onOpenItem?: (item: FolderlessOverviewItem) => void;
  /** Present while the host holds older archived threads than the page has read. */
  readonly onLoadOlder?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const count = props.items.length;
  if (count === 0) return null;
  const onOpenItem = props.onOpenItem;
  return (
    <div className="memory-project-overview__archived">
      <OctantButton
        aria-expanded={expanded}
        className="project-button project-button--quiet"
        onClick={() => setExpanded((current) => !current)}
        type="button"
        variant="ghost"
      >
        {expanded
          ? "Hide archived threads"
          : `Show archived threads (${count}${props.onLoadOlder === undefined ? "" : "+"})`}
      </OctantButton>
      {expanded ? (
        <OverviewItemList
          items={props.items}
          {...(onOpenItem === undefined
            ? {}
            : {
                onOpenItem: (itemId: string) => {
                  const item = props.items.find((candidate) => candidate.id === itemId);
                  if (item !== undefined) onOpenItem(item);
                },
              })}
        />
      ) : null}
      {expanded && props.onLoadOlder !== undefined ? (
        <OctantButton
          className="project-button project-button--quiet"
          onClick={props.onLoadOlder}
          type="button"
          variant="ghost"
        >
          Show older
        </OctantButton>
      ) : null}
    </div>
  );
}

function SectionBody(
  props: ArchivedRowActions & {
    readonly onOpenItem?: (itemId: string) => void;
    readonly onPinItem?: (itemId: string, pinned: boolean) => void;
    readonly onViewAllProjectThreads?: () => void;
    readonly projectId?: ProjectId;
    readonly section: FolderlessOverviewSection;
  },
): ReactNode {
  const message = props.section.message ?? defaultMessage(props.section.status);
  if (props.section.status === "ready" || props.section.status === "stale") {
    const items = props.section.items ?? [];
    const archivedItems = props.section.archivedItems ?? [];
    return (
      <>
        {items.length === 0 ? (
          archivedItems.length === 0 ? (
            <p role="status">{props.section.message ?? "Nothing to show yet."}</p>
          ) : (
            <p role="status">No active threads in this Project.</p>
          )
        ) : (
          <OverviewItemList
            items={items}
            {...(props.onOpenItem === undefined ? {} : { onOpenItem: props.onOpenItem })}
            {...(props.onPinItem === undefined ? {} : { onPinItem: props.onPinItem })}
          />
        )}
        <ArchivedThreadDisclosure
          items={archivedItems}
          {...(props.onOpenArchivedItem === undefined
            ? {}
            : { onOpenItem: props.onOpenArchivedItem })}
          {...(props.onLoadOlderArchived === undefined
            ? {}
            : { onLoadOlder: props.onLoadOlderArchived })}
        />
        {props.section.archivedMessage === undefined ? null : (
          <p role="status">{props.section.archivedMessage}</p>
        )}
        {props.section.notice === undefined ? null : <p role="status">{props.section.notice}</p>}
        {props.section.completePath === "project-threads" &&
        props.onViewAllProjectThreads !== undefined ? (
          <OctantButton
            className="project-button project-button--quiet"
            onClick={props.onViewAllProjectThreads}
            type="button"
            variant="ghost"
          >
            View all Project threads
          </OctantButton>
        ) : null}
        {props.section.status === "stale" && items.length > 0 ? (
          <p role="status">{message}</p>
        ) : null}
      </>
    );
  }
  const role =
    props.section.status === "loading" || props.section.status === "empty" ? "status" : "alert";
  return <p role={role}>{message}</p>;
}

const ARCHIVED_THREADS_PAGE = 50;

/**
 * The Project's archived text threads, read from the host a page at a time,
 * because the Chat lists hold active threads only. The read is made again when
 * the Project's listed threads change, so a thread archived or restored moves
 * between the two lists. A host that predates the Project filter refuses the
 * read, and the page then says so rather than listing the wrong threads. What
 * was read belongs to its Project, so another Project's page never shows it.
 */
function useMemoryProjectArchive(
  client: FolderlessThreadClient | undefined,
  projectId: ProjectId | undefined,
  listed: ReadonlyArray<{ readonly id: unknown; readonly projectId?: unknown }> | undefined,
): MemoryProjectArchive {
  const [pages, setPages] = useState<
    | {
        readonly projectId: string;
        readonly items: ReadonlyArray<FolderlessOverviewItem>;
        readonly nextCursor?: string;
      }
    | { readonly projectId: string; readonly unreadable: true }
  >();
  const members =
    projectId === undefined
      ? ""
      : (listed ?? [])
          .filter((thread) => String(thread.projectId ?? "") === String(projectId))
          .map((thread) => String(thread.id))
          .sort()
          .join(",");
  // `members` is a dependency only: a change to the listed threads reads again.
  useEffect(() => {
    if (client?.archivedThreads === undefined || projectId === undefined) {
      setPages(undefined);
      return;
    }
    let live = true;
    const forProject = String(projectId);
    void client.archivedThreads({ projectId: forProject, limit: ARCHIVED_THREADS_PAGE }).then(
      (page) => {
        if (!live) return;
        setPages({
          projectId: forProject,
          items: page.threads.map(archivedItem),
          ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
        });
      },
      () => {
        if (live) setPages({ projectId: forProject, unreadable: true });
      },
    );
    return () => {
      live = false;
    };
  }, [client, projectId, members]);
  const held = pages?.projectId === String(projectId) ? pages : undefined;
  if (held !== undefined && "unreadable" in held) return { items: [], unreadable: true };
  const before = held?.nextCursor;
  return {
    items: held?.items ?? [],
    ...(before === undefined || client?.archivedThreads === undefined || projectId === undefined
      ? {}
      : {
          loadOlder: () => {
            void client
              .archivedThreads?.({
                projectId: String(projectId),
                before,
                limit: ARCHIVED_THREADS_PAGE,
              })
              .then(
                (page) =>
                  setPages((current) =>
                    current === undefined ||
                    "unreadable" in current ||
                    current.nextCursor !== before
                      ? current
                      : {
                          projectId: current.projectId,
                          items: [...current.items, ...page.threads.map(archivedItem)],
                          ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
                        },
                  ),
                () => undefined,
              );
          },
        }),
  };
}

function archivedItem(thread: {
  readonly id: unknown;
  readonly title: string;
}): FolderlessOverviewItem {
  return { id: String(thread.id), label: thread.title, detail: "Archived" };
}

interface MemoryProjectArchive {
  readonly items: ReadonlyArray<FolderlessOverviewItem>;
  /** The host refused the read, as one that predates the Project filter does. */
  readonly unreadable?: true;
  readonly loadOlder?: () => void;
}

/** The threads section with the Project's archived threads under its own disclosure. */
function withArchivedThreads(
  model: MemoryProjectOverviewModel,
  archive: MemoryProjectArchive,
): MemoryProjectOverviewModel {
  const active = model.threads;
  if (
    (archive.items.length === 0 && archive.unreadable !== true) ||
    (active.status !== "ready" && active.status !== "empty" && active.status !== "stale")
  ) {
    return model;
  }
  return {
    ...model,
    threads: {
      ...active,
      status: active.status === "empty" ? "ready" : active.status,
      ...(active.status === "empty" ? { message: "No active threads in this Project." } : {}),
      ...(archive.unreadable === true
        ? { archivedMessage: "Archived threads could not be read." }
        : { archivedItems: archive.items }),
    },
  };
}

function sectionFromItems(
  items: ReadonlyArray<FolderlessOverviewItem>,
  empty: string,
): FolderlessOverviewSection {
  return items.length === 0 ? { status: "empty", message: empty } : { status: "ready", items };
}

function unavailableSection(message: string): FolderlessOverviewSection {
  return { status: "unavailable", message };
}

function unauthorizedSection(message: string): FolderlessOverviewSection {
  return { status: "unauthorized", message };
}

function isUnauthorizedFolderlessThreadFailure(
  result: PromiseSettledResult<unknown>,
): result is PromiseRejectedResult {
  return (
    result.status === "rejected" &&
    result.reason instanceof FolderlessThreadClientFailure &&
    result.reason.category === "unauthorized"
  );
}

function staleSection(message: string): FolderlessOverviewSection {
  return { status: "stale", message };
}

function loadingSection(): FolderlessOverviewSection {
  return { status: "loading", message: "Loading…" };
}

function boundedSection(
  items: ReadonlyArray<FolderlessOverviewItem>,
  empty: string,
  itemLabel: string,
  completePath: MemoryProjectOverviewCompletePath,
  sourceScopeNotice?: string,
): FolderlessOverviewSection {
  const visible = items.slice(0, OVERVIEW_THREAD_LIMIT);
  const countNotice =
    visible.length < items.length
      ? `Showing ${visible.length} of ${items.length} ${itemLabel}.`
      : undefined;
  const notice = [countNotice, sourceScopeNotice]
    .filter((value): value is string => value !== undefined)
    .join(" ");
  if (notice === "") return sectionFromItems(visible, empty);
  return {
    ...(visible.length === 0
      ? { items: visible, message: empty, status: "ready" as const }
      : { items: visible, status: "ready" as const }),
    completePath,
    notice,
  };
}

function memoryFailureSection(reason: unknown, subject: string): FolderlessOverviewSection {
  const verb = subject === "Outcomes and decisions" ? "are" : "is";
  if (reason instanceof ProjectClientFailure) {
    if (reason.category === "unauthorized") {
      return {
        status: "unauthorized",
        message: `${subject} ${verb} unauthorized.`,
      };
    }
    if (reason.category === "unavailable") {
      return {
        status: "unavailable",
        message: `${subject} ${verb} unavailable.`,
      };
    }
  }
  return { status: "failure", message: `${subject} could not be loaded.` };
}

function loadingModel(): MemoryProjectOverviewModel {
  const loading = loadingSection();
  return {
    attachmentsAndContext: loading,
    memory: loading,
    outcomesAndDecisions: loading,
    threads: loading,
    unfinishedWork: loading,
  };
}

function unavailableModel(message: string): MemoryProjectOverviewModel {
  const unavailable = unavailableSection(message);
  return {
    attachmentsAndContext: unavailable,
    memory: unavailable,
    outcomesAndDecisions: unavailable,
    threads: unavailable,
    unfinishedWork: unavailable,
  };
}

function staleModel(
  model: MemoryProjectOverviewModel,
  message: string,
): MemoryProjectOverviewModel {
  return {
    attachmentsAndContext: {
      ...model.attachmentsAndContext,
      status: "stale",
      message,
    },
    memory: { ...model.memory, status: "stale", message },
    outcomesAndDecisions: {
      ...model.outcomesAndDecisions,
      status: "stale",
      message,
    },
    threads: { ...model.threads, status: "stale", message },
    unfinishedWork: { ...model.unfinishedWork, status: "stale", message },
  };
}

function defaultMessage(status: FolderlessOverviewSectionStatus): string {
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
