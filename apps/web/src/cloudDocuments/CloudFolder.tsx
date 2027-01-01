import type { CloudDocumentClient } from "@octant/client-runtime/cloud-documents";
import type {
  CloudDocumentBrowseResult,
  CloudDocumentEntry,
} from "@octant/contracts/cloud-documents";
import { useEffect, useRef, useState } from "react";
import { useFileDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { ChevronRight, FileText, Folder, Link, Mail, Paperclip, Search, X } from "../ui/icons";
import type { CloudRoot } from "./cloudDocuments";

interface Listing {
  readonly client: CloudDocumentClient;
  readonly opaqueRef: string;
  readonly query: string;
  readonly onChoose: (entry: CloudDocumentEntry) => void;
}

/** A listing under a message says its state in a line: centred, it covered the text. */
type Place =
  | { readonly place: "message" }
  | { readonly place: "folder"; readonly mail: boolean; readonly onClear: () => void };

const icons = {
  document: FileText,
  folder: Folder,
  message: Mail,
  attachment: Paperclip,
  reference: Link,
};

export function CloudFolder(
  props: Listing & {
    readonly root: CloudRoot;
    readonly onQuery: (query: string) => void;
  },
) {
  const [term, setTerm] = useState(props.query);
  const display = useFileDisplay();
  const [fromLink, setFromLink] = useState(false);
  const mail = props.root.service === "mail";
  const label = mail ? "Search mail" : "Search files";
  const openLink = !mail && props.root.canOpenLink ? props.client.openLink : undefined;
  return (
    <>
      {fromLink && openLink ? (
        <OpenLink
          resolve={openLink}
          rootRef={props.root.opaqueRef}
          onChoose={props.onChoose}
          onClose={() => setFromLink(false)}
        />
      ) : (
        <form
          noValidate
          role="search"
          className="flex min-w-0 items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            props.onQuery(term.trim());
          }}
        >
          <OctantInput
            type="search"
            autoComplete="off"
            aria-label={label}
            placeholder={label}
            maxLength={256}
            value={display.text(term)}
            readOnly={display.enabled}
            onChange={display.enabled ? undefined : (event) => setTerm(event.currentTarget.value)}
          />
          <OctantIconButton type="submit" label="Search">
            <Search size={16} aria-hidden="true" />
          </OctantIconButton>
          {openLink && (
            <OctantIconButton
              type="button"
              label="Open from link"
              onClick={() => setFromLink(true)}
            >
              <Link size={16} aria-hidden="true" />
            </OctantIconButton>
          )}
        </form>
      )}
      <CloudEntries
        key={props.query}
        client={props.client}
        opaqueRef={props.opaqueRef}
        query={props.query}
        onChoose={props.onChoose}
        place="folder"
        mail={mail}
        onClear={() => {
          setTerm("");
          props.onQuery("");
        }}
      />
    </>
  );
}

export function CloudEntries(props: Listing & Place) {
  const { client, opaqueRef, query, onChoose } = props;
  const display = useFileDisplay();
  const [cursor, setCursor] = useState<string>();
  const [page, setPage] = useState<CloudDocumentBrowseResult>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void client
      .browse({ opaqueRef, ...(query ? { query } : {}), ...(cursor ? { cursor } : {}) }, signal)
      .then((result) => {
        if (!signal.aborted) setPage(result);
      })
      .catch(() => {
        if (!signal.aborted) setPage({ outcome: "refused" });
      });
    return () => controller.abort();
  }, [client, opaqueRef, query, cursor]);

  if (!page) return <OctantEmpty state="loading" title="Loading items" />;
  if (page.outcome === "refused")
    return props.place === "message" ? (
      <OctantAlert layout="row" tone="danger">
        Couldn't load the attachments. Check this account's access.
      </OctantAlert>
    ) : (
      <OctantEmpty
        state="warning"
        title="Couldn't load these items"
        message="Check this account's access."
      />
    );
  const paged = Boolean(cursor || page.cursor);
  return (
    <>
      {page.items.length > 0 ? (
        <ul className="cloud-document-list">
          {page.items.map((item) => {
            const Icon = icons[item.kind];
            return (
              <li key={item.opaqueRef}>
                {item.kind === "reference" ? (
                  // The clear edge is the button rows' own, so the words line up.
                  <div className="cloud-document-row border border-transparent">
                    <Icon size={16} aria-hidden="true" />
                    <span className="min-w-0">
                      <span>{display.text(item.title)}</span>
                      <span className="oct-meta block">
                        Linked attachment. Open it separately with Files access.
                      </span>
                    </span>
                  </div>
                ) : (
                  <OctantButton
                    className="cloud-document-row"
                    variant="ghost"
                    onClick={() => onChoose(item)}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span className="min-w-0 flex-1">{display.text(item.title)}</span>
                    {item.kind === "folder" ? (
                      <ChevronRight
                        aria-hidden="true"
                        className="cloud-document-row__open"
                        size={16}
                      />
                    ) : null}
                  </OctantButton>
                )}
              </li>
            );
          })}
        </ul>
      ) : props.place === "message" ? (
        <p className="oct-meta" role="status">
          {paged ? "Nothing on this page" : "This message has no attachments"}
        </p>
      ) : (
        <OctantEmpty
          layout="line"
          {...(paged
            ? { title: "Nothing on this page" }
            : query
              ? {
                  title: props.mail ? "No mail matches." : "No files match.",
                  action: (
                    <OctantButton type="button" variant="link" onClick={props.onClear}>
                      Clear search
                    </OctantButton>
                  ),
                }
              : props.mail
                ? { title: "No mail here", icon: <Mail size={16} /> }
                : { title: "This folder is empty", icon: <Folder size={16} /> })}
        />
      )}
      {paged && (
        <div className="flex flex-wrap gap-2">
          {cursor && (
            <OctantButton
              variant="secondary"
              onClick={() => {
                setPage(undefined);
                setCursor(undefined);
              }}
            >
              First page
            </OctantButton>
          )}
          {page.cursor && (
            <OctantButton
              variant="secondary"
              onClick={() => {
                setPage(undefined);
                setCursor(page.cursor);
              }}
            >
              Next page
            </OctantButton>
          )}
        </div>
      )}
    </>
  );
}

function OpenLink(props: {
  readonly resolve: NonNullable<CloudDocumentClient["openLink"]>;
  readonly rootRef: string;
  readonly onChoose: Listing["onChoose"];
  readonly onClose: () => void;
}) {
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  const [link, setLink] = useState("");
  const display = useFileDisplay();
  const [state, setState] = useState<"idle" | "busy" | "refused">("idle");
  const open = async () => {
    if (state === "busy" || !link.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setState("busy");
    const result = await props
      .resolve({ opaqueRef: props.rootRef, link: link.trim() }, controller.signal)
      .catch(() => undefined);
    if (controller.signal.aborted) return;
    if (result?.outcome === "resolved" && result.item.kind === "document")
      props.onChoose(result.item);
    else setState("refused");
  };
  return (
    <>
      <form
        noValidate
        className="flex min-w-0 items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          void open();
        }}
      >
        <OctantInput
          autoComplete="off"
          autoFocus
          spellCheck={false}
          aria-label="Document link"
          maxLength={2048}
          placeholder="Document link"
          value={display.enabled && link ? "••••" : link}
          readOnly={display.enabled}
          onChange={display.enabled ? undefined : (event) => setLink(event.currentTarget.value)}
          disabled={state === "busy"}
        />
        <OctantButton type="submit" disabled={state === "busy" || !link.trim()}>
          Open
        </OctantButton>
        <OctantIconButton type="button" label="Back to search" onClick={props.onClose}>
          <X size={16} aria-hidden="true" />
        </OctantIconButton>
      </form>
      {state === "refused" && (
        <OctantAlert layout="row" tone="danger">
          Couldn't open that link with this account.
        </OctantAlert>
      )}
    </>
  );
}
