import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { useMinuteTick } from "../polling/useMinuteTick";
import { projectNamesWithNoProject } from "../projects/scratchProject";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantInput } from "../ui/base/OctantInput";
import { Paperclip, Search, Trash2, X, Bookmark } from "../ui/icons";
import type { ComposerStashLocation } from "./composerStashDraft";
import { planComposerStashRestore } from "./composerStashRestore";
import type { SavedComposerDraft } from "./composerStashStore";
import { PromptLinkScopeContext } from "./promptLinkProjects";
import type { ComposerStashBinding } from "./useComposerStash";

const modeNames = { chat: "Chat", work: "Work", code: "Code" };

function preview(entry: SavedComposerDraft, query: string, project?: string) {
  const { text, files } = entry.draft;
  const words = text.trim().replace(/\s+/g, " ");
  const index = words.toLowerCase().indexOf(query);
  if (index > 32) return "…" + words.slice(index - 20, index + 100);
  if (index >= 0 && words) return words.slice(0, 120);
  const file = files.find((file) => file.name.toLowerCase().includes(query));
  if (file) return file.name;
  if (!entry.source.mode.includes(query) && !project?.toLowerCase().includes(query))
    return undefined;
  return words.slice(0, 120) || files[0]?.name || "Draft with selected context";
}

export function SavedDraftsDialog(props: {
  readonly binding: ComposerStashBinding;
  readonly entries: ReadonlyArray<SavedComposerDraft>;
  readonly busy: boolean;
  readonly warning: string | undefined;
  readonly onRestore: (entry: SavedComposerDraft) => void;
  readonly onRemove: (entry: SavedComposerDraft) => void;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const hintId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [filter, setFilter] = useState("");
  const [removing, setRemoving] = useState<{
    readonly entry: SavedComposerDraft;
    readonly name: string;
  }>();
  const { projects } = useContext(PromptLinkScopeContext);
  const names = useMemo(() => projectNamesWithNoProject(projects), [projects]);
  function projectName(location: ComposerStashLocation) {
    // The window's catalog cannot identify a Project on a paired computer.
    if (location.host !== LOCAL_HOST_ID || location.projectId === null) return undefined;
    return names.get(location.projectId);
  }
  const destination = props.binding.target.location;
  const targetProject = projectName(destination);
  const now = useMinuteTick().getTime();
  const query = filter.trim().replace(/\s+/g, " ").toLowerCase();
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query]);
  // The rows' room keeps the height the whole list took when the person began
  // to type, so the hint and the dialog's foot stay put as matches fall away.
  // It is read at that keystroke: the list is not laid out when this mounts.
  const [rowsHeight, setRowsHeight] = useState<number>();
  const rowsRoom = query === "" || rowsHeight === undefined ? undefined : { minHeight: rowsHeight };

  const results = props.entries.flatMap((entry) => {
    const project = projectName(entry.source);
    const label = preview(entry, query, project);
    if (label === undefined) return [];
    const plan = planComposerStashRestore(
      entry.source,
      props.binding.target,
      props.binding.draft,
      entry.draft,
    );
    const reason = plan.kind === "refused" ? plan.reason : undefined;
    // A matching to-do's original seed is replaced, not appended.
    const add =
      plan.kind === "ready" &&
      (plan.draft.text !== entry.draft.text || props.binding.draft.files.length > 0);
    return [{ entry, label, project, reason, action: add ? "Add to draft" : "Restore" }];
  });

  function clearSearch() {
    setFilter("");
    input.current?.focus();
  }

  function onDraftKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.currentTarget === input.current || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      const [only] = results;
      if (!event.repeat && !props.busy && results.length === 1 && only && !only.reason)
        props.onRestore(only.entry);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      const actions = Array.from(
        list.current?.querySelectorAll<HTMLElement>(".saved-drafts__open:enabled") ?? [],
      );
      const index = actions.indexOf(event.currentTarget);
      if (event.key === "ArrowUp" && index === 0) input.current?.focus();
      else actions[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    }
  }

  return (
    <OctantDialog
      className="saved-drafts"
      label="Saved drafts"
      labelledBy={titleId}
      {...(props.entries.length > 0 ? { describedBy: hintId } : {})}
      onClose={props.onClose}
      onEscape={props.entries.length > 0 && filter && !removing ? clearSearch : undefined}
      open
    >
      {/* No answers here, so the close mark stands at the end of the title. */}
      <OctantDialogHeader onClose={props.onClose} title="Saved drafts" titleId={titleId} />
      {props.warning && (
        <OctantAlert tone="warning" layout="row">
          {props.warning}
        </OctantAlert>
      )}
      {props.entries.length === 0 ? (
        <OctantEmpty
          icon={<Bookmark size={24} />}
          layout="line"
          title="No saved drafts"
          detail="Save draft keeps a message on this computer until you restore it."
        />
      ) : (
        <>
          <div className="saved-drafts__search">
            <Search aria-hidden="true" size={16} />
            <OctantInput
              type="search"
              aria-label="Search drafts"
              placeholder="Search drafts or projects…"
              ref={input}
              value={filter}
              onChange={(e) => {
                if (query === "") setRowsHeight(list.current?.offsetHeight);
                setFilter(e.currentTarget.value);
              }}
              onKeyDown={onDraftKeyDown}
            />
            {/* The field's own clear, not the browser's blue one, named Clear
                apart from the no-match line's Clear search. */}
            {filter === "" ? null : (
              <OctantIconButton
                className="saved-drafts__clear"
                label="Clear"
                onClick={clearSearch}
                size="icon-sm"
                type="button"
              >
                <X aria-hidden="true" size={12} />
              </OctantIconButton>
            )}
          </div>
          {results.length === 0 ? (
            <div className="saved-drafts__empty" style={rowsRoom}>
              <p role="status">No saved drafts match.</p>
              <OctantButton onClick={clearSearch} type="button" variant="link">
                Clear search
              </OctantButton>
            </div>
          ) : (
            <ul className="saved-drafts__list" ref={list} style={rowsRoom}>
              {results.map(({ entry, label, project, reason, action }) => {
                const id = titleId + entry.id;
                const name = project ? `“${label}” from ${project}` : `“${label}”`;
                const count = entry.draft.files.length;
                return (
                  <li key={entry.id}>
                    <OctantButton
                      type="button"
                      variant="bare"
                      className="saved-drafts__open"
                      aria-label={`${action} ${name}`}
                      aria-describedby={reason ? `${id} ${id}-reason` : id}
                      disabled={props.busy || reason !== undefined}
                      onClick={() => props.onRestore(entry)}
                      onKeyDown={onDraftKeyDown}
                    >
                      <span className="saved-drafts__copy">
                        <span className="saved-drafts__preview">{label}</span>
                        <span className="saved-drafts__details">
                          {project && <span className="saved-drafts__project">{project}</span>}
                          <span className="saved-drafts__facts" id={id}>
                            <span>
                              {modeNames[entry.source.mode]}{" "}
                              {entry.savedAt > 0 && (
                                <span title={absoluteTimeFormatter.format(entry.savedAt)}>
                                  · {relativeTimeLabel(new Date(entry.savedAt).toISOString(), now)}
                                </span>
                              )}
                            </span>{" "}
                            {count > 0 && (
                              <span>
                                <Paperclip aria-hidden="true" size={12} /> {count}{" "}
                                {count === 1 ? "file" : "files"}
                              </span>
                            )}
                          </span>
                        </span>
                        {reason && (
                          <span id={`${id}-reason`} className="saved-drafts__reason">
                            {reason}
                          </span>
                        )}
                      </span>
                      {!reason && <span className="saved-drafts__action">{action}</span>}
                    </OctantButton>
                    <OctantIconButton
                      label={`Delete saved draft ${name}`}
                      aria-describedby={id}
                      title="Delete saved draft"
                      disabled={props.busy}
                      type="button"
                      onClick={() => setRemoving({ entry, name })}
                    >
                      <Trash2 size={16} />
                    </OctantIconButton>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="saved-drafts__hint" id={hintId}>
            Drafts move to this {modeNames[destination.mode]} composer
            {targetProject ? ` in ${targetProject}` : ""} without sending.
          </p>
        </>
      )}
      {removing && (
        <OctantConfirmDialog
          title="Delete this saved draft?"
          confirmLabel="Delete draft"
          destructive
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            props.onRemove(removing.entry);
            setRemoving(undefined);
          }}
        >
          {removing.name}
        </OctantConfirmDialog>
      )}
    </OctantDialog>
  );
}
