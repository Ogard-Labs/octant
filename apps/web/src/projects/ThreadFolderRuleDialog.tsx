import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import type { ProjectId } from "@octant/contracts/projects";
import type { ProjectViewActivityPeriod } from "@octant/contracts/project-view";
import type { SidebarThreadStatus } from "@octant/contracts/sidebar-thread-status";
import {
  DEFAULT_THREAD_FOLDER_RULE,
  type ThreadFolder,
  type ThreadFolderRule,
  type ThreadFolderRulePreviewResponse,
} from "@octant/contracts/thread-folders";
import {
  SIDEBAR_THREAD_STATUS_LABEL,
  SIDEBAR_THREAD_STATUS_ORDER,
} from "@octant/domain/sidebar-thread-status-policy";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import "../styles/thread-folders.css";

const ACTIVITY_OPTIONS: ReadonlyArray<{
  readonly value: ProjectViewActivityPeriod;
  readonly label: string;
}> = [
  { value: "all", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "3-days", label: "Last 3 days" },
  { value: "7-days", label: "Last 7 days" },
  { value: "14-days", label: "Last 14 days" },
  { value: "30-days", label: "Last 30 days" },
];

export interface ThreadFolderRuleDialogProps {
  readonly open: boolean;
  readonly folder: ThreadFolder;
  readonly projects: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly threadTitleById: ReadonlyMap<string, string>;
  readonly onPreviewRule: (
    rule: ThreadFolderRule,
  ) => Promise<ThreadFolderRulePreviewResponse | undefined>;
  readonly onSave: (rule: ThreadFolderRule | null, applyToExisting: boolean) => void;
  readonly onClose: () => void;
}

export function ThreadFolderRuleDialog(props: ThreadFolderRuleDialogProps) {
  const titleId = useId();
  const branchId = useId();
  const titleMatchId = useId();

  const initial = props.folder.rule ?? DEFAULT_THREAD_FOLDER_RULE;
  const [enabled, setEnabled] = useState(initial.enabled);
  const [projectIds, setProjectIds] = useState<ReadonlyArray<string>>(
    initial.projectIds.map((id) => String(id)),
  );
  const [statuses, setStatuses] = useState<ReadonlyArray<SidebarThreadStatus>>(initial.statuses);
  const [activity, setActivity] = useState<ProjectViewActivityPeriod>(
    initial.activity === "custom" ? "all" : initial.activity,
  );
  const [branchPrefix, setBranchPrefix] = useState(initial.branchPrefix ?? "");
  const [titleContains, setTitleContains] = useState(initial.titleContains ?? "");
  const [applyToExisting, setApplyToExisting] = useState(false);
  const [preview, setPreview] = useState<ThreadFolderRulePreviewResponse | undefined>(undefined);
  const [previewing, setPreviewing] = useState(false);

  const currentRule = useMemo<ThreadFolderRule>(() => {
    const trimmedBranch = branchPrefix.trim();
    const trimmedTitle = titleContains.trim();
    return {
      enabled,
      projectIds: projectIds as ReadonlyArray<ProjectId>,
      environmentIds: initial.environmentIds,
      statuses,
      activity,
      ...(trimmedBranch.length === 0 ? {} : { branchPrefix: trimmedBranch }),
      ...(trimmedTitle.length === 0 ? {} : { titleContains: trimmedTitle }),
    };
  }, [
    activity,
    branchPrefix,
    enabled,
    initial.environmentIds,
    projectIds,
    statuses,
    titleContains,
  ]);

  useEffect(() => {
    if (!props.open) return;
    let cancelled = false;
    setPreviewing(true);
    void props
      .onPreviewRule(currentRule)
      .then((result) => {
        if (!cancelled) {
          setPreview(result);
          setPreviewing(false);
        }
      })
      .catch(() => {
        if (!cancelled) setPreviewing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentRule, props.open, props.onPreviewRule]);

  const toggleProject = (id: string, checked: boolean) => {
    setProjectIds((current) =>
      checked ? [...new Set([...current, id])] : current.filter((candidate) => candidate !== id),
    );
  };

  const toggleStatus = (status: SidebarThreadStatus, checked: boolean) => {
    setStatuses((current) =>
      checked
        ? [...new Set([...current, status])]
        : current.filter((candidate) => candidate !== status),
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    props.onSave(currentRule, applyToExisting);
  };

  return (
    <OctantDialog
      className="thread-folder-dialog"
      label={`Collect new threads in ${props.folder.name}`}
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
    >
      <OctantDialogHeader
        description="Preview which threads match before saving. Rules never move pinned threads or overwrite manual filing."
        title={`Collect new threads · ${props.folder.name}`}
        titleId={titleId}
      />

      <form className="thread-folder-dialog__form" noValidate onSubmit={handleSubmit}>
        <div className="thread-folder-proposal__group-head">
          <span className="thread-folder-proposal__group-name">Rule active</span>
          <OctantSwitch checked={enabled} label="Rule active" onCheckedChange={setEnabled} />
        </div>

        {props.projects.length === 0 ? null : (
          <div className="thread-folder-dialog__field">
            <span className="thread-folder-dialog__label">Projects</span>
            <div className="thread-folder-dialog__checklist">
              {props.projects.map((project) => (
                <label className="thread-folder-dialog__check-item" key={project.id}>
                  <OctantCheckbox
                    checked={projectIds.includes(project.id)}
                    onChange={(event) => toggleProject(project.id, event.target.checked)}
                  />
                  <span>{project.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="thread-folder-dialog__field">
          <span className="thread-folder-dialog__label">Thread status</span>
          <div className="thread-folder-dialog__checklist">
            {/* Client-local unread state is never persisted on the server, so server-evaluated rules offer only authoritative host statuses. */}
            {SIDEBAR_THREAD_STATUS_ORDER.filter(
              (status) => status !== "unread" && status !== "failed",
            ).map((status) => (
              <label className="thread-folder-dialog__check-item" key={status}>
                <OctantCheckbox
                  checked={statuses.includes(status)}
                  onChange={(event) => toggleStatus(status, event.target.checked)}
                />
                <span>{SIDEBAR_THREAD_STATUS_LABEL[status]}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="thread-folder-dialog__field">
          <span className="thread-folder-dialog__label">Activity window</span>
          <OctantSelectField
            aria-label="Activity window"
            onValueChange={(value) => {
              const found = ACTIVITY_OPTIONS.find((option) => option.value === value);
              if (found !== undefined) setActivity(found.value);
            }}
            options={ACTIVITY_OPTIONS.map((option) => ({
              id: option.value,
              label: option.label,
            }))}
            value={activity}
          />
        </div>

        <div className="thread-folder-dialog__field">
          <label className="thread-folder-dialog__label" htmlFor={branchId}>
            Branch prefix
          </label>
          <OctantInput
            id={branchId}
            maxLength={120}
            onChange={(event) => setBranchPrefix(event.target.value)}
            placeholder="e.g. feat/sidebar"
            value={branchPrefix}
          />
        </div>

        <div className="thread-folder-dialog__field">
          <label className="thread-folder-dialog__label" htmlFor={titleMatchId}>
            Title contains
          </label>
          <OctantInput
            id={titleMatchId}
            maxLength={120}
            onChange={(event) => setTitleContains(event.target.value)}
            placeholder="e.g. release"
            value={titleContains}
          />
        </div>

        <div aria-live="polite" className="thread-folder-dialog__preview">
          <span className="thread-folder-dialog__label">
            {previewing
              ? "Checking matching threads…"
              : preview === undefined
                ? "Add a filter to preview matching threads."
                : `${String(preview.newlyMatchedThreadIds.length)} matching ${
                    preview.newlyMatchedThreadIds.length === 1 ? "thread" : "threads"
                  } would be filed (${String(preview.alreadyInFolderThreadIds.length)} already here)`}
          </span>
          {preview !== undefined && preview.newlyMatchedThreadIds.length > 0 ? (
            <ul className="thread-folder-dialog__preview-list">
              {preview.newlyMatchedThreadIds.slice(0, 6).map((threadId) => (
                <li key={threadId}>{props.threadTitleById.get(threadId) ?? threadId}</li>
              ))}
            </ul>
          ) : null}
          {preview !== undefined &&
          (preview.skippedPinnedThreadIds.length > 0 ||
            preview.skippedManualThreadIds.length > 0) ? (
            <span className="thread-folder-dialog__check-meta">
              Skipping {String(preview.skippedPinnedThreadIds.length)} pinned and{" "}
              {String(preview.skippedManualThreadIds.length)} manually filed.
            </span>
          ) : null}
        </div>

        <label className="thread-folder-dialog__check-item">
          <OctantCheckbox
            checked={applyToExisting}
            onChange={(event) => setApplyToExisting(event.target.checked)}
          />
          <span>Also file currently matching open threads on save</span>
        </label>

        <OctantDialogFooter
          {...(props.folder.rule === undefined
            ? {}
            : {
                leading: (
                  <OctantButton
                    onClick={() => props.onSave(null, false)}
                    type="button"
                    variant="ghost"
                  >
                    Remove rule
                  </OctantButton>
                ),
              })}
        >
          <OctantButton onClick={props.onClose} type="button" variant="outline">
            Cancel
          </OctantButton>
          <OctantButton type="submit" variant="solid">
            Save rule
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}
