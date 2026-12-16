import { sameThreadViews } from "@octant/domain/shell-policy";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ProjectSummary } from "@octant/contracts/projects";
import type { MobileThreadViews } from "@octant/contracts/shell";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { X } from "../ui/icons";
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
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly view?: CodeProjectView;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const problemId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState(props.view?.name ?? "");
  const [icon, setIcon] = useState<CodeProjectViewIcon>(
    props.view?.icon ?? DEFAULT_CODE_PROJECT_VIEW_ICON,
  );
  const [color, setColor] = useState<CodeProjectViewColor>(
    props.view?.color ?? DEFAULT_CODE_PROJECT_VIEW_COLOR,
  );
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(props.view?.projectIds ?? []),
  );
  const deleting = props.mode === "delete";
  const title = deleting
    ? "Delete shared view?"
    : props.mode === "create"
      ? "New project view"
      : "Edit project view";
  const CodeProjectViewGlyph = props.glyph;
  const [original] = useState(props.sharedViews?.views);
  const sharedId = props.view?.id.startsWith(SHARED_VIEW_PREFIX)
    ? props.view.id.slice(SHARED_VIEW_PREFIX.length)
    : undefined;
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
    !normalized || normalized.toLowerCase() === ALL_CODE_PROJECTS_VIEW_NAME.toLowerCase();
  const stale =
    share &&
    !pending &&
    (!sameThreadViews(original, props.sharedViews?.views) ||
      (sharedId && !original?.filters.some((f) => f.id === sharedId)));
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
          ? { field: "projects", message: "Select a project to share this view." }
          : share && normalized.length > 80
            ? { field: "name", message: "Use up to 80 characters for a shared view." }
            : invalid && normalized
              ? { field: "name", message: "Choose a different view name." }
              : undefined;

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
    const previous = filters.find((f) => f.id === id);
    // Work lists Chat and Work projects together. Keep the original scope
    // when a shared selection also contains projects from another sidebar.
    const types = new Set(props.projects.filter((p) => selected.has(p.id)).map((p) => p.type));
    const mode =
      props.scope === "code"
        ? "code"
        : types.size > 1
          ? "all"
          : types.has("chat")
            ? "chat"
            : types.has("work")
              ? "work"
              : (previous?.mode ?? "all");
    const filter = {
      id,
      name: normalized,
      projectIds,
      mode: previous?.mode === "all" ? "all" : mode,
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
    props.onSave(deleting ? undefined : { ...input, id: SHARED_VIEW_PREFIX + id });
  }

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
    >
      <div className="project-dialog__header">
        <div>
          <span>{props.scope === "code" ? "Code" : "Work"}</span>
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
      <p id={descriptionId}>
        {deleting
          ? `“${name}” will be removed from this computer and its paired devices. Your projects and threads stay in place.`
          : share
            ? "The name and projects sync with paired devices. The icon, color and sidebar filters stay here."
            : "Choose which projects appear together in this sidebar."}
      </p>
      <form noValidate onSubmit={submit}>
        {deleting ? null : (
          <div className="code-project-views__fields">
            <label htmlFor="code-project-view-name">Project view name</label>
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
            {props.sharedViews ? (
              <label className="code-project-views__choice">
                <OctantCheckbox
                  checked={share}
                  disabled={pending || !!sharedId}
                  onChange={() => setShare(!share)}
                />
                <span>{sharedId ? "Shared with paired devices" : "Share with paired devices"}</span>
              </label>
            ) : null}
            <fieldset
              aria-describedby={problem?.field === "projects" ? problemId : undefined}
              aria-invalid={problem?.field === "projects"}
              className="code-project-views__fieldset"
            >
              <legend>Projects</legend>
              {props.projects.map((project) => (
                <label className="code-project-views__choice" key={project.id}>
                  <OctantCheckbox
                    checked={selected.has(String(project.id))}
                    disabled={pending}
                    onChange={() => toggle(String(project.id))}
                  />
                  <span>{project.name}</span>
                </label>
              ))}
            </fieldset>
            <OctantCollapsible
              chevron="end"
              summaryClassName="code-project-views__appearance"
              summary={
                <>
                  <span>Appearance</span>
                  <CodeProjectViewGlyph color={color} icon={icon} />
                </>
              }
            >
              <fieldset className="code-project-views__fieldset">
                <legend>Icon</legend>
                <div className="code-project-views__swatches">
                  {CODE_PROJECT_VIEW_ICONS.map((candidate) => (
                    <OctantButton
                      aria-label={CODE_PROJECT_VIEW_ICON_LABELS[candidate]}
                      aria-pressed={candidate === icon}
                      className="code-project-views__swatch"
                      disabled={pending}
                      key={candidate}
                      onClick={() => setIcon(candidate)}
                      size="icon"
                      title={CODE_PROJECT_VIEW_ICON_LABELS[candidate]}
                      type="button"
                      variant="bare"
                    >
                      <CodeProjectViewGlyph color={color} icon={candidate} />
                    </OctantButton>
                  ))}
                </div>
              </fieldset>
              <fieldset className="code-project-views__fieldset">
                <legend>Color</legend>
                <div className="code-project-views__swatches">
                  {CODE_PROJECT_VIEW_COLORS.map((candidate) => (
                    <OctantButton
                      aria-label={CODE_PROJECT_VIEW_COLOR_LABELS[candidate]}
                      aria-pressed={candidate === color}
                      className="code-project-views__swatch"
                      disabled={pending}
                      key={candidate}
                      onClick={() => setColor(candidate)}
                      size="icon"
                      title={CODE_PROJECT_VIEW_COLOR_LABELS[candidate]}
                      type="button"
                      variant="bare"
                    >
                      <span
                        aria-hidden="true"
                        className="code-project-views__color-dot"
                        data-view-color={candidate}
                      />
                    </OctantButton>
                  ))}
                </div>
              </fieldset>
            </OctantCollapsible>
          </div>
        )}
        {problem || saveState === "failed" ? (
          <OctantAlert id={problemId} layout="row" tone={problem ? "warning" : "danger"}>
            {problem?.message ??
              (deleting
                ? "Couldn’t delete. Check your connection and try again."
                : "Couldn’t save. Check your connection and try again.")}
          </OctantAlert>
        ) : null}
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
            variant={deleting ? "destructive" : "default"}
            disabled={pending || !!problem || (!deleting && invalid)}
            type="submit"
          >
            {pending
              ? deleting
                ? "Deleting…"
                : "Saving…"
              : deleting
                ? "Delete shared view"
                : props.mode === "create"
                  ? "Create project view"
                  : "Save project view"}
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}
