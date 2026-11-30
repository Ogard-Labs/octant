import type { CodeFileListingClient } from "@octant/client-runtime";
import { lazy, Suspense, useId } from "react";
import type { CitedFile } from "../markdown/citedFile";
import type { CodeController } from "../code/useCodeController";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantIconButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import { FilesClosePrompt } from "../code/FilesClosePrompt";
import { confirmFilesClose, filesCloseScope } from "../code/filesCloseGuard";

const CodeFilesViewer = lazy(() =>
  import("../code/CodeFilesViewer").then((module) => ({ default: module.CodeFilesViewer })),
);

/**
 * The Files tool for a Code thread in a paired browser: the thread's folder
 * as a tree, its files open beside the thread, and the files its replies
 * cite, all over the device session. A device the host's own person paired
 * at Full edits and saves as a window does; any other session reads.
 */
export function RemoteCodeFiles(props: {
  readonly controller: CodeController;
  readonly listingClient: CodeFileListingClient;
  readonly requestedFile?: { readonly file: CitedFile };
  /** The host's own person, on a thread this session may change. */
  readonly editable: boolean;
  readonly onClose: () => void;
}) {
  const view = props.controller.activeView;
  const headingId = useId();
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
  // A region, not a landmark: the tree inside is the viewer's own "Files" aside.
  return (
    <section aria-labelledby={headingId} className="remote-code-files">
      <header className="remote-code-files__head">
        <h2 className="remote-shell__section-title" id={headingId}>
          Files
        </h2>
        <OctantIconButton label="Close Files" onClick={close} type="button">
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      </header>
      <div className="remote-code-files__body">
        {view === undefined ? (
          <OctantEmpty state="loading" title="Loading files" />
        ) : (
          <Suspense fallback={<OctantEmpty state="loading" title="Loading files" />}>
            <CodeFilesViewer
              controller={props.controller}
              explorer={{
                client: props.listingClient,
                checkoutId: view.checkout.id,
                threadId: view.thread.id,
              }}
              {...(closeScope === undefined ? {} : { filesCloseScope: closeScope })}
              {...(props.editable ? {} : { readOnly: true })}
              {...(props.requestedFile === undefined ? {} : { requestedFile: props.requestedFile })}
              view={view}
            />
          </Suspense>
        )}
      </div>
      {/* The question about unsaved edits; the desktop draws it at its root. */}
      <FilesClosePrompt />
    </section>
  );
}
