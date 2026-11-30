import type { CodeFileListingClient } from "@octant/client-runtime";
import { lazy, Suspense, useId } from "react";
import type { CitedFile } from "../markdown/citedFile";
import type { CodeController } from "../code/useCodeController";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantIconButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";

const CodeFilesViewer = lazy(() =>
  import("../code/CodeFilesViewer").then((module) => ({ default: module.CodeFilesViewer })),
);

/**
 * The Files tool for a Code thread in a paired browser: the thread's folder
 * as a tree, its files open beside the thread, and the files its replies
 * cite. Everything is read over the device session, and every file shows
 * read-only, because the host keeps file edits to its own windows.
 */
export function RemoteCodeFiles(props: {
  readonly controller: CodeController;
  readonly listingClient: CodeFileListingClient;
  readonly requestedFile?: { readonly file: CitedFile };
  readonly onClose: () => void;
}) {
  const view = props.controller.activeView;
  const headingId = useId();
  // A region, not a landmark: the tree inside is the viewer's own "Files" aside.
  return (
    <section aria-labelledby={headingId} className="remote-code-files">
      <header className="remote-code-files__head">
        <h2 className="remote-shell__section-title" id={headingId}>
          Files
        </h2>
        <OctantIconButton label="Close Files" onClick={props.onClose} type="button">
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
              readOnly
              {...(props.requestedFile === undefined ? {} : { requestedFile: props.requestedFile })}
              view={view}
            />
          </Suspense>
        )}
      </div>
    </section>
  );
}
