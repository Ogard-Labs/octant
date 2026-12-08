import { useEffect, useState, useSyncExternalStore } from "react";
import type { OctantMode } from "@octant/contracts/modes";
import {
  createComposerStashStore,
  subscribeSavedComposerDrafts,
  type SavedComposerDraft,
} from "../composer/composerStashStore";
import { isNewThreadDraftSource } from "../composer/newThreadDrafts";
import { newThreadDraftScope, type NewTaskDrafts } from "../composer/useNewTaskPrompt";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantMenu } from "../ui/base/OctantMenu";
import { Ellipsis, PencilLine, Trash2 } from "../ui/icons";
import "./sidebarDrafts.css";

export interface SidebarDraftsProps {
  readonly mode: OctantMode;
  /** The computer whose drafts are listed: this one. */
  readonly host: string;
  /** The window's own drafts, where the open one is typed. */
  readonly drafts: NewTaskDrafts;
  /** The open draft's Project, if it has one. */
  readonly openProjectId?: string | undefined;
  readonly projectName: (projectId: string) => string | undefined;
  /** Shows the open draft again: what New thread does while it holds words. */
  readonly onOpenDraft: () => void;
  readonly onOpenSaved: (entry: SavedComposerDraft) => void;
  readonly onDiscardOpen: () => void;
}

/**
 * The drafts kept from New thread in one mode on this computer, newest first,
 * read again whenever this window saves or drops one and when it takes focus.
 */
export function useSavedNewThreadDrafts(
  host: string,
  mode: OctantMode,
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
          setEntries(
            all.filter(
              (entry) => entry.source.mode === mode && isNewThreadDraftSource(entry.source),
            ),
          );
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
 * The sidebar's Drafts: the window's open draft while it holds words, then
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
    <section aria-label="Drafts" className="sidebar-drafts">
      <p aria-hidden="true" className="sidebar-drafts__label">
        Drafts
      </p>
      <ul className="sidebar-drafts__list">
        {rows.map((row) => {
          const { title, project } = describe(row);
          const name = project === undefined ? `Draft: ${title}` : `Draft: ${title}, in ${project}`;
          return (
            <li
              className="sidebar-drafts__row"
              data-open={row.kind === "open" ? "true" : undefined}
              key={row.kind === "open" ? "open" : row.entry.id}
            >
              <OctantButton
                aria-label={name}
                className="sidebar-item window-no-drag justify-start"
                onClick={() =>
                  row.kind === "open" ? props.onOpenDraft() : props.onOpenSaved(row.entry)
                }
                title={project === undefined ? title : `${title} · ${project}`}
                type="button"
                variant="bare"
              >
                <PencilLine aria-hidden="true" className="icon" size={16} />
                <span className="sidebar-label">{title}</span>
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
          confirmLabel="Discard"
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
