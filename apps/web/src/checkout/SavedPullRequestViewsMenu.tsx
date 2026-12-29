import { useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantPopover } from "../ui/base/OctantPopover";
import { Save, X } from "../ui/icons";
import {
  MAX_PULL_REQUEST_VIEW_NAME,
  sameViewName,
  type DesktopPullRequestView,
} from "./savedPullRequestViews";

type Mode =
  | { readonly kind: "list" }
  | { readonly kind: "save" }
  | { readonly kind: "rename"; readonly id: string };

/**
 * The Views control beside Filter: the named filter sets this window has saved,
 * with Save current view, Rename and Delete. Opening one applies its filters
 * through the page, which then shows its usual narrowing marker.
 */
export function SavedPullRequestViewsMenu(props: {
  readonly views: ReadonlyArray<DesktopPullRequestView>;
  readonly onOpen: (view: DesktopPullRequestView) => void;
  readonly onSave: (name: string) => void;
  readonly onRename: (id: string, name: string) => void;
  readonly onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [name, setName] = useState("");
  const trimmed = name.trim();
  const clash = props.views.find(
    (view) => sameViewName(view.name, trimmed) && (mode.kind !== "rename" || view.id !== mode.id),
  );
  const submit = () => {
    if (trimmed === "" || mode.kind === "list") return;
    if (mode.kind === "save") props.onSave(trimmed);
    else if (clash === undefined) props.onRename(mode.id, trimmed);
    else return;
    setMode({ kind: "list" });
    setName("");
  };
  return (
    <OctantPopover
      align="end"
      className="min-w-[16rem]"
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setMode({ kind: "list" });
      }}
      open={open}
      title="Saved views"
      // A word button: as a bare glyph beside the title it said nothing.
      trigger={
        <>
          <Save aria-hidden="true" size={16} />
          <span>Saved views</span>
        </>
      }
      triggerLabel="Saved views"
      triggerVariant="ghost"
    >
      <div className="code-project-pull-requests__views">
        {props.views.length === 0 ? (
          <p className="oct-meta">No saved views yet.</p>
        ) : (
          <ul aria-label="Saved views">
            {props.views.map((view) => (
              <li className="code-project-pull-requests__view" key={view.id}>
                <OctantButton
                  aria-label={`Open view ${view.name}`}
                  onClick={() => {
                    props.onOpen(view);
                    setOpen(false);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {view.name}
                </OctantButton>
                <OctantButton
                  aria-label={`Rename view ${view.name}`}
                  onClick={() => {
                    setMode({ kind: "rename", id: view.id });
                    setName(view.name);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Rename
                </OctantButton>
                <OctantButton
                  aria-label={`Delete view ${view.name}`}
                  onClick={() => props.onDelete(view.id)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <X aria-hidden="true" size={16} />
                </OctantButton>
              </li>
            ))}
          </ul>
        )}
        {mode.kind === "list" ? (
          <OctantButton
            onClick={() => {
              setMode({ kind: "save" });
              setName("");
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Save current view…
          </OctantButton>
        ) : (
          <form
            className="code-project-pull-requests__view-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <OctantInput
              aria-label="View name"
              autoFocus
              maxLength={MAX_PULL_REQUEST_VIEW_NAME}
              onChange={(event) => setName(event.currentTarget.value)}
              value={name}
            />
            {clash === undefined ? null : (
              <p className="oct-meta" role="status">
                {mode.kind === "save"
                  ? "A view with this name is replaced."
                  : "Another view already has this name."}
              </p>
            )}
            <div className="code-project-pull-requests__view-form-actions">
              <OctantButton
                disabled={trimmed === "" || (mode.kind === "rename" && clash !== undefined)}
                size="sm"
                type="submit"
                variant="secondary"
              >
                {mode.kind === "save" ? "Save view" : "Rename view"}
              </OctantButton>
              <OctantButton
                onClick={() => setMode({ kind: "list" })}
                size="sm"
                type="button"
                variant="ghost"
              >
                Cancel
              </OctantButton>
            </div>
          </form>
        )}
      </div>
    </OctantPopover>
  );
}
