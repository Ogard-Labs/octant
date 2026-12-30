import type { ProjectSummary } from "@octant/contracts/projects";
import type { ThreadId } from "@octant/contracts/thread-id";
import { coordinatorPlaces } from "@octant/domain";
import { Suspense, useEffect, useState } from "react";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import type { CoordinatorPlacesChoice } from "../projects/CoordinatorPlacesDialog";
import { NO_PLACES, samePlaces } from "../projects/coordinatorPlaces";
import { CoordinatorPlacesDialog } from "../shell/deferredSurfaces";
import { DockModuleBoundary } from "../shell/DockModuleBoundary";

/**
 * Projects & folders for one thread of this computer: a running coordinator,
 * or a thread its menu is about to make one. Mounted with the thread as key.
 */
export function CoordinatorPlacesHost(props: {
  readonly threadId: ThreadId;
  readonly controller: Pick<
    CheckoutThreadController,
    | "bootstrap"
    | "setThreadCoordinator"
    | "setThreadCoordinatorScope"
    | "previewThreadCoordinatorChange"
  >;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly onClose: () => void;
}) {
  const { controller, threadId } = props;
  const thread = controller.bootstrap?.threads.find(
    (candidate) => String(candidate.id) === String(threadId),
  );
  // Read as the dialog opens. The role may be saved and the places refused,
  // and the dialog then stays to try the places again.
  const [makes] = useState(thread?.coordinator !== true);
  const gone = thread === undefined || (!makes && thread.coordinator !== true);
  const { onClose } = props;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (gone) return null;

  const save = async (choice: CoordinatorPlacesChoice): Promise<string | undefined> => {
    if (thread.coordinator !== true) {
      const made = await controller.setThreadCoordinator(threadId, true, choice.workerLevel);
      if (made.status === "refused") return made.message;
      if (samePlaces(choice.places, NO_PLACES)) return undefined;
    }
    const saved = await controller.setThreadCoordinatorScope(
      threadId,
      choice.places,
      choice.digest,
      // The version whose places the dialog showed. Another window's change
      // since then makes it an old one, and the host refuses the save.
      thread.coordinator === true ? thread.version : undefined,
    );
    if (saved.status !== "refused") return undefined;
    return makes ? `It coordinates its home Project only. ${saved.message}` : saved.message;
  };
  return (
    <DockModuleBoundary onClose={props.onClose}>
      <Suspense fallback={null}>
        <CoordinatorPlacesDialog
          home={thread.projectId}
          levelSaved={thread.coordinator === true}
          makes={makes}
          onClose={props.onClose}
          onSave={save}
          places={coordinatorPlaces(thread.coordinatorScope)}
          projects={props.projects}
          thread={thread.title}
          {...(thread.coordinator !== true
            ? {}
            : {
                preview: (places) =>
                  controller.previewThreadCoordinatorChange(threadId, { kind: "scope", places }),
              })}
        />
      </Suspense>
    </DockModuleBoundary>
  );
}
