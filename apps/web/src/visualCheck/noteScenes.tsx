import { decodeSavedNoteListView } from "@octant/contracts/saved-notes";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import type { ComponentProps } from "react";
import { SavedNotesContext, type SavedNotesSource } from "../todos/savedNotes";
import { TodosPage, type TodosPageView } from "../todos/TodosPage";

const noop = (): void => undefined;

type Projects = ComponentProps<typeof TodosPage>["notes"]["projects"];

export interface SceneNote {
  readonly kind: "note" | "prompt";
  readonly title: string;
  readonly text: string;
  readonly at: string;
  readonly tags?: ReadonlyArray<string>;
  readonly projects?: Projects;
}

const HOST = decodeStableHostId("11111111-1111-4111-8111-111111111111");

function source(notes: ReadonlyArray<SceneNote>): SavedNotesSource {
  const view = decodeSavedNoteListView({
    kind: "saved-note-list",
    hostId: HOST,
    notes: notes.map((note, index) => ({
      id: `00000000-0000-4000-8000-0000000003${String(index).padStart(2, "0")}`,
      kind: note.kind,
      title: note.title,
      text: note.text,
      projects: (note.projects ?? []).map(({ id, name }) => ({
        hostId: HOST,
        projectId: id,
        name,
      })),
      tags: note.tags ?? [],
      version: 1,
      createdAt: note.at,
      updatedAt: note.at,
    })),
  });
  return {
    read: { status: "ready", view },
    change: () => new Promise(noop),
    hold: () => noop,
  };
}

/** The To-dos page in one of its views, over fixed notes and prompts. */
export function TodosPageScene(props: {
  readonly view: TodosPageView;
  readonly notes: ReadonlyArray<SceneNote>;
  readonly projects: Projects;
  readonly todos: ComponentProps<typeof TodosPage>["todos"];
}) {
  return (
    <div className="visual-check__pane">
      <SavedNotesContext value={source(props.notes)}>
        <TodosPage
          begin={false}
          notes={{
            listKey: "scene",
            source: { remote: false },
            projects: props.projects,
            onStart: noop,
          }}
          onBegun={noop}
          onViewChange={noop}
          todos={props.todos}
          view={props.view}
        />
      </SavedNotesContext>
    </div>
  );
}
