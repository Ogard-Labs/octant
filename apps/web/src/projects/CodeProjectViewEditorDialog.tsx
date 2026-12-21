import { sameThreadViews } from "@octant/domain/shell-policy";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ProjectSummary } from "@octant/contracts/projects";
import type { MobileThreadViews } from "@octant/contracts/shell";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { ChevronDown, X } from "../ui/icons";
import {
  ALL_CODE_PROJECTS_VIEW_NAME,
  CODE_PROJECT_VIEW_COLORS,
  CODE_PROJECT_VIEW_ICONS,
  DEFAULT_CODE_PROJECT_VIEW_COLOR,
  DEFAULT_CODE_PROJECT_VIEW_ICON,
  createCodeProjectViewId,
  SHARED_VIEW_PREFIX,
  type CodeProjectView,
  type CodeProjectViewInput,
  type ProjectViewMode,
  type SharedProjectViews,
  type CodeProjectViewColor,
  type CodeProjectViewIcon,
} from "../code/codeProjectViewModel";

const CODE_PROJECT_VIEW_ICON_LABELS: Readonly<Record<CodeProjectViewIcon, string>> = {
  folder: "Folder",
  code: "Code",
  terminal: "Terminal",
  box: "Box",
  layers: "Layers",
  rocket: "Rocket",
  star: "Star",
  flag: "Flag",
  bug: "Bug",
  briefcase: "Briefcase",
  sparkles: "Sparkles",
};

const CODE_PROJECT_VIEW_COLOR_LABELS: Readonly<Record<CodeProjectViewColor, string>> = {
  neutral: "Neutral",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

type ViewProject = Pick<ProjectSummary, "id" | "name" | "type">;
type SharedFilter = MobileThreadViews["filters"][number];

function sharedFilterMode(
  scope: ProjectViewMode,
  projects: ReadonlyArray<ViewProject>,
  selected: ReadonlySet<string>,
  previous: SharedFilter | undefined,
): SharedFilter["mode"] {
  if (previous?.mode === "all") return "all";
  if (scope === "code") return "code";
  // Renaming a view or changing its appearance keeps the host's filter.
  if (
    previous &&
    previous.projectIds.length === selected.size &&
    previous.projectIds.every((id) => selected.has(id))
  ) {
    return previous.mode;
  }
  const listed = projects.filter((project) => selected.has(project.id));
  const type = listed[0]?.type;
  if (!type) return previous?.mode ?? "all";
  // A mixed selection can include Projects this window cannot list.
  if (listed.length < selected.size && previous?.mode !== type) return "all";
  return listed.every((project) => project.type === type) ? type : "all";
}

export default function CodeProjectViewEditorDialog(props: {
  readonly mode: "create" | "edit" | "delete";
  readonly scope: ProjectViewMode;
  readonly glyph: React.ComponentType<{
    readonly icon: CodeProjectViewIcon;
    readonly color: CodeProjectViewColor;
  }>;
  readonly sharedViews: SharedProjectViews | undefined;
  readonly onClose: () => void;
  readonly onSave: (input?: CodeProjectViewInput) => void;
  readonly projects: ReadonlyArray<ViewProject>;
  readonly restoreFocus?: React.RefObject<HTMLButtonElement | null>;
  readonly view?: CodeProjectView;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const sharingHintId = useId();
  const problemId = useId();
  const selectionId = useId();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const deleteDetailsRef = useRef<HTMLDivElement>(null);
  const [original] = useState(props.sharedViews?.views);
  const sharedId = props.view?.id.startsWith(SHARED_VIEW_PREFIX)
    ? props.view.id.slice(SHARED_VIEW_PREFIX.length)
    : undefined;
  const previous =
    sharedId === undefined ? undefined : original?.filters.find((filter) => filter.id === sharedId);
  // The sidebar can add a suffix to distinguish two identically named views.
  const [name, setName] = useState(previous?.name ?? props.view?.name ?? "");
  const [icon, setIcon] = useState<CodeProjectViewIcon>(
    props.view?.icon ?? DEFAULT_CODE_PROJECT_VIEW_ICON,
  );
  const [color, setColor] = useState<CodeProjectViewColor>(
    props.view?.color ?? DEFAULT_CODE_PROJECT_VIEW_COLOR,
  );
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(previous?.projectIds ?? props.view?.projectIds ?? []),
  );
  const deleting = props.mode === "delete";
  const action = deleting ? "Delete" : props.mode === "create" ? "Create" : "Save";
  const object = deleting ? "shared view" : "project view";
  const title = deleting
    ? "Delete shared view?"
    : props.mode === "create"
      ? "New project view"
      : "Edit project view";
  const CodeProjectViewGlyph = props.glyph;
  const [share, setShare] = useState(sharedId !== undefined);
  const [saveState, setSaveState] = useState<"idle" | "pending" | "failed">("idle");
  const pending = saveState === "pending";
  const normalized = name.trim();
  const duplicate =
    share &&
    original?.filters.some(
      (f) =>
        (sharedId === undefined || f.id !== sharedId) &&
        f.name.normalize().toLowerCase() === normalized.normalize().toLowerCase(),
    );
  const invalid =
    !normalized ||
    (normalized !== previous?.name &&
      normalized.toLowerCase() === ALL_CODE_PROJECTS_VIEW_NAME.toLowerCase());
  const stale =
    share &&
    !pending &&
    (!sameThreadViews(original, props.sharedViews?.views) ||
      (sharedId && (!previous?.projectIds.length || previous.mode === "coordinators")));
  const problem = stale
    ? {
        field: "views",
        message:
          "Another device changed your views. Close and reopen to review the latest choices.",
      }
    : deleting
      ? undefined
      : duplicate
        ? { field: "name", message: "Choose a different name for this shared view." }
        : share && !selected.size
          ? { field: "projects", message: "Select a project." }
          : share && normalized.length > 80
            ? { field: "name", message: "Use up to 80 characters for a shared view." }
            : invalid && normalized
              ? { field: "name", message: "Choose a different view name." }
              : undefined;

  useLayoutEffect(() => {
    const details = deleteDetailsRef.current;
    if (!details || (!stale && saveState !== "failed")) return;
    // A new warning can otherwise land above a long, scrolled view name.
    details.scrollTop = 0;
    // Chromium can drop focus to the body as soon as Delete becomes disabled.
    const { activeElement, body } = details.ownerDocument;
    if (stale && (activeElement === submitRef.current || activeElement === body))
      cancelRef.current?.focus();
  }, [stale, saveState]);

  // Disabling the submitted control can leave keyboard focus outside the dialog.
  useLayoutEffect(() => {
    if (saveState !== "failed") return;
    const retry = submitRef.current;
    if (deleting || retry?.disabled) cancelRef.current?.focus();
    else retry?.focus();
  }, [deleting, saveState]);

  function toggle(projectId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending || problem || (!deleting && invalid)) return;
    const projectIds = [...selected];
    const input = {
      name: normalized,
      projectIds,
      icon,
      color,
      ...(props.view?.filters ? { filters: props.view.filters } : {}),
    };
    if (!share || !props.sharedViews) {
      props.onSave({ ...input, id: props.view?.id ?? createCodeProjectViewId() });
      return;
    }
    const id = sharedId ?? globalThis.crypto.randomUUID();
    const filters = original?.filters ?? [];
    const filter = {
      id,
      name: normalized,
      projectIds,
      mode: sharedFilterMode(props.scope, props.projects, selected, previous),
    } as const;
    const next: MobileThreadViews = {
      filters: deleting
        ? filters.filter((f) => f.id !== id)
        : previous
          ? filters.map((f) => (f.id === id ? filter : f))
          : [...filters, filter],
      hidden: original?.hidden ?? { projects: [], activity: [] },
    };
    setSaveState("pending");
    const confirmed = await props.sharedViews.save(next).catch(() => false);
    setSaveState(confirmed ? "idle" : "failed");
    if (!confirmed) return;
    props.onSave(
      deleting
        ? undefined
        : {
            ...input,
            id: SHARED_VIEW_PREFIX + id,
            name: previous?.name === normalized && props.view ? props.view.name : normalized,
          },
    );
  }

  const notice =
    problem || saveState === "failed" ? (
      <OctantAlert id={problemId} layout="row" tone={problem ? "warning" : "danger"}>
        {problem?.message ??
          (deleting
            ? "Couldn’t delete. Check your connection and try again."
            : "Couldn’t save. Check your connection and try again.")}
      </OctantAlert>
    ) : null;

  return (
    <OctantDialog
      className="project-dialog code-project-views__editor"
      initialFocus={deleting ? cancelRef : nameInputRef}
      describedBy={descriptionId}
      label={title}
      labelledBy={titleId}
      onClose={() => {
        if (!pending) props.onClose();
      }}
      open
      popupId="code-project-view-dialog"
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <div className="project-dialog__header">
        <div>
          {props.scope === "all" ? null : <span>{props.scope === "code" ? "Code" : "Work"}</span>}
          <h1 id={titleId}>{title}</h1>
        </div>
        <OctantButton
          disabled={pending}
          aria-label="Close project view"
          onClick={props.onClose}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </div>
      <form noValidate onSubmit={submit}>
        {deleting ? (
          <div className="code-project-views__fields" ref={deleteDetailsRef}>
            {notice}
            <p id={descriptionId}>
              “{name}” will be removed from this computer and its paired devices. Your projects and
              threads stay in place.
            </p>
          </div>
        ) : (
          <div className="code-project-views__fields">
            <span className="sr-only" id={descriptionId}>
              Choose which projects appear together in this sidebar.
            </span>
            <label htmlFor="code-project-view-name">Project view name</label>
            <div className="code-project-views__identity">
              <span className="sr-only" id={selectionId}>
                {CODE_PROJECT_VIEW_ICON_LABELS[icon]}, {CODE_PROJECT_VIEW_COLOR_LABELS[color]}
              </span>
              <OctantPopover
                className="code-project-views__palette"
                open={paletteOpen}
                onOpenChange={setPaletteOpen}
                title="Icon and color"
                trigger={
                  <>
                    <CodeProjectViewGlyph color={color} icon={icon} />
                    <ChevronDown aria-hidden="true" size={12} />
                  </>
                }
                triggerClassName="code-project-views__appearance"
                triggerDescribedBy={selectionId}
                triggerDisabled={pending}
                triggerLabel="Icon and color"
                triggerVariant="outline"
              >
                <div className="code-project-views__palette-label">
                  Icon <span>{CODE_PROJECT_VIEW_ICON_LABELS[icon]}</span>
                </div>
                <OctantRadioGroup<CodeProjectViewIcon>
                  aria-label="Icon"
                  className="code-project-views__swatches code-project-views__icons"
                  disabled={pending}
                  onValueChange={setIcon}
                  value={icon}
                >
                  {CODE_PROJECT_VIEW_ICONS.map((candidate) => (
                    <OctantRadioGroupItem
                      aria-label={CODE_PROJECT_VIEW_ICON_LABELS[candidate]}
                      className="code-project-views__swatch"
                      key={candidate}
                      title={CODE_PROJECT_VIEW_ICON_LABELS[candidate]}
                      value={candidate}
                    >
                      <CodeProjectViewGlyph
                        color={candidate === icon ? color : DEFAULT_CODE_PROJECT_VIEW_COLOR}
                        icon={candidate}
                      />
                    </OctantRadioGroupItem>
                  ))}
                </OctantRadioGroup>
                <div className="code-project-views__palette-label">
                  Color <span>{CODE_PROJECT_VIEW_COLOR_LABELS[color]}</span>
                </div>
                <OctantRadioGroup<CodeProjectViewColor>
                  aria-label="Color"
                  className="code-project-views__swatches"
                  disabled={pending}
                  onValueChange={setColor}
                  value={color}
                >
                  {CODE_PROJECT_VIEW_COLORS.map((candidate) => (
                    <OctantRadioGroupItem
                      aria-label={CODE_PROJECT_VIEW_COLOR_LABELS[candidate]}
                      className="code-project-views__swatch"
                      key={candidate}
                      title={CODE_PROJECT_VIEW_COLOR_LABELS[candidate]}
                      value={candidate}
                    >
                      <span
                        aria-hidden="true"
                        className="code-project-views__color-dot"
                        data-view-color={candidate}
                      />
                    </OctantRadioGroupItem>
                  ))}
                </OctantRadioGroup>
              </OctantPopover>
              <OctantInput
                aria-describedby={problem?.field === "name" ? problemId : undefined}
                aria-invalid={problem?.field === "name"}
                disabled={pending}
                id="code-project-view-name"
                onChange={(event) => setName(event.currentTarget.value)}
                placeholder="Main"
                ref={nameInputRef}
                required
                value={name}
              />
            </div>
            {props.sharedViews ? (
              <div>
                <label className="code-project-views__choice">
                  <OctantCheckbox
                    aria-describedby={share ? sharingHintId : undefined}
                    checked={share}
                    disabled={pending || !!sharedId}
                    onChange={() => setShare(!share)}
                  />
                  <span>
                    {sharedId ? "Shared with paired devices" : "Share with paired devices"}
                  </span>
                </label>
                {share ? (
                  <p className="code-project-views__sharing-hint" id={sharingHintId}>
                    Name and projects only.
                  </p>
                ) : null}
              </div>
            ) : null}
            <fieldset
              aria-describedby={problem?.field === "projects" ? problemId : undefined}
              aria-invalid={problem?.field === "projects"}
              className="code-project-views__fieldset"
            >
              <legend>Projects</legend>
              {props.projects.map((project) => (
                <label
                  className="code-project-views__choice"
                  key={project.id}
                  onFocus={(event) => {
                    // Tab exposes the checkbox, but its name may wrap below the fold.
                    if (event.target.matches(":focus-visible"))
                      event.currentTarget.scrollIntoView?.({ block: "nearest" });
                  }}
                >
                  <OctantCheckbox
                    checked={selected.has(String(project.id))}
                    disabled={pending}
                    onChange={() => toggle(String(project.id))}
                  />
                  <span>{project.name}</span>
                </label>
              ))}
            </fieldset>
          </div>
        )}
        {deleting ? null : notice}
        <div className="project-dialog__actions">
          <OctantButton
            ref={cancelRef}
            disabled={pending}
            onClick={props.onClose}
            type="button"
            className="project-button project-button--quiet"
            variant="outline"
          >
            Cancel
          </OctantButton>
          <OctantButton
            ref={submitRef}
            aria-label={pending ? undefined : `${action} ${object}`}
            variant={deleting ? "destructive" : "default"}
            disabled={pending || !!problem || (!deleting && invalid)}
            type="submit"
          >
            {pending ? (
              deleting ? (
                "Deleting…"
              ) : (
                "Saving…"
              )
            ) : (
              <span>
                {action}
                <span className="code-project-views__action-detail"> {object}</span>
              </span>
            )}
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}
