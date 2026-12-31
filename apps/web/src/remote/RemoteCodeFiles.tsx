import { CheckoutTurnAttributionRevealContext } from "../checkout/checkoutTurnAttributionReveal";
import type { CodeFileListingClient } from "@octant/client-runtime";
import { lazy, Suspense, type ContextType } from "react";
import type { CitedFile } from "../markdown/citedFile";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { RemoteThreadToolPanel } from "./RemoteThreadTools";
import { FilesClosePrompt } from "../checkout/FilesClosePrompt";
import { confirmFilesClose, filesCloseScope } from "../checkout/filesCloseGuard";

const CodeFilesViewer = lazy(() =>
  import("../checkout/CodeFilesViewer").then((module) => ({ default: module.CodeFilesViewer })),
);

/**
 * The Files tool for a checkout thread in a paired browser: the thread's folder
 * as a tree, its files open beside the thread, and the files its replies
 * cite, all over the device session. A device the host's own person paired
 * at Full edits and saves as a window does; any other session reads.
 */
export function RemoteCodeFiles(props: {
  readonly controller: CheckoutThreadController;
  readonly listingClient: CodeFileListingClient;
  readonly requestedFile?: { readonly file: CitedFile };
  /** The host's own person, on a thread this session may change. */
  readonly editable: boolean;
  /** Shows a changed file's changes in Review. Absent where the host shares no Git. */
  readonly onReviewFile?: (path: string) => void;
  readonly attributionReveal: ContextType<typeof CheckoutTurnAttributionRevealContext>;
  readonly onClose: () => void;
}) {
  const view = props.controller.activeView;
  const closeScope =
    view === undefined ? undefined : filesCloseScope(undefined, String(view.thread.id));
  const close = () => {
    if (closeScope === undefined) {
      props.onClose();
      return;
    }
    void confirmFilesClose(closeScope).then((ok) => {
      if (ok) props.onClose();
    });
  };
  return (
    <RemoteThreadToolPanel onClose={close} title="Files">
      {view === undefined ? (
        <OctantEmpty state="loading" title="Loading files" />
      ) : (
        <Suspense fallback={<OctantEmpty state="loading" title="Loading files" />}>
          <CheckoutTurnAttributionRevealContext.Provider value={props.attributionReveal}>
            <CodeFilesViewer
              controller={props.controller}
              explorer={{
                client: props.listingClient,
                checkoutId: view.checkout.id,
                threadId: view.thread.id,
              }}
              {...(closeScope === undefined ? {} : { filesCloseScope: closeScope })}
              {...(props.editable ? {} : { readOnly: true })}
              {...(props.onReviewFile === undefined ? {} : { onReviewFile: props.onReviewFile })}
              {...(props.requestedFile === undefined ? {} : { requestedFile: props.requestedFile })}
              view={view}
            />
          </CheckoutTurnAttributionRevealContext.Provider>
        </Suspense>
      )}
      {/* The question about unsaved edits; the desktop draws it at its root. */}
      {globalThis.window?.octantPairedClient === undefined ? <FilesClosePrompt /> : null}
    </RemoteThreadToolPanel>
  );
}
