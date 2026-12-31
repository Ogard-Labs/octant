import "./cloudDocuments.css";
import type { CloudDocumentEntry } from "@octant/contracts/cloud-documents";
import { useState, type ReactNode } from "react";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { useFileDisplay } from "../privacy/displayMask";
import { PaneBar } from "../shell/PaneBar";
import { OctantButton } from "../ui/base/OctantButton";
import { ChevronRight, Cloud, Folder, Mail, Plus } from "../ui/icons";
import { CloudPane } from "./CloudPane";
import { CloudDocumentReader } from "./CloudDocumentReader";
import { CloudFolder } from "./CloudFolder";
import { CloudDocumentCreate, useCloudCreations } from "./CloudDocumentDestination";
import type { CloudDocuments, CloudRoot } from "./cloudDocuments";

interface BrowseLocation {
  readonly entry: CloudDocumentEntry;
  readonly query: string;
}

/** A root is a choice, never an implicit request to the first account. */
export function CloudDocumentsView(props: {
  readonly documents: CloudDocuments;
  readonly localKey: string | undefined;
  readonly children: ReactNode;
}) {
  const { documents, localKey } = props;
  const hiding = useHideAccountIdentities();
  const display = useFileDisplay();
  const [showCloud, setShowCloud] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState(false);
  const creations = useCloudCreations(documents);
  const root = documents.roots.find((item) => item.opaqueRef === selected);
  // A later host refresh must not reopen a retired account on its own.
  if (selected !== undefined && !root) setSelected(undefined);
  if (creating && !creations.available.length) setCreating(false);
  const local = localKey !== undefined && showCloud !== localKey;

  return (
    <>
      {local && (
        <div className="dock-document-tool cloud-document">
          <PaneBar title="Local document">
            <OctantButton variant="ghost" onClick={() => setShowCloud(localKey)}>
              <Cloud size={16} aria-hidden="true" />
              Cloud documents
            </OctantButton>
          </PaneBar>
          {props.children}
        </div>
      )}
      {/* Opening a local file while editing must not discard an unsaved cloud edit. */}
      <div className="h-full min-w-0" hidden={local}>
        {root ? (
          <CloudBrowser
            key={root.opaqueRef}
            documents={documents}
            root={root}
            onBack={() => setSelected(undefined)}
          />
        ) : creating && creations.available.length ? (
          <CloudDocumentCreate
            documents={documents}
            creations={creations}
            onBack={() => setCreating(false)}
          />
        ) : (
          <section className="dock-document-tool cloud-document" aria-label="Cloud documents">
            <PaneBar title="Cloud documents">
              {localKey !== undefined && (
                <OctantButton variant="ghost" onClick={() => setShowCloud(undefined)}>
                  Local document
                </OctantButton>
              )}
            </PaneBar>
            <div className="cloud-document-body">
              <h3 className="oct-meta">Choose an account</h3>
              <ul className="cloud-document-list cloud-document-accounts">
                {documents.roots.map((location, index) => (
                  <li key={location.opaqueRef}>
                    <OctantButton
                      variant="ghost"
                      className="cloud-document-row"
                      onClick={() => setSelected(location.opaqueRef)}
                    >
                      <span aria-hidden="true" className="cloud-document-account__icon">
                        <RootIcon root={location} />
                      </span>
                      <span className="cloud-document-account__words">
                        <span className="cloud-document-account__head">
                          <span className="cloud-document-account__name">
                            {rootLabel(location, display)}
                          </span>
                          <span className="oct-meta">{rootAccess(location)}</span>
                        </span>
                        <span className="oct-meta block">
                          {hiding || display.enabled ? "Account " + (index + 1) : location.account}
                          {dot + rootSignIn(location, display)}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="cloud-document-row__open"
                        size={16}
                      />
                    </OctantButton>
                    {hiding && !display.enabled && (
                      <MaskedIdentity kind="account" value={location.account} />
                    )}
                  </li>
                ))}
              </ul>
              {creations.available.length > 0 && !display.enabled && (
                <div>
                  <OctantButton variant="secondary" onClick={() => setCreating(true)}>
                    <Plus size={16} aria-hidden="true" />
                    New document…
                  </OctantButton>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

function rootLabel(root: CloudRoot, display: ReturnType<typeof useFileDisplay>) {
  // A SharePoint label can be the entire opaque library ID, with no prefix.
  if (
    display.enabled &&
    root.service === "files" &&
    root.route === "Microsoft" &&
    root.label !== "OneDrive"
  )
    return "SharePoint";
  return display.text(root.label);
}

/** Between two facts on one line: it stays with the first, so no line starts with a dot. */
const dot = "\u00a0· ";

/** Whose sign-in reaches the account, beside the account's own name. */
function rootSignIn(root: CloudRoot, display: ReturnType<typeof useFileDisplay>) {
  if (root.route === "Personal") return "Your Google sign-in";
  if (root.route === "Microsoft") return "Your Microsoft sign-in";
  return display.text(root.route);
}

/** Google Drive's folder and Microsoft's cloud, so two services can be told apart at a glance. */
function RootIcon(props: { readonly root: CloudRoot }) {
  if (props.root.service === "mail") return <Mail size={16} />;
  return props.root.route === "Microsoft" ? <Cloud size={16} /> : <Folder size={16} />;
}

function rootAccess(root: CloudRoot) {
  return root.service === "mail" || root.access === "read-only" ? "Read only" : "Read and write";
}

function CloudBrowser(props: {
  readonly documents: CloudDocuments;
  readonly root: CloudRoot;
  readonly onBack: () => void;
}) {
  const { root, documents } = props;
  const display = useFileDisplay();
  const [path, setPath] = useState<ReadonlyArray<BrowseLocation>>([]);
  const current = path.at(-1);
  const entry = current?.entry;
  const back = () => (path.length ? setPath(path.slice(0, -1)) : props.onBack());
  const choose = (next: CloudDocumentEntry) => setPath([...path, { entry: next, query: "" }]);
  const [rootQuery, setRootQuery] = useState("");
  const label = rootLabel(root, display);
  // The account's own files are titled with the service, and say whose sign-in
  // reaches them. What is opened from there names the service instead, and only
  // a sign-in that isn't the person's own.
  const atRoot = path.length === 0;
  const ownSignIn = root.route === "Personal" || root.route === "Microsoft";
  const detail = (copyOnly = false) => (
    <>
      {!atRoot && label + dot}
      {display.enabled ? (
        "Account " + (documents.roots.indexOf(root) + 1)
      ) : (
        <MaskedIdentity kind="account" value={root.account} />
      )}
      {(atRoot || !ownSignIn) && dot + rootSignIn(root, display)}
      {dot + (copyOnly ? "Changes are saved as a copy" : rootAccess(root))}
    </>
  );
  if (entry && entry.kind !== "folder") {
    return (
      <CloudDocumentReader
        key={entry.opaqueRef}
        documents={documents}
        root={root}
        entry={entry}
        detail={detail}
        onChoose={choose}
        onBack={back}
      />
    );
  }
  return (
    <CloudPane key={entry?.opaqueRef ?? root.opaqueRef} title={entry?.title ?? label} onBack={back}>
      <p className="oct-meta">{detail()}</p>
      <CloudFolder
        client={documents.client}
        root={root}
        opaqueRef={entry?.opaqueRef ?? root.opaqueRef}
        query={current?.query ?? rootQuery}
        onQuery={(query) =>
          current ? setPath([...path.slice(0, -1), { ...current, query }]) : setRootQuery(query)
        }
        onChoose={choose}
      />
    </CloudPane>
  );
}
