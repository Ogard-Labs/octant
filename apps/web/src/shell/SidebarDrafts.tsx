import { TEXT_WELCOME_KEY } from "../composer/threadDraftScopes";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  createComposerStashStore,
  subscribeSavedComposerDrafts,
  type SavedComposerDraft,
} from "../composer/composerStashStore";
import { isNewThreadDraftSource } from "../composer/newThreadDrafts";
import { newThreadDraftScope, type NewTaskDrafts } from "../composer/useNewTaskPrompt";
import { compactRelativeTimeLabel } from "../lib/relativeTime";
import { useMinuteTick } from "../polling/useMinuteTick";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantMenu } from "../ui/base/OctantMenu";
import { Ellipsis, FileText, Paperclip, Pencil, Plus, Trash2 } from "../ui/icons";
import { SidebarFoldButton } from "./SidebarGroup";
import { SAVED_DRAFTS_GROUP_ID, useSidebarFolds } from "./sidebarFolds";
import "./sidebarDrafts.css";

export interface SidebarDraftsProps {
  readonly mode: ThreadRoute;
  /** The computer whose drafts are listed: this one. */
  readonly host: string;
  /** The window's own drafts, where the open one is typed. */
  readonly drafts: NewTaskDrafts;
  /** The open draft's Project, if it has one. */
  readonly openProjectId?: string | undefined;
  readonly projectName: (projectId: string) => string | undefined;
  /** Shows the open draft again: what New thread does while it holds words. */
  readonly onOpenDraft: () => void;
  readonly onNewDraft: () => void;
  readonly onOpenSaved: (entry: SavedComposerDraft) => void;
  readonly onDiscardOpen: () => void;
}

/** The welcome pane supports attachments that a new text conversation cannot
 * accept. Keep those drafts and provider-bound chips in the original picker. */
function opensAsNewThread(entry: SavedComposerDraft): boolean {
  const { source, draft } = entry;
  return (
    isNewThreadDraftSource(source) ||
    (source.mode === THREAD_ROUTE.text &&
      source.threadId === null &&
      source.composerId.startsWith(`${TEXT_WELCOME_KEY}:`) &&
      draft.files.length === 0 &&
      draft.context.length === 0)
  );
}

/**
 * The drafts available to New thread in one mode on this computer, newest first,
 * read again whenever this window saves or drops one and when it takes focus.
 */
export function useSavedNewThreadDrafts(
  host: string,
  mode: ThreadRoute,
): ReadonlyArray<SavedComposerDraft> {
  const [entries, setEntries] = useState<ReadonlyArray<SavedComposerDraft>>([]);
  useEffect(() => {
    if (globalThis.indexedDB === undefined) return;
    const store = createComposerStashStore(globalThis.indexedDB);
    let live = true;
    const read = () => {
      void store
        .list(host)
        .then((all) => {
          if (!live) return;
          setEntries(all.filter((entry) => entry.source.mode === mode && opensAsNewThread(entry)));
        })
        .catch(() => undefined);
    };
    read();
    const unsubscribe = subscribeSavedComposerDrafts(read);
    window.addEventListener("focus", read);
    return () => {
      live = false;
      unsubscribe();
      window.removeEventListener("focus", read);
    };
  }, [host, mode]);
  return entries;
}

type DraftRow =
  | { readonly kind: "open"; readonly text: string; readonly projectId: string | undefined }
  | { readonly kind: "saved"; readonly entry: SavedComposerDraft };

function rowTitle(text: string, attachments: number): string {
  const line = text.trim().replace(/\s+/g, " ");
  if (line !== "") return line.slice(0, 80);
  return attachments > 0 ? "Draft with attachments" : "Draft";
}

/**
 * The sidebar's Saved drafts: the window's open draft while it holds words, then
 * every draft Save draft kept. A row opens its draft in New thread; its menu
 * discards it after asking, since a draft listed here always holds words.
 * Nothing here reaches the host: a draft is a thread only once it is sent.
 */
export function SidebarDrafts(props: SidebarDraftsProps) {
  const scope = newThreadDraftScope(props.mode);
  const openText = useSyncExternalStore(
    props.drafts.subscribe,
    () => props.drafts.read(scope),
    () => "",
  );
  const openImages = useSyncExternalStore(
    props.drafts.subscribe,
    () => props.drafts.readImages(scope).length,
    () => 0,
  );
  const saved = useSavedNewThreadDrafts(props.host, props.mode);
  const [discarding, setDiscarding] = useState<DraftRow>();
  const listId = useId();
  const folds = useSidebarFolds(props.mode, "status");
  const folded = folds.folded(SAVED_DRAFTS_GROUP_ID);
  const now = useMinuteTick().getTime();
  const rows: ReadonlyArray<DraftRow> = [
    ...(openText.trim() === "" && openImages === 0
      ? []
      : [{ kind: "open" as const, text: openText, projectId: props.openProjectId }]),
    ...saved.map((entry) => ({ kind: "saved" as const, entry })),
  ];
  if (rows.length === 0) return null;
  const describe = (row: DraftRow) => {
    const title =
      row.kind === "open"
        ? rowTitle(row.text, openImages)
        : rowTitle(row.entry.draft.text, row.entry.draft.files.length);
    const projectId = row.kind === "open" ? row.projectId : row.entry.source.projectId;
    const project =
      projectId === undefined || projectId === null ? undefined : props.projectName(projectId);
    return { title, project };
  };
  return (
    <section aria-label="Saved drafts" className="sidebar-drafts">
      <div className="sidebar-drafts__head">
        <h2 className="oct-nav-group sidebar-section">
          <SidebarFoldButton
            controls={listId}
            count={rows.length}
            folded={folded}
            onFold={(next) => folds.setFolded([SAVED_DRAFTS_GROUP_ID], next)}
          >
            <span className="sidebar-fold__label">Saved drafts</span>{" "}
          </SidebarFoldButton>
        </h2>
        <OctantIconButton
          label="New draft"
          type="button"
          onClick={() => {
            folds.setFolded([SAVED_DRAFTS_GROUP_ID], false);
            props.onNewDraft();
          }}
        >
          <Plus size={16} />
        </OctantIconButton>
      </div>
      <ul className="sidebar-drafts__list" hidden={folded} id={listId}>
        {rows.map((row) => {
          const { title, project } = describe(row);
          const files = row.kind === "open" ? openImages : row.entry.draft.files.length;
          const age =
            row.kind === "open"
              ? "Editing"
              : row.entry.savedAt > 0
                ? compactRelativeTimeLabel(new Date(row.entry.savedAt).toISOString(), now)
                : "Saved";
          const name = project === undefined ? `Draft: ${title}` : `Draft: ${title}, in ${project}`;
          return (
            <li
              className="sidebar-drafts__row"
              data-open={row.kind === "open" ? "true" : undefined}
              key={row.kind === "open" ? "open" : row.entry.id}
            >
              <OctantButton
                aria-label={name}
                className="sidebar-drafts__open"
                onClick={() =>
                  row.kind === "open" ? props.onOpenDraft() : props.onOpenSaved(row.entry)
                }
                title={project === undefined ? title : `${title} · ${project}`}
                type="button"
                variant="bare"
              >
                {row.kind === "open" ? (
                  <Pencil aria-hidden="true" size={16} />
                ) : (
                  <FileText aria-hidden="true" size={16} />
                )}
                <span className="sidebar-drafts__text">
                  <span>{title}</span>
                  <span className="sidebar-drafts__meta">
                    {project && <span>{project}</span>}
                    {files > 0 && (
                      <span>
                        <Paperclip size={12} /> {files}
                      </span>
                    )}
                    <span>{age}</span>
                  </span>
                </span>
              </OctantButton>
              <span className="sidebar-drafts__menu window-no-drag">
                <OctantMenu
                  actions={[
                    {
                      label: "Discard draft",
                      icon: <Trash2 size={16} />,
                      onSelect: () => setDiscarding(row),
                    },
                  ]}
                  items={[]}
                  onValueChange={() => {}}
                  selectionMode="action"
                  trigger={<Ellipsis size={16} />}
                  triggerLabel={`More for ${name}`}
                  triggerTitle="More"
                  value=""
                />
              </span>
            </li>
          );
        })}
      </ul>
      {discarding === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Discard draft"
          destructive
          onCancel={() => setDiscarding(undefined)}
          onConfirm={() => {
            const row = discarding;
            setDiscarding(undefined);
            if (row.kind === "open") {
              props.onDiscardOpen();
              return;
            }
            void createComposerStashStore(globalThis.indexedDB)
              .discard(row.entry.id, row.entry.source.host)
              .catch(() => undefined);
          }}
          title="Discard this draft?"
        >
          Its words and attachments are removed from this computer.
        </OctantConfirmDialog>
      )}
    </section>
  );
}
